import pytest
from pydantic import ValidationError

from app.core.config import Settings
from app.training.compatibility import capabilities
from app.training.environment import Preferences, environment, save


async def test_training_environment(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("HF_HUB_CACHE", str(tmp_path / "hub"))
    settings = Settings(
        ai_api_key="x" * 32,
        ai_data_dir=tmp_path,
        ai_training_enabled=False,
        ai_training_python=None,
        ai_training_model_dir=None,
    )
    py = tmp_path / "mlx/bin/python"
    py.parent.mkdir(parents=True)
    py.touch(mode=0o700)
    assert environment(settings)[0].ai_training_python is None
    package = tmp_path / "mlx/lib/python3.12/site-packages/mlx_lm"
    package.mkdir(parents=True)
    (package / "__init__.py").touch()
    model = tmp_path / "models/Qwen3.5-4B"
    model.mkdir(parents=True)
    for name in ("config.json", "tokenizer.json", "tokenizer_config.json", "model.safetensors"):
        (model / name).touch()
    auto, _ = environment(settings)
    assert auto.ai_training_python == py and auto.ai_training_model_dir == model
    assert not auto.ai_training_enabled
    settings.ai_training_python = tmp_path / "custom"
    assert environment(settings)[0].ai_training_python == settings.ai_training_python
    save(settings, Preferences(enabled=True, python="env", checkpoint="hub"))
    manual, _ = environment(settings)
    assert manual.ai_training_enabled and manual.ai_training_model_dir is None
    assert not (await capabilities(manual))["enabled"]
    with pytest.raises(ValidationError):
        Preferences(python="/tmp/untrusted")
    save(settings, Preferences())
    assert not environment(settings)[0].ai_training_enabled
