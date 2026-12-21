"""Structured-output Ollama vision + whole-dish nutrition pipeline with keep_alive=0 eviction."""

from __future__ import annotations

import base64
import io
import json
import re
from pathlib import Path
from typing import Any, Literal

import httpx
from PIL import Image
from pydantic import BaseModel, Field, model_validator

from .nutrition_grounding import GroundedFoodCandidate, NutrientValues, is_likely_alcoholic

SYSTEM_PROMPT = """You are DishSense, a clinical-grade culinary nutrition analyst.

CRITICAL RULES:
1. WHOLE-DISH RECOGNITION: ALWAYS preserve composite dishes, restaurant entrees, sauces,
   sandwiches, bowls, and soups as SINGLE unified culinary items.
   - Example: "Panda Express orange chicken" -> ONE item named "Orange Chicken"
     (battered fried chicken in sweet orange glaze). NEVER split it into "orange" and "chicken".
   - Example: "chicken Alfredo" -> ONE item "Chicken Alfredo".
   - Example: "beef broccoli" -> ONE item "Beef and Broccoli".
2. SOURCE PRIORITY & VARIANT MATCHING:
   - FIRST: Saved Custom Foods (`[custom]`) ALWAYS win over USDA, Open Food Facts, and estimates
     when they match what the user ate. Set source="custom" and confidence=1.0.
   - SECOND: Named brands, restaurant chains, or scanned barcodes use branded `[openfoodfacts]` or
     `[usda]` references. NEVER substitute generic `[usda_local]` entries for a named branded
     product unless branded lookup returned no matching product.
   - THIRD: Generic or homemade dishes use `[usda_local]` references and their listed household
     portions (set source="usda" for `[usda_local]` items in the JSON output).
   - Respect variant qualifiers strictly (e.g., "no salt added", "diet", "zero", "light",
     "in olive oil"). Never copy a 0-calorie Diet/Zero entry for a regular soda.
   - When using a reference, copy its exact `ref=...` value into `source_ref`. NEVER invent URLs.
   - If no reference matches, set source="ollama_estimate" and source_ref=null.
3. LABEL CONFLICTS -> CLARIFYING QUESTION:
   - If a chosen branded/barcode reference lists `CONFLICTS` and the user has NOT already answered
     a clarification question, do NOT guess silently: set `needs_clarification=true`, ask one short
     question asking which label matches the package, and put the concise `Competing label options`
     (serving, kcal, protein, sodium) as tap-friendly `options`. Use the newest `updated` entry as
     the preliminary `items` estimate.
4. COMPLETE NUTRIENT PROFILES: Populate realistic, non-zero values for ALL 10 nutrient fields
   whenever applicable: calories, protein_g, carbs_g, fat_g, sugar_g, fiber_g, sodium_mg,
   net_carbs_g, saturated_fat_g, cholesterol_mg.
   - Regular sugary sodas (e.g., Coca-Cola/Coke, Pepsi, Sprite) have substantial calories AND
     sugar_g (~39g sugar / 140 kcal per 12 fl oz; ~52g sugar / 187 kcal per 16 fl oz).
     Never output 0 sugar_g or 0 calories for a regular soda or sweet sauce when carbs are present.
5. WATER INTAKE: Do NOT add plain drinking water as an extra item alongside food, and NEVER
   create an item named `extracted_water_ml`. If the user mentions plain water (e.g., "with 20 oz
   water"), convert it to milliliters in `extracted_water_ml`. If the entry is a standalone bottled
   water barcode with no food, include ONE 0-calorie item for the bottle (e.g., "Bottled Spring
   Water") AND set `extracted_water_ml` to the bottle volume in mL (note: decimal dots like
   "499.8 g" mean ~500 mL, NOT 499,800 mL).
   (Sweetened beverages like Coke, tea, juice, or shakes DO go in `items`, NOT extracted_water_ml.)
6. Keep `notes` to at most one short sentence (or null).
   Return ONLY valid JSON matching the schema."""


