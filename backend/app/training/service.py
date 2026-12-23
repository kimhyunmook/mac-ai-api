import asyncio
import hashlib
import json
import os
import re
import signal
import sys
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory

import asyncpg
import psutil
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from app.core.security import require_auth
from app.datasets.service import load_verified_splits
from app.training.compatibility import MIN_AVAILABLE, MIN_TOTAL, capabilities
from app.training.environment import Preferences, environment, save
from app.training.preflight import PreflightReport, offline_environment, preflight_command

router = APIRouter(dependencies=[Depends(require_auth)])
TERMINAL = {"cancelled", "succeeded", "failed", "interrupted"}


class JobRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    dataset_id: str
    dataset_version: int = Field(ge=1)
    confirmed: bool = False
    iters: int = Field(default=100, ge=1, le=10000)
    max_seq_length: int = Field(default=1024, ge=128, le=4096)
    learning_rate: float = Field(default=1e-5, gt=0, le=0.001)
    seed: int = Field(default=0, ge=0, le=2**31 - 1)


def public(row):
    if not row:
        raise HTTPException(404, "Training job not found")
    return {key: value for key, value in dict(row).items() if key not in {"owner_pid", "owner_started"}}


class Training:
    def __init__(self, state):
        self.state = state
        self.task = None
        self.process = None
        self.job = None
        self.cancelling = False
        self.stopping = False

    async def recover(self):
        if not self.state.db.pool:
            return
        for row in await self.state.db.pool.fetch(
            "SELECT id,owner_pid,owner_started FROM mac_ai.training_jobs WHERE status IN ('queued','running','cancelling')"
        ):
            try:
                alive = abs(psutil.Process(row["owner_pid"]).create_time() - row["owner_started"]) < 0.1
            except (psutil.Error, TypeError):
                alive = False
            if not alive:
                await self.state.db.pool.execute(
                    "UPDATE mac_ai.training_jobs SET status='interrupted',finished_at=now(),failure='Owner process stopped; automatic resume is disabled' WHERE id=$1",
                    row["id"],
                )

    async def start(self, config):
        state = self.state
        pool = state.db.require()
        if not config.confirmed:
            raise HTTPException(409, "Explicit training confirmation is required")
        settings, _ = runtime_settings(state.settings)
        support = await capabilities(settings)
        if not support["enabled"]:
            raise HTTPException(409, "; ".join(support["reasons"]))
        if self.task and not self.task.done():
            raise HTTPException(409, "A training job is already active")
        # Conservatively admit 4B full precision LoRA only with measured >=24 GiB memory.
        if support["memory_bytes"] < MIN_TOTAL or psutil.virtual_memory().available < MIN_AVAILABLE:
            raise HTTPException(
                409,
                "This initial full-precision 4B LoRA worker requires 24 GiB total / 16 GiB available memory; smaller-memory training is unverified",
            )
        if (await state.ollama.json("/api/ps")).get("models"):
            raise HTTPException(
                409, "Unload Ollama models explicitly before training; inference models are never stopped automatically"
            )
        lease = state.gate.acquire()
        try:
            row = await pool.fetchrow(
                "SELECT * FROM mac_ai.dataset_versions WHERE dataset_id=$1 AND version=$2",
                config.dataset_id,
                config.dataset_version,
            )
            if not row:
                raise HTTPException(404, "Dataset version not found")
            splits = load_verified_splits(state.settings, config.dataset_id, row)
            identifier = str(uuid.uuid4())
            jobdir = state.settings.ai_data_dir / "jobs" / identifier
            jobdir.mkdir(parents=True, mode=0o700)
            # Snapshot bytes isolate a running job from later local dataset edits.
            data = jobdir / "data"
            data.mkdir(mode=0o700)
            for split, rows in splits.items():
                write_private(
                    data / f"{split}.jsonl", "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows)
                )
            model = str(settings.ai_training_model_dir.resolve())
            mlx = {
                **config.model_dump(exclude={"dataset_id", "dataset_version", "confirmed"}),
                "model": model,
                "data": str(data),
                "train": True,
                "mask_prompt": True,
                "fine_tune_type": "lora",
                "batch_size": 1,
                "grad_accumulation_steps": 4,
                "adapter_path": str(jobdir / "adapter"),
                "save_every": min(100, config.iters),
                "steps_per_report": 1,
                "trust_remote_code": False,
                "lora_parameters": {"rank": 8, "dropout": 0.0, "scale": 16.0},
            }
            write_private(jobdir / "mlx-config.json", json.dumps(mlx))
            spec = {
                "python": str(settings.ai_training_python.absolute()),
                "model": model,
                "data": str(data),
                "max_seq_length": config.max_seq_length,
                "mlx_config": str(jobdir / "mlx-config.json"),
            }
            write_private(jobdir / "spec.json", json.dumps(spec))
            try:
                await pool.execute(
                    "INSERT INTO mac_ai.training_jobs(id,dataset_id,dataset_version,model_id,status,config,owner_pid,owner_started) VALUES($1,$2,$3,$4,'queued',$5,$6,$7)",
                    identifier,
                    config.dataset_id,
                    config.dataset_version,
                    "Qwen/Qwen3.5-4B",
                    config.model_dump(),
                    os.getpid(),
                    psutil.Process().create_time(),
                )
            except asyncpg.UniqueViolationError as error:
                raise HTTPException(409, "Another training job owns the worker") from error
            self.job = identifier
            self.cancelling = False
            self.task = asyncio.create_task(self.run(identifier, jobdir, lease))
            return {"id": identifier, "status": "queued"}
        except BaseException:
            lease.release()
            raise

    async def run(self, identifier, folder, lease):
        pool = self.state.db.pool
        status = "failed"
        failure = None
        metrics = {}
        try:
            args = (
                [sys.executable, "--training-worker", str(folder / "spec.json")]
                if getattr(sys, "frozen", False)
                else [sys.executable, "-m", "app.training.worker", str(folder / "spec.json")]
            )
            environment = dict(os.environ)
            for key in list(environment):
                if any(word in key for word in ("API_KEY", "TOKEN", "PASSWORD", "DATABASE_URL")):
                    environment.pop(key, None)
            self.process = await asyncio.create_subprocess_exec(
                *args,
                cwd=Path(__file__).resolve().parents[2] if not getattr(sys, "frozen", False) else folder,
                env=environment,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
                start_new_session=True,
                limit=65536,
            )
            await pool.execute(
                "UPDATE mac_ai.training_jobs SET status='running',started_at=now() WHERE id=$1", identifier
            )
            if self.cancelling:
                self.process.send_signal(signal.SIGTERM)
            with (folder / "worker.log").open("xb") as log:
                (folder / "worker.log").chmod(0o600)
                size = 0
                while line := await self.process.stdout.readline():
                    size += len(line)
                    if size <= 8 * 1024 * 1024:
                        log.write(line)
                        log.flush()
                    text = line.decode(errors="replace")
                    match = re.search(r"Iter\s+(\d+):.*?(?:Train|Val) loss\s+([0-9.eE+-]+)", text)
                    if match:
                        metrics = {"iteration": int(match[1]), "loss": float(match[2]), "source": "mlx-lm stdout"}
                        await pool.execute(
                            "UPDATE mac_ai.training_jobs SET metrics=$2 WHERE id=$1", identifier, metrics
                        )
            code = await self.process.wait()
            status = (
                "interrupted"
                if self.stopping
                else "cancelled"
                if self.cancelling
                else "succeeded"
                if code == 0
                else "failed"
            )
            if status == "succeeded":
                adapter = folder / "adapter" / "adapters.safetensors"
                if not adapter.is_file():
                    status = "failed"
                    failure = "MLX exited without an adapter artifact"
                else:
                    await pool.execute(
                        "INSERT INTO mac_ai.trained_model_versions(id,job_id,base_model,artifact_path,metadata) VALUES($1,$2,$3,$4,$5)",
                        str(uuid.uuid4()),
                        identifier,
                        "Qwen/Qwen3.5-4B",
                        str(adapter),
                        {
                            "sha256": hashlib.sha256(adapter.read_bytes()).hexdigest(),
                            "evaluation": "not_run",
                            "export": "not_supported",
                            "active": False,
                        },
                    )
            if status == "failed" and not failure:
                failure = f"Worker exited with code {code}; inspect authenticated job logs"
        except Exception as error:
            failure = f"Worker failed: {type(error).__name__}"
        finally:
            if self.process and self.process.returncode is None:
                self.process.terminate()
                try:
                    await asyncio.wait_for(self.process.wait(), 12)
                except TimeoutError:
                    os.killpg(self.process.pid, signal.SIGKILL)
                    await self.process.wait()
            try:
                await pool.execute(
                    "UPDATE mac_ai.training_jobs SET status=$2,failure=$3,finished_at=now() WHERE id=$1",
                    identifier,
                    status,
                    failure,
                )
            finally:
                self.process = None
                lease.release()

    async def cancel(self, identifier):
        row = await self.state.db.require().fetchrow("SELECT * FROM mac_ai.training_jobs WHERE id=$1", identifier)
        if not row:
            raise HTTPException(404, "Training job not found")
        if row["status"] in TERMINAL:
            return public(row)
        if identifier != self.job:
            raise HTTPException(409, "Job belongs to another live server; cancel in that server")
        self.cancelling = True
        await self.state.db.pool.execute("UPDATE mac_ai.training_jobs SET status='cancelling' WHERE id=$1", identifier)
        if self.process and self.process.returncode is None:
            self.process.terminate()
        return {"id": identifier, "status": "cancelling"}

    async def close(self):
        self.stopping = True
        self.cancelling = True
        if self.task and not self.task.done():
            if self.process and self.process.returncode is None:
                self.process.terminate()
            await self.task


