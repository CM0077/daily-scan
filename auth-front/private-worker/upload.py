#!/usr/bin/env python3
"""Upload a prepared export to a pre-approved staging KV namespace."""
import argparse
import os
import re
from pathlib import Path
from urllib.parse import quote
from urllib.request import Request, urlopen
from urllib.error import HTTPError
import json

def main():
    p = argparse.ArgumentParser()
    p.add_argument("bundle", type=Path)
    p.add_argument("--dry-run", action="store_true")
    a = p.parse_args()
    root = a.bundle.resolve()
    required = ("signin.html", "index.html", "snapshot.json")
    allowed = set(required) | {"market-impact.json", "delivery-directory.json"}
    if not all((root / k).is_file() for k in required):
        raise SystemExit("Bundle is incomplete")
    files = {}
    for path in sorted(root.rglob("*")):
        if path.is_symlink():
            raise SystemExit("Bundle must not contain symlinks")
        if not path.is_file():
            continue
        key = path.relative_to(root).as_posix()
        if key not in allowed and not re.fullmatch(r"reports/[A-Za-z0-9][A-Za-z0-9_.-]{0,120}\.pdf", key):
            raise SystemExit(f"Unexpected bundle file: {key}")
        if not (0 < path.stat().st_size <= 25 * 1024 * 1024):
            raise SystemExit(f"Invalid bundle file size: {key}")
        files[key] = path
    order = sorted(files, key=lambda key: (key == "snapshot.json", key))
    if a.dry_run:
        print("\n".join(order))
        return
    account = os.environ.get("CF_ACCOUNT_ID", "")
    namespace = os.environ.get("NSE_STAGING_KV_ID", "")
    token = os.environ.get("NSE_STAGING_KV_TOKEN", "")
    if not all(re.fullmatch(r"[0-9a-f]{32}", x) for x in (account, namespace)) or not token:
        raise SystemExit("Staging namespace or scoped token is missing")
    for key in order:
        uri = f"https://api.cloudflare.com/client/v4/accounts/{account}/storage/kv/namespaces/{namespace}/values/{quote(key, safe='')}"
        req = Request(uri, files[key].read_bytes(), headers={"Authorization": "Bearer " + token,
                      "Content-Type": "application/octet-stream"}, method="PUT")
        try:
            with urlopen(req, timeout=25) as resp:
                if not json.load(resp).get("success"):
                    raise SystemExit(f"Cloudflare did not accept {key}")
        except HTTPError as ex:
            raise SystemExit(f"Upload failed for {key}: HTTP {ex.code}") from None
        print(f"Uploaded {key}")

if __name__ == "__main__":
    main()