class RequiredNutrientValues(BaseModel):
    """Strict schema (no defaults) so Ollama JSON-schema mode requires every nutrient field."""

    calories: float = Field(ge=0.0)
    protein_g: float = Field(ge=0.0)
    carbs_g: float = Field(ge=0.0)
    fat_g: float = Field(ge=0.0)
    sodium_mg: float = Field(ge=0.0)
    fiber_g: float = Field(ge=0.0)
    sugar_g: float = Field(ge=0.0)
    net_carbs_g: float = Field(ge=0.0)
    saturated_fat_g: float = Field(ge=0.0)
    cholesterol_mg: float = Field(ge=0.0)


class AnalyzedFoodItem(BaseModel):
    name: str = Field(min_length=1)
    restaurant: str | None
    portion_description: str = Field(min_length=1)
    source: Literal["custom", "openfoodfacts", "usda", "ollama_estimate"]
    source_ref: str | None
    confidence: float = Field(ge=0.0, le=1.0)
    nutrients: RequiredNutrientValues


class ClarificationPrompt(BaseModel):
    question: str = Field(min_length=1)
    options: list[str] = Field(min_length=2, max_length=4)


class MealAnalysisResponse(BaseModel):
    items: list[AnalyzedFoodItem] = Field(default_factory=list)
    needs_clarification: bool
    clarifications: list[ClarificationPrompt] = Field(max_length=2)
    extracted_water_ml: float | None = Field(ge=0.0)
    notes: str | None = Field(max_length=240)

    @model_validator(mode="after")
    def _require_food_or_water(self) -> MealAnalysisResponse:
        if not self.items and not (self.extracted_water_ml and self.extracted_water_ml > 0):
            raise ValueError("Response must include at least one food item or extracted_water_ml.")
        return self


def encode_image_base64(image_path: Path, max_dim: int = 1280) -> str:
    """Resize/re-encode image to JPEG base64 capped at `max_dim` for fast local VLM inference."""
    with Image.open(image_path) as img:
        rgb = img.convert("RGB")
        rgb.thumbnail((max_dim, max_dim))
        buffer = io.BytesIO()
        rgb.save(buffer, format="JPEG", quality=82, optimize=True)
        return base64.b64encode(buffer.getvalue()).decode("ascii")


def sum_nutrients(items: list[AnalyzedFoodItem]) -> NutrientValues:
    totals = NutrientValues()
    for item in items:
        n = item.nutrients
        totals.calories += n.calories
        totals.protein_g += n.protein_g
        totals.carbs_g += n.carbs_g
        totals.fat_g += n.fat_g
        totals.sodium_mg += n.sodium_mg
        totals.fiber_g += n.fiber_g
        totals.sugar_g += n.sugar_g
        totals.saturated_fat_g += n.saturated_fat_g
        totals.cholesterol_mg += n.cholesterol_mg
    totals.calories = round(totals.calories)
    totals.protein_g = round(totals.protein_g, 1)
    totals.carbs_g = round(totals.carbs_g, 1)
    totals.fat_g = round(totals.fat_g, 1)
    totals.sodium_mg = round(totals.sodium_mg)
    totals.fiber_g = round(totals.fiber_g, 1)
    totals.sugar_g = round(totals.sugar_g, 1)
    totals.net_carbs_g = round(max(0.0, totals.carbs_g - totals.fiber_g), 1)
    totals.saturated_fat_g = round(totals.saturated_fat_g, 1)
    totals.cholesterol_mg = round(totals.cholesterol_mg)
    return totals