def write_private(path, text):
    with path.open("x") as file:
        path.chmod(0o600)
        file.write(text)


def runtime_settings(settings):
    try:
        return environment(settings)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


@router.post("/api/training/settings")
async def configure(preferences: Preferences, request: Request):
    try:
        save(request.app.state.settings, preferences)
    except OSError as exc:
        raise HTTPException(500, "학습 설정 파일을 저장하지 못했습니다.") from exc
    return {"saved": True}


@router.get("/api/training/capabilities")
async def support(request: Request):
    settings, setup = runtime_settings(request.app.state.settings)
    return {**await capabilities(settings), "setup": setup}


@router.get("/api/training/jobs")
async def jobs(request: Request):
    return {
        "jobs": [
            public(row)
            for row in await request.app.state.db.require().fetch(
                "SELECT * FROM mac_ai.training_jobs ORDER BY created_at DESC LIMIT 100"
            )
        ]
    }


@router.post("/api/training/jobs", status_code=202)
async def start(config: JobRequest, request: Request):
    return await request.app.state.training.start(config)


@router.get("/api/training/jobs/{identifier}")
async def job(identifier: str, request: Request):
    return public(
        await request.app.state.db.require().fetchrow("SELECT * FROM mac_ai.training_jobs WHERE id=$1", identifier)
    )


