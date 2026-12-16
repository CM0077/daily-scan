"""Publish to private Daily Scan storage without committing results to GitHub."""
from __future__ import annotations
import argparse
import base64
import subprocess
import tempfile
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
REPORT_STATE = re.compile(r"reports/(?:performance|delivery_performance|entry_hit_baseline|signal_context_[0-9-]+|outcomes_[0-9-]+|(?:delivery_)?backtest_[A-Za-z0-9_.-]+)\.json\Z")
HOST = re.compile(r"[a-z0-9.-]+\.(?:workers\.dev|pages\.dev)\Z")


def transfer(origin: str, token: str, method: str, key: str, body: bytes | None = None) -> bytes:
    url = urlsplit(origin)
    if not url.hostname or not HOST.fullmatch(url.hostname) or origin != f"https://{url.hostname}":
        raise ValueError("Use the exact protected Cloudflare HTTPS origin")
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        raise ValueError("Invalid private publisher credential configuration")
    if body is not None and not 0 < len(body) <= LIMIT:
        raise ValueError("The upload exceeds the private publisher size limit")
    with tempfile.TemporaryDirectory(prefix="daily-scan-transfer-") as work:
        cfg, output = Path(work) / "auth", Path(work) / "payload"
        cfg.write_text('header = "Authorization: Bearer ' + token + '"\n', encoding="ascii")
        command = ["curl", "-q", "-K", str(cfg), "--proto", "=https", "--silent", "--show-error",
                   "--max-time", "40", "--max-filesize", str(LIMIT), "--output", str(output),
                   "--write-out", "%{http_code}", "--request", method]
        if body is not None:
            command += ["--header", "Content-Type: application/octet-stream", "--data-binary", "@-"]
        command.append(origin + "/_publish/" + quote(key, safe="/"))
        result = subprocess.run(command, input=body, capture_output=True, check=False)
        if result.returncode:
            raise RuntimeError(f"Private transfer failed (transport exit {result.returncode}); no public fallback")
        expected = b"204" if method == "PUT" else b"200"
        if result.stdout != expected:
            label = result.stdout.decode("ascii") if re.fullmatch(rb"[0-9]{3}",result.stdout) else "unknown"
            raise RuntimeError(f"Private transfer failed (HTTP {label}); no public fallback")
        if not output.is_file():
            return b""
        if output.stat().st_size > LIMIT:
            raise ValueError("Private response exceeded the size limit")
        return output.read_bytes()


def inventory(root: Path) -> set[str]:
    prior = root / "private_report_inventory.json"
    names = json.loads(prior.read_text()) if prior.is_file() else []
    if not isinstance(names, list) or any(not isinstance(n, str) or not PDF.fullmatch(n) for n in names):
        raise ValueError("Invalid private report inventory")
    return set(names)


def state(root: Path, reports=None) -> bytes:
    result = {}
    report_dir = root / "reports"
    extra = {f"reports/{x.name}" for x in report_dir.glob("*.json") if REPORT_STATE.fullmatch(f"reports/{x.name}")}
    for name in sorted(FILES | extra):
        p = root / name
        if p.is_file() and not p.is_symlink():
            if p.stat().st_size > LIMIT:
                raise ValueError("A runtime file exceeded the size limit")
            result[name] = base64.b64encode(p.read_bytes()).decode("ascii")
    names = inventory(root) if reports is None else reports
    return json.dumps({"schema": 1, "files": result, "reports": sorted(names)}, separators=(",", ":")).encode()


def restore(root: Path, payload: bytes) -> None:
    s = json.loads(payload)
    files = s.get("files") if isinstance(s, dict) and s.get("schema") == 1 else None
    if not isinstance(files, dict) or any(k not in FILES and not REPORT_STATE.fullmatch(k) for k in files):
        raise ValueError("Private state contains an invalid file")
    data = {k: base64.b64decode(v, validate=True) for k, v in files.items()}
    names = s.get("reports", [])
    if not isinstance(names,list) or any(not isinstance(n,str) or not PDF.fullmatch(n) for n in names):
        raise ValueError("Private state includes an invalid report name")
    data["private_report_inventory.json"] = json.dumps(sorted(set(names))).encode()
    for name, value in data.items():
        p = root / name
        p.parent.mkdir(exist_ok=True)
        tmp = p.with_name("." + p.name + ".private.tmp")
        with tmp.open("xb") as stream:
            stream.write(value)
        tmp.replace(p)


def publish(root: Path, export: Path, put, include_static=False, include_reports=False) -> None:
    raw = (export / "snapshot.json").read_bytes()
    snapshot = json.loads(raw)
    if not isinstance(snapshot, dict) or not snapshot:
        raise ValueError("No valid scanner snapshot to publish")
    known = inventory(root)
    uploads = []
    if include_reports:
        for p in sorted((root / "reports").glob("*.pdf")):
            if p.name in known and not p.name.endswith("_latest.pdf"):
                continue
            if p.is_file() and not p.is_symlink() and PDF.fullmatch(p.name):
                uploads.append(p)
    # Commit the inventory only after all corresponding uploads succeed.
    names = known | {p.name for p in uploads}
    for view in (snapshot, snapshot.get("delivery")):
        if isinstance(view,dict) and "report_files" in view:
            view["report_files"] = [n for n in view["report_files"] if isinstance(n,str) and n in names]
    raw = json.dumps(snapshot, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
    runtime = state(root, names)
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
    for p in uploads:
        if p.stat().st_size > LIMIT:
            raise ValueError("A PDF exceeded the size limit")
        value = p.read_bytes()
        if not value.startswith(b"%PDF-"):
            raise ValueError("A report is not a PDF")
        put("reports/" + p.name, value)
    put("runtime/state.json", runtime)
    put("snapshot.json", raw)
    if names != known:
        tmp = root / ".private_report_inventory.tmp"
        tmp.write_text(json.dumps(sorted(names)), encoding="utf-8")
        tmp.replace(root / "private_report_inventory.json")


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
