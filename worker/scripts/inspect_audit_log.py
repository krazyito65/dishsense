"""Read-only CLI to inspect per-user 90-day rolling DishSense audit logs.

Usage (from worker/):
  uv run python scripts/inspect_audit_log.py
  uv run python scripts/inspect_audit_log.py --uid <uid> --limit 20
  uv run python scripts/inspect_audit_log.py --entry <entryId> --json
  uv run python scripts/inspect_audit_log.py --type user_edited --limit 15
"""

from __future__ import annotations

import argparse
import json
from typing import Any

import firebase_admin
from firebase_admin import credentials, firestore

from dishsense_worker.config import WorkerConfig


def _serialize_event(uid: str, doc_id: str, data: dict[str, Any]) -> dict[str, Any]:
    return {
        "uid": uid,
        "id": str(data.get("id") or doc_id),
        "entryId": data.get("entryId"),
        "eventType": data.get("eventType"),
        "actor": data.get("actor"),
        "createdAtUtc": data.get("createdAtUtc"),
        "expiresAtUtc": data.get("expiresAtUtc"),
        "summary": data.get("summary"),
        "payload": data.get("payload") or {},
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Inspect DishSense rolling audit logs (read-only)")
    parser.add_argument("--uid", type=str, default=None, help="Filter to a single user UID")
    parser.add_argument("--entry", type=str, default=None, help="Filter to a single meal entry ID")
    parser.add_argument("--type", type=str, default=None, help="Filter by eventType")
    parser.add_argument("--limit", type=int, default=30, help="Max events to return (default: 30)")
    parser.add_argument("--json", action="store_true", help="Print full JSON including payloads")
    args = parser.parse_args()

    cfg = WorkerConfig.from_env()
    if not firebase_admin._apps:
        firebase_admin.initialize_app(credentials.Certificate(cfg.firebase_credentials_path))
    db = firestore.client()

    user_refs = (
        [db.collection("users").document(args.uid)]
        if args.uid
        else list(db.collection("users").list_documents())
    )

    events: list[dict[str, Any]] = []
    for user_ref in user_refs:
        uid = str(user_ref.id)
        for snap in user_ref.collection("auditLogs").stream():
            data = snap.to_dict() or {}
            if args.entry and data.get("entryId") != args.entry:
                continue
            if args.type and data.get("eventType") != args.type:
                continue
            events.append(_serialize_event(uid, snap.id, data))

    events.sort(key=lambda e: str(e.get("createdAtUtc") or ""), reverse=True)
    events = events[: max(1, args.limit)]

    if args.json:
        print(json.dumps(events, indent=2, default=str))
        return

    if not events:
        print("No matching audit log events found.")
        return

    for ev in events:
        eid = str(ev.get("entryId") or "-")[:8]
        print(
            f"{ev.get('createdAtUtc')} | {str(ev.get('uid'))[:8]} | "
            f"{ev.get('actor')} | {ev.get('eventType')} | entry={eid} | {ev.get('summary')}"
        )


if __name__ == "__main__":
    main()
