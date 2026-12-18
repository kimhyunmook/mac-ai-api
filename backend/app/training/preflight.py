"""Run the installed MLX-LM dataset processor with a local tokenizer, without weights."""

import os

from pydantic import BaseModel, Field

PREFLIGHT_SCRIPT = """
import json
import sys
from pathlib import Path
from mlx_lm.tuner.datasets import ChatDataset
from transformers import AutoTokenizer

tokenizer = AutoTokenizer.from_pretrained(sys.argv[1], local_files_only=True, trust_remote_code=False)
dataset = ChatDataset([], tokenizer, mask_prompt=True)
limit = int(sys.argv[3])
report = {}
for split in ("train", "valid", "test"):
    rows = largest = smallest_target = 0
    with (Path(sys.argv[2]) / (split + ".jsonl")).open(encoding="utf-8") as stream:
        for line in stream:
            rows += 1
            tokens, offset = dataset.process(json.loads(line))
            if len(tokens) > limit:
                sys.exit(f"{split}:{rows} exceeds max sequence length ({len(tokens)} > {limit})")
            if not 0 < offset < len(tokens):
                sys.exit(f"{split}:{rows} has no assistant tokens left after prompt masking")
            largest = max(largest, len(tokens))
            remaining = len(tokens) - offset
            smallest_target = min(smallest_target, remaining) if rows > 1 else remaining
    if rows == 0:
        sys.exit(f"{split} is empty")
    report[split] = {"rows": rows, "max_tokens": largest, "min_assistant_tokens": smallest_target}
print(json.dumps(report))
"""


class SplitReport(BaseModel):
    rows: int = Field(gt=0)
    max_tokens: int = Field(gt=0)
    min_assistant_tokens: int = Field(gt=0)


class PreflightReport(BaseModel):
    train: SplitReport
    valid: SplitReport
    test: SplitReport


def preflight_command(python, model, folder, limit):
    return [str(python), "-c", PREFLIGHT_SCRIPT, str(model), str(folder), str(limit)]


def offline_environment():
    return {
        **{
            name: value
            for name, value in os.environ.items()
            if not any(secret in name.upper() for secret in ("API_KEY", "TOKEN", "PASSWORD", "DATABASE_URL"))
        },
        "HF_HUB_OFFLINE": "1",
        "TRANSFORMERS_OFFLINE": "1",
        "TOKENIZERS_PARALLELISM": "false",
    }
