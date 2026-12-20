"""Main idle- and game-aware polling daemon for DishSense."""

from __future__ import annotations

import argparse
import logging
import logging.handlers
import platform
import socket
import tempfile
import time
import uuid
from pathlib import Path
from typing import Any

from .config import WorkerConfig
from .idle_guard import ReadinessDecision, evaluate_worker_readiness
from .nutrition_grounding import (
    GroundedFoodCandidate,
    NutritionCache,
    lookup_barcode_openfoodfacts,
    search_usda_foods,
)
from .ollama_pipeline import MealAnalysisResponse, OllamaDishAnalyzer, sum_nutrients
from .time_utils import utc_now_iso
from .transcriber import transcribe_audio_file

logger = logging.getLogger("dishsense_worker")


def build_entry_update_payload(
    analysis: MealAnalysisResponse,
    *,
    restaurant_hint: str | None = None,
    has_prior_clarifications: bool = False,
) -> dict[str, Any]:
    """Translate structured Ollama output into a strict-UTC Firestore entry update dict."""
    items_payload = [
        {
            "id": str(uuid.uuid4()),
            "name": item.name,
            "restaurant": item.restaurant or restaurant_hint,
            "portionDescription": item.portion_description,
            "source": item.source,
            **({"sourceRef": item.source_ref} if item.source_ref else {}),
            "confidence": round(item.confidence, 2),
            "nutrients": item.nutrients.model_dump(),
        }
        for item in analysis.items
    ]
    totals = sum_nutrients(analysis.items).model_dump()

    ask_clarification = (
        analysis.needs_clarification
        and bool(analysis.clarifications)
        and not has_prior_clarifications
    )
    status = "needs_clarification" if ask_clarification else "completed"

    update: dict[str, Any] = {
        "status": status,
        "forceProcess": False,
        "processedAtUtc": utc_now_iso(),
        "items": items_payload,
        "totals": totals,
    }
    if analysis.notes:
        update["notes"] = analysis.notes
    if analysis.extracted_water_ml and analysis.extracted_water_ml > 0:
        update["extractedWaterMl"] = round(analysis.extracted_water_ml, 1)
    if ask_clarification:
        update["clarifications"] = [
            {
                "id": str(uuid.uuid4()),
                "question": q.question,
                "options": q.options,
            }
            for q in analysis.clarifications
        ]
    elif not has_prior_clarifications:
        update["clarifications"] = []
    return update


def process_single_entry(
    entry_data: dict[str, Any],
    *,
    config: WorkerConfig,
    analyzer: OllamaDishAnalyzer,
    cache: NutritionCache,
    download_blob_fn: Any = None,
    delete_blob_fn: Any = None,
) -> tuple[dict[str, Any], str | None]:
    """Process one queued entry dict; returns (firestore_update_dict, optional_transcript)."""
    raw_input = entry_data.get("rawInput") or {}
    description = str(raw_input.get("text") or "")
    restaurant = raw_input.get("restaurant")
    audio_path_remote = raw_input.get("audioPath")
    audio_transcript = raw_input.get("audioTranscript")
    photo_paths_remote = raw_input.get("photoPaths") or []
    barcodes = raw_input.get("barcodes") or []
    clarifications = entry_data.get("clarifications") or []
    answered_clarifications = [
        c for c in clarifications if isinstance(c, dict) and c.get("answer")
    ]

    with tempfile.TemporaryDirectory(prefix="dishsense_") as tmpdir:
        tmp = Path(tmpdir)

        # 1. Local faster-whisper transcription if raw voice memo attached
        if audio_path_remote and not audio_transcript and download_blob_fn is not None:
            local_audio = tmp / Path(str(audio_path_remote)).name
            download_blob_fn(str(audio_path_remote), local_audio)
            audio_transcript = transcribe_audio_file(local_audio, model_size=config.whisper_model)
            if config.delete_audio_after_transcribe and delete_blob_fn is not None:
                delete_blob_fn(str(audio_path_remote))

        # 2. Download optional meal photos
        local_photos: list[Path] = []
        if download_blob_fn is not None:
            for remote in photo_paths_remote:
                local_img = tmp / Path(str(remote)).name
                download_blob_fn(str(remote), local_img)
                local_photos.append(local_img)

        # 3. Nutrition grounding (Open Food Facts barcodes + USDA search)
        grounded: list[GroundedFoodCandidate] = []
        for bc in barcodes:
            code = bc.get("code") if isinstance(bc, dict) else str(bc)
            if code:
                hit = lookup_barcode_openfoodfacts(str(code), cache=cache)
                if hit is not None:
                    grounded.append(hit)

        combined_query = " ".join(p for p in [restaurant or "", description] if p).strip()
        if combined_query and config.usda_api_key:
            grounded.extend(
                search_usda_foods(combined_query, config.usda_api_key, cache=cache)
            )

        # 4. Ollama vision + whole-dish structured analysis
        analysis = analyzer.analyze_meal(
            description=description,
            restaurant=str(restaurant) if restaurant else None,
            audio_transcript=str(audio_transcript) if audio_transcript else None,
            image_paths=local_photos or None,
            clarification_answers=answered_clarifications or None,
            grounded_candidates=grounded or None,
        )

    update = build_entry_update_payload(
        analysis,
        restaurant_hint=str(restaurant) if restaurant else None,
        has_prior_clarifications=bool(answered_clarifications),
    )
    if audio_transcript:
        update["rawInput.audioTranscript"] = str(audio_transcript)
    return update, (str(audio_transcript) if audio_transcript else None)


