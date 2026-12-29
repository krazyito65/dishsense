"""Structured-output Gemini REST API meal analyzer with usage & cost tracking."""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
from pydantic import ValidationError

from .nutrition_grounding import GroundedFoodCandidate
from .ollama_pipeline import (
    SYSTEM_PROMPT,
    MealAnalysisResponse,
    VisualInspectionResult,
    _strip_json_fences,
    build_user_prompt,
    encode_image_base64,
    postprocess_meal_analysis,
)

logger = logging.getLogger("dishsense_worker")

GEMINI_PRICING_PER_1M: dict[str, dict[str, float]] = {
    "gemini-helium": {"input": 1.5, "output": 7.5, "cached_input": 0.075},
    "gemini-4-neon": {"input": 3.0, "output": 15.0, "cached_input": 0.15},
    "gemini-2.5-flash": {"input": 0.3, "output": 2.5, "cached_input": 0.03},
}

_FLASH_THINKING_BUDGETS: dict[str, int] = {
    "minimal": 0,
    "low": 1024,
    "medium": 4096,
    "high": 8192,
}


@dataclass(frozen=True)
class GeminiUsage:
    prompt_tokens: int = 0
    cached_prompt_tokens: int = 0
    output_tokens: int = 0
    thought_tokens: int = 0


def normalize_gemini_thinking_level(model: str, level: str) -> str:
    """Gemini 4 Neon rejects `MINIMAL` with HTTP 400; normalize it to `low`."""
    norm_level = level.strip().lower() or "low"
    if norm_level not in {"minimal", "low", "medium", "high"}:
        norm_level = "low"
    if model.strip().lower() == "gemini-4-neon" and norm_level == "minimal":
        return "low"
    return norm_level


def estimate_gemini_cost_usd(model: str, usage: GeminiUsage) -> float:
    pricing = GEMINI_PRICING_PER_1M.get(model, GEMINI_PRICING_PER_1M["gemini-helium"])
    prompt_tokens = max(0, usage.prompt_tokens)
    cached_tokens = min(prompt_tokens, max(0, usage.cached_prompt_tokens))
    uncached_tokens = max(0, prompt_tokens - cached_tokens)
    billed_output_tokens = max(0, usage.output_tokens) + max(0, usage.thought_tokens)
    cost = (
        uncached_tokens * pricing["input"]
        + cached_tokens * pricing["cached_input"]
        + billed_output_tokens * pricing["output"]
    ) / 1_000_000.0
    return round(cost, 6)


def _build_thinking_config(model: str, level: str) -> dict[str, Any]:
    effective = normalize_gemini_thinking_level(model, level)
    if model.strip().lower() == "gemini-2.5-flash":
        return {"thinkingBudget": _FLASH_THINKING_BUDGETS[effective]}
    return {"thinkingLevel": effective.upper()}


def _clean_json_schema_for_gemini(schema: dict[str, Any]) -> dict[str, Any]:
    """Ensure Pydantic JSON schema works smoothly with Gemini `responseJsonSchema`."""
    cleaned: dict[str, Any] = json.loads(json.dumps(schema))
    return cleaned


