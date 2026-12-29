"""Receipt pre-parser and privacy stripper for DishSense (stdlib only).

Detects pasted restaurant receipts, removes PII and boilerplate (addresses,
server names, check numbers, prices, tax, totals), extracts the restaurant
name when omitted, and builds clean per-dish search queries preserving POS
combo/parent-item context (e.g., '2X BISTEC' under '1 Taco Mex' -> 'beef taco').
"""

from __future__ import annotations

import re
from dataclasses import dataclass

_PRICE_RE = re.compile(r"\$\s*\d+(?:\.\d{2})?")
_STANDALONE_PRICE_RE = re.compile(r"^\s*\$?\s*\d+\.\d{2}\s*$")
_RECEIPT_KEYWORD_RE = re.compile(
    r"\b(?:subtotal|sub\s*total|sales\s+tax|tax|grand\s+total|total|tip|gratuity|"
    r"check\s*#|order\s*#|receipt|server:|ordered:|contact\s+us|visa|mastercard|"
    r"amex|discover|debit|credit|change\s+due|balance\s+due|amount\s+due|thank\s+you)\b",
    re.IGNORECASE,
)
_TOTALS_CUTOFF_RE = re.compile(
    r"^\s*(?:subtotal|sub\s*total|sales\s+tax|tax|total|grand\s+total|tip|gratuity|"
    r"change|balance\s+due|amount\s+due|payment|visa|mastercard|amex|discover|"
    r"card\s+ending|thank\s+you)\b",
    re.IGNORECASE,
)
_STREET_ADDR_RE = re.compile(
    r"\b\d{1,6}\s+[a-z0-9.\s]{2,35}\b"
    r"(?:st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|hwy|highway|"
    r"pkwy|parkway|way|ct|court|pl|place|suite|ste)\b"
    r"(?!\s+(?:tacos?|food|corn|style|cart|vendor|elote|noodles?|ramen|skewers?)\b)",
    re.IGNORECASE,
)
_CITY_STATE_ZIP_RE = re.compile(r"\b[A-Za-z .'-]+,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?\b")
_PHONE_RE = re.compile(r"(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b")
_EMAIL_RE = re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.-]+\b")
_URL_RE = re.compile(r"\b(?:https?://|www\.)\S+\b", re.IGNORECASE)
_DATETIME_RE = re.compile(
    r"\b\d{1,2}/\d{1,2}/\d{2,4}\b|\b\d{1,2}:\d{2}\s*(?:am|pm)?\b",
    re.IGNORECASE,
)
_CHECK_ORDER_RE = re.compile(r"^\s*(?:check|order|ticket|table|guest|pos|trans)\s*[#:\d]", re.I)
_LABEL_ONLY_RE = re.compile(
    r"^\s*(?:contact\s+us(?:\s+at)?|server|cashier|host|ordered|date|time|customer|"
    r"phone|tel|address|location|store|register|station)\s*:\s*$",
    re.IGNORECASE,
)
_LABEL_INLINE_RE = re.compile(
    r"^\s*(?:contact\s+us(?:\s+at)?|server|cashier|host|ordered|date|time|customer|"
    r"phone|tel|address|location|store|register|station)\s*:\s*.+$",
    re.IGNORECASE,
)

