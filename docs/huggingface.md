# Hugging Face dataset imports

The training page at `/training/hugging-face` searches the Hub, shows dataset metadata and files, and uses the Dataset Viewer for split listing and an eight-row preview. Imports fetch the dataset metadata and files again at the selected immutable 40-character Hub revision. File selection is limited to JSON, JSONL, CSV, and Parquet files. A dataset can be downloaded as raw files, or transformed into the existing training dataset format and selected from the training page.

## Setup and storage

Set `HUGGINGFACE_API_KEY` in the backend environment to use gated or private datasets the account may access. Public datasets can be browsed without it. The value is read as a server secret and is never returned by the API. Do not put it in the GUI environment. Review and accept the dataset's usage terms on Hugging Face before importing gated data; the dialog's confirmation records the user's acknowledgement, while the Hub remains responsible for enforcing actual access.

Downloaded source files are temporary unless “keep source files” is selected or raw-only download is requested. Kept source files live under `AI_DATA_DIR/hf-imports/<job id>`; normalized dataset versions use the existing `AI_DATA_DIR/datasets/<dataset id>/<version>` store. Files are mode 0600 and directories mode 0700. Hub revision, license, original file names, byte counts, SHA-256 digests and category are stored in `dataset_versions.source`; import jobs are stored in `mac_ai.hf_import_jobs`. The [Prisma baseline](../server/prisma/migrations/0_legacy/migration.sql#L253) includes SQLx migration 0010. The server default download cap is 512 MiB per job; configure `HF_DOWNLOAD_MAX_BYTES` to raise it, up to 20 GiB.

## Conversion and boundaries

The import dialog supports function calling, agent trajectory, instruction tuning, code generation, code reasoning, Korean instruction and custom data labels, plus explicit column mapping, filters and a maximum of 10,000 rows. Conversion streams JSONL/CSV/Parquet records, accepts bounded JSON, normalizes usable turns to the existing `messages` JSONL shape, checks malformed and duplicate conversations, and deterministically creates train/valid/test splits. Tool-call structures are retained as JSON text in assistant content; this is not a native model-specific tool-call template. Existing local tokenizer preflight is still the authority for the configured training checkpoint. `native_tool_template_verified` is explicitly recorded as false.

The Viewer preview reflects its current server-side dataset view, which may be ahead of the pinned revision used by an import. The import uses the chosen Hub files at the pinned revision; the current UI does not map a Viewer config/split to a corresponding subset of repository files. Preview/split controls are for inspection, not import scoping. The import checks Hub metadata and reported file sizes, and enforces a streaming byte cap. It does not claim that a dataset license is compatible with a chosen model, and it does not execute remote dataset code. Treat imported text as untrusted and review it before training.

Jobs expose byte progress, cancellation, retry from the same revision, and restart recovery. Only one import can run at a time. Cancellation is cooperative while downloading/converting; final dataset registration is atomic and is allowed to finish once finalization begins. The existing project currently disables MLX training execution pending its separate runtime/checkpoint compatibility gates; this feature prepares selectable datasets and does not start training or download model weights.

## References

- [Hugging Face Hub Python API](https://huggingface.co/docs/huggingface_hub/package_reference/hf_api)
- [Dataset Viewer rows API](https://huggingface.co/docs/dataset-viewer/rows)
- [Hugging Face Datasets](https://github.com/huggingface/datasets)
- [MLX-LM LoRA documentation](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/LORA.md)