def _get_user_account_access(db: Any, uid: str) -> tuple[bool, bool]:
    """Return (is_approved, is_admin) for a user's accountDirectory entry."""
    snap = db.collection("accountDirectory").document(uid).get()
    if not snap.exists:
        return True, False
    data = snap.to_dict() or {}
    is_approved = str(data.get("accountStatus", "")) == "approved"
    is_admin = is_approved and str(data.get("role", "")) == "admin"
    return is_approved, is_admin


def _is_user_account_approved(db: Any, uid: str) -> bool:
    """Skip processing if the accountDirectory entry exists and is not 'approved'."""
    is_approved, _ = _get_user_account_access(db, uid)
    return is_approved


def _sync_extracted_water_log(
    db: Any,
    uid: str,
    entry_id: str,
    logged_at_utc: str,
    water_ml: float | int | None,
    *,
    field_filter_cls: Any = None,
) -> None:
    """Idempotently upsert or remove the AI-extracted waterLog for an entry."""
    water_col = db.collection("users").document(uid).collection("waterLogs")
    det_id = f"ai_{entry_id}"

    if field_filter_cls is not None:
        existing_q = water_col.where(
            filter=field_filter_cls("entryId", "==", entry_id)
        )
    else:
        existing_q = water_col.where("entryId", "==", entry_id)

    for existing_doc in list(existing_q.stream()):
        doc_data = existing_doc.to_dict() or {}
        if str(doc_data.get("source", "")) == "ai_extracted" and existing_doc.id != det_id:
            existing_doc.reference.delete()

    det_ref = water_col.document(det_id)
    if isinstance(water_ml, int | float) and water_ml > 0:
        det_ref.set(
            {
                "loggedAtUtc": logged_at_utc,
                "amountMl": round(float(water_ml), 1),
                "source": "ai_extracted",
                "entryId": entry_id,
                "note": "Extracted from meal description",
            }
        )
    else:
        det_ref.delete()


def _write_heartbeat(db: Any, uid: str, config: WorkerConfig, decision: ReadinessDecision) -> None:
    db.collection("users").document(uid).collection("system").document("worker").set(
        {
            "hostname": socket.gethostname(),
            "platform": platform.system().lower(),
            "model": config.ollama_model,
            "state": decision.state,
            "reason": decision.reason,
            "idleSeconds": round(decision.idle_seconds, 1),
            "lastHeartbeatAtUtc": utc_now_iso(),
        },
        merge=True,
    )


