import asyncio
import csv
import errno
import hashlib
import logging
import os
import threading
from pathlib import Path, PurePosixPath
from tempfile import TemporaryDirectory
from uuid import uuid4

import asyncpg
import psutil
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.datasets.hub import REPO_PATTERN, REVISION_PATTERN, licenses, safe_file
from app.datasets.preprocess import Category, ConversionError, Mapping, convert
from app.datasets.service import register_dataset
from app.services.blocking import run_blocking

ACTIVE = ("queued", "downloading", "processing", "finalizing")
RETRYABLE = {"failed", "cancelled", "interrupted"}


def failure_reason(error):
    if isinstance(error, ConversionError):
        return str(error)
    if isinstance(error, HTTPException):
        return str(error.detail)
    if isinstance(error, UnicodeDecodeError):
        return "입력 파일의 문자 인코딩이 올바르지 않습니다. UTF-8로 저장해 주세요."
    if isinstance(error, OSError):
        return {
            errno.ENOSPC: "로컬 디스크의 남은 공간이 부족합니다.",
            errno.EACCES: "로컬 파일 또는 디렉터리 접근 권한이 없습니다.",
            errno.ENOENT: "로컬 파일 또는 디렉터리를 찾을 수 없습니다.",
        }.get(error.errno, f"로컬 파일 처리 오류 (errno={error.errno})")
    if isinstance(error, csv.Error):
        return "CSV 구분자, 따옴표 또는 필드 길이를 확인해 주세요."
    if isinstance(error, ValueError):
        return "데이터 형식과 컬럼 설정을 확인해 주세요."
    return "가져오기 작업에 실패했습니다. 상세 로그의 단계와 오류 유형을 확인해 주세요."


class ImportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    repo: str = Field(pattern=REPO_PATTERN)
    revision: str = Field(pattern=REVISION_PATTERN)
    files: list[str] = Field(min_length=1, max_length=30)
    name: str = Field(min_length=1, max_length=200)
    license_confirmed: bool
    category: Category = "custom"
    mapping: Mapping = Field(default_factory=Mapping)
    max_rows: int = Field(default=1000, ge=3, le=10000)
    download_only: bool = False
    keep_raw: bool = False

    @model_validator(mode="after")
    def paths(self):
        for path in self.files:
            safe_file(path)
        if len(set(self.files)) != len(self.files):
            raise ValueError("Duplicate dataset file")
        if not self.name.strip():
            raise ValueError("Missing dataset name")
        return self


def public(row):
    if row is None:
        raise HTTPException(404, "가져오기 작업이 없습니다.")
    return {key: value for key, value in dict(row).items() if key not in {"owner_pid", "owner_started"}}


