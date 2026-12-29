"""Read-only offline SQLite FTS5 search against USDA FNDDS / SR Legacy / Foundation."""

from __future__ import annotations

import re
import sqlite3
from pathlib import Path

from .nutrition_grounding import GroundedFoodCandidate, NutrientValues, _clean_usda_query

_STOP_WORDS = frozenset(
    {
        "and",
        "the",
        "for",
        "with",
        "from",
        "have",
        "had",
        "ate",
        "some",
        "half",
        "side",
        "double",
        "triple",
        "extra",
        "single",
        "one",
        "two",
        "three",
        "regular",
        "large",
        "medium",
        "small",
        "other",
        "of",
        "rest",
        "remaining",
        "piece",
        "pieces",
        "order",
        "serving",
        "servings",
        "box",
        "pack",
        "bag",
        "bottle",
        "can",
        "cup",
        "cups",
        "pint",
        "pints",
        "oz",
        "lb",
        "no",
        "without",
        "in",
        "on",
        "at",
        "to",
        "my",
    }
)
_COMPONENT_KEYWORDS = (
    "filling",
    "seasoning",
    "mix",
    "shell",
    "crust",
    "dip",
    "dressing",
    "sauce",
    "gravy",
    "feet",
    "tail",
    "back",
    "skin",
    "gizzard",
    "giblet",
    "neck",
    "liver",
    "heart",
)
_COMMON_PREP_RE = re.compile(
    r"\b(?:cooked|grilled|roasted|baked|boiled|breast|fillet|nfs)\b",
    re.IGNORECASE,
)
_REGULAR_PORTION_RE = re.compile(
    r"\b(?:small/regular|regular|medium|standard|1\s+serving|1\s+sandwich|1\s+taco|"
    r"1\s+burger|1\s+pita|1\s+wrap|1\s+burrito|1\s+bowl|1\s+entree|1\s+plate|"
    r"1\s+piece|1\s+slice|1\s+patty|1\s+fillet|1\s+breast|1\s+pastry)\b",
    re.IGNORECASE,
)
_SMALL_PORTION_RE = re.compile(r"\b(?:miniature|mini|bite|tbsp|tsp)\b", re.IGNORECASE)
_LARGE_PORTION_RE = re.compile(r"\b(?:extra\s+large|jumbo|large)\b", re.IGNORECASE)


def _portion_priority(description: str) -> tuple[int, str]:
    """Rank standard single-unit servings ahead of miniature, large, or spoon measures."""
    desc = description.strip()
    lower = desc.lower()
    if _SMALL_PORTION_RE.search(lower):
        return (3, lower)
    if _LARGE_PORTION_RE.search(lower):
        return (2, lower)
    if _REGULAR_PORTION_RE.search(lower):
        return (0, lower)
    return (1, lower)


def _tokenize_fts_query(raw_query: str) -> list[str]:
    cleaned = _clean_usda_query(raw_query)
    raw_tokens = re.findall(r"[a-zA-Z0-9]+", cleaned.lower())
    tokens: list[str] = []
    seen: set[str] = set()
    for tok in raw_tokens:
        if len(tok) < 2 or tok in _STOP_WORDS or tok in seen:
            continue
        seen.add(tok)
        tokens.append(tok)
    return tokens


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


def _fmt_grams(grams: float) -> str:
    if float(grams).is_integer():
        return f"{int(grams)} g"
    return f"{grams:.1f} g"


