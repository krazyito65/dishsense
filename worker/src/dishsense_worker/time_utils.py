"""Strict UTC timestamp utilities matching @dishsense/shared."""

from __future__ import annotations

from datetime import UTC, datetime


def utc_now_iso() -> str:
    """Return the current UTC instant as ISO-8601 ending in 'Z'."""
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def to_utc_iso(dt: datetime) -> str:
    """Normalize any datetime to ISO-8601 UTC ending in 'Z'."""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
