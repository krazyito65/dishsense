"""Read-only benchmark matrix comparing Gemini models & thinking levels (and optional Ollama).

Usage:
    cd worker
    uv run python scripts/benchmark_gemini_matrix.py \
        --source golden \
        --matrix gemini-helium:minimal gemini-helium:low gemini-4-neon:low \
        --max-usd 5.00

    uv run python scripts/benchmark_gemini_matrix.py \
        --source firestore --uid <YOUR_UID> --photo-cache ./cache/bench_photos \
        --matrix gemini-helium:minimal gemini-helium:low gemini-helium:medium \
                 gemini-4-neon:low gemini-4-neon:medium \
        --max-usd 5.00 --out-json bench_results.json --out-md bench_results.md
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from dishsense_worker.config import WorkerConfig
from dishsense_worker.daemon import process_single_entry
from dishsense_worker.gemini_pipeline import GeminiDishAnalyzer, normalize_gemini_thinking_level
from dishsense_worker.nutrition_grounding import NutritionCache
from dishsense_worker.ollama_pipeline import (
    OllamaDishAnalyzer,
    detect_suspicious_dish_split,
    sum_nutrients,
)

DEFAULT_MATRIX: tuple[str, ...] = (
    "gemini-helium:minimal",
    "gemini-helium:low",
    "gemini-helium:medium",
    "gemini-4-neon:low",
    "gemini-4-neon:medium",
)


@dataclass(frozen=True)
class BenchSpec:
    provider: str  # "gemini" | "ollama"
    model: str
    thinking_level: str


def _parse_spec(raw: str) -> BenchSpec:
    text = raw.strip()
    if text.startswith("ollama:"):
        return BenchSpec(provider="ollama", model=text[len("ollama:") :], thinking_level="none")
    if ":" in text:
        model, _, level = text.partition(":")
        norm_level = normalize_gemini_thinking_level(model, level)
        return BenchSpec(provider="gemini", model=model, thinking_level=norm_level)
    return BenchSpec(
        provider="gemini",
        model=text,
        thinking_level=normalize_gemini_thinking_level(text, "low"),
    )


def _pct_diff(actual: float, expected: float) -> float:
    if expected <= 0:
        return 0.0 if actual <= 5.0 else 100.0
    return abs(actual - expected) / expected * 100.0


def _score_vs_truth(
    totals: dict[str, Any],
    truth: dict[str, Any],
) -> tuple[str, dict[str, float]]:
    diffs: dict[str, float] = {}
    for key in ("calories", "protein_g", "carbs_g", "fat_g", "sodium_mg"):
        diffs[key] = round(_pct_diff(float(totals.get(key, 0.0)), float(truth.get(key, 0.0))), 1)
    cal_d = diffs["calories"]
    prot_d = diffs["protein_g"]
    na_d = diffs["sodium_mg"]
    if cal_d <= 15.0 and prot_d <= 20.0 and na_d <= 25.0:
        return "PASS", diffs
    if cal_d <= 30.0 and prot_d <= 35.0:
        return "WARN", diffs
    return "FAIL", diffs


def _p95(values: list[float]) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, math.ceil(0.95 * len(ordered)) - 1))
    return ordered[idx]


def _load_firestore_entries(
    cfg: WorkerConfig,
    *,
    uid: str,
    limit: int,
    photo_cache_dir: Path,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, Path]]:
    import firebase_admin
    from firebase_admin import credentials, firestore, storage

    cred_path = Path(cfg.firebase_credentials_path)
    if not cred_path.is_file():
        raise FileNotFoundError(f"Firebase credentials not found at {cred_path}")
    if not firebase_admin._apps:
        opts = (
            {"storageBucket": cfg.firebase_storage_bucket}
            if cfg.firebase_storage_bucket
            else None
        )
        firebase_admin.initialize_app(credentials.Certificate(str(cred_path)), options=opts)

    db = firestore.client()
    bucket = storage.bucket() if cfg.firebase_storage_bucket else None

    cf_docs = list(db.collection("users").document(uid).collection("customFoods").stream())
    custom_foods = [{"id": d.id, **(d.to_dict() or {})} for d in cf_docs]

    q = (
        db.collection("users")
        .document(uid)
        .collection("entries")
        .where(filter=firestore.FieldFilter("status", "==", "completed"))
        .order_by("loggedAtUtc", direction=firestore.Query.DESCENDING)
    )
    if limit > 0:
        q = q.limit(limit)
    docs = list(q.stream())

    entries: list[dict[str, Any]] = []
    photo_map: dict[str, Path] = {}
    photo_cache_dir.mkdir(parents=True, exist_ok=True)

    for snap in docs:
        data = snap.to_dict() or {}
        data["id"] = snap.id
        entries.append(data)
        raw_input = data.get("rawInput") or {}
        for remote in raw_input.get("photoPaths") or []:
            remote_str = str(remote)
            safe_name = remote_str.replace("/", "__").replace("\\", "__")
            local_path = photo_cache_dir / safe_name
            if not local_path.is_file() and bucket is not None:
                bucket.blob(remote_str).download_to_filename(str(local_path))
            if local_path.is_file():
                photo_map[remote_str] = local_path

    return entries, custom_foods, photo_map


def _render_markdown(rows: list[dict[str, Any]], total_usd: float, source: str) -> str:
    lines = [
        f"# DishSense Benchmark Matrix (`source={source}`)",
        "",
        f"Total spend: **${total_usd:.4f}**",
        "",
        "| Spec | Status | Mean Diff (cal / prot / carb / fat / na) | Latency (avg / p95) | "
        "Avg Tokens (in / out / think) | Run Cost | Est. 120 Meals/mo |",
        "| :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
    ]
    for r in rows:
        md = r.get("meanDiffs") or {}
        diff_str = (
            f"{md.get('calories', 0):.1f}% / {md.get('protein_g', 0):.1f}% / "
            f"{md.get('carbs_g', 0):.1f}% / {md.get('fat_g', 0):.1f}% / "
            f"{md.get('sodium_mg', 0):.1f}%"
            if md
            else "n/a"
        )
        status_str = (
            f"{r['pass']}P / {r['warn']}W / {r['fail']}F ({r['count']} runs)"
            if r["source"] == "firestore"
            else f"{r['pass']}/{r['count']} PASS"
        )
        lines.append(
            f"| `{r['spec']}` | {status_str} | {diff_str} | "
            f"{r['avgMs']:.0f} ms / {r['p95Ms']:.0f} ms | "
            f"{r['avgPromptTokens']:.0f} / {r['avgOutputTokens']:.0f} / "
            f"{r['avgThoughtTokens']:.0f} | "
            f"${r['costUsd']:.4f} | ${r['projectedMonthlyUsd']:.2f} |"
        )
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Read-only Gemini/Ollama benchmark matrix with hard USD spend cap"
    )
    parser.add_argument("--source", choices=("golden", "firestore"), default="golden")
    parser.add_argument("--uid", default="", help="Firestore UID when --source=firestore")
    parser.add_argument("--limit", type=int, default=0, help="Limit entries/cases (0 = all)")
    parser.add_argument("--matrix", nargs="+", default=list(DEFAULT_MATRIX))
    parser.add_argument("--max-usd", type=float, default=5.0, help="Hard USD spend cap")
    parser.add_argument("--photo-cache", default="./cache/bench_photos")
    parser.add_argument("--enable-google-search", action="store_true")
    parser.add_argument("--out-json", default="")
    parser.add_argument("--out-md", default="")
    args = parser.parse_args()

    cfg = WorkerConfig.from_env()
    specs = [_parse_spec(s) for s in args.matrix]
    if any(s.provider == "gemini" for s in specs) and not cfg.gemini_api_key:
        print(
            "GEMINI_API_KEY is not set in environment or worker/.env. Aborting.",
            file=sys.stderr,
        )
        return 2

    cache = NutritionCache(Path(cfg.cache_db_path))
    custom_foods: list[dict[str, Any]] = []
    photo_map: dict[str, Path] = {}
    cases: list[dict[str, Any]] = []

    if args.source == "golden":
        golden_path = Path(__file__).resolve().parent.parent / "tests" / "golden_meals.json"
        cases = json.loads(golden_path.read_text(encoding="utf-8"))
        if args.limit > 0:
            cases = cases[: args.limit]
    else:
        if not args.uid.strip():
            print("--uid is required when --source=firestore", file=sys.stderr)
            return 2
        cases, custom_foods, photo_map = _load_firestore_entries(
            cfg,
            uid=args.uid.strip(),
            limit=args.limit,
            photo_cache_dir=Path(args.photo_cache),
        )

    print(
        f"Running read-only benchmark: {len(specs)} spec(s) × {len(cases)} case(s) "
        f"(cap=${args.max_usd:.2f})"
    )

    total_spent = 0.0
    stopped_by_cap = False
    summary_rows: list[dict[str, Any]] = []
    detailed_runs: dict[str, list[dict[str, Any]]] = {}

    for spec in specs:
        label = (
            f"ollama:{spec.model}"
            if spec.provider == "ollama"
            else f"{spec.model}:{spec.thinking_level}"
        )
        print(f"\n=== {label} ===")
        analyzer: OllamaDishAnalyzer | GeminiDishAnalyzer
        if spec.provider == "gemini":
            assert cfg.gemini_api_key is not None
            analyzer = GeminiDishAnalyzer(
                api_key=cfg.gemini_api_key,
                model=spec.model,
                thinking_level=spec.thinking_level,
                enable_google_search=args.enable_google_search,
            )
        else:
            analyzer = OllamaDishAnalyzer(
                base_url=cfg.ollama_base_url,
                model=spec.model,
                vision_model=cfg.ollama_vision_model,
            )

        latencies: list[float] = []
        prompt_toks: list[int] = []
        out_toks: list[int] = []
        thought_toks: list[int] = []
        diff_accum: dict[str, list[float]] = {
            k: [] for k in ("calories", "protein_g", "carbs_g", "fat_g", "sodium_mg")
        }
        pass_cnt = warn_cnt = fail_cnt = 0
        spec_cost = 0.0
        runs_for_spec: list[dict[str, Any]] = []

        try:
            for case in cases:
                if total_spent >= args.max_usd:
                    print(
                        f"  STOPPING: reached hard spend cap (${total_spent:.4f} >= "
                        f"${args.max_usd:.2f})"
                    )
                    stopped_by_cap = True
                    break

                start = time.perf_counter()
                cost_this_case = 0.0
                if args.source == "golden":
                    result = analyzer.analyze_meal(
                        description=str(case["description"]),
                        restaurant=case.get("restaurant"),
                    )
                    elapsed_ms = (time.perf_counter() - start) * 1000.0
                    splits = detect_suspicious_dish_split(str(case["description"]), result)
                    totals = sum_nutrients(result.items).model_dump()
                    names_joined = " | ".join(i.name.lower() for i in result.items)
                    token_ok = all(
                        tok.lower() in names_joined
                        for tok in case.get("expect_whole_dish_tokens", [])
                    )
                    sodium_ok = float(totals["sodium_mg"]) >= float(case.get("min_sodium_mg", 0))
                    verdict = "PASS" if (not splits and token_ok and sodium_ok) else "FAIL"
                    diffs: dict[str, float] = {}
                    case_id = str(case["id"])
                    if isinstance(analyzer, GeminiDishAnalyzer):
                        cost_this_case = analyzer.last_cost_usd
                        u = analyzer.last_usage
                        if u is not None:
                            prompt_toks.append(u.prompt_tokens)
                            out_toks.append(u.output_tokens)
                            thought_toks.append(u.thought_tokens)
                else:

                    def _copy_photo(remote: str, dest: Path) -> None:
                        src = photo_map.get(remote)
                        if src is not None and src.is_file():
                            dest.write_bytes(src.read_bytes())

                    audit: dict[str, Any] = {}
                    update, _ = process_single_entry(
                        case,
                        config=cfg,
                        analyzer=analyzer,
                        cache=cache,
                        custom_foods=custom_foods,
                        audit_out=audit,
                        download_blob_fn=_copy_photo,
                        delete_blob_fn=lambda _r: None,
                    )
                    elapsed_ms = (time.perf_counter() - start) * 1000.0
                    totals = update["totals"]
                    truth = case.get("totals") or {}
                    verdict, diffs = _score_vs_truth(totals, truth)
                    for k, v in diffs.items():
                        diff_accum[k].append(v)
                    case_id = str(case.get("id", "?"))
                    if isinstance(analyzer, GeminiDishAnalyzer):
                        cost_this_case = float(audit.get("estimatedCostUsd") or 0.0)
                        usage = audit.get("usage") or {}
                        prompt_toks.append(int(usage.get("promptTokens") or 0))
                        out_toks.append(int(usage.get("outputTokens") or 0))
                        thought_toks.append(int(usage.get("thoughtTokens") or 0))

                latencies.append(elapsed_ms)
                spec_cost = round(spec_cost + cost_this_case, 6)
                total_spent = round(total_spent + cost_this_case, 6)
                if verdict == "PASS":
                    pass_cnt += 1
                elif verdict == "WARN":
                    warn_cnt += 1
                else:
                    fail_cnt += 1

                print(
                    f"  [{verdict}] {case_id} ({elapsed_ms:.0f} ms, ${cost_this_case:.4f}) "
                    f"cal={round(float(totals['calories']))} "
                    f"prot={totals['protein_g']}g na={round(float(totals['sodium_mg']))}mg"
                )
                runs_for_spec.append(
                    {
                        "id": case_id,
                        "verdict": verdict,
                        "elapsedMs": round(elapsed_ms, 1),
                        "costUsd": cost_this_case,
                        "totals": totals,
                        "diffs": diffs,
                    }
                )
        finally:
            analyzer.evict_vram()

        count = len(runs_for_spec)
        mean_diffs = (
            {k: round(sum(vs) / len(vs), 1) for k, vs in diff_accum.items() if vs}
            if args.source == "firestore"
            else {}
        )
        avg_cost = spec_cost / max(1, count)
        summary_rows.append(
            {
                "spec": label,
                "source": args.source,
                "count": count,
                "pass": pass_cnt,
                "warn": warn_cnt,
                "fail": fail_cnt,
                "meanDiffs": mean_diffs,
                "avgMs": round(sum(latencies) / max(1, len(latencies)), 1),
                "p95Ms": round(_p95(latencies), 1),
                "avgPromptTokens": round(sum(prompt_toks) / max(1, len(prompt_toks)), 1),
                "avgOutputTokens": round(sum(out_toks) / max(1, len(out_toks)), 1),
                "avgThoughtTokens": round(sum(thought_toks) / max(1, len(thought_toks)), 1),
                "costUsd": round(spec_cost, 6),
                "projectedMonthlyUsd": round(avg_cost * 120.0, 2),
            }
        )
        detailed_runs[label] = runs_for_spec
        if stopped_by_cap:
            break

    md = _render_markdown(summary_rows, total_spent, args.source)
    print("\n" + md)

    if args.out_json:
        Path(args.out_json).write_text(
            json.dumps(
                {
                    "source": args.source,
                    "totalSpentUsd": total_spent,
                    "stoppedByCap": stopped_by_cap,
                    "summary": summary_rows,
                    "runs": detailed_runs,
                },
                indent=2,
            ),
            encoding="utf-8",
        )
    if args.out_md:
        Path(args.out_md).write_text(md, encoding="utf-8")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
