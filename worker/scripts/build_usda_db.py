"""Build offline USDA FoodData Central SQLite FTS5 DB (stdlib only).

Downloads FNDDS (Survey), SR Legacy, and Foundation CSV archives from
https://fdc.nal.usda.gov/download-datasets and produces a read-only-friendly
SQLite database with household portions and FTS5 prefix indexing.
"""

from __future__ import annotations

import argparse
import csv
import io
import os
import re
import sqlite3
import tempfile
import urllib.request
import zipfile
from datetime import UTC, datetime
from pathlib import Path

DOWNLOAD_PAGE_URL = "https://fdc.nal.usda.gov/download-datasets"
FALLBACK_DATASET_URLS: dict[str, str] = {
    "fndds": (
        "https://fdc.nal.usda.gov/fdc-datasets/"
        "FoodData_Central_survey_food_csv_2024-10-31.zip"
    ),
    "sr": (
        "https://fdc.nal.usda.gov/fdc-datasets/"
        "FoodData_Central_sr_legacy_food_csv_2018-04.zip"
    ),
    "foundation": (
        "https://fdc.nal.usda.gov/fdc-datasets/"
        "FoodData_Central_foundation_food_csv_2026-04-30.zip"
    ),
}
DATASET_PATTERNS: dict[str, str] = {
    "fndds": r"/fdc-datasets/FoodData_Central_survey_food_csv_(\d{4}-\d{2}-\d{2})\.zip",
    "sr": r"/fdc-datasets/FoodData_Central_sr_legacy_food_csv_(\d{4}-\d{2})\.zip",
    "foundation": (
        r"/fdc-datasets/FoodData_Central_foundation_food_csv_(\d{4}-\d{2}-\d{2})\.zip"
    ),
}

SOURCE_DATA_TYPES: dict[str, set[str]] = {
    "fndds": {"survey_fndds_food"},
    "sr": {"sr_legacy_food"},
    "foundation": {"foundation_food"},
}

ENERGY_NUM_PRIORITY = ("208", "957", "958")
ENERGY_ID_PRIORITY = (1008, 2048, 2047)

NUTRIENT_FIELD_BY_NUM: dict[str, str] = {
    "203": "protein_g",
    "204": "fat_g",
    "205": "carbs_g",
    "291": "fiber_g",
    "269": "sugar_g",
    "606": "satfat_g",
    "307": "sodium_mg",
    "601": "cholesterol_mg",
}

NUTRIENT_FIELD_BY_ID: dict[int, tuple[str, int]] = {
    1003: ("protein_g", 1),
    1004: ("fat_g", 1),
    1005: ("carbs_g", 1),
    1079: ("fiber_g", 1),
    2000: ("sugar_g", 1),
    1063: ("sugar_g", 2),
    1258: ("satfat_g", 1),
    1093: ("sodium_mg", 1),
    1253: ("cholesterol_mg", 1),
}

USER_AGENT = "DishSense/0.1 (usda-offline-db-builder)"


def discover_dataset_urls() -> dict[str, str]:
    """Discover the latest FNDDS, SR Legacy, and Foundation zip URLs from USDA."""
    urls = dict(FALLBACK_DATASET_URLS)
    try:
        req = urllib.request.Request(DOWNLOAD_PAGE_URL, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=20) as resp:
            html = resp.read().decode("utf-8", errors="ignore")
    except OSError:
        return urls

    for source, pattern in DATASET_PATTERNS.items():
        if source == "foundation":
            # Keep pinned fallback unless caller overrides, because some newer USDA zips omit
            # food.csv / food_nutrient.csv (observed in 2026-10-29).
            continue
        matches: list[tuple[str, str]] = []
        for match in re.finditer(pattern, html):
            date_key = match.group(1)
            rel_path = match.group(0)
            matches.append((date_key, f"https://fdc.nal.usda.gov{rel_path}"))
        if matches:
            matches.sort(key=lambda item: item[0], reverse=True)
            urls[source] = matches[0][1]
    return urls


def download_file(url: str, dest: Path, *, force: bool = False) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.is_file() and not force and dest.stat().st_size > 0:
        print(f"Using cached {dest.name}")
        return dest
    print(f"Downloading {url} -> {dest} ...")
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    tmp = dest.with_suffix(dest.suffix + ".part")
    with urllib.request.urlopen(req, timeout=180) as resp, tmp.open("wb") as out:
        while chunk := resp.read(1024 * 256):
            out.write(chunk)
    os.replace(tmp, dest)
    return dest


