"""Open Food Facts & USDA FoodData Central grounding with local SQLite TTL cache."""

from __future__ import annotations

import json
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


def search_usda_foods(
    dish_query: str,
    api_key: str | None,
    *,
    page_size: int = 5,
    cache: NutritionCache | None = None,
    client: httpx.Client | None = None,
) -> list[GroundedFoodCandidate]:
    query = dish_query.strip()
    if not api_key or not query:
        return []

    cache_key = f"usda:{query.lower()}:{page_size}"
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
            nutrient_map: dict[str, float] = {}
            for fn in food.get("foodNutrients", []):
                if isinstance(fn, dict) and fn.get("nutrientName"):
                    val = fn.get("value")
                    if isinstance(val, int | float) and val >= 0:
                        nutrient_map[str(fn["nutrientName"]).lower()] = float(val)

            carbs = nutrient_map.get("carbohydrate, by difference", 0.0)
            fiber = nutrient_map.get("fiber, total dietary", 0.0)
            serving_size = food.get("servingSize")
            serving_unit = food.get("servingSizeUnit") or "g"
            serving_desc = (
                f"{serving_size} {serving_unit}" if serving_size else "100 g reference"
            )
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
                    nutrients_per_serving=NutrientValues(
                        calories=round(nutrient_map.get("energy", 0.0), 1),
                        protein_g=round(nutrient_map.get("protein", 0.0), 1),
                        carbs_g=round(carbs, 1),
                        fat_g=round(nutrient_map.get("total lipid (fat)", 0.0), 1),
                        sodium_mg=round(nutrient_map.get("sodium, na", 0.0), 1),
                        fiber_g=round(fiber, 1),
                        sugar_g=round(nutrient_map.get("sugars, total including nlea", 0.0), 1),
                        net_carbs_g=round(max(0.0, carbs - fiber), 1),
                        saturated_fat_g=round(
                            nutrient_map.get("fatty acids, total saturated", 0.0), 1
                        ),
                        cholesterol_mg=round(nutrient_map.get("cholesterol", 0.0), 1),
                    ),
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