class GeminiDishAnalyzer:
    """Single-pass multimodal Gemini API analyzer matching OllamaDishAnalyzer's interface."""

    supports_single_pass_vision = True

    def __init__(
        self,
        *,
        api_key: str,
        model: str = "gemini-helium",
        thinking_level: str = "low",
        enable_google_search: bool = False,
        timeout_seconds: float = 120.0,
        client: httpx.Client | None = None,
    ) -> None:
        self.api_key = api_key
        self.model = model.strip() or "gemini-helium"
        self.vision_model = self.model
        self.thinking_level = normalize_gemini_thinking_level(self.model, thinking_level)
        self.enable_google_search = enable_google_search
        self.timeout_seconds = timeout_seconds
        self._client = client
        self.last_usage: GeminiUsage | None = None
        self.last_cost_usd: float = 0.0
        self.last_used_google_search: bool = False

    def _http(self) -> tuple[httpx.Client, bool]:
        if self._client is not None:
            return self._client, False
        return httpx.Client(timeout=self.timeout_seconds), True

    def extract_visual_context(
        self,
        image_paths: list[Path],
        *,
        keep_alive: int | str = 0,
    ) -> VisualInspectionResult | None:
        del image_paths, keep_alive
        return None

    def analyze_meal(
        self,
        *,
        description: str,
        restaurant: str | None = None,
        audio_transcript: str | None = None,
        image_paths: list[Path] | None = None,
        clarification_answers: list[dict[str, str]] | None = None,
        grounded_candidates: list[GroundedFoodCandidate] | None = None,
        scanned_barcodes: list[dict[str, Any]] | None = None,
        explicit_dishes: list[str] | None = None,
        web_menu_context: list[str] | None = None,
        is_receipt: bool = False,
        visual_observations: str | None = None,
        keep_alive: int | str = 0,
    ) -> MealAnalysisResponse:
        del keep_alive
        valid_images = [p for p in (image_paths or []) if p.is_file()]
        user_content = build_user_prompt(
            description=description,
            restaurant=restaurant,
            audio_transcript=audio_transcript,
            clarification_answers=clarification_answers,
            grounded_candidates=grounded_candidates,
            scanned_barcodes=scanned_barcodes,
            explicit_dishes=explicit_dishes,
            web_menu_context=web_menu_context,
            is_receipt=is_receipt,
            visual_observations=visual_observations,
            photo_count=len(valid_images),
        )

        parts: list[dict[str, Any]] = [{"text": user_content}]
        img_max_dim = 896 if len(valid_images) >= 4 else 1280
        for img_path in valid_images:
            parts.append(
                {
                    "inlineData": {
                        "mimeType": "image/jpeg",
                        "data": encode_image_base64(img_path, max_dim=img_max_dim),
                    }
                }
            )

        schema = _clean_json_schema_for_gemini(MealAnalysisResponse.model_json_schema())
        system_text = SYSTEM_PROMPT.replace("ollama_estimate", "gemini_estimate")
        endpoint = (
            f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent"
        )
        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": self.api_key,
        }

        has_custom_or_bc = bool(scanned_barcodes) or any(
            c.source == "custom" for c in (grounded_candidates or [])
        )
        include_search = bool(
            self.enable_google_search and restaurant and restaurant.strip() and not has_custom_or_bc
        )

        http, owns = self._http()
        total_usage = GeminiUsage()
        total_cost = 0.0
        try:
            parsed: MealAnalysisResponse | None = None
            last_error: Exception | None = None
            temperatures = (0.1, 0.0)
            attempt_idx = 0

            while attempt_idx < len(temperatures):
                payload: dict[str, Any] = {
                    "systemInstruction": {"parts": [{"text": system_text}]},
                    "contents": [{"role": "user", "parts": parts}],
                    "generationConfig": {
                        "temperature": temperatures[attempt_idx],
                        "responseMimeType": "application/json",
                        "responseJsonSchema": schema,
                        "thinkingConfig": _build_thinking_config(self.model, self.thinking_level),
                    },
                }
                if include_search:
                    payload["tools"] = [{"googleSearch": {}}]

                resp = http.post(endpoint, headers=headers, json=payload)
                if resp.status_code == 400 and include_search:
                    logger.warning(
                        "Gemini %s returned 400 with googleSearch tool; retrying without tool",
                        self.model,
                    )
                    include_search = False
                    continue
                resp.raise_for_status()

                body = resp.json()
                meta = body.get("usageMetadata") or {}
                call_usage = GeminiUsage(
                    prompt_tokens=max(0, int(meta.get("promptTokenCount") or 0)),
                    cached_prompt_tokens=max(0, int(meta.get("cachedContentTokenCount") or 0)),
                    output_tokens=max(0, int(meta.get("candidatesTokenCount") or 0)),
                    thought_tokens=max(0, int(meta.get("thoughtsTokenCount") or 0)),
                )
                call_cost = estimate_gemini_cost_usd(self.model, call_usage)
                total_usage = GeminiUsage(
                    prompt_tokens=total_usage.prompt_tokens + call_usage.prompt_tokens,
                    cached_prompt_tokens=(
                        total_usage.cached_prompt_tokens + call_usage.cached_prompt_tokens
                    ),
                    output_tokens=total_usage.output_tokens + call_usage.output_tokens,
                    thought_tokens=total_usage.thought_tokens + call_usage.thought_tokens,
                )
                total_cost = round(total_cost + call_cost, 6)

                candidates = body.get("candidates") or []
                content_parts = (
                    ((candidates[0] or {}).get("content") or {}).get("parts") or []
                    if candidates
                    else []
                )
                raw_text = ""
                for part in reversed(content_parts):
                    if isinstance(part, dict) and not part.get("thought") and "text" in part:
                        raw_text = str(part.get("text") or "")
                        break
                raw_json = _strip_json_fences(raw_text)
                if not raw_json:
                    last_error = ValueError("Empty response content from Gemini")
                else:
                    try:
                        parsed = MealAnalysisResponse.model_validate(json.loads(raw_json))
                        break
                    except (json.JSONDecodeError, ValidationError) as exc:
                        last_error = exc
                attempt_idx += 1

            self.last_usage = total_usage
            self.last_cost_usd = total_cost
            self.last_used_google_search = include_search

            if parsed is None:
                raise ValueError(
                    f"Gemini structured output parse failed after retry: {last_error}"
                ) from last_error

            return postprocess_meal_analysis(
                parsed,
                description=description,
                audio_transcript=audio_transcript,
                grounded_candidates=grounded_candidates,
                scanned_barcodes=scanned_barcodes,
                ungrounded_source="gemini_estimate",
            )
        finally:
            if owns:
                http.close()

    def evict_vram(self) -> None:
        return None

    def list_loaded_models(self) -> list[str]:
        return []