@router.post("/api/training/jobs/{identifier}/cancel")
async def cancel(identifier: str, request: Request):
    return await request.app.state.training.cancel(identifier)


@router.get("/api/training/jobs/{identifier}/logs")
async def logs(identifier: str, request: Request):
    await job(identifier, request)
    if not re.fullmatch(r"[0-9a-f-]{36}", identifier):
        raise HTTPException(400, "Invalid job identifier")
    path = request.app.state.settings.ai_data_dir / "jobs" / identifier / "worker.log"
    return {"text": path.read_bytes()[-65536:].decode(errors="replace") if path.is_file() else ""}


@router.get("/api/trained-models")
async def trained(request: Request):
    return {
        "models": [
            dict(row)
            for row in await request.app.state.db.require().fetch(
                "SELECT * FROM mac_ai.trained_model_versions ORDER BY created_at DESC LIMIT 100"
            )
        ]
    }


@router.post("/api/training/jobs/{identifier}/resume")
@router.post("/api/trained-models/{identifier}/export")
@router.post("/api/trained-models/{identifier}/evaluate")
async def unavailable(identifier: str):
    raise HTTPException(
        409,
        "This operation has not been verified and is disabled; no fabricated evaluation or exported model is returned",
    )


@router.get("/api/training/jobs/{identifier}/events")
async def events(identifier: str, request: Request):
    from fastapi.encoders import jsonable_encoder
    from fastapi.responses import StreamingResponse

    await job(identifier, request)

    async def stream():
        previous = None
        while not await request.is_disconnected():
            snapshot = await job(identifier, request)
            snapshot["log_tail"] = (await logs(identifier, request))["text"]
            raw = json.dumps(jsonable_encoder(snapshot), ensure_ascii=False)
            if raw != previous:
                yield "event: job\ndata: " + raw + "\n\n"
                previous = raw
            else:
                yield ": keepalive\n\n"
            if snapshot["status"] in TERMINAL:
                break
            await asyncio.sleep(1)

    return StreamingResponse(
        stream(), media_type="text/event-stream", headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"}
    )