_COUNTED_ITEM_RE = re.compile(r"^\s*(\d+)\s*[xX]\s+(.+?)\s*$")
_QTY_PREFIX_RE = re.compile(r"^\s*(\d+)\s+(.+?)\s*$")
_MODIFIER_LINE_RE = re.compile(
    r"^\s*(?:w/|with|no\s+|add\s+|extra\s+|light\s+|easy\s+|side\s+|sub\s+|on\s+the\s+side)",
    re.IGNORECASE,
)
_SIZE_TOKEN_RE = re.compile(
    r"\b\d+(?:\.\d+)?\s*(?:fl\.?\s*oz|oz|ml|l|g|lb|pc|pcs|piece|pieces)\b",
    re.IGNORECASE,
)
_CONTAINED_DISH_RE = re.compile(
    r"\b(?:pita|sandwich|wrap|burger|cheeseburger|tacos?|burrito|quesadilla|bowl|sub|"
    r"hoagie|panini|gyro|shawarma|pizza|hot\s+dog|bagel|toast|omelette?|salad)\b",
    re.IGNORECASE,
)
_MINOR_TOPPING_WORDS = frozenset(
    {
        "lettuce",
        "spinach",
        "arugula",
        "greens",
        "onion",
        "onions",
        "scallion",
        "scallions",
        "tomato",
        "tomatoes",
        "olive",
        "olives",
        "pickle",
        "pickles",
        "jalapeno",
        "jalapenos",
        "pepper",
        "peppers",
        "cucumber",
        "cucumbers",
        "cilantro",
        "parsley",
        "sprouts",
        "mushroom",
        "mushrooms",
        "avocado",
        "mayo",
        "mayonnaise",
        "mustard",
        "ketchup",
        "hummus",
        "tzatziki",
        "tahini",
        "ranch",
        "dressing",
        "sauce",
        "salsa",
        "pico",
        "guacamole",
        "sour",
        "cream",
        "cheese",
        "feta",
        "cheddar",
        "swiss",
        "provolone",
        "mozzarella",
        "butter",
        "spread",
        "oil",
        "vinegar",
        "relish",
        "croutons",
        "garlic",
        "lemon",
        "lime",
        "salt",
    }
)
_TOPPING_QUALIFIER_WORDS = frozenset(
    {
        "small",
        "little",
        "light",
        "extra",
        "some",
        "few",
        "bit",
        "of",
        "a",
        "an",
        "dollop",
        "dallop",
        "dab",
        "dash",
        "drizzle",
        "splash",
        "sprinkle",
        "shredded",
        "sliced",
        "diced",
        "chopped",
        "fresh",
        "raw",
        "red",
        "green",
        "black",
        "kalamata",
        "bell",
        "topping",
        "toppings",
        "on",
        "the",
        "side",
        "de",
        "gallo",
    }
)

_PARENT_CATEGORY_WORDS = (
    "taco",
    "burrito",
    "quesadilla",
    "enchilada",
    "torta",
    "sope",
    "bowl",
    "plate",
    "combo",
    "platter",
    "sandwich",
    "burger",
    "pizza",
    "salad",
    "wing",
    "slider",
    "wrap",
    "sub",
)

_CULINARY_ALIASES: dict[str, str] = {
    "bistec": "beef",
    "carne asada": "beef",
    "asada": "beef",
    "al pastor": "pork",
    "pastor": "pork",
    "trompo": "pork",
    "carnitas": "pork",
    "barbacoa": "beef",
    "suadero": "beef",
    "birria": "beef",
    "pollo": "chicken",
    "lengua": "beef tongue",
    "cabeza": "beef",
    "chorizo": "pork chorizo",
    "camaron": "shrimp",
    "camarones": "shrimp",
    "pescado": "fish",
    "frijoles": "beans",
    "arroz": "rice",
}

_FLAVOR_MODIFIER_WORDS = frozenset(
    {
        "lime",
        "lemon",
        "mango",
        "strawberry",
        "watermelon",
        "pineapple",
        "hibiscus",
        "jamaica",
        "horchata",
        "tamarind",
        "cucumber",
        "melon",
        "guava",
        "peach",
        "orange",
        "cherry",
        "vanilla",
        "chocolate",
        "spicy",
        "mild",
        "hot",
        "sweet",
        "unsweet",
        "unsweetened",
        "iced",
        "diet",
        "zero",
    }
)


@dataclass(frozen=True)
class ParsedReceipt:
    is_receipt: bool
    restaurant: str | None
    cleaned_lines: tuple[str, ...]
    cleaned_text: str
    dish_queries: tuple[str, ...]


def _detect_is_receipt(lines: list[str]) -> bool:
    if len(lines) < 3:
        return False
    raw = "\n".join(lines)
    signals = 0
    if _PRICE_RE.search(raw):
        signals += 1
    if _RECEIPT_KEYWORD_RE.search(raw):
        signals += 1
    if _STREET_ADDR_RE.search(raw):
        signals += 1
    if _CITY_STATE_ZIP_RE.search(raw):
        signals += 1
    if _DATETIME_RE.search(raw):
        signals += 1
    return signals >= 2


def _strip_inline_price(line: str) -> str:
    return re.sub(r"\s*\$\s*\d+(?:\.\d{2})?\s*$", "", line).strip()


