"""Open Food Facts & USDA FoodData Central grounding with local SQLite TTL cache."""

from __future__ import annotations

import json
import re
import sqlite3
import time
from pathlib import Path
from typing import Any

import httpx
from pydantic import BaseModel, Field

SODIUM_MG_PER_GRAM_SALT = 393.4
OPENFOODFACTS_USER_AGENT = "DishSense/0.1 (local-nutrition-worker)"
DEFAULT_CACHE_TTL_SECONDS = 30 * 24 * 3600  # 30 days


class NutrientValues(BaseModel):
    calories: float = Field(default=0.0, ge=0.0)
    protein_g: float = Field(default=0.0, ge=0.0)
    carbs_g: float = Field(default=0.0, ge=0.0)
    fat_g: float = Field(default=0.0, ge=0.0)
    sodium_mg: float = Field(default=0.0, ge=0.0)
    fiber_g: float = Field(default=0.0, ge=0.0)
    sugar_g: float = Field(default=0.0, ge=0.0)
    net_carbs_g: float = Field(default=0.0, ge=0.0)
    saturated_fat_g: float = Field(default=0.0, ge=0.0)
    cholesterol_mg: float = Field(default=0.0, ge=0.0)


class GroundedFoodCandidate(BaseModel):
    source: str
    source_ref: str
    name: str
    brand: str | None = None
    serving_description: str
    nutrients_per_serving: NutrientValues


class NutritionCache:
    def __init__(self, db_path: Path, ttl_seconds: int = DEFAULT_CACHE_TTL_SECONDS) -> None:
        self.db_path = db_path
        self.ttl_seconds = ttl_seconds
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(self.db_path)

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS lookup_cache (
                    cache_key TEXT PRIMARY KEY,
                    payload_json TEXT NOT NULL,
                    stored_at_epoch REAL NOT NULL
                )
                """
            )

    def get(self, key: str) -> Any | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT payload_json, stored_at_epoch FROM lookup_cache WHERE cache_key = ?",
                (key,),
            ).fetchone()
        if not row:
            return None
        payload_json, stored_at = row
        if time.time() - float(stored_at) > self.ttl_seconds:
            return None
        return json.loads(str(payload_json))

    def set(self, key: str, payload: Any) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO lookup_cache (cache_key, payload_json, stored_at_epoch)
                VALUES (?, ?, ?)
                ON CONFLICT(cache_key) DO UPDATE SET
                    payload_json = excluded.payload_json,
                    stored_at_epoch = excluded.stored_at_epoch
                """,
                (key, json.dumps(payload), time.time()),
            )


def _num(data: dict[str, Any], key: str) -> float:
    raw = data.get(key)
    if isinstance(raw, int | float) and raw >= 0:
        return float(raw)
    return 0.0


def parse_openfoodfacts_product(barcode: str, product: dict[str, Any]) -> GroundedFoodCandidate:
    """Normalize an Open Food Facts v2 product dict into per-serving nutrients.

    Handles products that only report `salt_serving`/`salt_100g` instead of sodium.
    """
    nutriments = product.get("nutriments") or {}
    if not isinstance(nutriments, dict):
        nutriments = {}

    use_serving = "energy-kcal_serving" in nutriments or "proteins_serving" in nutriments
    suffix = "serving" if use_serving else "100g"
    serving_desc = (
        str(product.get("serving_size") or "1 serving") if use_serving else "100 g"
    )

    sodium_g = _num(nutriments, f"sodium_{suffix}")
    if sodium_g > 0:
        sodium_mg = round(sodium_g * 1000.0, 1)
    else:
        salt_g = _num(nutriments, f"salt_{suffix}")
        sodium_mg = round(salt_g * SODIUM_MG_PER_GRAM_SALT, 1)

    carbs = _num(nutriments, f"carbohydrates_{suffix}")
    fiber = _num(nutriments, f"fiber_{suffix}")
    nutrients = NutrientValues(
        calories=round(_num(nutriments, f"energy-kcal_{suffix}"), 1),
        protein_g=round(_num(nutriments, f"proteins_{suffix}"), 1),
        carbs_g=round(carbs, 1),
        fat_g=round(_num(nutriments, f"fat_{suffix}"), 1),
        sodium_mg=sodium_mg,
        fiber_g=round(fiber, 1),
        sugar_g=round(_num(nutriments, f"sugars_{suffix}"), 1),
        net_carbs_g=round(max(0.0, carbs - fiber), 1),
        saturated_fat_g=round(_num(nutriments, f"saturated-fat_{suffix}"), 1),
        cholesterol_mg=round(_num(nutriments, f"cholesterol_{suffix}") * 1000.0, 1),
    )

    return GroundedFoodCandidate(
        source="openfoodfacts",
        source_ref=barcode,
        name=str(product.get("product_name") or f"Barcode {barcode}").strip(),
        brand=str(product.get("brands")).strip() if product.get("brands") else None,
        serving_description=serving_desc,
        nutrients_per_serving=nutrients,
    )


