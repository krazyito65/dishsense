"""Open Food Facts, USDA FDC, custom-food, and dual-source conflict grounding."""

from __future__ import annotations

import json
import re
import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
from pydantic import BaseModel, Field

SODIUM_MG_PER_GRAM_SALT = 393.4
OPENFOODFACTS_USER_AGENT = "DishSense/0.1 (local-nutrition-worker)"
DEFAULT_CACHE_TTL_SECONDS = 30 * 24 * 3600  # 30 days

_QUERY_STOP_WORDS = frozenset(
    {"and", "the", "for", "with", "from", "have", "had", "ate", "some", "half", "side"}
)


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
    upc: str | None = None
    serving_grams: float | None = None
    per_100g: NutrientValues | None = None
    portions: list[str] = Field(default_factory=list)
    updated: str | None = None
    conflicts: list[str] = Field(default_factory=list)
    competing_options: list[str] = Field(default_factory=list)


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


def _opt_pos_float(raw: Any) -> float | None:
    if isinstance(raw, int | float) and raw > 0:
        return float(raw)
    if isinstance(raw, str):
        try:
            val = float(raw.strip())
            return val if val > 0 else None
        except ValueError:
            return None
    return None


def _scale_nutrients(per_100g: NutrientValues, grams: float) -> NutrientValues:
    factor = grams / 100.0
    carbs = round(per_100g.carbs_g * factor, 1)
    fiber = round(per_100g.fiber_g * factor, 1)
    return NutrientValues(
        calories=round(per_100g.calories * factor, 1),
        protein_g=round(per_100g.protein_g * factor, 1),
        carbs_g=carbs,
        fat_g=round(per_100g.fat_g * factor, 1),
        sodium_mg=round(per_100g.sodium_mg * factor, 1),
        fiber_g=fiber,
        sugar_g=round(per_100g.sugar_g * factor, 1),
        net_carbs_g=round(max(0.0, carbs - fiber), 1),
        saturated_fat_g=round(per_100g.saturated_fat_g * factor, 1),
        cholesterol_mg=round(per_100g.cholesterol_mg * factor, 1),
    )


def normalize_upc(raw: str | None) -> str | None:
    """Strip non-digits and leading zeros so UPC-A (12) and EAN-13 (13) merge cleanly."""
    if not raw:
        return None
    digits = "".join(ch for ch in str(raw) if ch.isdigit())
    if len(digits) < 6:
        return None
    return digits.lstrip("0") or None


def _format_updated_epoch(raw: Any) -> str | None:
    if isinstance(raw, int | float) and raw > 0:
        return datetime.fromtimestamp(float(raw), tz=UTC).strftime("%Y-%m-%d")
    return None


def _format_updated_date(raw: Any) -> str | None:
    if not isinstance(raw, str):
        return None
    text = raw.strip()
    if re.match(r"^\d{4}-\d{2}-\d{2}", text):
        return text[:10]
    match = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{4})$", text)
    if match:
        return f"{match.group(3)}-{int(match.group(1)):02d}-{int(match.group(2)):02d}"
    return None


def _has_off_kcal(nutriments: dict[str, Any]) -> bool:
    for key in ("energy-kcal_100g", "energy_100g", "energy-kcal_serving"):
        val = nutriments.get(key)
        if isinstance(val, int | float) and val >= 0:
            return True
    return False


_NON_ALCOHOLIC_RE = re.compile(
    r"\b(?:root\s+beer|ginger\s+(?:beer|ale)|cream\s+soda|seltzer\s+water|"
    r"non[- ]?alcoholic|alcohol[- ]?free|0\.0%|mocktail|vinegar|cooking\s+wine|"
    r"battered|ice\s+cream|gelato|sorbet)\b",
    re.IGNORECASE,
)

_ALCOHOL_RE = re.compile(
    r"\b(?:vodka|whiskey|whisky|bourbon|gin|rum|tequila|brandy|cognac|scotch|liqueur|"
    r"wine|beer|lager|ipa|ale|stout|porter|pilsner|hefeweizen|witbier|kolsch|bock|"
    r"draft|draught|cider|seltzer|champagne|prosecco|sake|soju|mezcal|schnapps|"
    r"absinthe|cocktail|margarita|mojito|blue\s+moon|modelo|corona|budweiser|"
    r"bud\s+light|coors|miller\s+(?:lite|high\s+life|genuine)|heineken|michelob|"
    r"shiner|guinness|dos\s+equis|stella\s+artois|sam\s+adams|samuel\s+adams|"
    r"yuengling|pacifico|white\s+claw|truly\s+(?:hard|seltzer|unruly|vodka)|"
    r"high\s+noon|old\s+fashioned|martini|negroni|paloma|mimosa|sangria|daiquiri|"
    r"manhattan|cosmopolitan|spritz|aperol|bloody\s+mary|long\s+island|moscow\s+mule|"
    r"pina\s+colada|mai\s+tai|bellini|michelada|chelada|gin\s+and\s+tonic|"
    r"rum\s+and\s+coke|whiskey\s+sour)\b",
    re.IGNORECASE,
)