def _normalize_dish_query(raw: str) -> str:
    text = _SIZE_TOKEN_RE.sub(" ", raw)
    text = re.sub(r"\b(?:mex|reg|regular|lg|large|sm|small|med|medium|w/)\b", " ", text, flags=re.I)
    text = re.sub(r"[^a-zA-Z0-9\s-]", " ", text)
    text = re.sub(r"\s+", " ", text).strip().lower()
    for spanish, english in sorted(_CULINARY_ALIASES.items(), key=lambda kv: -len(kv[0])):
        text = re.sub(rf"\b{re.escape(spanish)}\b", english, text)
    return re.sub(r"\s+", " ", text).strip()


def _extract_parent_dish_keyword(line: str) -> str | None:
    lower = line.lower()
    for word in _PARENT_CATEGORY_WORDS:
        if re.search(rf"\b{word}s?\b", lower):
            return word
    return None


def _is_flavor_or_single_modifier(line: str) -> bool:
    tokens = re.findall(r"[a-zA-Z]+", line.lower())
    if not tokens or len(tokens) > 2:
        return False
    return all(tok in _FLAVOR_MODIFIER_WORDS for tok in tokens)


def _is_minor_topping_fragment(fragment: str) -> bool:
    words = re.findall(r"[a-z]+", fragment.lower())
    if not words:
        return False
    allowed = _MINOR_TOPPING_WORDS | _TOPPING_QUALIFIER_WORDS
    return any(w in _MINOR_TOPPING_WORDS for w in words) and all(w in allowed for w in words)


def _split_natural_queries(raw_text: str) -> tuple[str, ...]:
    cleaned = raw_text.strip()
    if not cleaned:
        return ()
    parens: list[str] = []

    def _stash_paren(match: re.Match[str]) -> str:
        idx = len(parens)
        parens.append(match.group(0))
        return f"\x00P{idx}\x00"

    masked = re.sub(r"\([^()]*\)", _stash_paren, cleaned)
    parts = re.split(r"(?:\r?\n|[,;]+|\s+\band\b\s+|\s+\bwith\b\s+)", masked, flags=re.IGNORECASE)
    queries: list[str] = []
    seen: set[str] = set()
    has_contained_dish = False
    for part in parts:
        restored = re.sub(
            r"\x00P(\d+)\x00",
            lambda m: parens[int(m.group(1))],
            part,
        )
        q = restored.strip(" .,-")
        if len(q) < 2:
            continue
        if queries and re.match(
            r"^(?:no|without|hold|extra|light|easy|add)\s+",
            q,
            re.IGNORECASE,
        ):
            continue
        if queries and has_contained_dish and _is_minor_topping_fragment(q):
            continue
        key = q.lower()
        if key in seen:
            continue
        seen.add(key)
        queries.append(q)
        if _CONTAINED_DISH_RE.search(q):
            has_contained_dish = True
        if len(queries) >= 8:
            break
    return tuple(queries)


