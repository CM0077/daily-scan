"""Atomic, deduplicated dashboard health and scan events."""
import json
import os
import tempfile
from pathlib import Path

EVENTS = Path("events.json")
HEALTH = Path("system_status.json")


def read_json(path, default=None):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def write_json(path, data):
    path = Path(path)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as f:
        temp = Path(f.name)
        try:
            json.dump(data, f, allow_nan=False)
        except Exception:
            temp.unlink(missing_ok=True)
            raise
    os.replace(temp, path)


def heartbeat(status, now, **fields):
    state = read_json(HEALTH, {}) or {}
    if str(state.get("heartbeat_ist", ""))[:10] != str(now)[:10]:
        state = {}
    state.update(status=status, heartbeat_ist=str(now), **fields)
    write_json(HEALTH, state)


def event(kind, now, title, message, symbol=None, key=None):
    # Workflow copies the full queue between jobs and persists it between retries.
    today = str(now)[:10]
    event_id = f"{today}:{kind}:{key or symbol or ''}"
    events = read_json(EVENTS, []) or []
    if any(item["id"] == event_id for item in events):
        return
    record = dict(id=event_id, type=kind, time_ist=str(now), title=title, message=message)
    if symbol:
        record["symbol"] = symbol
    write_json(EVENTS, [*events[-499:], record])