def is_likely_alcoholic(
    name: str,
    brand: str | None = None,
    nutriments: dict[str, Any] | None = None,
) -> bool:
    """Return True when a product appears to contain alcohol (exempt from 0-macro kcal clamp)."""
    if nutriments:
        for key in ("alcohol_100g", "alcohol_serving", "alcohol"):
            val = nutriments.get(key)
            if isinstance(val, int | float) and float(val) > 0.5:
                return True
    haystack = f"{brand or ''} {name}"
    if _NON_ALCOHOLIC_RE.search(haystack):
        return False
    return bool(_ALCOHOL_RE.search(haystack))


def _extract_off_nutrients(
    nutriments: dict[str, Any],
    suffix: str,
    *,
    is_alcoholic: bool = False,
) -> NutrientValues:
    raw_kcal = nutriments.get(f"energy-kcal_{suffix}")
    raw_kj_explicit = nutriments.get(f"energy-kj_{suffix}")
    energy_unit = str(nutriments.get("energy_unit") or "").strip().lower()
    raw_energy_fallback = nutriments.get(f"energy_{suffix}")
    kj_val: float | None = None
    if isinstance(raw_kj_explicit, int | float) and raw_kj_explicit >= 0:
        kj_val = float(raw_kj_explicit)
    elif (
        isinstance(raw_energy_fallback, int | float)
        and raw_energy_fallback >= 0
        and energy_unit in {"kj", ""}
    ):
        kj_val = float(raw_energy_fallback)

    if isinstance(raw_kcal, int | float) and raw_kcal >= 0:
        calories = float(raw_kcal)
    elif kj_val is not None:
        calories = kj_val / 4.184
    else:
        calories = 0.0

    sodium_g = _num(nutriments, f"sodium_{suffix}")
    if sodium_g > 0:
        sodium_mg = round(sodium_g * 1000.0, 1)
    else:
        salt_g = _num(nutriments, f"salt_{suffix}")
        sodium_mg = round(salt_g * SODIUM_MG_PER_GRAM_SALT, 1)

    protein = _num(nutriments, f"proteins_{suffix}")
    carbs = _num(nutriments, f"carbohydrates_{suffix}")
    fat = _num(nutriments, f"fat_{suffix}")
    fiber = _num(nutriments, f"fiber_{suffix}")

    if not is_alcoholic:
        macro_kcal = 4.0 * protein + 4.0 * carbs + 9.0 * fat
        if protein == 0 and carbs == 0 and fat == 0 and calories > 15.0:
            calories = 0.0
        elif kj_val is not None:
            kj_kcal = kj_val / 4.184
            if abs(calories - macro_kcal) > max(50.0, macro_kcal * 0.5) and abs(
                kj_kcal - macro_kcal
            ) < abs(calories - macro_kcal) * 0.5:
                calories = kj_kcal

    return NutrientValues(
        calories=round(calories, 1),
        protein_g=round(protein, 1),
        carbs_g=round(carbs, 1),
        fat_g=round(fat, 1),
        sodium_mg=sodium_mg,
        fiber_g=round(fiber, 1),
        sugar_g=round(_num(nutriments, f"sugars_{suffix}"), 1),
        net_carbs_g=round(max(0.0, carbs - fiber), 1),
        saturated_fat_g=round(_num(nutriments, f"saturated-fat_{suffix}"), 1),
        cholesterol_mg=round(_num(nutriments, f"cholesterol_{suffix}") * 1000.0, 1),
    )


def _normalize_serving_text(text: str) -> str:
    """Round 3+ decimal numbers so LLMs don't mistake '499.792 g' for European '499,792 g'."""
    return re.sub(
        r"(?<!\d)(\d+\.\d{3,})(?!\d)",
        lambda m: f"{round(float(m.group(1)), 1):.1f}",
        text,
    )


