"""Reproducible local Ollama model benchmark against DishSense golden meals.

Usage:
    cd worker
    uv run python scripts/benchmark_models.py --models gemma3:12b qwen3-vl:8b
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

from dishsense_worker.config import WorkerConfig
from dishsense_worker.idle_guard import detect_running_games, get_gpu_status
from dishsense_worker.ollama_pipeline import (
    OllamaDishAnalyzer,
    detect_suspicious_dish_split,
    sum_nutrients,
)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Benchmark Ollama models on DishSense golden meals"
    )
    parser.add_argument("--models", nargs="+", required=True, help="One or more Ollama model tags")
    parser.add_argument(
        "--limit", type=int, default=0, help="Limit number of golden cases (0 = all)"
    )
    parser.add_argument("--base-url", default="http://127.0.0.1:11434")
    parser.add_argument("--ignore-game-guard", action="store_true")
    args = parser.parse_args()

    cfg = WorkerConfig.from_env()
    if not args.ignore_game_guard:
        games = detect_running_games(cfg.game_process_blocklist)
        if games:
            print(f"Aborting benchmark: active game detected ({', '.join(games)})", file=sys.stderr)
            return 2
        gpu = get_gpu_status()
        if gpu and (
            gpu.utilization_percent >= cfg.max_gpu_util_percent
            or gpu.memory_free_mib < cfg.min_free_vram_mib
        ):
            print(
                f"Aborting benchmark: GPU busy or low free VRAM ({gpu})",
                file=sys.stderr,
            )
            return 2

    golden_path = Path(__file__).resolve().parent.parent / "tests" / "golden_meals.json"
    cases: list[dict[str, Any]] = json.loads(golden_path.read_text(encoding="utf-8"))
    if args.limit > 0:
        cases = cases[: args.limit]

    all_passed = True
    for model in args.models:
        analyzer = OllamaDishAnalyzer(base_url=args.base_url, model=model)
        print(f"\n=== Benchmarking model: {model} ===")
        passed = 0
        total_ms = 0.0
        try:
            for case in cases:
                start = time.perf_counter()
                result = analyzer.analyze_meal(
                    description=str(case["description"]),
                    restaurant=case.get("restaurant"),
                )
                elapsed_ms = (time.perf_counter() - start) * 1000.0
                total_ms += elapsed_ms

                splits = detect_suspicious_dish_split(str(case["description"]), result)
                totals = sum_nutrients(result.items)
                names_joined = " | ".join(i.name.lower() for i in result.items)
                token_ok = all(
                    tok.lower() in names_joined for tok in case.get("expect_whole_dish_tokens", [])
                )
                sodium_ok = totals.sodium_mg >= float(case.get("min_sodium_mg", 0))
                ok = not splits and token_ok and sodium_ok
                if ok:
                    passed += 1
                else:
                    all_passed = False

                status = "PASS" if ok else "FAIL"
                print(
                    f"  [{status}] {case['id']} ({elapsed_ms:.0f} ms) "
                    f"items={[i.name for i in result.items]} "
                    f"sodium={totals.sodium_mg}mg clarify={result.needs_clarification} "
                    f"water={result.extracted_water_ml}mL splits={splits}"
                )
        finally:
            analyzer.evict_vram()
            loaded = analyzer.list_loaded_models()
            print(f"  Post-eviction VRAM models loaded: {loaded}")
            if loaded:
                print("  WARNING: Ollama still reports loaded model(s) in VRAM!", file=sys.stderr)
                all_passed = False

        avg_ms = total_ms / max(1, len(cases))
        print(f"  Summary: {passed}/{len(cases)} passed | avg {avg_ms:.0f} ms")

    return 0 if all_passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
