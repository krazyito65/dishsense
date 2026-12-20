---
name: local-worker-ops
description: >-
  Use this skill when running, testing, debugging, benchmarking, tuning idle or
  gaming guards, registering background startup tasks, or migrating the DishSense
  Python local AI worker between Windows 11 and macOS Apple Silicon (Mac mini M3).
---

# Local Worker Operations (`worker/`)

## Routine Verification
```powershell
cd worker
uv sync --dev
uv run ruff check src tests scripts
uv run mypy src
uv run pytest
```

## Safe Dry-Run & Live Benchmark
Always verify no game is active and check Ollama HTTP reachability (`http://127.0.0.1:11434/api/version`) before live inference:
```powershell
cd worker
uv run python -m dishsense_worker.daemon --once --dry-run
uv run python scripts/benchmark_models.py --models gemma3:12b
```
After any live Ollama call, confirm `0 MiB` VRAM stays allocated:
```powershell
Invoke-RestMethod "http://127.0.0.1:11434/api/ps" | ConvertTo-Json
```

## Tuning Idle & Game Guards
Configure via `worker/.env`:
- `IDLE_THRESHOLD_SECONDS=600` (10 min default input idle)
- `GAME_PROCESS_BLOCKLIST=Wow.exe,WowClassic.exe,WowB.exe,ffxiv_dx11.exe`
- `MAX_GPU_UTIL_PERCENT=15`
- `MIN_FREE_VRAM_MIB=9500`
- `OLLAMA_MODEL=gemma3:12b` (swap to `qwen3-vl:8b` or future multimodal tags anytime)

## Background Scheduling & Mac mini M3 Migration
- **Windows:** `powershell -ExecutionPolicy Bypass -File worker/scripts/register-windows-task.ps1`
- **macOS (Apple Silicon M3):** Copy `worker/`, create `.env` (`GAME_PROCESS_BLOCKLIST` adjusted for macOS app names), install `uv` + Ollama, run `uv sync`, and load `worker/scripts/org.dishsense.worker.plist` into `~/Library/LaunchAgents/`. `idle_guard.py` automatically switches to `ioreg -c IOHIDSystem` (`HIDIdleTime`) on `darwin` and skips `nvidia-smi`.
