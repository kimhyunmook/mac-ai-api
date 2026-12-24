"""Resolve server-owned training locations without accepting executable paths over HTTP."""

import os
import re
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Literal

from pydantic import BaseModel, ConfigDict, StrictBool


class Preferences(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: StrictBool | None = None
    python: Literal["auto", "env", "local", "venv"] = "auto"
    checkpoint: Literal["auto", "env", "local", "hub"] = "auto"


def save(settings, preferences):
    root = settings.ai_data_dir
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=root, delete=False) as stream:
        stream.write(preferences.model_dump_json().encode())
    temp = Path(stream.name)
    try:
        temp.replace(root / "training-settings.json")
    finally:
        temp.unlink(missing_ok=True)


def cached_model():
    home = Path(os.environ.get("HF_HOME", "~/.cache/huggingface")).expanduser()
    hub = Path(os.environ.get("HF_HUB_CACHE", home / "hub")).expanduser()
    repo = hub / "models--Qwen--Qwen3.5-4B"
    try:
        revision = (repo / "refs/main").read_text().strip()
        if re.fullmatch("[0-9a-f]{40}", revision):
            return repo / "snapshots" / revision
    except (OSError, ValueError):
        pass
    return None


def environment(settings):
    root = settings.ai_data_dir
    try:
        prefs = Preferences.model_validate_json((root / "training-settings.json").read_bytes())
    except FileNotFoundError:
        prefs = Preferences()
    except (OSError, ValueError):
        raise ValueError("학습 설정 파일을 읽을 수 없습니다. training-settings.json을 확인하세요.") from None

    local = root / "mlx"
    python = {
        "env": settings.ai_training_python,
        "local": local / "bin/python",
        "venv": Path.home() / ".venvs/mlx-lm/bin/python",
    }
    models = {"env": settings.ai_training_model_dir, "local": root / "models/Qwen3.5-4B", "hub": cached_model()}

    def installed(path):
        return (
            path.is_file()
            and os.access(path, os.X_OK)
            and any(path.parents[1].glob("lib/python*/site-packages/mlx_lm/__init__.py"))
        )

    def complete(path):
        return all(
            (path / name).is_file() for name in ("config.json", "tokenizer.json", "tokenizer_config.json")
        ) and any(file.is_file() for file in path.glob("*.safetensors"))

    def select(choice, paths, check):
        # Keep explicit server overrides even if broken so diagnostics can explain them.
        if choice != "auto":
            return choice
        if paths["env"]:
            return "env"
        return next((key for key, path in paths.items() if path and check(path)), None)

    py = select(prefs.python, python, installed)
    model = select(prefs.checkpoint, models, complete)
    effective = settings.model_copy(
        update={
            "ai_training_enabled": settings.ai_training_enabled if prefs.enabled is None else prefs.enabled,
            "ai_training_python": python.get(py),
            "ai_training_model_dir": models.get(model),
        }
    )
    return effective, {
        "preferences": prefs.model_dump(),
        "python_source": py,
        "checkpoint_source": model,
        "python_paths": python,
        "checkpoint_paths": models,
        "server_enabled": settings.ai_training_enabled,
    }
