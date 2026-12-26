"""Optional, cached, PII-safe restaurant menu & nutrition web grounding."""

from __future__ import annotations

import logging
import re
from typing import Any, Literal

import httpx
from pydantic import BaseModel, Field

from .nutrition_grounding import NutritionCache

logger = logging.getLogger("dishsense_worker")

_EMAIL_RE = re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.-]+\b")
_PHONE_RE = re.compile(r"(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b")
_URL_RE = re.compile(r"\b(?:https?://|www\.)\S+\b", re.IGNORECASE)
_PRICE_RE = re.compile(r"\$\s*\d+(?:\.\d{2})?")
_STREET_ADDR_RE = re.compile(
    r"\b\d{1,6}\s+[a-z0-9.\s]{2,35}\b"
    r"(?:st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|hwy|highway|"
    r"pkwy|parkway|way|ct|court|pl|place|suite|ste)\b"
    r"(?!\s+(?:tacos?|food|corn|style|cart|vendor|elote|noodles?|ramen|skewers?)\b)",
    re.IGNORECASE,
)
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_CTRL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]+")

WebSearchProvider = Literal["tavily", "brave", "searxng"]


class WebMenuSnippet(BaseModel):
    title: str
    url: str = ""
    snippet: str


class WebMenuContext(BaseModel):
    query: str
    provider: WebSearchProvider
    snippets: list[WebMenuSnippet] = Field(default_factory=list)


def _strip_pii(raw: str) -> str:
    cleaned = _EMAIL_RE.sub(" ", raw)
    cleaned = _PHONE_RE.sub(" ", cleaned)
    cleaned = _URL_RE.sub(" ", cleaned)
    cleaned = _PRICE_RE.sub(" ", cleaned)
    cleaned = _STREET_ADDR_RE.sub(" ", cleaned)
    return " ".join(cleaned.split()).strip(" ,;-")


def _sanitize_snippet(raw: str, max_len: int = 350) -> str:
    cleaned = _HTML_TAG_RE.sub(" ", raw)
    cleaned = cleaned.replace("<", " ").replace(">", " ")
    cleaned = _CTRL_CHARS_RE.sub(" ", cleaned)
    cleaned = " ".join(cleaned.split()).strip()
    if len(cleaned) <= max_len:
        return cleaned
    return cleaned[: max_len - 3].rstrip() + "..."


def build_restaurant_web_query(restaurant: str, dishes: list[str]) -> str | None:
    """Build a PII-free restaurant menu/nutrition query capped for fast search API calls."""
    clean_rest = _strip_pii(restaurant)
    if not clean_rest:
        return None
    parts: list[str] = [clean_rest]
    total_len = len(clean_rest)
    for dish in dishes[:3]:
        clean_dish = _strip_pii(dish)
        if not clean_dish or clean_dish.lower() == clean_rest.lower():
            continue
        remaining = 150 - total_len
        if remaining <= 4:
            break
        trimmed = clean_dish if len(clean_dish) <= remaining else clean_dish[:remaining].rstrip()
        if trimmed:
            parts.append(trimmed)
            total_len += len(trimmed) + 1
    return f"{' '.join(parts)} menu nutrition ingredients"


def _fetch_tavily(
    client: httpx.Client,
    query: str,
    api_key: str,
) -> list[WebMenuSnippet]:
    resp = client.post(
        "https://api.tavily.com/search",
        json={
            "api_key": api_key,
            "query": query,
            "search_depth": "basic",
            "max_results": 4,
            "include_answer": True,
            "include_raw_content": False,
        },
    )
    resp.raise_for_status()
    data: Any = resp.json()
    if not isinstance(data, dict):
        return []
    snippets: list[WebMenuSnippet] = []
    answer = data.get("answer")
    if isinstance(answer, str) and answer.strip():
        clean_answer = _sanitize_snippet(answer, max_len=450)
        if clean_answer:
            snippets.append(WebMenuSnippet(title="Summary", url="", snippet=clean_answer))
    results = data.get("results")
    if isinstance(results, list):
        for item in results:
            if len(snippets) >= 4:
                break
            if not isinstance(item, dict):
                continue
            content = _sanitize_snippet(str(item.get("content") or ""), max_len=350)
            if not content:
                continue
            title = _sanitize_snippet(str(item.get("title") or "Result"), max_len=100) or "Result"
            url = str(item.get("url") or "").strip()
            snippets.append(WebMenuSnippet(title=title, url=url, snippet=content))
    return snippets[:4]


