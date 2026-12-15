"""Publish to private Daily Scan storage without committing results to GitHub."""
from __future__ import annotations
import argparse
import base64
import http.client
import json
import os
import re
from pathlib import Path
from urllib.parse import quote, urlsplit

from prepare import protected_html

LIMIT = 20 * 1024 * 1024
FILES = frozenset("""
nse_equity_universe.csv indices.json market_snapshot.json events.json
system_status.json alert_delivery.json signals_log.csv session_shortlist.json
delivery_snapshot.json delivery_signal_history.csv delivery_events.json
delivery_alert_delivery.json delivery_status.json delivery_outcomes.json
delivery_performance.json
""".split())
PDF = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,120}\.pdf\Z")
HOST = re.compile(r"[a-z0-9.-]+\.(?:workers\.dev|pages\.dev)\Z")


def transfer(origin: str, token: str, method: str, key: str, body: bytes | None = None) -> bytes:
    url = urlsplit(origin)
    if not url.hostname or not HOST.fullmatch(url.hostname) or origin != f"https://{url.hostname}":
        raise ValueError("Use the exact protected Cloudflare HTTPS origin")
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        raise ValueError("Invalid private publisher credential configuration")
    if body is not None and not 0 < len(body) <= LIMIT:
        raise ValueError("The upload exceeds the private publisher size limit")
    c = http.client.HTTPSConnection(url.hostname, timeout=40)
    try:
        headers = {"Authorization": "Bearer " + token}
        if body is not None:
            headers.update({"Content-Type": "application/octet-stream", "Content-Length": str(len(body))})
        c.request(method, "/_publish/" + quote(key, safe="/"), body=body, headers=headers)
        r = c.getresponse()
        if r.status != (204 if method == "PUT" else 200):
            raise RuntimeError(f"Private transfer failed (HTTP {r.status}); no public fallback")
        out = r.read(LIMIT + 1)
        if len(out) > LIMIT:
            raise ValueError("Private response exceeded the size limit")
        return out
    finally:
        c.close()


def state(root: Path) -> bytes:
    result = {}
    for name in sorted(FILES):
        p = root / name
        if p.is_file() and not p.is_symlink():
            if p.stat().st_size > LIMIT:
                raise ValueError("A runtime file exceeded the size limit")
            result[name] = base64.b64encode(p.read_bytes()).decode("ascii")
    return json.dumps({"schema": 1, "files": result}, separators=(",", ":")).encode()


def restore(root: Path, payload: bytes) -> None:
    s = json.loads(payload)
    files = s.get("files") if isinstance(s, dict) and s.get("schema") == 1 else None
    if not isinstance(files, dict) or (set(files) - FILES):
        raise ValueError("Private state contains an invalid file")
    data = {k: base64.b64decode(v, validate=True) for k, v in files.items()}
    for name, value in data.items():
        p = root / name
        tmp = root / ("." + name + ".private.tmp")
        with tmp.open("xb") as stream:
            stream.write(value)
        tmp.replace(p)


def publish(root: Path, export: Path, put, include_static=False, include_reports=False) -> None:
    raw = (export / "snapshot.json").read_bytes()
    snapshot = json.loads(raw)
    if not isinstance(snapshot, dict) or not snapshot:
        raise ValueError("No valid scanner snapshot to publish")
    runtime = state(root)
    if len(raw) > LIMIT or len(runtime) > LIMIT:
        raise ValueError("Scanner output exceeded the private publisher size limit")
    if include_static:
        put("index.html", protected_html((export / "index.html").read_text(encoding="utf-8")).encode())
        for name in ("delivery-directory.json", "market-impact.json"):
            optional = root / "docs" / name
            if optional.is_file():
                value = optional.read_bytes()
                json.loads(value)
                put(name, value)
    if include_reports:
        for p in sorted((root / "reports").glob("*.pdf")):
            if not p.is_symlink() and PDF.fullmatch(p.name):
                if p.stat().st_size > LIMIT:
                    raise ValueError("A PDF exceeded the size limit")
                value = p.read_bytes()
                if not value.startswith(b"%PDF-"):
                    raise ValueError("A report is not a PDF")
                put("reports/" + p.name, value)
    put("runtime/state.json", runtime)
    put("snapshot.json", raw)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["publish", "restore"])
    ap.add_argument("--root", type=Path, default=Path("."))
    ap.add_argument("--export", type=Path)
    ap.add_argument("--include-static", action="store_true")
    ap.add_argument("--include-reports", action="store_true")
    args = ap.parse_args()
    origin, token = os.environ["DAILY_SCAN_PRIVATE_ORIGIN"], os.environ["DAILY_SCAN_PUBLISH_TOKEN"]
    if args.action == "restore":
        restore(args.root, transfer(origin, token, "GET", "runtime/state.json"))
    else:
        if args.export is None:
            ap.error("--export is required for publishing")
        publish(args.root, args.export, lambda key, b: transfer(origin, token, "PUT", key, b),
                args.include_static, args.include_reports)
