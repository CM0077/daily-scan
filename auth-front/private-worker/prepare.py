#!/usr/bin/env python3
"""Build a Worker-only export. Never changes, writes, or reads a public branch."""
from __future__ import annotations
import argparse
import json
import re
import shutil
from pathlib import Path

CHANGES = [
    (" const base=local?location.origin+'/reports/':'https://raw.githubusercontent.com/CM0077/nse-screener/professional-upgrade/reports/';",
     " const base=location.origin+'/reports/';"),
    ("credentials:'omit'", "credentials:'same-origin'"),
    ("const impactFeed='https://raw.githubusercontent.com/CM0077/nse-screener/refs/heads/market-impact-feed/docs/market-impact.json';\n",""),
    ("[impactFeed,'market-impact.json']", "['market-impact.json']"),
    ("const raw='https://raw.githubusercontent.com/CM0077/nse-screener/refs/heads/professional-upgrade/docs/snapshot.json';\n",""),
    (" const endpoints=local?['/api/signals','snapshot.json']:(location.protocol==='file:'||location.hostname==='cm0077.github.io')?[raw,'snapshot.json']:['snapshot.json'];",
     " const endpoints=['snapshot.json'];"),
    ("refresh();setInterval(refresh,15000);", "refresh();setInterval(()=>{if(!document.hidden)refresh()},60000);"),
    ('\n</header>', '\n<form method="post" action="/auth/logout" style="margin-left:auto"><button type="submit">Sign out</button></form>\n</header>'),
]

def protected_html(src: str) -> str:
    for before, after in CHANGES:
        if before not in src:
            raise ValueError(f"Dashboard changed; missing expected private rewrite: {before}")
        src = src.replace(before, after)
    if "raw.githubusercontent.com" in src or "cm0077.github.io" in src or "credentials:'omit'" in src:
        raise ValueError("A public source or unauthenticated fetch remains")
    return src

def prepare(root: Path, out: Path) -> None:
    root = root.resolve()
    out = out.resolve()
    if out.exists() or out == root or out in root.parents:
        raise ValueError("Choose a new, empty output directory")
    src = protected_html((root / "docs/index.html").read_text(encoding="utf-8"))
    snapshot = root / "docs/snapshot.json"
    data = json.loads(snapshot.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not data:
        raise ValueError("Missing dashboard current snapshot")
    signin = (Path(__file__).parent.parent / "index.html").read_text(encoding="utf-8")
    if 'href="/auth/google"' not in signin or 'href="/auth/email"' not in signin:
        raise ValueError("Sign-in layout is missing its entry routes")
    out.mkdir(parents=True)
    (out / "index.html").write_text(src, encoding="utf-8")
    (out / "signin.html").write_text(signin, encoding="utf-8")
    shutil.copyfile(snapshot, out / "snapshot.json")
    for key in ("delivery-directory.json", "market-impact.json"):
        asset = root / "docs" / key
        if asset.is_file():
            json.loads(asset.read_text(encoding="utf-8"))
            shutil.copyfile(asset, out / key)
    reports = root / "reports"
    if reports.is_dir():
        (out / "reports").mkdir()
        for pdf in reports.glob("*.pdf"):
            if (pdf.is_file() and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,120}\.pdf", pdf.name)
                    and 0 < pdf.stat().st_size <= 25 * 1024 * 1024):
                with pdf.open("rb") as stream:
                    if stream.read(5) != b"%PDF-":
                        raise ValueError(f"Invalid PDF: {pdf.name}")
                shutil.copyfile(pdf, out / "reports" / pdf.name)

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--root", type=Path, default=Path("."))
    p.add_argument("--out", type=Path, required=True)
    a = p.parse_args()
    prepare(a.root, a.out)
