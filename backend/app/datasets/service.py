import hashlib
import json
import random
import re
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi import APIRouter, Depends, HTTPException, Request

from app.core.security import require_auth
from app.services.blocking import run_blocking

router = APIRouter(dependencies=[Depends(require_auth)])
SECRET = re.compile(
    r"-----BEGIN .*PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{12,}|AKIA[A-Z0-9]{16})|(?:password|api[_-]?key|secret|token)\s*[:=]\s*[\"']?\S{6,}",
    re.I,
)
PII = re.compile(r"\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b|\b\d{6}-[1-4]\d{6}\b|\b01[016789][- ]?\d{3,4}[- ]?\d{4}\b")


def validate(rows):
    if not isinstance(rows, list) or not rows or len(rows) > 10000:
        raise ValueError("Dataset must have 1..10000 rows")
    clean = []
    hashes = set()
    for index, row in enumerate(rows):
        if (
            not isinstance(row, dict)
            or set(row) != {"messages"}
            or not isinstance(row["messages"], list)
            or not 2 <= len(row["messages"]) <= 128
        ):
            raise ValueError(f"Invalid messages at row {index + 1}")
        messages = row["messages"]
        expected = "user"
        for i, message in enumerate(messages):
            if (
                not isinstance(message, dict)
                or set(message) != {"role", "content"}
                or not isinstance(message["content"], str)
                or not message["content"].strip()
            ):
                raise ValueError(f"Invalid message at row {index + 1}")
            role = message["role"]
            if i == 0 and role == "system":
                continue
            if role != expected:
                raise ValueError(f"Roles must alternate user/assistant at row {index + 1}")
            expected = "assistant" if role == "user" else "user"
        if messages[-1]["role"] != "assistant":
            raise ValueError(f"Row {index + 1} must end with assistant")
        raw = json.dumps(row, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        if len(raw.encode()) > 65536:
            raise ValueError(f"Row {index + 1} exceeds byte limit; token length is checked again before training")
        if SECRET.search(raw) or PII.search(raw):
            raise ValueError(f"Potential private or secret data at row {index + 1}; review and redact locally")
        digest = hashlib.sha256(raw.encode()).hexdigest()
        if digest in hashes:
            raise ValueError(f"Duplicate row {index + 1}")
        hashes.add(digest)
        clean.append(row)
    return clean, hashes


def prepare(data):
    if "rows" in data:
        rows, _ = validate(data["rows"])
        if len(rows) < 3:
            raise ValueError("At least three unique rows are needed for isolated train/valid/test splits")
        rows = list(rows)
        random.Random(int(data.get("seed", 0))).shuffle(rows)
        count = max(1, len(rows) // 10)
        splits = {"train": rows[2 * count :], "valid": rows[:count], "test": rows[count : 2 * count]}
    else:
        splits = data.get("splits", {})
        if not isinstance(splits, dict) or set(splits) != {"train", "valid", "test"}:
            raise ValueError("Supply rows or train/valid/test splits")
    seen = set()
    clean = {}
    for key in ("train", "valid", "test"):
        values, hashes = validate(splits[key])
        if seen & hashes:
            raise ValueError("Evaluation leakage: identical rows appear in different splits")
        seen |= hashes
        clean[key] = values
    return clean


def dataset_root(settings, identifier, version):
    if not re.fullmatch(r"[0-9a-f-]{36}", identifier) or type(version) is not int or version < 1:
        raise HTTPException(400, "Invalid dataset identifier/version")
    return settings.ai_data_dir / "datasets" / identifier / str(version)


def write_version_files(folder, splits):
    folder.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    manifest = {}
    with TemporaryDirectory(prefix="pending-", dir=folder.parent) as temporary:
        staged = Path(temporary) / "version"
        staged.mkdir(mode=0o700)
        for split, rows in splits.items():
            raw = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows).encode()
            name = f"{split}.jsonl"
            digest = hashlib.sha256(raw).hexdigest()
            if folder.exists():
                if hashlib.sha256((folder / name).read_bytes()).hexdigest() != digest:
                    raise ValueError("Stored dataset version conflicts with the retry")
            else:
                path = staged / name
                with path.open("xb") as file:
                    path.chmod(0o600)
                    file.write(raw)
            manifest[split] = {"rows": len(rows), "sha256": digest}
        if not folder.exists():
            staged.rename(folder)
    return manifest


async def register(request, data, identifier=None):
    return await register_dataset(request.app.state, data, identifier)


async def register_dataset(state, data, identifier=None, *, source=None):
    pool = state.db.require()
    try:
        splits = prepare(data)
    except (ValueError, TypeError) as error:
        raise HTTPException(422, str(error)) from error
    canonical = json.dumps(splits, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    digest = hashlib.sha256(canonical.encode()).hexdigest()
    name = data.get("name", "대화 데이터셋")
    if not isinstance(name, str) or not name.strip() or len(name) > 200:
        raise HTTPException(400, "Invalid dataset name")
    identifier = identifier or str(uuid.uuid4())
    async with pool.acquire() as connection:
        async with connection.transaction():
            await connection.execute(
                "INSERT INTO mac_ai.datasets(id,name) VALUES($1,$2) ON CONFLICT DO NOTHING", identifier, name
            )
            await connection.fetchval("SELECT id FROM mac_ai.datasets WHERE id=$1 FOR UPDATE", identifier)
            old = await connection.fetchval(
                "SELECT version FROM mac_ai.dataset_versions WHERE dataset_id=$1 AND digest=$2", identifier, digest
            )
            if old:
                return {"id": identifier, "version": old, "digest": digest, "duplicate_version": True}
            version = await connection.fetchval(
                "SELECT coalesce(max(version),0)+1 FROM mac_ai.dataset_versions WHERE dataset_id=$1", identifier
            )
            folder = dataset_root(state.settings, identifier, version)
            manifest = await run_blocking(write_version_files, folder, splits)
            validation = {
                "valid": True,
                "privacy_scan": "heuristic; manual review still required",
                "leakage_checked": True,
                "token_length_checked": False,
            }
            await connection.execute(
                "INSERT INTO mac_ai.dataset_versions(dataset_id,version,digest,manifest,validation,source) VALUES($1,$2,$3,$4,$5,$6)",
                identifier,
                version,
                digest,
                manifest,
                validation,
                source,
            )
    return {"id": identifier, "version": version, "digest": digest, "manifest": manifest, "validation": validation}


@router.get("/api/datasets")
async def listing(request: Request):
    rows = await request.app.state.db.require().fetch(
        """SELECT d.id,d.name,d.created_at,v.version,v.source FROM mac_ai.datasets d
        LEFT JOIN LATERAL (SELECT version,source FROM mac_ai.dataset_versions
        WHERE dataset_id=d.id ORDER BY version DESC LIMIT 1) v ON true ORDER BY d.created_at DESC"""
    )
    return {"datasets": [dict(row) for row in rows]}


@router.post("/api/datasets", status_code=201)
async def create(request: Request):
    return await register(request, await request.json())


@router.post("/api/datasets/{identifier}/versions", status_code=201)
async def update(identifier: str, request: Request):
    if not await request.app.state.db.require().fetchval(
        "SELECT EXISTS(SELECT 1 FROM mac_ai.datasets WHERE id=$1)", identifier
    ):
        raise HTTPException(404, "Dataset not found")
    return await register(request, await request.json(), identifier)


@router.post("/api/datasets/{identifier}/validate")
async def inspect(identifier: str, request: Request):
    state = request.app.state
    version = await state.db.require().fetchrow(
        "SELECT * FROM mac_ai.dataset_versions WHERE dataset_id=$1 ORDER BY version DESC LIMIT 1", identifier
    )
    if not version:
        raise HTTPException(404, "Dataset not found")
    load_verified_splits(state.settings, identifier, version)
    return {
        "id": identifier,
        "version": version["version"],
        "valid": True,
        "manifest": version["manifest"],
        "token_length_checked": False,
    }


def load_verified_splits(settings, identifier, version):
    folder = dataset_root(settings, identifier, version["version"])
    splits = {}
    try:
        for split, item in version["manifest"].items():
            raw = (folder / f"{split}.jsonl").read_bytes()
            if hashlib.sha256(raw).hexdigest() != item["sha256"]:
                raise ValueError("Dataset file digest mismatch")
            splits[split] = [json.loads(line) for line in raw.decode().splitlines() if line.strip()]
        return prepare({"splits": splits})
    except (ValueError, OSError) as error:
        raise HTTPException(422, str(error)) from error
