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
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from .config import WorkerConfig
from .gemini_pipeline import GeminiDishAnalyzer
from .idle_guard import ReadinessDecision, evaluate_worker_readiness
from .nutrition_grounding import (
    GroundedFoodCandidate,
    NutritionCache,
    brand_matches_user_input,
    lookup_barcode_dual,
    match_custom_foods,
    search_branded_foods,
)
from .ollama_pipeline import (
    MealAnalysisResponse,
    OllamaDishAnalyzer,
    VisualInspectionResult,
    sum_nutrients,
)
from .receipt_parser import parse_meal_text
from .time_utils import utc_now_iso
from .transcriber import transcribe_audio_file
from .usda_local import search_local_usda
from .web_grounding import (
    WebMenuContext,
    format_web_menu_snippets,
    search_restaurant_web_context,
)

logger = logging.getLogger("dishsense_worker")
AUDIT_LOG_RETENTION_DAYS = 90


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
    analyzer: OllamaDishAnalyzer | GeminiDishAnalyzer,
    cache: NutritionCache,
    custom_foods: list[dict[str, Any]] | None = None,
    audit_out: dict[str, Any] | None = None,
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

        # 3. Receipt pre-parsing (strips PII/boilerplate) + optional 2-pass visual grounding
        raw_dishes = raw_input.get("dishes") or []
        explicit_dishes = [
            str(d).strip()
            for d in raw_dishes
            if isinstance(d, str) and str(d).strip()
        ]
        parsed_text = parse_meal_text(
            description,
            str(restaurant) if restaurant else None,
        )
        effective_restaurant = parsed_text.restaurant
        prompt_description = parsed_text.cleaned_text
        if len(explicit_dishes) >= 2:
            dish_queries = []
            seen_dq: set[str] = set()
            for dish in explicit_dishes:
                per_dish_parsed = parse_meal_text(dish, effective_restaurant)
                candidates_q = list(per_dish_parsed.dish_queries) or [dish]
                for dq in candidates_q:
                    clean_dq = dq.strip()
                    if clean_dq and clean_dq.lower() not in seen_dq:
                        seen_dq.add(clean_dq.lower())
                        dish_queries.append(clean_dq)
        else:
            dish_queries = list(parsed_text.dish_queries)
        if audio_transcript and str(audio_transcript).strip():
            transcript_parsed = parse_meal_text(str(audio_transcript))
            for tq in transcript_parsed.dish_queries:
                if tq.lower() not in {q.lower() for q in dish_queries}:
                    dish_queries.append(tq)

        visual: VisualInspectionResult | None = None
        visual_observations: str | None = None
        used_visual_prepass = False
        active_model = str(getattr(analyzer, "model", config.ollama_model))
        active_vision_model = str(
            getattr(analyzer, "vision_model", config.effective_vision_model)
        )
        single_pass_vision = bool(getattr(analyzer, "supports_single_pass_vision", False))
        if local_photos and not single_pass_vision:
            used_visual_prepass = True
            prepass_keep_alive: int | str = "30s" if active_vision_model == active_model else 0
            visual = analyzer.extract_visual_context(local_photos, keep_alive=prepass_keep_alive)
            if visual is not None:
                visual_observations = visual.visual_observations
                if not effective_restaurant and visual.detected_restaurant:
                    effective_restaurant = visual.detected_restaurant.strip() or None
                is_short_generic_note = (
                    len(prompt_description.strip().split()) <= 6 and len(dish_queries) <= 1
                )
                should_merge_visual = not parsed_text.is_receipt and (
                    not dish_queries
                    or is_short_generic_note
                    or bool(visual.detected_restaurant)
                    or "receipt" in visual.photo_types
                    or "nutrition_label" in visual.photo_types
                )
                if should_merge_visual:
                    visual_clean: list[str] = []
                    seen_v: set[str] = set()
                    for vq in visual.dish_queries:
                        clean_vq = vq.strip()
                        if clean_vq and clean_vq.lower() not in seen_v:
                            seen_v.add(clean_vq.lower())
                            visual_clean.append(clean_vq)
                    if visual_clean and visual.detected_restaurant and is_short_generic_note:
                        merged_q = list(visual_clean)
                        for q in dish_queries:
                            if q.lower() not in {m.lower() for m in merged_q}:
                                merged_q.append(q)
                        dish_queries = merged_q
                    else:
                        existing_q = {q.lower() for q in dish_queries}
                        for clean_vq in visual_clean:
                            if clean_vq.lower() not in existing_q:
                                existing_q.add(clean_vq.lower())
                                dish_queries.append(clean_vq)

        # 4. Nutrition grounding priority (deduplicated per dish; never sends receipt PII):
        #    (a) user saved custom foods -> (b) dual-source barcodes ->
        #    (c) offline USDA FTS5 per dish -> (d) dual-source branded search on clean queries
        grounded: list[GroundedFoodCandidate] = []
        seen_refs: set[tuple[str, str]] = set()

        def add_grounded(items: list[GroundedFoodCandidate], cap: int | None = None) -> None:
            added = 0
            for item in items:
                key = (item.source, item.source_ref)
                if key in seen_refs:
                    continue
                seen_refs.add(key)
                grounded.append(item)
                added += 1
                if cap is not None and added >= cap:
                    break

        scanned_barcodes_by_code: dict[str, float] = {}
        for bc in barcodes:
            if not bc:
                continue
            code = str(bc.get("code") if isinstance(bc, dict) else bc).strip()
            if not code:
                continue
            raw_serv = bc.get("servings", 1.0) if isinstance(bc, dict) else 1.0
            serv = (
                float(raw_serv)
                if isinstance(raw_serv, int | float) and raw_serv > 0
                else 1.0
            )
            scanned_barcodes_by_code[code] = scanned_barcodes_by_code.get(code, 0.0) + serv
        scanned_barcodes: list[dict[str, Any]] = [
            {"code": code, "servings": serv}
            for code, serv in scanned_barcodes_by_code.items()
        ]
        barcode_codes = [bc["code"] for bc in scanned_barcodes]

        if custom_foods:
            cf_hits: list[GroundedFoodCandidate] = []
            cf_queries = [prompt_description, *dish_queries] if prompt_description else dish_queries
            if not cf_queries:
                cf_queries = [""]
            for q in cf_queries:
                cf_hits.extend(
                    match_custom_foods(
                        q,
                        barcode_codes,
                        custom_foods,
                        restaurant=effective_restaurant,
                        limit=4,
                    )
                )
            add_grounded(cf_hits, cap=4)

        for code in barcode_codes:
            hit = lookup_barcode_dual(code, api_key=config.usda_api_key, cache=cache)
            if hit is not None:
                add_grounded([hit])

        local_hits_added = 0
        local_db_path = Path(config.usda_local_db_path)
        for q in dish_queries[:7]:
            if local_hits_added >= 8:
                break
            hits = search_local_usda(q, local_db_path, limit=2)
            before = len(grounded)
            add_grounded(hits, cap=8 - local_hits_added)
            local_hits_added += len(grounded) - before

        is_non_packaged_photo_meal = bool(
            local_photos
            and visual is not None
            and not barcode_codes
            and "packaged_product" not in visual.photo_types
            and "nutrition_label" not in visual.photo_types
        )

        branded_added = 0
        branded_queries: list[str] = []
        if effective_restaurant and dish_queries:
            branded_queries.append(f"{effective_restaurant} {dish_queries[0]}")
        for q in dish_queries:
            if len(branded_queries) >= 2:
                break
            if q.lower() not in {bq.lower() for bq in branded_queries}:
                branded_queries.append(q)
        if not barcode_codes:
            for bq in branded_queries[:2]:
                if branded_added >= 4:
                    break
                b_hits = [
                    h
                    for h in search_branded_foods(
                        bq,
                        api_key=config.usda_api_key,
                        limit=2,
                        cache=cache,
                    )
                    if brand_matches_user_input(h, prompt_description, effective_restaurant)
                    and not (
                        is_non_packaged_photo_meal
                        and h.source == "openfoodfacts"
                        and not (h.brand and h.brand.strip())
                    )
                ]
                before = len(grounded)
                add_grounded(b_hits, cap=4 - branded_added)
                branded_added += len(grounded) - before

        # 4b. Optional PII-safe restaurant menu web lookup when no custom/branded match exists
        web_ctx: WebMenuContext | None = None
        web_snippets: list[str] = []
        has_exact_brand_or_custom = any(
            c.source == "custom"
            or (
                c.source in {"openfoodfacts", "usda"}
                and brand_matches_user_input(c, prompt_description, effective_restaurant)
            )
            for c in grounded
        )
        if (
            config.web_search_provider is not None
            and effective_restaurant
            and effective_restaurant.strip()
            and not barcode_codes
            and not has_exact_brand_or_custom
        ):
            if len(explicit_dishes) >= 2:
                web_dishes = explicit_dishes[:3]
            elif prompt_description.strip() and len(prompt_description.splitlines()) == 1:
                web_dishes = [prompt_description.strip()]
            else:
                web_dishes = dish_queries[:3]
            web_ctx = search_restaurant_web_context(
                restaurant=effective_restaurant,
                dishes=web_dishes,
                tavily_api_key=config.tavily_api_key,
                brave_search_api_key=config.brave_search_api_key,
                searxng_base_url=config.searxng_base_url,
                cache=cache,
            )
            if web_ctx is not None:
                web_snippets = format_web_menu_snippets(web_ctx)

        # 5. Ollama vision + whole-dish structured analysis (always keep_alive=0 to free VRAM)
        pass2_images: list[Path] | None = (
            None
            if (active_vision_model != active_model and visual_observations)
            else (local_photos or None)
        )
        analysis = analyzer.analyze_meal(
            description=prompt_description,
            restaurant=effective_restaurant,
            audio_transcript=str(audio_transcript) if audio_transcript else None,
            image_paths=pass2_images,
            clarification_answers=answered_clarifications or None,
            grounded_candidates=grounded or None,
            scanned_barcodes=scanned_barcodes or None,
            explicit_dishes=explicit_dishes if len(explicit_dishes) >= 2 else None,
            web_menu_context=web_snippets or None,
            is_receipt=parsed_text.is_receipt,
            visual_observations=visual_observations,
            keep_alive=0,
        )

    update = build_entry_update_payload(
        analysis,
        restaurant_hint=effective_restaurant,
        has_prior_clarifications=bool(answered_clarifications),
    )
    if audio_transcript:
        update["rawInput.audioTranscript"] = str(audio_transcript)
    if audit_out is not None:
        is_gemini = isinstance(analyzer, GeminiDishAnalyzer)
        extra_gemini: dict[str, Any] = {}
        if isinstance(analyzer, GeminiDishAnalyzer):
            extra_gemini = {
                "thinkingLevel": analyzer.thinking_level,
                "estimatedCostUsd": analyzer.last_cost_usd,
                "usedGoogleSearch": analyzer.last_used_google_search,
            }
            if analyzer.last_usage is not None:
                extra_gemini["usage"] = {
                    "promptTokens": analyzer.last_usage.prompt_tokens,
                    "cachedPromptTokens": analyzer.last_usage.cached_prompt_tokens,
                    "outputTokens": analyzer.last_usage.output_tokens,
                    "thoughtTokens": analyzer.last_usage.thought_tokens,
                }
        audit_out.update(
            {
                "provider": "gemini" if is_gemini else "ollama",
                "model": active_model,
                "visionModel": (
                    active_model
                    if (is_gemini and local_photos)
                    else (active_vision_model if used_visual_prepass else None)
                ),
                **extra_gemini,
                "isReceipt": parsed_text.is_receipt,
                "usedVisualPrepass": used_visual_prepass,
                "visualObservations": visual_observations,
                "photoCount": len(photo_paths_remote),
                "barcodeCount": len(barcode_codes),
                "dishQueries": dish_queries,
                "webSearchProvider": web_ctx.provider if web_ctx is not None else None,
                "webSearchQuery": web_ctx.query if web_ctx is not None else None,
                "webSearchResultCount": len(web_ctx.snippets) if web_ctx is not None else 0,
                "groundedSources": [
                    {
                        "source": c.source,
                        "ref": c.source_ref,
                        "name": c.name,
                        "conflicts": list(c.conflicts),
                    }
                    for c in grounded
                ],
                "status": update["status"],
                "items": update["items"],
                "totals": update["totals"],
                "extractedWaterMl": update.get("extractedWaterMl"),
                "clarificationsCount": len(update.get("clarifications") or []),
            }
        )
    return update, (str(audio_transcript) if audio_transcript else None)


