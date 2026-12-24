"""Offline-only MLX subprocess supervisor. No checkpoint download or remote code."""

import json
import os
import signal
import subprocess
import sys
import threading
from pathlib import Path

from app.training.preflight import offline_environment, preflight_command


def main(spec_file):
    spec = json.loads(Path(spec_file).read_text())
    parent = os.getppid()
    model = Path(spec["model"])
    interpreter = spec["python"]
    environment = offline_environment()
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
        preflight_command(interpreter, model, spec["data"], spec["max_seq_length"]),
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