def parse_openfoodfacts_product(barcode: str, product: dict[str, Any]) -> GroundedFoodCandidate:
    """Normalize an Open Food Facts v2 product dict into per-100g and per-serving nutrients.

    Handles products that report `salt_*` instead of sodium and computes `per_serving`
    in Python from `per_100g * serving_quantity / 100` when explicit serving fields are absent.
    """
    nutriments = product.get("nutriments") or {}
    if not isinstance(nutriments, dict):
        nutriments = {}

    clean_code = "".join(ch for ch in barcode if ch.isdigit()) or barcode
    prod_name = str(product.get("product_name") or f"Barcode {clean_code}").strip()
    prod_brand = str(product.get("brands")).strip() if product.get("brands") else None
    alcoholic = is_likely_alcoholic(prod_name, prod_brand, nutriments)

    has_100g = "energy-kcal_100g" in nutriments or "energy_100g" in nutriments
    has_serving = "energy-kcal_serving" in nutriments or "proteins_serving" in nutriments
    serving_grams = _opt_pos_float(product.get("serving_quantity"))
    serving_text_raw = str(product.get("serving_size") or "").strip()

    per_100g: NutrientValues | None = (
        _extract_off_nutrients(nutriments, "100g", is_alcoholic=alcoholic) if has_100g else None
    )

    if has_serving:
        nutrients_per_serving = _extract_off_nutrients(
            nutriments, "serving", is_alcoholic=alcoholic
        )
        serving_desc = serving_text_raw or (
            f"{int(serving_grams) if serving_grams.is_integer() else f'{serving_grams:.1f}'} g"
            if serving_grams
            else "1 serving"
        )
        if per_100g is None and serving_grams is not None:
            per_100g = _scale_nutrients(nutrients_per_serving, 100.0 * (100.0 / serving_grams))
    elif per_100g is not None and serving_grams is not None:
        nutrients_per_serving = _scale_nutrients(per_100g, serving_grams)
        grams_label = (
            f"{int(serving_grams)} g" if serving_grams.is_integer() else f"{serving_grams:.1f} g"
        )
        serving_desc = serving_text_raw or grams_label
    elif per_100g is not None:
        nutrients_per_serving = per_100g
        serving_desc = "100 g"
    else:
        nutrients_per_serving = _extract_off_nutrients(
            nutriments, "100g", is_alcoholic=alcoholic
        )
        serving_desc = "100 g"

    return GroundedFoodCandidate(
        source="openfoodfacts",
        source_ref=clean_code,
        upc=normalize_upc(clean_code),
        name=prod_name,
        brand=prod_brand,
        serving_description=_normalize_serving_text(serving_desc),
        serving_grams=serving_grams,
        nutrients_per_serving=nutrients_per_serving,
        per_100g=per_100g,
        updated=_format_updated_epoch(product.get("last_modified_t")),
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

    cache_key = f"off_v4:{clean}"
    if cache is not None:
        cached = cache.get(cache_key)
        if cached is not None:
            return GroundedFoodCandidate.model_validate(cached)

    url = f"https://world.openfoodfacts.org/api/v2/product/{clean}.json"
    owns_client = client is None
    http = client or httpx.Client(
        timeout=15.0, headers={"User-Agent": OPENFOODFACTS_USER_AGENT}
    )
    try:
        resp = http.get(url)
        if resp.status_code != 200:
            return None
        data = resp.json()
        if data.get("status") != 1 or not isinstance(data.get("product"), dict):
            return None
        product = data["product"]
        nutriments = product.get("nutriments") or {}
        if isinstance(nutriments, dict) and nutriments and not _has_off_kcal(nutriments):
            return None
        candidate = parse_openfoodfacts_product(clean, product)
        if cache is not None:
            cache.set(cache_key, candidate.model_dump())
        return candidate
    except (httpx.HTTPError, ValueError):
        return None
    finally:
        if owns_client:
            http.close()


def _off_get_with_retry(
    http: httpx.Client,
    url: str,
    params: dict[str, Any],
    retry_delays: tuple[float, ...],
) -> httpx.Response | None:
    attempts = len(retry_delays) + 1
    for attempt in range(attempts):
        resp = http.get(url, params=params)
        if resp.status_code < 500:
            return resp
        if attempt < len(retry_delays):
            delay = retry_delays[attempt]
            if delay > 0:
                time.sleep(delay)
    return None


def search_openfoodfacts(
    query: str,
    *,
    page_size: int = 6,
    cache: NutritionCache | None = None,
    client: httpx.Client | None = None,
    retry_delays: tuple[float, ...] = (2.0, 4.0),
) -> list[GroundedFoodCandidate]:
    """Search Open Food Facts products with 5xx retries and >3-word fallback."""
    cleaned = _clean_usda_query(query)
    if not cleaned:
        return []

    cache_key = f"off_search_v3:{cleaned.lower()}:{page_size}"
    if cache is not None:
        cached = cache.get(cache_key)
        if isinstance(cached, list):
            return [GroundedFoodCandidate.model_validate(item) for item in cached]

    url = "https://world.openfoodfacts.org/cgi/search.pl"
    owns_client = client is None
    http = client or httpx.Client(
        timeout=20.0, headers={"User-Agent": OPENFOODFACTS_USER_AGENT}
    )

    try:
        words = cleaned.split()
        queries_to_try = [cleaned]
        if len(words) > 3:
            queries_to_try.append(" ".join(words[:-1]))

        results: list[GroundedFoodCandidate] = []
        for q_text in queries_to_try:
            params = {
                "search_terms": q_text,
                "search_simple": 1,
                "action": "process",
                "json": 1,
                "page_size": page_size,
                "sort_by": "unique_scans_n",
                "fields": (
                    "code,product_name,brands,serving_size,"
                    "serving_quantity,nutriments,last_modified_t"
                ),
            }
            resp = _off_get_with_retry(http, url, params, retry_delays)
            if resp is None or resp.status_code != 200:
                continue
            data = resp.json()
            products = data.get("products", [])
            if not isinstance(products, list):
                continue
            parsed_batch: list[GroundedFoodCandidate] = []
            for prod in products:
                if not isinstance(prod, dict):
                    continue
                nutriments = prod.get("nutriments") or {}
                if not isinstance(nutriments, dict) or not _has_off_kcal(nutriments):
                    continue
                code = str(prod.get("code") or "").strip()
                if not code:
                    continue
                parsed_batch.append(parse_openfoodfacts_product(code, prod))
            if parsed_batch:
                results = parsed_batch
                break

        if cache is not None:
            cache.set(cache_key, [r.model_dump() for r in results])
        return results
    except (httpx.HTTPError, ValueError):
        return []
    finally:
        if owns_client:
            http.close()


_QTY_UNIT_RE = re.compile(
    r"\b(?:\d+(?:\.\d+)?|\d+/\d+|half|quarter|single|double|large|medium|small|mini|tall|grande|venti)"
    r"\s*(?:fl\.?\s*oz|oz|ounces?|cups?|tbsp|tsp|tablespoons?|teaspoons?|grams?|g|kg|ml|l|liters?|"
    r"lbs?|pounds?|servings?|cans?|bottles?|glasses?|bowls?|plates?|sides?|pieces?)\b",
    re.IGNORECASE,
)
_STANDALONE_UNIT_RE = re.compile(
    r"\b(?:fl\.?\s*oz|ounces?|tbsp|tsp|tablespoons?|teaspoons?|grams?|kg|ml|liters?|lbs?|pounds?|servings?)\b",
    re.IGNORECASE,
)
_LEADING_NUM_RE = re.compile(r"^\s*(?:\d+(?:\.\d+)?|\d+/\d+)\s+", re.IGNORECASE)


def _clean_usda_query(raw: str) -> str:
    """Strip inline portion/container tokens so USDA matches the food instead of '16oz'."""
    cleaned = _QTY_UNIT_RE.sub(" ", raw)
    cleaned = _STANDALONE_UNIT_RE.sub(" ", cleaned)
    cleaned = _LEADING_NUM_RE.sub("", cleaned)
    cleaned = re.sub(r"\band\s+with\b|\bwith\b", " ", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ,.-")
    return cleaned or raw.strip()


def _extract_usda_nutrients(
    food: dict[str, Any],
) -> tuple[NutrientValues, NutrientValues, str, float | None]:
    """Parse USDA foodNutrients (per 100g/100mL) and compute scaled per-serving values."""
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

    per_100g = NutrientValues(
        calories=round(raw_calories, 1),
        protein_g=round(raw_protein, 1),
        carbs_g=round(raw_carbs, 1),
        fat_g=round(raw_fat, 1),
        sodium_mg=round(raw_sodium, 1),
        fiber_g=round(raw_fiber, 1),
        sugar_g=round(raw_sugar, 1),
        net_carbs_g=round(max(0.0, raw_carbs - raw_fiber), 1),
        saturated_fat_g=round(raw_sat_fat, 1),
        cholesterol_mg=round(raw_chol, 1),
    )

    serving_size = food.get("servingSize")
    serving_unit_raw = str(food.get("servingSizeUnit") or "").strip()
    serving_unit_lower = serving_unit_raw.lower()
    household_text = str(food.get("householdServingFullText") or "").strip()
    serving_grams: float | None = None

    if (
        isinstance(serving_size, int | float)
        and serving_size > 0
        and serving_unit_lower in {"g", "grm", "ml", "mlt"}
    ):
        serving_grams = float(serving_size)
        per_serving = _scale_nutrients(per_100g, serving_grams)
        unit_label = "mL" if serving_unit_lower in {"ml", "mlt"} else "g"
        serving_num = (
            str(int(serving_grams))
            if serving_grams.is_integer()
            else f"{serving_grams:.1f}"
        )
        metric_desc = f"{serving_num} {unit_label}"
        serving_desc = (
            f"{household_text} = {metric_desc}"
            if household_text and household_text.lower() != metric_desc.lower()
            else metric_desc
        )
    else:
        per_serving = per_100g
        serving_desc = household_text or "100 g reference"

    return per_serving, per_100g, serving_desc, serving_grams


def _parse_usda_food(food: dict[str, Any], fallback_name: str) -> GroundedFoodCandidate:
    nutrients, per_100g, serving_desc, serving_grams = _extract_usda_nutrients(food)
    updated = _format_updated_date(food.get("modifiedDate")) or _format_updated_date(
        food.get("publicationDate")
    )
    return GroundedFoodCandidate(
        source="usda",
        source_ref=str(food.get("fdcId", "")),
        upc=normalize_upc(str(food.get("gtinUpc")) if food.get("gtinUpc") else None),
        name=str(food.get("description") or fallback_name).strip(),
        brand=(
            str(food.get("brandOwner") or food.get("brandName")).strip()
            if food.get("brandOwner") or food.get("brandName")
            else None
        ),
        serving_description=serving_desc,
        serving_grams=serving_grams,
        nutrients_per_serving=nutrients,
        per_100g=per_100g,
        updated=updated,
    )


def search_usda_foods(
    dish_query: str,
    api_key: str | None,
    *,
    page_size: int = 5,
    data_type: str | None = None,
    cache: NutritionCache | None = None,
    client: httpx.Client | None = None,
) -> list[GroundedFoodCandidate]:
    query = _clean_usda_query(dish_query)
    if not api_key or not query:
        return []

    dt_key = data_type or "all"
    cache_key = f"usda_v3:{dt_key}:{query.lower()}:{page_size}"
    if cache is not None:
        cached = cache.get(cache_key)
        if isinstance(cached, list):
            return [GroundedFoodCandidate.model_validate(item) for item in cached]

    owns_client = client is None
    http = client or httpx.Client(timeout=15.0)
    try:
        params: dict[str, Any] = {"query": query, "pageSize": page_size}
        if data_type:
            params["dataType"] = data_type
        resp = http.get(
            "https://api.nal.usda.gov/fdc/v1/foods/search",
            headers={"X-Api-Key": api_key},
            params=params,
        )
        if resp.status_code != 200:
            return []
        data = resp.json()
        results: list[GroundedFoodCandidate] = []
        for food in data.get("foods", []):
            if not isinstance(food, dict):
                continue
            results.append(_parse_usda_food(food, query))
        if cache is not None:
            cache.set(cache_key, [r.model_dump() for r in results])
        return results
    except (httpx.HTTPError, ValueError):
        return []
    finally:
        if owns_client:
            http.close()


def lookup_barcode_usda(
    barcode: str,
    api_key: str | None,
    *,
    cache: NutritionCache | None = None,
    client: httpx.Client | None = None,
) -> GroundedFoodCandidate | None:
    target_upc = normalize_upc(barcode)
    if not api_key or not target_upc:
        return None
    hits = search_usda_foods(
        barcode,
        api_key,
        page_size=5,
        data_type="Branded",
        cache=cache,
        client=client,
    )
    for hit in hits:
        if hit.upc == target_upc:
            return hit
    return None


def _fmt_option_line(c: GroundedFoodCandidate) -> str:
    tag = f"{c.source}, {c.updated}" if c.updated else c.source
    n = c.nutrients_per_serving
    return (
        f"[{tag}] {c.serving_description}: "
        f"{int(round(n.calories))} kcal, {n.protein_g}g P, {int(round(n.sodium_mg))}mg Na"
    )


def detect_group_conflicts(
    candidates: list[GroundedFoodCandidate],
) -> tuple[list[str], list[str]]:
    """Detect material nutrient or serving-size discrepancies across sources for one UPC."""
    if len(candidates) < 2:
        return [], []

    conflicts: list[str] = []
    checks: tuple[tuple[str, str, float, str], ...] = (
        ("calories", "kcal", 10.0, ""),
        ("protein_g", "protein", 2.0, "g"),
        ("sodium_mg", "sodium", 15.0, "mg"),
    )
    with_100g = [c for c in candidates if c.per_100g is not None]
    if len(with_100g) >= 2:
        for field, label, min_gap, unit in checks:
            vals = [float(getattr(c.per_100g, field)) for c in with_100g if c.per_100g]
            lo, hi = min(vals), max(vals)
            if (hi - lo) >= min_gap and (lo == 0 or hi > lo * 1.2):
                conflicts.append(
                    f"{label}/100g differs ({round(lo, 1)} vs {round(hi, 1)}{unit})"
                )

    serving_sizes = [c.serving_grams for c in candidates if c.serving_grams is not None]
    if serving_sizes and len(serving_sizes) < len(candidates):
        conflicts.append("missing serving size on one source")
    elif len(serving_sizes) >= 2:
        lo_g, hi_g = min(serving_sizes), max(serving_sizes)
        if (hi_g - lo_g) >= 5.0 and hi_g > lo_g * 1.1:
            conflicts.append(
                f"serving size differs ({round(lo_g, 1)}g vs {round(hi_g, 1)}g)"
            )

    options = [_fmt_option_line(c) for c in candidates[:4]] if conflicts else []
    return conflicts, options


def _pick_newest(candidates: list[GroundedFoodCandidate]) -> GroundedFoodCandidate:
    return max(
        candidates,
        key=lambda c: (
            c.updated or "",
            1 if c.serving_grams is not None else 0,
            1 if c.source == "openfoodfacts" else 0,
        ),
    )


def _merge_upc_group(candidates: list[GroundedFoodCandidate]) -> GroundedFoodCandidate:
    deduped: list[GroundedFoodCandidate] = []
    seen_refs: set[tuple[str, str]] = set()
    for c in candidates:
        key = (c.source, c.source_ref)
        if key in seen_refs:
            continue
        seen_refs.add(key)
        deduped.append(c)
    winner = _pick_newest(deduped)
    updates: dict[str, Any] = {}
    if not (winner.brand and winner.brand.strip()):
        inherited_brand = next(
            (c.brand.strip() for c in deduped if c.brand and c.brand.strip()),
            None,
        )
        if inherited_brand:
            updates["brand"] = inherited_brand
    conflicts, options = detect_group_conflicts(deduped)
    if conflicts:
        updates["conflicts"] = conflicts
        updates["competing_options"] = options
    if not updates:
        return winner
    return winner.model_copy(update=updates)


def _word_tokens(text: str) -> set[str]:
    return {
        tok
        for tok in re.findall(r"[a-z0-9]+", text.lower())
        if len(tok) >= 2 and tok not in _QUERY_STOP_WORDS
    }


def _match_score(query_tokens: list[str], candidate: GroundedFoodCandidate) -> float:
    if not query_tokens:
        return 0.0
    hay_words = re.findall(
        r"[a-z0-9]+",
        f"{candidate.brand or ''} {candidate.name}".lower(),
    )
    matched = sum(
        1 for q_tok in query_tokens if any(word.startswith(q_tok) for word in hay_words)
    )
    return matched / len(query_tokens)


def lookup_barcode_dual(
    barcode: str,
    *,
    api_key: str | None = None,
    cache: NutritionCache | None = None,
    client: httpx.Client | None = None,
) -> GroundedFoodCandidate | None:
    """Check both Open Food Facts and USDA Branded for a barcode and flag disagreements."""
    candidates: list[GroundedFoodCandidate] = []
    if client is not None:
        off_hit = lookup_barcode_openfoodfacts(barcode, cache=cache, client=client)
        usda_hit = lookup_barcode_usda(barcode, api_key, cache=cache, client=client)
        if off_hit is not None:
            candidates.append(off_hit)
        if usda_hit is not None:
            candidates.append(usda_hit)
    else:
        with ThreadPoolExecutor(max_workers=2) as pool:
            f_off = pool.submit(lookup_barcode_openfoodfacts, barcode, cache=cache)
            f_usda = pool.submit(lookup_barcode_usda, barcode, api_key, cache=cache)
            for fut in (f_off, f_usda):
                try:
                    hit = fut.result()
                    if hit is not None:
                        candidates.append(hit)
                except Exception:
                    continue

    if not candidates:
        return None
    return _merge_upc_group(candidates)


def search_branded_foods(
    query: str,
    *,
    api_key: str | None = None,
    limit: int = 4,
    cache: NutritionCache | None = None,
    client: httpx.Client | None = None,
    retry_delays: tuple[float, ...] = (2.0, 4.0),
) -> list[GroundedFoodCandidate]:
    """Search Open Food Facts and USDA Branded in parallel, cross-check UPCs, flag conflicts."""
    cleaned = _clean_usda_query(query)
    if not cleaned:
        return []

    off_hits: list[GroundedFoodCandidate] = []
    usda_hits: list[GroundedFoodCandidate] = []

    if client is not None:
        off_hits = search_openfoodfacts(
            cleaned,
            page_size=6,
            cache=cache,
            client=client,
            retry_delays=retry_delays,
        )
        if api_key:
            usda_hits = search_usda_foods(
                cleaned,
                api_key,
                page_size=6,
                data_type="Branded",
                cache=cache,
                client=client,
            )
    else:
        with ThreadPoolExecutor(max_workers=2) as pool:
            f_off = pool.submit(
                search_openfoodfacts,
                cleaned,
                page_size=6,
                cache=cache,
                retry_delays=retry_delays,
            )
            f_usda = (
                pool.submit(
                    search_usda_foods,
                    cleaned,
                    api_key,
                    page_size=6,
                    data_type="Branded",
                    cache=cache,
                )
                if api_key
                else None
            )
            try:
                off_hits = f_off.result()
            except Exception:
                off_hits = []
            if f_usda is not None:
                try:
                    usda_hits = f_usda.result()
                except Exception:
                    usda_hits = []

    # Cross-check up to 3 USDA Branded UPCs missing from OFF search results.
    off_upcs = {c.upc for c in off_hits if c.upc}
    checked = 0
    cross_hits: list[GroundedFoodCandidate] = []
    for u_hit in usda_hits:
        if checked >= 3:
            break
        if u_hit.upc and u_hit.upc not in off_upcs:
            checked += 1
            off_upcs.add(u_hit.upc)
            barcode_hit = lookup_barcode_openfoodfacts(
                u_hit.upc, cache=cache, client=client
            )
            if barcode_hit is not None:
                cross_hits.append(barcode_hit)

    groups: dict[str, list[GroundedFoodCandidate]] = {}
    singleton_idx = 0
    for item in [*off_hits, *cross_hits, *usda_hits]:
        if item.upc:
            group_key = f"upc:{item.upc}"
        else:
            singleton_idx += 1
            group_key = f"single:{item.source}:{item.source_ref}:{singleton_idx}"
        groups.setdefault(group_key, []).append(item)

    q_tokens = list(_word_tokens(cleaned))
    ranked: list[tuple[float, int, GroundedFoodCandidate]] = []
    for members in groups.values():
        merged = _merge_upc_group(members)
        score = _match_score(q_tokens, merged)
        source_count = len({m.source for m in members})
        ranked.append((score, source_count, merged))

    ranked.sort(key=lambda t: (t[0], t[1]), reverse=True)
    return [item for _, _, item in ranked if not is_incomplete_off_candidate(item)][:limit]


_BRAND_STOP_WORDS = frozenset(
    {
        "foods",
        "food",
        "inc",
        "llc",
        "co",
        "corp",
        "company",
        "brand",
        "brands",
        "usa",
        "the",
        "and",
        "of",
        "ready",
        "set",
        "cook",
    }
)
_GENERIC_BRAND_WORDS = frozenset(
    {
        "thai",
        "chinese",
        "mexican",
        "indian",
        "italian",
        "japanese",
        "korean",
        "greek",
        "mediterranean",
        "american",
        "vietnamese",
        "asian",
        "french",
        "spanish",
        "latin",
        "restaurant",
        "restaurants",
        "kitchen",
        "house",
        "grill",
        "cafe",
        "bistro",
        "express",
        "market",
        "bakery",
        "deli",
        "farm",
        "farms",
        "garden",
        "fresh",
        "organic",
        "natural",
        "classic",
        "original",
        "authentic",
        "gourmet",
        "real",
        "simple",
        "simply",
        "select",
        "choice",
        "quality",
        "taste",
        "flavors",
        "flavor",
        "spice",
        "spices",
        "curry",
        "rice",
        "noodle",
        "noodles",
        "pizza",
        "taco",
        "tacos",
        "burger",
        "burgers",
        "chicken",
        "beef",
        "pork",
        "fish",
        "seafood",
        "sushi",
        "wrap",
        "wraps",
        "sandwich",
        "sandwiches",
        "bowl",
        "bowls",
        "salad",
        "salads",
        "soup",
        "soups",
        "bar",
        "bars",
        "snacks",
        "snack",
        "meals",
        "meal",
        "town",
        "local",
        "home",
        "homestyle",
    }
)
_BRAND_ALIASES: dict[str, str] = {
    "coke": "coca",
    "mcd": "mcdonald",
    "mcdonalds": "mcdonald",
    "cfa": "chick",
    "sbux": "starbucks",
}


def is_incomplete_off_candidate(candidate: GroundedFoodCandidate) -> bool:
    """Detect crowdsourced Open Food Facts entries missing most core micronutrients."""
    if candidate.source != "openfoodfacts":
        return False
    n = candidate.nutrients_per_serving
    if n.calories < 150.0 or n.protein_g < 5.0 or n.sodium_mg != 0.0:
        return False
    zero_count = sum(
        1 for val in (n.fiber_g, n.sugar_g, n.saturated_fat_g, n.cholesterol_mg) if val == 0.0
    )
    return zero_count >= 3


def brand_matches_user_input(
    candidate: GroundedFoodCandidate,
    user_text: str,
    restaurant: str | None = None,
) -> bool:
    """Keep brandless hits (unless a named restaurant is expected) or distinctive brand matches."""
    if not candidate.brand or not candidate.brand.strip():
        if restaurant and restaurant.strip():
            rest_tokens = {t for t in _word_tokens(restaurant) if t not in _BRAND_STOP_WORDS}
            if rest_tokens:
                cand_name_tokens = set(_word_tokens(candidate.name))
                distinctive_rest = rest_tokens - _GENERIC_BRAND_WORDS
                if distinctive_rest:
                    return bool(distinctive_rest & cand_name_tokens)
                return len(rest_tokens) >= 2 and rest_tokens.issubset(cand_name_tokens)
        return True
    brand_tokens = {t for t in _word_tokens(candidate.brand) if t not in _BRAND_STOP_WORDS}
    if not brand_tokens:
        return False
    user_tokens = set(_word_tokens(f"{user_text} {restaurant or ''}"))
    for alias, expanded in _BRAND_ALIASES.items():
        if alias in user_tokens:
            user_tokens.add(expanded)
    matched = brand_tokens & user_tokens
    if not matched:
        return False
    distinctive_brand = brand_tokens - _GENERIC_BRAND_WORDS
    if distinctive_brand:
        return bool(distinctive_brand & matched)
    return len(brand_tokens) >= 2 and brand_tokens.issubset(user_tokens)


_GENERIC_CONTAINER_WORDS = frozenset(
    {
        "sandwich",
        "meal",
        "food",
        "order",
        "item",
        "combo",
        "plate",
        "dish",
        "entree",
        "lunch",
        "dinner",
        "breakfast",
        "snack",
        "serving",
        "one",
        "two",
        "three",
    }
)


def match_custom_foods(
    query: str,
    barcodes: list[str],
    custom_foods: list[dict[str, Any]],
    *,
    restaurant: str | None = None,
    limit: int = 4,
) -> list[GroundedFoodCandidate]:
    """Match user's saved custom foods (exact normalized barcode first, then word overlap)."""
    if not custom_foods:
        return []
    target_upcs = {u for b in barcodes if (u := normalize_upc(b)) is not None}
    query_tokens = _word_tokens(f"{query} {restaurant or ''}")

    scored: list[tuple[int, int, GroundedFoodCandidate]] = []
    for cf in custom_foods:
        name = str(cf.get("name") or "").strip()
        if not name:
            continue
        brand = str(cf.get("brand")).strip() if cf.get("brand") else None
        serving_desc = str(cf.get("servingDescription") or "1 serving")
        raw_bc = str(cf.get("barcode") or "").strip()
        cf_upc = normalize_upc(raw_bc) if raw_bc else None
        name_tokens = _word_tokens(name)
        brand_tokens = {t for t in _word_tokens(brand or "") if t not in _BRAND_STOP_WORDS}
        desc_tokens = _word_tokens(f"{name} {serving_desc}")
        combined_tokens = _word_tokens(f"{name} {brand or ''} {serving_desc}")

        priority = 0
        if cf_upc and cf_upc in target_upcs:
            priority = 3
        elif name_tokens and name_tokens.issubset(query_tokens):
            priority = 2
        elif query_tokens and query_tokens.issubset(combined_tokens):
            priority = 1
        elif brand_tokens and brand_tokens.issubset(query_tokens):
            non_brand_query = query_tokens - brand_tokens - _GENERIC_CONTAINER_WORDS
            overlap = non_brand_query & desc_tokens
            if len(overlap) >= 2 or (len(overlap) == 1 and len(next(iter(overlap))) >= 4):
                priority = 1
        if priority == 0:
            continue

        raw_nutrients = cf.get("nutrients") or {}
        if not isinstance(raw_nutrients, dict):
            raw_nutrients = {}
        nutrients = NutrientValues(
            calories=round(_num(raw_nutrients, "calories"), 1),
            protein_g=round(_num(raw_nutrients, "protein_g"), 1),
            carbs_g=round(_num(raw_nutrients, "carbs_g"), 1),
            fat_g=round(_num(raw_nutrients, "fat_g"), 1),
            sodium_mg=round(_num(raw_nutrients, "sodium_mg"), 1),
            fiber_g=round(_num(raw_nutrients, "fiber_g"), 1),
            sugar_g=round(_num(raw_nutrients, "sugar_g"), 1),
            net_carbs_g=round(_num(raw_nutrients, "net_carbs_g"), 1),
            saturated_fat_g=round(_num(raw_nutrients, "saturated_fat_g"), 1),
            cholesterol_mg=round(_num(raw_nutrients, "cholesterol_mg"), 1),
        )
        serving_grams = _opt_pos_float(cf.get("servingGrams"))
        candidate = GroundedFoodCandidate(
            source="custom",
            source_ref=str(cf.get("id") or name),
            name=name,
            brand=brand,
            upc=cf_upc,
            serving_description=serving_desc,
            serving_grams=serving_grams,
            nutrients_per_serving=nutrients,
            updated=_format_updated_date(cf.get("updatedAtUtc")),
        )
        scored.append((priority, len(name_tokens), candidate))

    scored.sort(key=lambda t: (t[0], t[1]), reverse=True)
    return [item for _, _, item in scored[:limit]]