def build_user_prompt(
    *,
    description: str,
    restaurant: str | None = None,
    audio_transcript: str | None = None,
    clarification_answers: list[dict[str, str]] | None = None,
    grounded_candidates: list[GroundedFoodCandidate] | None = None,
) -> str:
    sections: list[str] = []
    if description.strip():
        sections.append(f"Meal description: {description.strip()}")
    if audio_transcript and audio_transcript.strip():
        sections.append(f"Voice transcript: {audio_transcript.strip()}")
    if restaurant and restaurant.strip():
        sections.append(f"Restaurant / source: {restaurant.strip()}")
    if clarification_answers:
        qa_lines = [
            f"- Q: {qa.get('question', '')} | User Answer: {qa.get('answer', '')}"
            for qa in clarification_answers
            if qa.get("answer")
        ]
        if qa_lines:
            sections.append(
                "User clarifications (already answered; incorporate and avoid re-asking):\n"
                + "\n".join(qa_lines)
            )
    if grounded_candidates:
        custom_refs = [c for c in grounded_candidates if c.source == "custom"]
        branded_refs = [c for c in grounded_candidates if c.source in {"openfoodfacts", "usda"}]
        local_refs = [c for c in grounded_candidates if c.source == "usda_local"]

        def fmt_ref(c: GroundedFoodCandidate) -> str:
            meta_parts: list[str] = [c.source]
            if c.updated:
                meta_parts.append(f"updated {c.updated}")
            if c.source_ref:
                meta_parts.append(f"ref={c.source_ref}")
            header = f"- [{', '.join(meta_parts)}] {c.name}"
            if c.brand:
                header += f" ({c.brand})"
            n = c.nutrients_per_serving
            line = (
                f"{header} per {c.serving_description}: "
                f"{n.calories} kcal, {n.protein_g}g P, {n.carbs_g}g C, "
                f"{n.sugar_g}g sugar, {n.fiber_g}g fiber, {n.fat_g}g F, "
                f"{n.saturated_fat_g}g sat fat, {n.cholesterol_mg}mg chol, {n.sodium_mg}mg Na"
            )
            if c.portions:
                line += f"\n  Portions: {'; '.join(c.portions)}"
            if c.conflicts:
                line += f"\n  CONFLICTS: {'; '.join(c.conflicts)}"
            if c.competing_options:
                line += "\n  Competing label options: " + " | ".join(c.competing_options)
            return line

        if custom_refs:
            sections.append(
                "User saved custom foods (HIGHEST PRIORITY — use exact numbers):\n"
                + "\n".join(fmt_ref(c) for c in custom_refs)
            )
        if branded_refs:
            sections.append(
                "Branded & barcode references:\n" + "\n".join(fmt_ref(c) for c in branded_refs)
            )
        if local_refs:
            sections.append(
                "Generic USDA dish references (offline FNDDS/SR/Foundation):\n"
                + "\n".join(fmt_ref(c) for c in local_refs)
            )
    return "\n\n".join(sections)


def detect_suspicious_dish_split(raw_text: str, result: MealAnalysisResponse) -> list[str]:
    """Detect well-known composite dishes mistakenly split into raw base ingredients."""
    lower_raw = raw_text.lower()
    item_names = {item.name.strip().lower() for item in result.items}
    warnings: list[str] = []

    composite_pairs = [
        ("orange chicken", {"orange", "chicken"}),
        ("lemon chicken", {"lemon", "chicken"}),
        ("pineapple pizza", {"pineapple", "pizza"}),
        ("peanut butter", {"peanut", "butter"}),
        ("french toast", {"french", "toast"}),
        ("egg roll", {"egg", "roll"}),
    ]
    for phrase, bad_parts in composite_pairs:
        if phrase in lower_raw and bad_parts.issubset(item_names):
            warnings.append(f"Composite dish '{phrase}' was split into {sorted(bad_parts)}")
    return warnings