def _write_audit_log(
    db: Any,
    uid: str,
    *,
    event_type: str,
    entry_id: str | None,
    summary: str,
    payload: dict[str, Any],
    now_dt: datetime | None = None,
) -> None:
    """Best-effort write to `users/{uid}/auditLogs` with a 90-day native UTC TTL timestamp."""
    try:
        base_dt = now_dt or datetime.now(UTC)
        expires_dt = base_dt + timedelta(days=AUDIT_LOG_RETENTION_DAYS)
        created_iso = base_dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{base_dt.microsecond // 1000:03d}Z"
        expires_iso = (
            expires_dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{expires_dt.microsecond // 1000:03d}Z"
        )
        event_id = str(uuid.uuid4())
        doc_payload: dict[str, Any] = {
            "id": event_id,
            "eventType": event_type,
            "actor": "worker",
            "createdAtUtc": created_iso,
            "expiresAtUtc": expires_iso,
            "expiresAt": expires_dt,
            "summary": summary[:290],
            "payload": payload,
        }
        if entry_id:
            doc_payload["entryId"] = entry_id
        db.collection("users").document(uid).collection("auditLogs").document(event_id).set(
            doc_payload
        )
    except Exception as exc:
        logger.warning("Failed writing audit log for %s/%s: %s", uid, entry_id, exc)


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


def _is_cloud_backend_active(db: Any) -> bool:
    """Return True when Admin UI has switched processing to Blaze Cloud Gemini."""
    try:
        snap = db.collection("systemConfig").document("aiBackend").get()
        if not snap.exists:
            return False
        data = snap.to_dict() or {}
        return str(data.get("mode", "local_worker")) == "cloud_gemini"
    except Exception as exc:
        logger.warning("Failed checking systemConfig/aiBackend; assuming local_worker: %s", exc)
        return False


def _build_analyzer(config: WorkerConfig) -> OllamaDishAnalyzer | GeminiDishAnalyzer:
    if config.llm_provider == "gemini" and config.gemini_api_key:
        return GeminiDishAnalyzer(
            api_key=config.gemini_api_key,
            model=config.gemini_model,
            thinking_level=config.gemini_thinking_level,
            enable_google_search=config.gemini_enable_google_search,
        )
    return OllamaDishAnalyzer(
        base_url=config.ollama_base_url,
        model=config.ollama_model,
        vision_model=config.ollama_vision_model,
    )


def _write_heartbeat(db: Any, uid: str, config: WorkerConfig, decision: ReadinessDecision) -> None:
    active_model = (
        config.gemini_model
        if config.llm_provider == "gemini" and config.gemini_api_key
        else config.ollama_model
    )
    db.collection("users").document(uid).collection("system").document("worker").set(
        {
            "hostname": socket.gethostname(),
            "platform": platform.system().lower(),
            "model": active_model,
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
    if not config.ignore_cloud_mode and _is_cloud_backend_active(db):
        logger.info("Blaze Cloud Gemini mode is active; local worker yielding cleanly.")
        return 0

    bucket = storage.bucket() if config.firebase_storage_bucket else None
    cache = NutritionCache(Path(config.cache_db_path))
    analyzer = _build_analyzer(config)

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
    custom_foods_cache: dict[str, list[dict[str, Any]]] = {}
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
            started_at = time.monotonic()
            audit_payload: dict[str, Any] = {}
            try:
                dl_fn = (
                    (lambda remote, local: bucket.blob(remote).download_to_filename(str(local)))
                    if bucket is not None
                    else None
                )
                del_fn = (
                    (lambda remote: bucket.blob(remote).delete()) if bucket is not None else None
                )
                if uid not in custom_foods_cache:
                    cf_docs = list(
                        db.collection("users").document(uid).collection("customFoods").stream()
                    )
                    custom_foods_cache[uid] = [
                        {"id": cf.id, **(cf.to_dict() or {})} for cf in cf_docs
                    ]
                update, _ = process_single_entry(
                    data,
                    config=config,
                    analyzer=analyzer,
                    cache=cache,
                    custom_foods=custom_foods_cache[uid],
                    audit_out=audit_payload,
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
                duration_ms = int((time.monotonic() - started_at) * 1000)
                audit_payload["durationMs"] = duration_ms
                item_count = len(update.get("items") or [])
                kcal = round(float((update.get("totals") or {}).get("calories", 0)))
                _write_audit_log(
                    db,
                    uid,
                    event_type="ai_processed",
                    entry_id=snap.id,
                    summary=(
                        f"AI {update['status']}: {item_count} item(s), "
                        f"{kcal} kcal ({duration_ms} ms)"
                    ),
                    payload=audit_payload,
                )
                processed += 1
            except Exception as exc:
                duration_ms = int((time.monotonic() - started_at) * 1000)
                logger.exception("Failed processing entry %s: %s", snap.id, exc)
                snap.reference.update(
                    {
                        "status": "failed",
                        "forceProcess": False,
                        "errorMessage": str(exc)[:500],
                        "processedAtUtc": utc_now_iso(),
                    }
                )
                _write_audit_log(
                    db,
                    uid,
                    event_type="ai_failed",
                    entry_id=snap.id,
                    summary=f"AI failed: {str(exc)[:180]}",
                    payload={**audit_payload, "durationMs": duration_ms, "error": str(exc)[:500]},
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
        "--ignore-cloud-mode",
        action="store_true",
        help="Process entries locally even if systemConfig/aiBackend is set to cloud_gemini",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Check readiness without connecting to Firestore or running Ollama",
    )
    args = parser.parse_args()

    base_cfg = WorkerConfig.from_env()
    config = WorkerConfig(
        **{
            **base_cfg.__dict__,
            "ignore_game_guard": bool(args.ignore_game_guard),
            "ignore_cloud_mode": bool(args.ignore_cloud_mode),
        }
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
        "DishSense worker started (model=%s, vision=%s, idle=%ss, poll=%ss)",
        config.ollama_model,
        config.effective_vision_model,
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
