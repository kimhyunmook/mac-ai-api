import asyncio
import json
import platform

import psutil


async def capabilities(settings):
    reasons = [
        "Actual MLX LoRA training, checkpoint license and export compatibility are not yet validated; training remains disabled"
    ]
    try:
        memory = psutil.virtual_memory().total
    except Exception:
        memory = None
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        reasons.append("MLX training requires Apple Silicon macOS")
    if not settings.ai_training_enabled:
        reasons.append("Training is opt-in: AI_TRAINING_ENABLED is disabled")
    model = settings.ai_training_model_dir
    interpreter = settings.ai_training_python
    module = None
    version = None
    if not interpreter or not interpreter.is_file():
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
            probe = json.loads(stdout)
            version = probe["version"]
            module = probe["qwen3_5"]
            if not module:
                reasons.append("Installed mlx-lm has not verified qwen3_5 support")
        except Exception:
            reasons.append("MLX-LM environment could not be verified")
    if not model or not model.is_dir():
        reasons.append("No local training checkpoint configured; Ollama GGUF is not an MLX training checkpoint")
    else:
        try:
            config = json.loads((model / "config.json").read_text())
            tokenizer = json.loads((model / "tokenizer_config.json").read_text())
            if config.get("model_type") not in ("qwen3_5", "qwen3_5_text"):
                reasons.append("Only the explicitly checked Qwen3.5 architecture is admitted by this initial worker")
            if not (tokenizer.get("chat_template") or (model / "chat_template.jinja").is_file()):
                reasons.append("Training chat template is missing")
            if not (model / "tokenizer.json").is_file() or not list(model.glob("*.safetensors")):
                reasons.append("Tokenizer or safetensors checkpoint is missing")
            if config.get("quantization") or config.get("quantization_config"):
                reasons.append("Quantized LoRA compatibility has not been verified; disabled")
        except (OSError, ValueError):
            reasons.append("Checkpoint metadata is invalid")
    if memory is not None and memory < 24 * 1024**3:
        reasons.append(
            "Full-precision 4B LoRA requires at least 24 GiB in this conservative initial worker; quantized LoRA is unverified"
        )
    if memory is None:
        reasons.append("Unified memory could not be measured")
    return {
        "enabled": not reasons,
        "reasons": reasons,
        "platform": platform.machine(),
        "memory_bytes": memory,
        "mlx_lm_version": version,
        "base_checkpoint": "Qwen/Qwen3.5-4B",
        "inference_model_unchanged": True,
        "formats": ["messages JSONL"],
        "training_modes": ["sft_lora"],
        "resume_supported": False,
        "export_supported": False,
        "evaluation_supported": False,
    }
