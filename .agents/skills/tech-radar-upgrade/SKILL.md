---
name: tech-radar-upgrade
description: >-
  Use this skill when the user asks about DishSense's current tech stack, newer
  AI/Ollama multimodal models, speech-to-text upgrades, runtime bumps (Python,
  Node, Expo, Firebase), post-quantum cryptography updates, or how to evaluate
  and upgrade DishSense technologies in the future.
---

# Tech Radar & Upgrade Advisor

Evaluate newer technologies and models methodically against DishSense's real hardware and \$0/month cloud constraints before proposing upgrades.

## Steps

1. **Read the Stack Manifest:** Open [stack-manifest.json](../../../docs/architecture/stack-manifest.json) to review every active component, rationale, tradeoff, constraint (`maxGpuVramMib`, `idleVramTargetMib`, `appleSiliconPortable`, `cloudMonthlyBudgetUsd`), and `upgradeSignals`.
2. **Audit Current Versions & Releases:**
   - Check latest stable versions for Python (`uv python list --only-downloads`), `uv`, Node.js LTS supported by Firebase Cloud Functions 2nd Gen, Expo SDK, Firebase SDKs, and PyPI wheels (`ctranslate2`, `grpcio`, `Pillow`, `pydantic-core`, `psutil`) for the target Python minor version.
   - Search current open-weight multimodal LLMs available in Ollama (`<=12 GB` VRAM recommended for 16 GB desktop GPUs and M3 unified memory) and newer local ASR engines (e.g., `faster-whisper` / `whisper.cpp` / Apple MLX).
   - Check NIST post-quantum guidance for symmetric hashes and capability tokens (`SHA3-256` / 256-bit CSPRNG).
3. **Benchmark Candidate Local Models Reproducibly:**
   Verify no game is running first, then run:
   ```powershell
   cd worker
   uv run python scripts/benchmark_models.py --models gemma3:12b <candidate-model>
   ```
   Compare:
   - Whole-dish anti-splitting accuracy (must keep `"orange chicken"` unified).
   - Clarifying-question precision on ambiguous prompts.
   - Strict JSON schema validity rate.
   - Latency and peak VRAM, plus verifying `/api/ps` reports `0` loaded models afterward.
4. **Produce a Concrete Recommendation:** Present a compact table comparing *Current*, *Candidate*, *Expected Gain*, *Migration Effort/Risk*, and *Hardware/Cost Impact*. Only apply upgrades after user approval, and update `docs/architecture/stack-manifest.json` (`lastReviewedUtc` and changed entries) alongside the PR.
