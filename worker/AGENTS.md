# Local Worker Rules (`worker/`)
- Target Python `>=3.15` managed exclusively via `uv` (`uv sync --dev`, `uv run ...`). Never install into global Python.
- Talk to Ollama via HTTP (`OLLAMA_BASE_URL`, default `http://127.0.0.1:11434`). Do not assume `ollama` is in Windows `PATH` (it may run natively or inside WSL).
- Supports hybrid mode via optional `OLLAMA_VISION_MODEL` (e.g., `qwen3.5:9b` with `think: false` for photo/OCR pre-pass + `gemma3:12b` for structured JSON synthesis). Always send `"keep_alive": 0` sequentially and in `evict_vram()` inside a `finally:` block so 0 MiB VRAM remains allocated after a batch or exception.
- Grounding priority: user **My Foods** (`customFoods`) → dual-source barcodes → offline USDA FTS5 SQLite DB (`USDA_LOCAL_DB_PATH`, built via `scripts/build_usda_db.py`) → dual-source branded search. Write 90-day TTL `auditLogs` events for processed/failed runs.
- Active games (`GAME_PROCESS_BLOCKLIST`) and heavy GPU load block execution even when `forceProcess == true` (except explicit CLI `--ignore-game-guard` for one-off manual runs).
- Emit all timestamps with `dishsense_worker.time_utils.utc_now_iso()`.
- Keep `worker/scripts/benchmark_models.py` and `worker/tests/golden_meals.json` compatible with any Ollama multimodal model passed via `--models`.