def _find_csv_member(zf: zipfile.ZipFile, basename: str) -> str | None:
    target = basename.lower()
    for name in zf.namelist():
        if name.endswith("/"):
            continue
        if Path(name).name.lower() == target:
            return name
    return None


def _iter_csv_rows(zf: zipfile.ZipFile, basename: str) -> list[dict[str, str]]:
    member = _find_csv_member(zf, basename)
    if member is None:
        return []
    with zf.open(member, "r") as raw:
        wrapper = io.TextIOWrapper(raw, encoding="utf-8-sig", newline="")
        return list(csv.DictReader(wrapper))


def _parse_float(raw: str | None) -> float | None:
    if raw is None:
        return None
    text = raw.strip()
    if not text:
        return None
    try:
        return float(text)
    except ValueError:
        return None


def _fmt_amount(amount: float) -> str:
    if amount.is_integer():
        return str(int(amount))
    return f"{amount:.2f}".rstrip("0").rstrip(".")


def _build_portion_description(
    row: dict[str, str],
    measure_units: dict[str, str],
) -> str | None:
    explicit = (row.get("portion_description") or "").strip()
    if explicit.lower() == "quantity not specified":
        return None
    if explicit:
        return explicit

    amount = _parse_float(row.get("amount"))
    unit_id = (row.get("measure_unit_id") or "").strip()
    unit_name = measure_units.get(unit_id, "").strip()
    if unit_name.lower() in {"undetermined", "none", ""}:
        unit_name = ""
    modifier = (row.get("modifier") or "").strip()
    if modifier.lower() == "quantity not specified":
        modifier = ""

    parts: list[str] = []
    if amount is not None and amount > 0:
        parts.append(_fmt_amount(amount))
    if unit_name:
        parts.append(unit_name)
    if modifier:
        parts.append(modifier)
    desc = " ".join(parts).strip()
    if not desc or desc.lower() == "quantity not specified":
        return None
    return desc