class Imports:
    def __init__(self, state):
        self.state = state
        self.task = None
        self.current = None
        self.stop = None
        self.closing = False
        self.finalizing = False

    async def recover(self):
        if not self.state.db.pool:
            return
        for job in await self.state.db.pool.fetch(
            "SELECT id,owner_pid,owner_started FROM mac_ai.hf_import_jobs WHERE status=ANY($1::text[])", list(ACTIVE)
        ):
            try:
                alive = abs(psutil.Process(job["owner_pid"]).create_time() - job["owner_started"]) < 0.1
            except psutil.Error:
                alive = False
            if not alive:
                await self.state.db.pool.execute(
                    """UPDATE mac_ai.hf_import_jobs SET status='interrupted',failure=$2,finished_at=now()
                    WHERE id=$1 AND owner_pid=$3 AND owner_started=$4 AND status=ANY($5::text[])""",
                    job["id"],
                    "서버가 종료되었습니다. 원본 revision에서 다시 시도할 수 있습니다.",
                    job["owner_pid"],
                    job["owner_started"],
                    list(ACTIVE),
                )

    async def start(self, config, retry=None):
        if not config.license_confirmed:
            raise HTTPException(409, "데이터셋 이용 조건을 검토하고 동의해 주세요.")
        pool = self.state.db.require()
        info, files = await self.state.hub.selection(config.repo, config.revision, config.files)
        declared = [entry["size"] for entry in files]
        total = sum(size or 0 for size in declared)
        if total > self.state.settings.hf_download_max_bytes:
            raise HTTPException(413, "선택한 파일의 합계가 서버 다운로드 한도를 초과합니다.")
        if any(size is None for size in declared):
            total = None
        owner = (os.getpid(), psutil.Process().create_time())
        identifier = retry or str(uuid4())
        try:
            if retry:
                result = await pool.execute(
                    """UPDATE mac_ai.hf_import_jobs SET status='queued',owner_pid=$2,owner_started=$3,
                    bytes_downloaded=0,stats=NULL,failure=NULL,finished_at=NULL
                    WHERE id=$1 AND status=ANY($4::text[])""",
                    retry,
                    *owner,
                    list(RETRYABLE),
                )
                if result == "UPDATE 0":
                    raise HTTPException(409, "이 작업은 다시 시도할 수 없습니다.")
            else:
                await pool.execute(
                    """INSERT INTO mac_ai.hf_import_jobs(id,repo,revision,license,status,config,files,bytes_total,owner_pid,owner_started)
                    VALUES($1,$2,$3,$4,'queued',$5,$6,$7,$8,$9)""",
                    identifier,
                    info.id,
                    info.sha,
                    licenses(info),
                    config.model_dump(),
                    files,
                    total,
                    *owner,
                )
        except asyncpg.UniqueViolationError:
            raise HTTPException(409, "다른 Hugging Face 가져오기가 실행 중입니다.") from None
        self.current = identifier
        self.stop = threading.Event()
        self.task = asyncio.create_task(self.run(identifier, config, info.sha, licenses(info), files, self.stop))
        return {"id": identifier, "status": "queued"}

    async def cancel(self, identifier):
        pool = self.state.db.require()
        row = public(await pool.fetchrow("SELECT * FROM mac_ai.hf_import_jobs WHERE id=$1", identifier))
        if row["status"] not in ACTIVE:
            return row
        if identifier != self.current or self.task is None or self.task.done():
            raise HTTPException(409, "이 작업을 실행한 서버에서 취소해 주세요.")
        if self.finalizing:
            raise HTTPException(409, "이미 데이터셋 저장 단계입니다. 저장이 끝날 때까지 기다려 주세요.")
        task = self.task
        if not self.stop.is_set():
            self.stop.set()
            # Let a queued coroutine enter its finalizer before cancellation.
            await asyncio.sleep(0)
            if not task.done():
                task.cancel()
        return {"id": identifier, "status": "cancelling"}

    async def retry(self, identifier):
        pool = self.state.db.require()
        row = public(await pool.fetchrow("SELECT * FROM mac_ai.hf_import_jobs WHERE id=$1", identifier))
        if row["status"] not in RETRYABLE:
            raise HTTPException(409, "이 작업은 다시 시도할 수 없습니다.")
        return await self.start(ImportRequest.model_validate(row["config"]), retry=identifier)

    async def run(self, identifier, config, revision, license_name, files, stop):
        pool = self.state.db.pool
        status, failure, stats = "failed", None, None
        dataset_id = dataset_version = None
        size = 0
        stage = "download"
        progress = {}
        try:
            if stop.is_set():
                raise asyncio.CancelledError
            await pool.execute("UPDATE mac_ai.hf_import_jobs SET status='downloading' WHERE id=$1", identifier)
            directory = self.state.settings.ai_data_dir / "hf-imports"
            directory.mkdir(parents=True, mode=0o700, exist_ok=True)
            with TemporaryDirectory(prefix="download-", dir=directory) as temporary:
                folder = Path(temporary)
                raw = folder / "raw"
                raw.mkdir(mode=0o700)
                last_report = 0
                paths, hashes = [], []
                for index, file in enumerate(files):
                    progress["file_index"] = index
                    path = raw / f"{index:02d}{PurePosixPath(file['path']).suffix.lower()}"
                    digest = hashlib.sha256()
                    read_bytes = 0
                    with path.open("xb") as output:
                        path.chmod(0o600)
                        async for chunk in self.state.hub.chunks(config.repo, revision, file["path"]):
                            if stop.is_set():
                                raise asyncio.CancelledError
                            read_bytes += len(chunk)
                            size += len(chunk)
                            if size > self.state.settings.hf_download_max_bytes:
                                raise HTTPException(413, "다운로드 바이트 한도를 초과했습니다.")
                            output.write(chunk)
                            digest.update(chunk)
                            if size - last_report >= 1024**2:
                                await pool.execute(
                                    "UPDATE mac_ai.hf_import_jobs SET bytes_downloaded=$2 WHERE id=$1", identifier, size
                                )
                                last_report = size
                    if file["size"] is not None and file["size"] != read_bytes:
                        raise HTTPException(502, "원본 메타데이터와 다운로드 바이트 수가 일치하지 않습니다.")
                    paths.append(path)
                    hashes.append({"path": file["path"], "sha256": digest.hexdigest(), "bytes": read_bytes})
                await pool.execute(
                    "UPDATE mac_ai.hf_import_jobs SET status='processing',bytes_downloaded=$2 WHERE id=$1",
                    identifier,
                    size,
                )
                source = {
                    "provider": "huggingface",
                    "repo": config.repo,
                    "revision": revision,
                    "license": license_name,
                    "category": config.category,
                    "files": hashes,
                    "job_id": identifier,
                    "native_tool_template_verified": False,
                }
                stage = "preprocess"
                prepared = []
                if not config.download_only:
                    prepared, stats = await run_blocking(
                        convert, paths, config.mapping, config.category, config.max_rows, stop, progress
                    )
                    if len(prepared) < 3:
                        raise HTTPException(
                            422, "분리에 필요한 유효한 고유 대화가 3개 미만입니다. 매핑과 필터를 확인해 주세요."
                        )
                if stop.is_set():
                    raise asyncio.CancelledError
                stage = "save"
                self.finalizing = True
                await pool.execute("UPDATE mac_ai.hf_import_jobs SET status='finalizing' WHERE id=$1", identifier)
                if config.keep_raw or config.download_only:
                    target = directory / identifier
                    if not target.exists():
                        raw.rename(target)
                    source["raw_saved"] = True
                if not config.download_only:
                    source["message_format"] = "messages-jsonl"
                    saved = await register_dataset(
                        self.state,
                        {"name": config.name.strip(), "rows": prepared},
                        identifier=identifier,
                        source=source,
                    )
                    dataset_id, dataset_version = saved["id"], saved["version"]
                stats = {**(stats or {}), "source": source}
                status = "succeeded"
        except (asyncio.CancelledError, InterruptedError):
            status = "interrupted" if self.closing else "cancelled"
        except Exception as error:
            failure = failure_reason(error)
            diagnostic = {"stage": stage, "type": type(error).__name__}
            if isinstance(error, HTTPException):
                diagnostic["http_status"] = error.status_code
            stats = {**progress, "diagnostic": diagnostic}
            logging.getLogger(__name__).error("HF import %s failed at %s: %s", identifier, stage, diagnostic["type"])
        finally:
            try:
                await pool.execute(
                    """UPDATE mac_ai.hf_import_jobs SET status=$2,failure=$3,bytes_downloaded=$4,stats=$5,
                    dataset_id=$6,dataset_version=$7,finished_at=now() WHERE id=$1""",
                    identifier,
                    status,
                    failure,
                    size,
                    stats,
                    dataset_id,
                    dataset_version,
                )
            finally:
                if self.current == identifier:
                    self.current = None
                    self.finalizing = False

    async def close(self):
        self.closing = True
        if self.task and not self.task.done():
            if not self.finalizing:
                if not self.stop.is_set():
                    self.stop.set()
                    await asyncio.sleep(0)
                    if not self.task.done():
                        self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