@router.post("/api/training/jobs/{identifier}/evaluate")
@router.post("/api/training/jobs/{identifier}/export")
async def unavailable_job_operation(identifier: str):
    raise HTTPException(409, "Base/adapter evaluation and conversion have not been validated and are disabled")


class PreflightRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    max_seq_length: int = Field(default=1024, ge=128, le=4096)


@router.post("/api/datasets/{identifier}/versions/{version}/mlx-preflight")
async def check_dataset(identifier: str, version: int, config: PreflightRequest, request: Request):
    state = request.app.state
    settings, _ = runtime_settings(state.settings)
    interpreter = settings.ai_training_python
    model = settings.ai_training_model_dir
    if not interpreter or not interpreter.is_file() or not model or not model.is_dir():
        raise HTTPException(409, "Configure a local MLX Python environment and checkpoint tokenizer first")
    record = await state.db.require().fetchrow(
        "SELECT * FROM mac_ai.dataset_versions WHERE dataset_id=$1 AND version=$2", identifier, version
    )
    if not record:
        raise HTTPException(404, "Dataset version not found")
    splits = await asyncio.to_thread(load_verified_splits, state.settings, identifier, record)
    with TemporaryDirectory(prefix="mac-ai-mlx-preflight-") as folder:
        for split, rows in splits.items():
            write_private(
                Path(folder) / f"{split}.jsonl", "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows)
            )
        try:
            process = await asyncio.create_subprocess_exec(
                *preflight_command(interpreter.absolute(), model.resolve(), folder, config.max_seq_length),
                env=offline_environment(),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
        except OSError as error:
            raise HTTPException(409, "Could not start the configured MLX Python environment") from error
        try:
            output, errors = await asyncio.wait_for(process.communicate(), 60)
        except (TimeoutError, asyncio.CancelledError) as error:
            if process.returncode is None:
                process.kill()
                await process.wait()
            if isinstance(error, TimeoutError):
                raise HTTPException(504, "MLX tokenizer preflight exceeded 60 seconds") from error
            raise
        if process.returncode:
            lines = errors.decode(errors="replace").splitlines()
            detail = lines[-1] if lines else ""
            if re.fullmatch(r"(train|valid|test)(?::\d+ .{1,130}| is empty)", detail):
                raise HTTPException(422, detail)
            raise HTTPException(409, "MLX dataset loader or local tokenizer could not be initialized")
        try:
            report = PreflightReport.model_validate_json(output.splitlines()[-1])
        except (ValueError, IndexError) as error:
            raise HTTPException(502, "MLX preflight returned an invalid report") from error
    return {
        "dataset_id": identifier,
        "version": version,
        "digest": record["digest"],
        "max_seq_length": config.max_seq_length,
        "mask_prompt": True,
        "splits": report.model_dump(),
    }