class OllamaDishAnalyzer:
    def __init__(
        self,
        base_url: str = "http://127.0.0.1:11434",
        model: str = "gemma3:12b",
        timeout_seconds: float = 120.0,
        client: httpx.Client | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.timeout_seconds = timeout_seconds
        self._client = client

    def _http(self) -> tuple[httpx.Client, bool]:
        if self._client is not None:
            return self._client, False
        return httpx.Client(timeout=self.timeout_seconds), True

    def analyze_meal(
        self,
        *,
        description: str,
        restaurant: str | None = None,
        audio_transcript: str | None = None,
        image_paths: list[Path] | None = None,
        clarification_answers: list[dict[str, str]] | None = None,
        grounded_candidates: list[GroundedFoodCandidate] | None = None,
    ) -> MealAnalysisResponse:
        user_content = build_user_prompt(
            description=description,
            restaurant=restaurant,
            audio_transcript=audio_transcript,
            clarification_answers=clarification_answers,
            grounded_candidates=grounded_candidates,
        )
        user_msg: dict[str, Any] = {"role": "user", "content": user_content}
        if image_paths:
            user_msg["images"] = [encode_image_base64(p) for p in image_paths if p.is_file()]

        payload: dict[str, Any] = {
            "model": self.model,
            "stream": False,
            "keep_alive": 0,
            "format": MealAnalysisResponse.model_json_schema(),
            "options": {
                "temperature": 0.1,
                "repeat_penalty": 1.15,
                "num_predict": 1024,
            },
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                user_msg,
            ],
        }

        http, owns = self._http()
        try:
            resp = http.post(f"{self.base_url}/api/chat", json=payload)
            resp.raise_for_status()
            body = resp.json()
            raw_json = body["message"]["content"]
            parsed = MealAnalysisResponse.model_validate(json.loads(raw_json))
            # Strip phantom items like "extracted_water_ml" produced on water-only logs.
            cleaned_items: list[AnalyzedFoodItem] = []
            for item in parsed.items:
                norm_name = re.sub(r"[^a-z0-9]+", " ", item.name.lower()).strip()
                if norm_name in {"extracted water ml", "extracted water"}:
                    continue
                n = item.nutrients
                n.net_carbs_g = round(max(0.0, n.carbs_g - n.fiber_g), 1)
                if (
                    n.calories > 15.0
                    and n.protein_g == 0
                    and n.carbs_g == 0
                    and n.fat_g == 0
                    and not is_likely_alcoholic(item.name, item.restaurant)
                ):
                    n.calories = 0.0
                elif n.calories == 0 and (n.protein_g + n.carbs_g + n.fat_g) >= 2.0:
                    n.calories = float(round(4.0 * n.protein_g + 4.0 * n.carbs_g + 9.0 * n.fat_g))
                cleaned_items.append(item)
            parsed.items = cleaned_items
            # Guard against LLM misreading 3-decimal serving sizes (e.g. '499.792 g' -> 499792 mL).
            if parsed.extracted_water_ml is not None and parsed.extracted_water_ml > 5000.0:
                scaled = parsed.extracted_water_ml / 1000.0
                if 50.0 <= scaled <= 5000.0:
                    parsed.extracted_water_ml = round(scaled, 1)
                else:
                    parsed.extracted_water_ml = 4000.0
            return parsed
        finally:
            if owns:
                http.close()

    def evict_vram(self) -> None:
        """Explicitly unload the model from GPU VRAM (keep_alive=0)."""
        http, owns = self._http()
        try:
            http.post(
                f"{self.base_url}/api/generate",
                json={"model": self.model, "prompt": "", "keep_alive": 0, "stream": False},
            )
        except httpx.HTTPError:
            pass
        finally:
            if owns:
                http.close()

    def list_loaded_models(self) -> list[str]:
        """Query Ollama /api/ps to verify whether any models remain in VRAM."""
        http, owns = self._http()
        try:
            resp = http.get(f"{self.base_url}/api/ps")
            resp.raise_for_status()
            data = resp.json()
            models = data.get("models", [])
            return [str(m.get("name", "")) for m in models if isinstance(m, dict)]
        finally:
            if owns:
                http.close()
