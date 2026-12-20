# Local Worker Rules (`worker/`)
- Target Python `>=3.15` managed exclusively via `uv` (`uv sync --dev`, `uv run ...`). Never install into global Python.
- Talk to Ollama via HTTP (`OLLAMA_BASE_URL`, default `http://127.0.0.1:11434`). Do not assume `ollama` is in Windows `PATH`.
- Always send `"keep_alive": 0` in `evict_vram()` inside a `finally:` block so 0 MiB VRAM remains allocated after a batch or exception.
- Active games (`GAME_PROCESS_BLOCKLIST`) and heavy GPU load block execution even when `forceProcess == true`.
- Emit all timestamps with `dishsense_worker.time_utils.utc_now_iso()`.
- Keep `worker/scripts/benchmark_models.py` and `worker/tests/golden_meals.json` compatible with any Ollama multimodal model passed via `--models`.
