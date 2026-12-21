"""Read-only offline SQLite FTS5 search against USDA FNDDS / SR Legacy / Foundation."""

from __future__ import annotations

import re
import sqlite3
from pathlib import Path

from .nutrition_grounding import GroundedFoodCandidate, NutrientValues, _clean_usda_query

_STOP_WORDS = frozenset(
    {"and", "the", "for", "with", "from", "have", "had", "ate", "some", "half", "side"}
)
_COMPONENT_KEYWORDS = ("filling", "seasoning", "mix", "shell", "crust")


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
        search_tokens = list(tokens)
        fetch_limit = max(limit * 3, 10)
        while search_tokens:
            fts_expr = " ".join(f'"{tok}"*' for tok in search_tokens)
            try:
                rows = conn.execute(sql, (fts_expr, fetch_limit)).fetchall()
            except sqlite3.Error:
                return []
            if rows or len(search_tokens) <= 2:
                break
            search_tokens.pop()

        query_token_set = set(tokens)

        def _adjusted_score(row: tuple[object, ...]) -> float:
            score = float(str(row[13]))
            desc_lower = str(row[2]).lower()
            for kw in _COMPONENT_KEYWORDS:
                if kw not in query_token_set and re.search(rf"\b{kw}\b", desc_lower):
                    score += 2.0
                    break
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
                LIMIT 6
                """,
                (fdc_id,),
            ).fetchall()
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
