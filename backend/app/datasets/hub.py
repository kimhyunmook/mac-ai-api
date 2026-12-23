import asyncio
import json
import re
from itertools import islice
from pathlib import PurePosixPath
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException
from huggingface_hub import HfApi, hf_hub_url
from huggingface_hub.errors import HfHubHTTPError

REPO_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9._-]{0,95}/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$"
REVISION_PATTERN = r"^[0-9a-f]{40}$"
FORMATS = {".json", ".jsonl", ".csv", ".parquet"}
SORTS = {"popular": "likes", "downloads": "downloads", "latest": "created_at"}
HUB = "https://huggingface.co"
VIEWER = "https://datasets-server.huggingface.co"


def safe_file(value):
    if (
        not value
        or len(value) > 512
        or any(part in {"", ".", ".."} for part in value.split("/"))
        or any(ord(character) < 32 or character == "\\" for character in value)
        or PurePosixPath(value).suffix.lower() not in FORMATS
    ):
        raise ValueError("지원하는 JSON, JSONL, CSV, Parquet 파일 경로가 필요합니다.")
    return value


def validate_repo(value):
    if not re.fullmatch(REPO_PATTERN, value):
        raise HTTPException(422, "Hugging Face 데이터셋 ID는 owner/name 형식이어야 합니다.")
    return value


def access_error(status):
    if status in {401, 403}:
        raise HTTPException(
            status, "Hugging Face에서 접근을 거부했습니다. 서버 토큰 권한과 데이터셋 이용 조건 동의를 확인해 주세요."
        )
    if status == 404:
        raise HTTPException(404, "Hugging Face에서 데이터셋 또는 파일을 찾을 수 없습니다.")
    if status == 429:
        raise HTTPException(429, "Hugging Face 요청 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.")
    raise HTTPException(502, "Hugging Face 서버에서 요청을 처리하지 못했습니다.")


def licenses(info):
    tagged = [tag.removeprefix("license:") for tag in (info.tags or []) if tag.startswith("license:")]
    data = info.card_data
    declared = data.get("license") if data else None
    if isinstance(declared, str):
        tagged.append(declared)
    elif isinstance(declared, list):
        tagged.extend(value for value in declared if isinstance(value, str))
    found = list(dict.fromkeys(license.strip()[:128] for license in tagged if license.strip()))
    return ", ".join(found[:8]) or None


def summary(info):
    return {
        "id": info.id,
        "downloads": info.downloads,
        "likes": info.likes,
        "license": licenses(info),
        "private": bool(info.private),
        "gated": bool(info.gated),
        "updated_at": info.last_modified,
        "url": HUB + "/datasets/" + info.id,
    }


class Hub:
    def __init__(self, settings, transport=None):
        self.token = settings.huggingface_api_key.get_secret_value().strip() if settings.huggingface_api_key else ""
        self.api = HfApi(endpoint=HUB, token=self.token or False)
        self.http = httpx.AsyncClient(transport=transport, timeout=httpx.Timeout(25, connect=8), trust_env=False)

    def auth(self, url):
        # A signed CDN redirect authorizes the bytes without forwarding the Hub token.
        host = urlsplit(url).hostname
        return (
            {"Authorization": "Bearer " + self.token}
            if self.token
            and host
            in {
                "huggingface.co",
                "datasets-server.huggingface.co",
            }
            else {}
        )

    async def sdk(self, function, *args, **kwargs):
        try:
            return await asyncio.wait_for(asyncio.to_thread(function, *args, **kwargs), 24)
        except HfHubHTTPError as error:
            access_error(error.response.status_code if error.response is not None else 502)
        except (httpx.HTTPError, TimeoutError, ValueError):
            raise HTTPException(502, "Hugging Face SDK 요청에 실패했습니다.") from None

    async def search(self, text, sort, offset=0, limit=24):
        def fetch():
            end = offset + limit
            items = self.api.list_datasets(search=text or None, sort=SORTS[sort], limit=end)
            return [summary(info) for info in islice(items, offset, end)]

        return await self.sdk(fetch)

    async def info(self, repo, revision=None):
        validate_repo(repo)
        info = await self.sdk(self.api.dataset_info, repo, revision=revision, timeout=12)
        if not isinstance(info.sha, str) or not re.fullmatch(REVISION_PATTERN, info.sha):
            raise HTTPException(502, "데이터셋 원본 revision을 확인할 수 없습니다.")
        return info

    async def detail(self, repo):
        info = await self.info(repo)

        def fetch():
            files = []
            truncated = False
            for index, entry in enumerate(
                islice(
                    self.api.list_repo_tree(
                        repo,
                        repo_type="dataset",
                        revision=info.sha,
                        recursive=True,
                    ),
                    1501,
                )
            ):
                if index == 1500:
                    truncated = True
                    break
                if not hasattr(entry, "size"):
                    continue
                try:
                    path = safe_file(entry.path)
                except ValueError:
                    continue
                if len(files) >= 250:
                    truncated = True
                    break
                files.append({"path": path, "size": entry.size})
            return files, truncated

        files, truncated = await self.sdk(fetch)
        return {**summary(info), "revision": info.sha, "files": files, "files_truncated": truncated}

    async def selection(self, repo, revision, expected_files):
        info = await self.info(repo, revision)
        tree = await self.sdk(self.api.get_paths_info, repo, expected_files, repo_type="dataset", revision=info.sha)
        selected = {entry.path: entry.size for entry in tree if hasattr(entry, "size")}
        if set(expected_files) != set(selected):
            raise HTTPException(404, "선택한 원본 revision에 데이터 파일이 없습니다.")
        return info, [{"path": path, "size": selected[path]} for path in expected_files]

    async def viewer(self, operation, params):
        validate_repo(params["dataset"])
        url = VIEWER + "/" + operation
        try:
            async with self.http.stream("GET", url, params=params, headers=self.auth(url)) as response:
                if response.is_error:
                    access_error(response.status_code)
                payload = bytearray()
                async for chunk in response.aiter_bytes():
                    payload.extend(chunk)
                    if len(payload) > 2 * 1024**2:
                        raise HTTPException(413, "미리보기 응답이 너무 큽니다.")
                return json.loads(payload)
        except (httpx.HTTPError, ValueError):
            raise HTTPException(502, "Dataset Viewer 응답을 읽지 못했습니다.") from None

    async def chunks(self, repo, revision, filename):
        url = hf_hub_url(repo, safe_file(filename), repo_type="dataset", revision=revision, endpoint=HUB)
        for _ in range(6):
            parsed = urlsplit(url)
            host = parsed.hostname or ""
            if (
                parsed.scheme != "https"
                or parsed.username
                or parsed.password
                or parsed.port not in {None, 443}
                or not (host == "huggingface.co" or host.endswith(".huggingface.co") or host.endswith(".hf.co"))
            ):
                raise HTTPException(502, "지원하지 않는 Hugging Face 다운로드 경로입니다.")
            async with self.http.stream(
                "GET", url, headers={**self.auth(url), "Accept-Encoding": "identity"}
            ) as response:
                if response.is_redirect and response.next_request:
                    url = str(response.next_request.url)
                    continue
                if response.status_code != 200:
                    access_error(response.status_code)
                async for chunk in response.aiter_bytes(128 * 1024):
                    yield chunk
                return
        raise HTTPException(502, "Hugging Face 다운로드 경로가 너무 많이 변경되었습니다.")

    async def close(self):
        await self.http.aclose()