def lookup_barcode_openfoodfacts(
    barcode: str,
    *,
    cache: NutritionCache | None = None,
    client: httpx.Client | None = None,
) -> GroundedFoodCandidate | None:
    clean = "".join(ch for ch in barcode if ch.isdigit())
    if len(clean) < 8:
        return None

    cache_key = f"off:{clean}"
    if cache is not None:
        cached = cache.get(cache_key)
        if cached is not None:
            return GroundedFoodCandidate.model_validate(cached)

    url = f"https://world.openfoodfacts.org/api/v2/product/{clean}.json"
    owns_client = client is None
    http = client or httpx.Client(
        timeout=10.0, headers={"User-Agent": OPENFOODFACTS_USER_AGENT}
    )
    try:
        resp = http.get(url)
        if resp.status_code != 200:
            return None
        data = resp.json()
        if data.get("status") != 1 or not isinstance(data.get("product"), dict):
            return None
        candidate = parse_openfoodfacts_product(clean, data["product"])
        if cache is not None:
            cache.set(cache_key, candidate.model_dump())
        return candidate
    except httpx.HTTPError, ValueError:
        return None
    finally:
        if owns_client:
            http.close()


_QTY_UNIT_RE = re.compile(
    r"\b(?:\d+(?:\.\d+)?|\d+/\d+|half|quarter|single|double|large|medium|small|mini|tall|grande|venti)?"
    r"\s*(?:fl\.?\s*oz|oz|ounces?|cups?|tbsp|tsp|tablespoons?|teaspoons?|grams?|g|kg|ml|l|liters?|lbs?|pounds?|servings?|cans?|bottles?|glasses?|bowls?|plates?|sides?|pieces?)\b",
    re.IGNORECASE,
)
_LEADING_NUM_RE = re.compile(r"^\s*(?:\d+(?:\.\d+)?|\d+/\d+)\s+", re.IGNORECASE)