def parse_meal_text(
    raw_text: str,
    explicit_restaurant: str | None = None,
) -> ParsedReceipt:
    """Parse meal input, stripping receipt PII/boilerplate and extracting dish queries."""
    clean_explicit = explicit_restaurant.strip() if explicit_restaurant else None
    lines = [line.strip() for line in raw_text.splitlines() if line.strip()]
    if not lines:
        return ParsedReceipt(
            is_receipt=False,
            restaurant=clean_explicit or None,
            cleaned_lines=(),
            cleaned_text="",
            dish_queries=(),
        )

    if not _detect_is_receipt(lines):
        return ParsedReceipt(
            is_receipt=False,
            restaurant=clean_explicit or None,
            cleaned_lines=tuple(lines),
            cleaned_text=raw_text.strip(),
            dish_queries=_split_natural_queries(raw_text),
        )

    # Receipt detected: separate header metadata, item lines, and totals footer.
    detected_restaurant: str | None = None
    in_items = False
    skip_next_value = False
    item_lines: list[str] = []

    for line in lines:
        if _TOTALS_CUTOFF_RE.match(line):
            break
        if _LABEL_ONLY_RE.match(line):
            skip_next_value = True
            continue
        if _LABEL_INLINE_RE.match(line) or _CHECK_ORDER_RE.match(line):
            skip_next_value = False
            continue
        if skip_next_value:
            skip_next_value = False
            continue
        if (
            _STREET_ADDR_RE.search(line)
            or _CITY_STATE_ZIP_RE.search(line)
            or _PHONE_RE.search(line)
            or _EMAIL_RE.search(line)
            or _URL_RE.search(line)
            or _DATETIME_RE.search(line)
        ):
            continue

        if _STANDALONE_PRICE_RE.match(line):
            in_items = True
            continue

        stripped = _strip_inline_price(line)
        if not stripped:
            continue

        if not in_items:
            if _COUNTED_ITEM_RE.match(stripped) or _QTY_PREFIX_RE.match(stripped):
                in_items = True
            elif detected_restaurant is None:
                detected_restaurant = stripped
                continue

        if in_items:
            item_lines.append(stripped)

    restaurant = clean_explicit or detected_restaurant or None

    # Build POS-aware per-dish search queries preserving parent dish type and flavor modifiers.
    dish_queries: list[str] = []
    parent_keyword: str | None = None
    seen_q: set[str] = set()

    def push_query(q: str) -> None:
        norm = re.sub(r"\s+", " ", q).strip()
        if len(norm) < 2:
            return
        key = norm.lower()
        if key in seen_q:
            return
        seen_q.add(key)
        dish_queries.append(norm)

    for line in item_lines:
        if _MODIFIER_LINE_RE.match(line):
            continue

        counted = _COUNTED_ITEM_RE.match(line)
        if counted:
            sub_name = _normalize_dish_query(counted.group(2))
            if sub_name:
                if (
                    parent_keyword
                    and parent_keyword not in {"combo", "plate", "platter"}
                    and parent_keyword not in sub_name
                ):
                    push_query(f"{sub_name} {parent_keyword}")
                else:
                    push_query(sub_name)
            continue

        if _is_flavor_or_single_modifier(line) and dish_queries:
            prev = dish_queries[-1]
            flavor = _normalize_dish_query(line)
            if flavor and flavor not in prev.lower():
                updated = f"{flavor} {prev}"
                seen_q.discard(prev.lower())
                seen_q.add(updated.lower())
                dish_queries[-1] = updated
            continue

        qty_pref = _QTY_PREFIX_RE.match(line)
        if qty_pref:
            item_body = qty_pref.group(2)
            kw = _extract_parent_dish_keyword(item_body)
            if kw is not None:
                parent_keyword = kw
                # If the item body looks like a short category header ("Taco Mex"), wait to see
                # if counted sub-items follow; still keep non-combo drinks/standalone dishes.
                if kw not in {"combo", "plate", "platter"} and not re.search(
                    r"\b(?:taco\s+mex|taco\s+plate)\b", item_body, re.IGNORECASE
                ):
                    push_query(_normalize_dish_query(item_body))
            else:
                parent_keyword = None
                push_query(_normalize_dish_query(item_body))
            continue

        push_query(_normalize_dish_query(line))

    # Drop parent POS container headers (e.g., "1 Taco Mex") followed by counted sub-items
    # and annotate those sub-items with the inherited dish type so the LLM never double-counts.
    cleaned_item_lines: list[str] = []
    active_parent_kw: str | None = None
    for idx, line in enumerate(item_lines):
        if _MODIFIER_LINE_RE.match(line) or _is_flavor_or_single_modifier(line):
            cleaned_item_lines.append(line)
            continue

        counted = _COUNTED_ITEM_RE.match(line)
        if counted:
            if (
                active_parent_kw
                and active_parent_kw not in {"combo", "plate", "platter"}
                and not re.search(rf"\b{re.escape(active_parent_kw)}s?\b", line, re.IGNORECASE)
            ):
                cleaned_item_lines.append(f"{line} ({active_parent_kw})")
            else:
                cleaned_item_lines.append(line)
            continue

        qty_pref = _QTY_PREFIX_RE.match(line)
        if qty_pref:
            kw = _extract_parent_dish_keyword(qty_pref.group(2))
            if kw is not None:
                next_non_mod: str | None = None
                for nxt in item_lines[idx + 1 :]:
                    if not _MODIFIER_LINE_RE.match(nxt):
                        next_non_mod = nxt
                        break
                if next_non_mod is not None and _COUNTED_ITEM_RE.match(next_non_mod):
                    active_parent_kw = kw
                    continue
            active_parent_kw = None
            cleaned_item_lines.append(line)
            continue

        active_parent_kw = None
        cleaned_item_lines.append(line)

    cleaned_text = "\n".join(cleaned_item_lines)
    return ParsedReceipt(
        is_receipt=True,
        restaurant=restaurant,
        cleaned_lines=tuple(cleaned_item_lines),
        cleaned_text=cleaned_text,
        dish_queries=tuple(dish_queries[:6]),
    )
