import asyncio
import json
import platform

import psutil

MIN_TOTAL = 24 * 1024**3
MIN_AVAILABLE = 16 * 1024**3


async def capabilities(settings):
    reasons = [
        "Actual MLX LoRA training, checkpoint license and export compatibility are not yet validated; training remains disabled"
    ]
    try:
        ram = psutil.virtual_memory()
        memory, available = ram.total, ram.available
    except Exception:
        memory = available = None
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        reasons.append("MLX training requires Apple Silicon macOS")
    if not settings.ai_training_enabled:
        reasons.append("Training is opt-in: AI_TRAINING_ENABLED is disabled")
    model = settings.ai_training_model_dir
    interpreter = settings.ai_training_python
    module = None
    version = None
    python_status = "unset" if not interpreter else "missing" if not interpreter.is_file() else "present"
    checkpoint_status = "unset" if not model else "missing" if not model.is_dir() else "present"
    missing_files = []
    if python_status != "present":
        reasons.append("A separate trusted MLX Python environment is not configured")
    else:
        script = "import importlib.util,importlib.metadata,json; print(json.dumps({'version':importlib.metadata.version('mlx-lm'),'qwen3_5':importlib.util.find_spec('mlx_lm.models.qwen3_5') is not None}))"
        try:
            process = await asyncio.create_subprocess_exec(
                str(interpreter), "-c", script, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL
            )
            try:
                stdout, _ = await asyncio.wait_for(process.communicate(), 10)
            except TimeoutError:
                process.kill()
                await process.wait()
                raise
            if process.returncode:
                raise ValueError
            probe = json.loads(stdout)
            version = probe["version"]
            module = probe["qwen3_5"]
            if not module:
                reasons.append("Installed mlx-lm has not verified qwen3_5 support")
        except Exception:
            python_status = "probe_failed"
            reasons.append("MLX-LM environment could not be verified")
    if checkpoint_status != "present":
        reasons.append("No local training checkpoint configured; Ollama GGUF is not an MLX training checkpoint")
    else:
        try:
            for name in ("config.json", "tokenizer_config.json", "tokenizer.json"):
                if not (model / name).is_file():
                    missing_files.append(name)
            if not any(path.is_file() for path in model.glob("*.safetensors")):
                missing_files.append("*.safetensors")
            config = json.loads((model / "config.json").read_text())
            tokenizer = json.loads((model / "tokenizer_config.json").read_text())
            if not isinstance(config, dict) or not isinstance(tokenizer, dict):
                raise ValueError
            if config.get("model_type") not in ("qwen3_5", "qwen3_5_text"):
                reasons.append("Only the explicitly checked Qwen3.5 architecture is admitted by this initial worker")
            if not (tokenizer.get("chat_template") or (model / "chat_template.jinja").is_file()):
                reasons.append("Training chat template is missing")
            if missing_files:
                reasons.append("Tokenizer or safetensors checkpoint is missing")
            if config.get("quantization") or config.get("quantization_config"):
                reasons.append("Quantized LoRA compatibility has not been verified; disabled")
        except (OSError, ValueError):
            reasons.append("Checkpoint metadata is invalid")
    if memory is not None and memory < MIN_TOTAL:
        reasons.append(
            "Full-precision 4B LoRA requires at least 24 GiB in this conservative initial worker; quantized LoRA is unverified"
        )
    if available is not None and available < MIN_AVAILABLE:
        reasons.append("Available memory below the 16 GiB training minimum")
    if memory is None:
        reasons.append("Unified memory could not be measured")
    return {
        "enabled": not reasons,
        "reasons": reasons,
        "platform": platform.machine(),
        "memory_bytes": memory,
        "diagnostics": {
            "python": python_status,
            "checkpoint": checkpoint_status,
            "missing_files": missing_files,
            "available_bytes": available,
            "min_total_bytes": MIN_TOTAL,
            "min_available_bytes": MIN_AVAILABLE,
            "training_enabled": settings.ai_training_enabled,
        },
        "mlx_lm_version": version,
        "base_checkpoint": "Qwen/Qwen3.5-4B",
        "inference_model_unchanged": True,
        "formats": ["messages JSONL"],
        "training_modes": ["sft_lora"],
        "resume_supported": False,
        "export_supported": False,
        "evaluation_supported": False,
    }