def run_batch(
    config: WorkerConfig,
    *,
    force: bool = False,
    dry_run: bool = False,
) -> int:
    """Process currently queued entries while yielding cleanly if user/game wakes up."""
    decision = evaluate_worker_readiness(config, force_requested=force)
    logger.info(
        "Readiness: state=%s can_run=%s (%s)",
        decision.state,
        decision.can_run,
        decision.reason,
    )

    if dry_run:
        return 0

    cred_path = Path(config.firebase_credentials_path)
    if not cred_path.is_file():
        logger.warning(
            "Firebase credentials not found at %s; configure worker/.env to connect.",
            cred_path,
        )
        return 0

    import firebase_admin
    from firebase_admin import credentials, firestore, storage

    if not firebase_admin._apps:
        opts = (
            {"storageBucket": config.firebase_storage_bucket}
            if config.firebase_storage_bucket
            else None
        )
        firebase_admin.initialize_app(credentials.Certificate(str(cred_path)), options=opts)

    db = firestore.client()
    bucket = storage.bucket() if config.firebase_storage_bucket else None
    cache = NutritionCache(Path(config.cache_db_path))
    analyzer = OllamaDishAnalyzer(base_url=config.ollama_base_url, model=config.ollama_model)

    queued_docs = list(
        db.collection_group("entries")
        .where(filter=firestore.FieldFilter("status", "==", "queued"))
        .order_by("forceProcess", direction=firestore.Query.DESCENDING)
        .order_by("createdAtUtc")
        .limit(20)
        .stream()
    )

    processed = 0
    seen_uids: set[str] = set()
    account_access_cache: dict[str, tuple[bool, bool]] = {}
    try:
        for snap in queued_docs:
            data = snap.to_dict() or {}
            parent_user = snap.reference.parent.parent
            if parent_user is None:
                continue
            uid = str(parent_user.id)
            if uid not in account_access_cache:
                account_access_cache[uid] = _get_user_account_access(db, uid)
            is_approved, is_admin = account_access_cache[uid]
            if not is_approved:
                logger.info("Skipping queued entry %s for non-approved account %s", snap.id, uid)
                continue
            seen_uids.add(uid)

            raw_entry_force = bool(data.get("forceProcess"))
            if raw_entry_force and not is_admin:
                logger.info(
                    "Ignoring forceProcess on entry %s for non-admin account %s; "
                    "waiting for PC idle",
                    snap.id,
                    uid,
                )
            entry_force = force or (raw_entry_force and is_admin)
            current_decision = evaluate_worker_readiness(config, force_requested=entry_force)
            _write_heartbeat(db, uid, config, current_decision)

            if not current_decision.can_run:
                if current_decision.state == "paused_game_active":
                    logger.info("Yielding mid-batch: %s", current_decision.reason)
                    break
                logger.info(
                    "Deferring non-forced entry %s for %s: %s",
                    snap.id,
                    uid,
                    current_decision.reason,
                )
                continue

            snap.reference.update({"status": "processing"})
            try:
                dl_fn = (
                    (lambda remote, local: bucket.blob(remote).download_to_filename(str(local)))
                    if bucket is not None
                    else None
                )
                del_fn = (
                    (lambda remote: bucket.blob(remote).delete()) if bucket is not None else None
                )
                update, _ = process_single_entry(
                    data,
                    config=config,
                    analyzer=analyzer,
                    cache=cache,
                    download_blob_fn=dl_fn,
                    delete_blob_fn=del_fn,
                )
                firestore_update: dict[str, Any] = {
                    **update,
                    "errorMessage": firestore.DELETE_FIELD,
                }
                if "extractedWaterMl" not in update:
                    firestore_update["extractedWaterMl"] = firestore.DELETE_FIELD
                if "notes" not in update:
                    firestore_update["notes"] = firestore.DELETE_FIELD
                snap.reference.update(firestore_update)

                _sync_extracted_water_log(
                    db,
                    uid,
                    snap.id,
                    str(data.get("loggedAtUtc") or utc_now_iso()),
                    update.get("extractedWaterMl"),
                    field_filter_cls=firestore.FieldFilter,
                )
                processed += 1
            except Exception as exc:
                logger.exception("Failed processing entry %s: %s", snap.id, exc)
                snap.reference.update(
                    {
                        "status": "failed",
                        "forceProcess": False,
                        "errorMessage": str(exc)[:500],
                        "processedAtUtc": utc_now_iso(),
                    }
                )
    finally:
        # Guarantee zero idle VRAM after every batch or interruption
        analyzer.evict_vram()
        for uid in seen_uids:
            post_decision = evaluate_worker_readiness(config, force_requested=False)
            _write_heartbeat(db, uid, config, post_decision)

    return processed


def main() -> None:
    parser = argparse.ArgumentParser(description="DishSense idle-aware local AI worker")
    parser.add_argument("--once", action="store_true", help="Run a single poll cycle and exit")
    parser.add_argument(
        "--force",
        action="store_true",
        help="Bypass the 10-minute input idle wait (still respects active game/GPU guard)",
    )
    parser.add_argument(
        "--ignore-game-guard",
        action="store_true",
        help="Explicit local override to ignore game/GPU guards",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Check readiness without connecting to Firestore or running Ollama",
    )
    args = parser.parse_args()

    base_cfg = WorkerConfig.from_env()
    config = WorkerConfig(
        **{**base_cfg.__dict__, "ignore_game_guard": bool(args.ignore_game_guard)}
    )

    log_dir = Path(config.cache_db_path).parent
    log_dir.mkdir(parents=True, exist_ok=True)
    log_file = log_dir / "worker.log"
    formatter = logging.Formatter("%(asctime)sZ %(levelname)s %(name)s: %(message)s")
    formatter.converter = time.gmtime
    file_handler = logging.handlers.RotatingFileHandler(
        log_file, maxBytes=1_000_000, backupCount=2, encoding="utf-8"
    )
    file_handler.setFormatter(formatter)
    stream_handler = logging.StreamHandler()
    stream_handler.setFormatter(formatter)

    root_logger = logging.getLogger()
    root_logger.setLevel(logging.INFO)
    root_logger.handlers = [file_handler, stream_handler]
    # Prevent HTTP client INFO logs from printing external query URLs or tokens
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)

    if args.once or args.dry_run:
        run_batch(config, force=args.force, dry_run=args.dry_run)
        return

    logger.info(
        "DishSense worker started (model=%s, idle=%ss, poll=%ss)",
        config.ollama_model,
        config.idle_threshold_seconds,
        config.poll_interval_seconds,
    )
    while True:
        try:
            run_batch(config, force=args.force)
        except Exception as exc:
            logger.exception("Unhandled loop error: %s", exc)
        time.sleep(config.poll_interval_seconds)


if __name__ == "__main__":
    main()
