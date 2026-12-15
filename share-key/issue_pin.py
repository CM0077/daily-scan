"""Issue a single-use PIN to a username already approved in Daily Scan's D1 database."""
import argparse
from getpass import getpass
import http.client
import json
import os
import re
from urllib.parse import urlencode, urlsplit

from publish_private import HOST


def issue(origin: str, username: str, token: str) -> dict:
    url = urlsplit(origin)
    if not url.hostname or not HOST.fullmatch(url.hostname) or origin != f"https://{url.hostname}":
        raise ValueError("Use the exact protected Cloudflare HTTPS origin")
    if not re.fullmatch(r"[a-z][a-z0-9_-]{2,31}", username) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        raise ValueError("Invalid username or owner token format")
    conn = http.client.HTTPSConnection(url.hostname, timeout=20)
    try:
        conn.request("POST", "/_owner/pin", urlencode({"username": username}), {
            "Content-Type": "application/x-www-form-urlencoded",
            "Authorization": "Bearer " + token,
        })
        resp = conn.getresponse()
        if resp.status != 200:
            raise RuntimeError(f"PIN was not issued (HTTP {resp.status})")
        data = json.loads(resp.read(2048))
        if data.get("username") != username or not re.fullmatch(r"\d{4}", data.get("pin", "")):
            raise ValueError("Unexpected response")
        return data
    finally:
        conn.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("username")
    parser.add_argument("--origin", default=os.environ.get("DAILY_SCAN_PRIVATE_ORIGIN"))
    arg = parser.parse_args()
    if not arg.origin:
        parser.error("supply --origin with the protected Cloudflare address")
    result = issue(arg.origin, arg.username, getpass("Daily Scan owner token: "))
    print(f"{result['username']}: {result['pin']} (expires {result['expires_at']})")
