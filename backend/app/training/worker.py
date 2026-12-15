"""Offline-only MLX subprocess supervisor. No checkpoint download or remote code."""

import json
import os
import signal
import subprocess
import sys
import threading
from pathlib import Path


def main(spec_file):
    spec = json.loads(Path(spec_file).read_text())
    parent = os.getppid()
    model = Path(spec["model"])
    interpreter = spec["python"]
    # Check actual tokenizer lengths without loading model weights or fetching remote resources.
    check = """import json,sys
from transformers import AutoTokenizer
tokenizer=AutoTokenizer.from_pretrained(sys.argv[1],local_files_only=True,trust_remote_code=False)
for path in __import__('pathlib').Path(sys.argv[2]).glob('*.jsonl'):
 for line in path.open():
  if len(tokenizer.apply_chat_template(json.loads(line)['messages'],tokenize=True))>int(sys.argv[3]):
   raise ValueError('A dataset row exceeds max sequence length; refusing silent truncation')
"""
    environment = dict(os.environ, HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", TOKENIZERS_PARALLELISM="false")
    for name in list(environment):
        if any(secret in name for secret in ("API_KEY", "TOKEN", "PASSWORD", "DATABASE_URL")):
            environment.pop(name, None)
    stopping = threading.Event()
    child = None
    guard = threading.Lock()

    def cancel(*_):
        stopping.set()
        with guard:
            if child is not None and child.poll() is None:
                child.send_signal(signal.SIGINT)

    signal.signal(signal.SIGTERM, cancel)
    signal.signal(signal.SIGINT, cancel)

    def monitor():
        while not stopping.wait(0.5):
            if os.getppid() != parent or parent == 1:
                cancel()
                return

    threading.Thread(target=monitor, daemon=True).start()
    commands = [
        [interpreter, "-c", check, str(model), spec["data"], str(spec["max_seq_length"])],
        [interpreter, "-m", "mlx_lm.lora", "--config", spec["mlx_config"]],
    ]
    for command in commands:
        with guard:
            if stopping.is_set():
                return 130
            child = subprocess.Popen(command, env=environment)
        while child.poll() is None:
            if stopping.wait(0.2):
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()
                break
        if stopping.is_set():
            return 130
        if child.returncode:
            return child.returncode
    stopping.set()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1]))