def _clean_usda_query(raw: str) -> str:
    """Strip inline portion/container tokens so USDA matches the food instead of '16oz'."""
    cleaned = _QTY_UNIT_RE.sub(" ", raw)
    cleaned = _LEADING_NUM_RE.sub("", cleaned)
    cleaned = re.sub(r"\band\s+with\b|\bwith\b", " ", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ,.-")
    return cleaned or raw.strip()


def _extract_usda_nutrients(food: dict[str, Any]) -> tuple[NutrientValues, str]:
    """Parse USDA foodNutrients (reported per 100g/100mL) and scale to servingSize when present."""
    by_number: dict[str, float] = {}
    by_name: dict[str, float] = {}
    kcal_energy: float | None = None

    for fn in food.get("foodNutrients", []):
        if not isinstance(fn, dict):
            continue
        val = fn.get("value")
        if not isinstance(val, int | float) or val < 0:
            continue
        fval = float(val)
        num = str(fn.get("nutrientNumber") or "").strip()
        name = str(fn.get("nutrientName") or "").strip().lower()
        unit = str(fn.get("unitName") or "").strip().upper()

        if num in {"208", "957", "958"} or (name == "energy" and unit == "KCAL"):
            if unit == "KCAL" or not unit:
                kcal_energy = fval
            continue

        if num:
            by_number[num] = fval
        if name:
            by_name[name] = fval

    def pick(nums: tuple[str, ...], names: tuple[str, ...]) -> float:
        for num in nums:
            if num in by_number:
                return by_number[num]
        for name in names:
            if name in by_name:
                return by_name[name]
        return 0.0

    raw_calories = kcal_energy if kcal_energy is not None else 0.0
    raw_protein = pick(("203",), ("protein",))
    raw_fat = pick(("204",), ("total lipid (fat)",))
    raw_carbs = pick(("205",), ("carbohydrate, by difference",))
    raw_fiber = pick(("291",), ("fiber, total dietary",))
    raw_sugar = pick(
        ("269",),
        ("total sugars", "sugars, total including nlea", "sugars, total"),
    )
    raw_sodium = pick(("307",), ("sodium, na",))
    raw_sat_fat = pick(("606",), ("fatty acids, total saturated",))
    raw_chol = pick(("601",), ("cholesterol",))

    serving_size = food.get("servingSize")
    serving_unit_raw = str(food.get("servingSizeUnit") or "").strip()
    serving_unit_lower = serving_unit_raw.lower()
    if (
        isinstance(serving_size, int | float)
        and serving_size > 0
        and serving_unit_lower in {"g", "grm", "ml", "mlt"}
    ):
        scale = float(serving_size) / 100.0
        unit_label = "mL" if serving_unit_lower in {"ml", "mlt"} else "g"
        serving_num = (
            str(int(serving_size))
            if float(serving_size).is_integer()
            else f"{float(serving_size):.1f}"
        )
        serving_desc = f"{serving_num} {unit_label}"
    else:
        scale = 1.0
        serving_desc = "100 g reference"

    carbs = round(raw_carbs * scale, 1)
    fiber = round(raw_fiber * scale, 1)
    return (
        NutrientValues(
            calories=round(raw_calories * scale, 1),
            protein_g=round(raw_protein * scale, 1),
            carbs_g=carbs,
            fat_g=round(raw_fat * scale, 1),
            sodium_mg=round(raw_sodium * scale, 1),
            fiber_g=fiber,
            sugar_g=round(raw_sugar * scale, 1),
            net_carbs_g=round(max(0.0, carbs - fiber), 1),
            saturated_fat_g=round(raw_sat_fat * scale, 1),
            cholesterol_mg=round(raw_chol * scale, 1),
        ),
        serving_desc,
    )


def search_usda_foods(
    dish_query: str,
    api_key: str | None,
    *,
    page_size: int = 5,
    cache: NutritionCache | None = None,
    client: httpx.Client | None = None,
) -> list[GroundedFoodCandidate]:
    query = _clean_usda_query(dish_query)
    if not api_key or not query:
        return []

    cache_key = f"usda_v2:{query.lower()}:{page_size}"
    if cache is not None:
        cached = cache.get(cache_key)
        if isinstance(cached, list):
            return [GroundedFoodCandidate.model_validate(item) for item in cached]

    owns_client = client is None
    http = client or httpx.Client(timeout=10.0)
    try:
        resp = http.get(
            "https://api.nal.usda.gov/fdc/v1/foods/search",
            headers={"X-Api-Key": api_key},
            params={"query": query, "pageSize": page_size},
        )
        if resp.status_code != 200:
            return []
        data = resp.json()
        results: list[GroundedFoodCandidate] = []
        for food in data.get("foods", []):
            if not isinstance(food, dict):
                continue
            nutrients, serving_desc = _extract_usda_nutrients(food)
            results.append(
                GroundedFoodCandidate(
                    source="usda",
                    source_ref=str(food.get("fdcId", "")),
                    name=str(food.get("description") or query).strip(),
                    brand=(
                        str(food.get("brandOwner") or food.get("brandName")).strip()
                        if food.get("brandOwner") or food.get("brandName")
                        else None
                    ),
                    serving_description=serving_desc,
                    nutrients_per_serving=nutrients,
                )
            )
        if cache is not None:
            cache.set(cache_key, [r.model_dump() for r in results])
        return results
    except httpx.HTTPError, ValueError:
        return []
    finally:
        if owns_client:
            http.close()