def search_local_usda(
    query: str,
    db_path: Path,
    *,
    limit: int = 5,
) -> list[GroundedFoodCandidate]:
    """Search local USDA SQLite FTS5 DB with FNDDS dish bias and household portions."""
    if not db_path.is_file():
        return []
    tokens = _tokenize_fts_query(query)
    if not tokens:
        return []

    uri = f"{db_path.resolve().as_uri()}?mode=ro"
    sql = """
        SELECT
            f.fdc_id,
            f.source,
            f.description,
            f.category,
            f.calories,
            f.protein_g,
            f.carbs_g,
            f.fat_g,
            f.fiber_g,
            f.sugar_g,
            f.satfat_g,
            f.sodium_mg,
            f.cholesterol_mg,
            bm25(foods_fts) + CASE f.source
                WHEN 'fndds' THEN -1.0
                WHEN 'sr' THEN 0.0
                ELSE 0.5
            END AS rank_score
        FROM foods_fts
        JOIN foods f ON f.fdc_id = foods_fts.rowid
        WHERE foods_fts MATCH ?
        ORDER BY rank_score ASC
        LIMIT ?
    """

    try:
        conn = sqlite3.connect(uri, uri=True)
    except sqlite3.Error:
        return []

    try:
        rows: list[tuple[object, ...]] = []
        fetch_limit = max(limit * 10, 25)
        candidate_token_lists: list[list[str]] = [list(tokens)]
        if len(tokens) > 2:
            # Left-drop first to keep English head nouns (e.g. 'stuffed crust pizza').
            for start in range(1, len(tokens) - 1):
                candidate_token_lists.append(tokens[start:])
            # Then right-drop as fallback when trailing modifiers fail to match.
            for end in range(len(tokens) - 1, 1, -1):
                candidate_token_lists.append(tokens[:end])

        for search_tokens in candidate_token_lists:
            exact_expr = " ".join(f'"{tok}"' for tok in search_tokens)
            prefix_expr = " ".join(f'"{tok}"*' for tok in search_tokens)
            try:
                rows = conn.execute(sql, (exact_expr, fetch_limit)).fetchall()
                if not rows:
                    rows = conn.execute(sql, (prefix_expr, fetch_limit)).fetchall()
            except sqlite3.Error:
                return []
            if rows:
                break

        query_token_set = set(tokens)
        is_single_token = len(tokens) == 1

        def _adjusted_score(row: tuple[object, ...]) -> float:
            score = float(str(row[13]))
            desc_lower = str(row[2]).lower()
            for kw in _COMPONENT_KEYWORDS:
                if kw not in query_token_set and re.search(rf"\b{kw}\b", desc_lower):
                    score += 2.0
                    break
            if ("barbecue" in desc_lower or "bbq" in desc_lower) and not (
                {"bbq", "barbecue"} & query_token_set
            ):
                score += 4.0
            if is_single_token:
                primary = tokens[0]
                if desc_lower == primary or desc_lower.startswith(f"{primary},"):
                    score -= 2.0
                if _COMMON_PREP_RE.search(desc_lower):
                    score -= 0.8
            return score

        rows.sort(key=_adjusted_score)
        rows = rows[:limit]

        candidates: list[GroundedFoodCandidate] = []
        for row in rows:
            fdc_id = int(str(row[0]))
            source_tag = str(row[1])
            description = str(row[2])
            category = str(row[3])
            carbs_100 = round(float(str(row[6])), 1)
            fiber_100 = round(float(str(row[8])), 1)
            per_100g = NutrientValues(
                calories=round(float(str(row[4])), 1),
                protein_g=round(float(str(row[5])), 1),
                carbs_g=carbs_100,
                fat_g=round(float(str(row[7])), 1),
                fiber_g=fiber_100,
                sugar_g=round(float(str(row[9])), 1),
                net_carbs_g=round(max(0.0, carbs_100 - fiber_100), 1),
                saturated_fat_g=round(float(str(row[10])), 1),
                sodium_mg=round(float(str(row[11])), 1),
                cholesterol_mg=round(float(str(row[12])), 1),
            )

            portion_rows = conn.execute(
                """
                SELECT description, grams
                FROM portions
                WHERE fdc_id = ?
                ORDER BY id ASC
                LIMIT 12
                """,
                (fdc_id,),
            ).fetchall()
            portion_rows.sort(key=lambda r: _portion_priority(str(r[0])))
            portion_rows = portion_rows[:6]
            portions = [
                f"{p_desc} = {_fmt_grams(float(str(p_grams)))}"
                for p_desc, p_grams in portion_rows
            ]

            if portion_rows:
                first_desc = str(portion_rows[0][0])
                first_grams = float(str(portion_rows[0][1]))
                serving_desc = f"{first_desc} = {_fmt_grams(first_grams)}"
                serving_grams: float | None = first_grams
                per_serving = _scale_nutrients(per_100g, first_grams)
            else:
                serving_desc = "100 g"
                serving_grams = 100.0
                per_serving = per_100g

            candidates.append(
                GroundedFoodCandidate(
                    source="usda_local",
                    source_ref=f"fdc:{fdc_id}",
                    name=description,
                    brand=f"USDA {source_tag.upper()}" + (f" · {category}" if category else ""),
                    serving_description=serving_desc,
                    serving_grams=serving_grams,
                    nutrients_per_serving=per_serving,
                    per_100g=per_100g,
                    portions=portions,
                )
            )
        return candidates
    finally:
        conn.close()
