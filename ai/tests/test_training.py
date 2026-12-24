import json
import subprocess
import sys
import time
from pathlib import Path


def test_worker_runs_token_preflight_then_lora_offline_and_scrubs_secrets(tmp_path):
    fake = tmp_path / "fake-python"
    record = tmp_path / "calls.jsonl"
    fake.write_text(f"""#!{sys.executable}
import json,os,sys
from pathlib import Path
with Path({str(record)!r}).open('a') as file:
 file.write(json.dumps({{'args':sys.argv[1:],'offline':os.getenv('HF_HUB_OFFLINE'),'secret':os.getenv('TEST_API_KEY')}})+'\\n')
""")
    fake.chmod(0o700)
    spec = tmp_path / "spec.json"
    spec.write_text(
        json.dumps(
            {
                "python": str(fake),
                "model": str(tmp_path),
                "data": str(tmp_path),
                "max_seq_length": 128,
                "mlx_config": str(tmp_path / "mlx.json"),
            }
        )
    )
    import os

    result = subprocess.run(
        [sys.executable, "-m", "app.training.worker", str(spec)],
        cwd=Path(__file__).resolve().parents[1],
        env={**os.environ, "TEST_API_KEY": "must-not-reach-worker"},
        capture_output=True,
        timeout=10,
    )
    assert result.returncode == 0, result.stderr
    calls = [json.loads(line) for line in record.read_text().splitlines()]
    assert len(calls) == 2
    assert calls[0]["args"][0] == "-c"
    assert calls[1]["args"][:2] == ["-m", "mlx_lm.lora"]
    assert all(call["offline"] == "1" and call["secret"] is None for call in calls)


def test_worker_cancel_during_token_preflight_reaps_child(tmp_path):
    fake = tmp_path / "sleep-python"
    pidfile = tmp_path / "pid"
    fake.write_text(f"""#!{sys.executable}
import os,time,signal
from pathlib import Path
Path({str(pidfile)!r}).write_text(str(os.getpid()))
signal.signal(signal.SIGINT,lambda *_:exit(130))
while True:time.sleep(.1)
""")
    fake.chmod(0o700)
    spec = tmp_path / "spec.json"
    spec.write_text(
        json.dumps(
            {
                "python": str(fake),
                "model": str(tmp_path),
                "data": str(tmp_path),
                "max_seq_length": 128,
                "mlx_config": "",
            }
        )
    )
    process = subprocess.Popen(
        [sys.executable, "-m", "app.training.worker", str(spec)],
        cwd=Path(__file__).resolve().parents[1],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        for _ in range(100):
            if pidfile.exists():
                break
            time.sleep(0.02)
        assert pidfile.exists()
        process.terminate()
        assert process.wait(timeout=15) == 130
        import psutil

        assert not psutil.pid_exists(int(pidfile.read_text()))
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()


def test_mlx_preflight_uses_masked_loader_and_rejects_oversized_rows(tmp_path, monkeypatch):
    import types

    from app.training.preflight import PREFLIGHT_SCRIPT

    def tokenizer(*args, **kwargs):
        assert kwargs == {"local_files_only": True, "trust_remote_code": False}
        return object()

    class Dataset:
        def __init__(self, rows, tokenizer, *, mask_prompt):
            assert mask_prompt

        def process(self, row):
            return list(range(row["tokens"])), 2

    datasets = types.ModuleType("mlx_lm.tuner.datasets")
    datasets.ChatDataset = Dataset
    transformers = types.ModuleType("transformers")
    transformers.AutoTokenizer = types.SimpleNamespace(from_pretrained=tokenizer)
    monkeypatch.setitem(sys.modules, "mlx_lm.tuner.datasets", datasets)
    monkeypatch.setitem(sys.modules, "transformers", transformers)
    monkeypatch.setattr(sys, "argv", ["preflight", str(tmp_path), str(tmp_path), "128"])
    for split in ("train", "valid", "test"):
        (tmp_path / f"{split}.jsonl").write_text('{"tokens": 4}\n')
    namespace = {}
    exec(PREFLIGHT_SCRIPT, namespace)
    assert namespace["report"]["train"] == {"rows": 1, "max_tokens": 4, "min_assistant_tokens": 2}

    import pytest

    (tmp_path / "valid.jsonl").write_text('{"tokens": 129}\n')
    with pytest.raises(SystemExit, match="valid:1 exceeds max sequence length"):
        exec(PREFLIGHT_SCRIPT, {})