def _ingest_zip(
    conn: sqlite3.Connection,
    source: str,
    zip_path: Path,
) -> tuple[int, int]:
    allowed_types = SOURCE_DATA_TYPES[source]
    food_rows: list[tuple[int, str, str, str]] = []
    fdc_ids: set[int] = set()
    nutrient_meta: dict[int, tuple[str, str]] = {}
    nutrient_unit_by_num: dict[str, str] = {}
    categories: dict[str, str] = {}
    wweia_categories: dict[str, str] = {}
    fndds_category_by_id: dict[int, str] = {}
    measure_units: dict[str, str] = {}

    energy_best: dict[int, tuple[int, float]] = {}
    nutrients_by_food: dict[int, dict[str, tuple[int, float]]] = {}
    portions_by_food: dict[int, list[tuple[str, float]]] = {}
    seen_portions: dict[int, set[str]] = {}

    with zipfile.ZipFile(zip_path, "r") as zf:
        for row in _iter_csv_rows(zf, "nutrient.csv"):
            nid_raw = _parse_float(row.get("id"))
            if nid_raw is None:
                continue
            nid = int(nid_raw)
            num = (row.get("nutrient_nbr") or "").strip()
            unit = (row.get("unit_name") or "").strip().upper()
            nutrient_meta[nid] = (num, unit)
            if num:
                nutrient_unit_by_num[num] = unit

        for row in _iter_csv_rows(zf, "food_category.csv"):
            cid = (row.get("id") or "").strip()
            desc = (row.get("description") or "").strip()
            if cid and desc:
                categories[cid] = desc

        for row in _iter_csv_rows(zf, "wweia_food_category.csv"):
            cid = (row.get("wweia_food_category") or "").strip()
            desc = (row.get("wweia_food_category_description") or "").strip()
            if cid and desc:
                wweia_categories[cid] = desc

        for row in _iter_csv_rows(zf, "survey_fndds_food.csv"):
            fid_raw = _parse_float(row.get("fdc_id"))
            cid = (row.get("wweia_category_number") or "").strip()
            if fid_raw is not None and cid in wweia_categories:
                fndds_category_by_id[int(fid_raw)] = wweia_categories[cid]

        for row in _iter_csv_rows(zf, "measure_unit.csv"):
            uid = (row.get("id") or "").strip()
            name = (row.get("name") or "").strip()
            if uid and name:
                measure_units[uid] = name

        food_member = _find_csv_member(zf, "food.csv")
        if food_member is None:
            raise ValueError(f"food.csv missing from {zip_path}")
        with zf.open(food_member, "r") as raw:
            reader = csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig", newline=""))
            for row in reader:
                data_type = (row.get("data_type") or "").strip().lower()
                if data_type not in allowed_types:
                    continue
                fid_raw = _parse_float(row.get("fdc_id"))
                desc = (row.get("description") or "").strip()
                if fid_raw is None or not desc:
                    continue
                fid = int(fid_raw)
                cat_id = (row.get("food_category_id") or "").strip()
                category = fndds_category_by_id.get(fid) or categories.get(cat_id, "")
                fdc_ids.add(fid)
                food_rows.append((fid, source, desc, category))

        fn_member = _find_csv_member(zf, "food_nutrient.csv")
        if fn_member is not None:
            with zf.open(fn_member, "r") as raw:
                reader = csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig", newline=""))
                for row in reader:
                    fid_raw = _parse_float(row.get("fdc_id"))
                    nid_raw = _parse_float(row.get("nutrient_id"))
                    amount = _parse_float(row.get("amount"))
                    if fid_raw is None or nid_raw is None or amount is None or amount < 0:
                        continue
                    fid = int(fid_raw)
                    if fid not in fdc_ids:
                        continue
                    nid = int(nid_raw)
                    # FNDDS CSV stores nutrient_nbr directly in food_nutrient.nutrient_id
                    if source == "fndds":
                        num = str(nid)
                        unit = nutrient_unit_by_num.get(num, "")
                        energy_prio = (
                            ENERGY_NUM_PRIORITY.index(num)
                            if num in ENERGY_NUM_PRIORITY
                            else None
                        )
                        field_info = (
                            (NUTRIENT_FIELD_BY_NUM[num], 1)
                            if num in NUTRIENT_FIELD_BY_NUM
                            else None
                        )
                    else:
                        num, unit = nutrient_meta.get(nid, ("", ""))
                        energy_prio = (
                            ENERGY_ID_PRIORITY.index(nid)
                            if nid in ENERGY_ID_PRIORITY
                            else (
                                ENERGY_NUM_PRIORITY.index(num)
                                if num in ENERGY_NUM_PRIORITY
                                else None
                            )
                        )
                        field_info = (
                            NUTRIENT_FIELD_BY_ID[nid]
                            if nid in NUTRIENT_FIELD_BY_ID
                            else (
                                (NUTRIENT_FIELD_BY_NUM[num], 1)
                                if num in NUTRIENT_FIELD_BY_NUM
                                else None
                            )
                        )

                    # Energy strictly accepts KCAL (or missing unit) so kJ never leaks in.
                    if energy_prio is not None:
                        if unit in {"KCAL", ""}:
                            prev = energy_best.get(fid)
                            if prev is None or energy_prio < prev[0]:
                                energy_best[fid] = (energy_prio, amount)
                        continue
                    if field_info is None:
                        continue

                    field_name, prio = field_info
                    bucket = nutrients_by_food.setdefault(fid, {})
                    prev_field = bucket.get(field_name)
                    if prev_field is None or prio < prev_field[0]:
                        bucket[field_name] = (prio, amount)

        fp_member = _find_csv_member(zf, "food_portion.csv")
        if fp_member is not None:
            with zf.open(fp_member, "r") as raw:
                reader = csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig", newline=""))
                for row in reader:
                    fid_raw = _parse_float(row.get("fdc_id"))
                    grams = _parse_float(row.get("gram_weight"))
                    if fid_raw is None or grams is None or grams <= 0:
                        continue
                    fid = int(fid_raw)
                    if fid not in fdc_ids:
                        continue
                    desc = _build_portion_description(row, measure_units)
                    if not desc:
                        continue
                    norm_key = desc.lower()
                    seen = seen_portions.setdefault(fid, set())
                    if norm_key in seen:
                        continue
                    seen.add(norm_key)
                    portions_by_food.setdefault(fid, []).append((desc, round(grams, 2)))

    food_inserts = []
    for fid, src, desc, category in food_rows:
        n_map = nutrients_by_food.get(fid, {})
        kcal = energy_best[fid][1] if fid in energy_best else 0.0
        food_inserts.append(
            (
                fid,
                src,
                desc,
                category,
                round(kcal, 2),
                round(n_map.get("protein_g", (0, 0.0))[1], 2),
                round(n_map.get("carbs_g", (0, 0.0))[1], 2),
                round(n_map.get("fat_g", (0, 0.0))[1], 2),
                round(n_map.get("fiber_g", (0, 0.0))[1], 2),
                round(n_map.get("sugar_g", (0, 0.0))[1], 2),
                round(n_map.get("satfat_g", (0, 0.0))[1], 2),
                round(n_map.get("sodium_mg", (0, 0.0))[1], 2),
                round(n_map.get("cholesterol_mg", (0, 0.0))[1], 2),
            )
        )

    portion_inserts = [
        (fid, desc, grams)
        for fid, plist in portions_by_food.items()
        for desc, grams in plist
    ]

    conn.executemany(
        """
        INSERT OR REPLACE INTO foods (
            fdc_id, source, description, category,
            calories, protein_g, carbs_g, fat_g,
            fiber_g, sugar_g, satfat_g, sodium_mg, cholesterol_mg
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        food_inserts,
    )
    if portion_inserts:
        conn.executemany(
            "INSERT INTO portions (fdc_id, description, grams) VALUES (?, ?, ?)",
            portion_inserts,
        )
    return len(food_inserts), len(portion_inserts)


def build_usda_sqlite(zip_paths: dict[str, Path], output_path: Path) -> dict[str, int]:
    """Build an indexed SQLite FTS5 USDA database atomically from local CSV zips."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix="usda_build_", suffix=".sqlite", dir=str(output_path.parent)
    )
    os.close(fd)
    tmp_path = Path(tmp_name)

    counts: dict[str, int] = {"total_foods": 0, "total_portions": 0}
    try:
        conn = sqlite3.connect(tmp_path)
        try:
            conn.execute("PRAGMA journal_mode=OFF")
            conn.execute("PRAGMA synchronous=OFF")
            conn.execute(
                """
                CREATE TABLE foods (
                    fdc_id INTEGER PRIMARY KEY,
                    source TEXT NOT NULL,
                    description TEXT NOT NULL,
                    category TEXT NOT NULL DEFAULT '',
                    calories REAL NOT NULL DEFAULT 0,
                    protein_g REAL NOT NULL DEFAULT 0,
                    carbs_g REAL NOT NULL DEFAULT 0,
                    fat_g REAL NOT NULL DEFAULT 0,
                    fiber_g REAL NOT NULL DEFAULT 0,
                    sugar_g REAL NOT NULL DEFAULT 0,
                    satfat_g REAL NOT NULL DEFAULT 0,
                    sodium_mg REAL NOT NULL DEFAULT 0,
                    cholesterol_mg REAL NOT NULL DEFAULT 0
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE portions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    fdc_id INTEGER NOT NULL,
                    description TEXT NOT NULL,
                    grams REAL NOT NULL
                )
                """
            )
            conn.execute("CREATE INDEX idx_portions_fdc_id ON portions (fdc_id)")
            conn.execute(
                """
                CREATE VIRTUAL TABLE foods_fts USING fts5(
                    description,
                    content='foods',
                    content_rowid='fdc_id'
                )
                """
            )
            conn.execute(
                "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)"
            )

            for source in ("fndds", "sr", "foundation"):
                if source not in zip_paths:
                    continue
                n_foods, n_portions = _ingest_zip(conn, source, zip_paths[source])
                counts[f"{source}_foods"] = n_foods
                counts["total_foods"] += n_foods
                counts["total_portions"] += n_portions

            conn.execute("INSERT INTO foods_fts(foods_fts) VALUES('rebuild')")
            built_at = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
            conn.executemany(
                "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
                [
                    ("built_at_utc", built_at),
                    ("total_foods", str(counts["total_foods"])),
                    ("total_portions", str(counts["total_portions"])),
                ],
            )
            conn.commit()
        finally:
            conn.close()
        os.replace(tmp_path, output_path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
    return counts


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Build offline USDA FoodData Central SQLite FTS5 DB"
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("./cache/usda.db"),
        help="Output SQLite file path (default: ./cache/usda.db)",
    )
    parser.add_argument(
        "--zip-dir",
        type=Path,
        default=Path("./cache/usda_zips"),
        help="Directory to cache downloaded USDA zip archives",
    )
    parser.add_argument(
        "--force-download",
        action="store_true",
        help="Re-download zip files even if already cached",
    )
    args = parser.parse_args()

    urls = discover_dataset_urls()
    zip_paths: dict[str, Path] = {}
    for source, url in urls.items():
        filename = url.rsplit("/", 1)[-1]
        zip_paths[source] = download_file(
            url, args.zip_dir / filename, force=args.force_download
        )

    print(f"Building SQLite FTS5 database at {args.output} ...")
    counts = build_usda_sqlite(zip_paths, args.output)
    print(f"Done: {counts}")


if __name__ == "__main__":
    main()