def _fetch_brave(
    client: httpx.Client,
    query: str,
    api_key: str,
) -> list[WebMenuSnippet]:
    resp = client.get(
        "https://api.search.brave.com/res/v1/web/search",
        params={"q": query, "count": 4},
        headers={
            "X-Subscription-Token": api_key,
            "Accept": "application/json",
        },
    )
    resp.raise_for_status()
    data: Any = resp.json()
    web = data.get("web") if isinstance(data, dict) else None
    results = web.get("results") if isinstance(web, dict) else None
    if not isinstance(results, list):
        return []
    snippets: list[WebMenuSnippet] = []
    for item in results[:4]:
        if not isinstance(item, dict):
            continue
        desc = _sanitize_snippet(str(item.get("description") or ""), max_len=350)
        if not desc:
            continue
        title = _sanitize_snippet(str(item.get("title") or "Result"), max_len=100) or "Result"
        url = str(item.get("url") or "").strip()
        snippets.append(WebMenuSnippet(title=title, url=url, snippet=desc))
    return snippets


def _fetch_searxng(
    client: httpx.Client,
    query: str,
    base_url: str,
) -> list[WebMenuSnippet]:
    endpoint = f"{base_url.rstrip('/')}/search"
    resp = client.get(
        endpoint,
        params={"q": query, "format": "json", "categories": "general"},
    )
    resp.raise_for_status()
    data: Any = resp.json()
    results = data.get("results") if isinstance(data, dict) else None
    if not isinstance(results, list):
        return []
    snippets: list[WebMenuSnippet] = []
    for item in results[:4]:
        if not isinstance(item, dict):
            continue
        content = _sanitize_snippet(str(item.get("content") or ""), max_len=350)
        if not content:
            continue
        title = _sanitize_snippet(str(item.get("title") or "Result"), max_len=100) or "Result"
        url = str(item.get("url") or "").strip()
        snippets.append(WebMenuSnippet(title=title, url=url, snippet=content))
    return snippets


def search_restaurant_web_context(
    *,
    restaurant: str,
    dishes: list[str],
    tavily_api_key: str | None = None,
    brave_search_api_key: str | None = None,
    searxng_base_url: str | None = None,
    cache: NutritionCache | None = None,
    client: httpx.Client | None = None,
    timeout_seconds: float = 8.0,
) -> WebMenuContext | None:
    """Look up menu/ingredient snippets via the first configured search provider (30d cache)."""
    provider: WebSearchProvider | None = None
    if tavily_api_key:
        provider = "tavily"
    elif brave_search_api_key:
        provider = "brave"
    elif searxng_base_url:
        provider = "searxng"
    if provider is None:
        return None

    query = build_restaurant_web_query(restaurant, dishes)
    if not query:
        return None

    cache_key = f"web_v1:{provider}:{query.lower()}"
    if cache is not None:
        cached = cache.get(cache_key)
        if isinstance(cached, dict):
            try:
                return WebMenuContext.model_validate(cached)
            except ValueError:
                pass

    owns_client = client is None
    http = client if client is not None else httpx.Client(timeout=timeout_seconds)
    try:
        if provider == "tavily":
            assert tavily_api_key is not None
            snippets = _fetch_tavily(http, query, tavily_api_key)
        elif provider == "brave":
            assert brave_search_api_key is not None
            snippets = _fetch_brave(http, query, brave_search_api_key)
        else:
            assert searxng_base_url is not None
            snippets = _fetch_searxng(http, query, searxng_base_url)
    except (httpx.HTTPError, ValueError, KeyError) as exc:
        logger.warning("Restaurant web lookup via %s failed: %s", provider, exc)
        return None
    finally:
        if owns_client:
            http.close()

    if not snippets:
        return None

    ctx = WebMenuContext(query=query, provider=provider, snippets=snippets[:4])
    if cache is not None:
        cache.set(cache_key, ctx.model_dump())
    return ctx


def format_web_menu_snippets(ctx: WebMenuContext) -> list[str]:
    """Format sanitized web menu snippets for prompt injection, capped at <= 1400 chars total."""
    lines: list[str] = []
    total_chars = 0
    for snip in ctx.snippets[:4]:
        line = f"[{snip.title}] {snip.snippet}"
        if total_chars + len(line) > 1400:
            remaining = 1400 - total_chars
            if remaining > 24:
                lines.append(line[: remaining - 3].rstrip() + "...")
            break
        lines.append(line)
        total_chars += len(line)
    return lines
