"""Issue a single-use PIN to a username already approved in Daily Scan's D1 database."""
import argparse
from getpass import getpass
import http.client
import json
import os
import re
from urllib.parse import urlencode, urlsplit

from publish_private import HOST


def issue(origin: str, username: str, token: str, reusable: bool = False) -> dict:
    url = urlsplit(origin)
    if not url.hostname or not HOST.fullmatch(url.hostname) or origin != f"https://{url.hostname}":
        raise ValueError("Use the exact protected Cloudflare HTTPS origin")
    if not re.fullmatch(r"[a-z][a-z0-9_-]{2,31}", username) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        raise ValueError("Invalid username or owner token format")
    form = {"username": username}
    if reusable:
        form["kind"] = "password"
    conn = http.client.HTTPSConnection(url.hostname, timeout=20)
    try:
        conn.request("POST", "/_owner/pin", urlencode(form), {
            "Content-Type": "application/x-www-form-urlencoded",
            "Authorization": "Bearer " + token,
        })
        resp = conn.getresponse()
        if resp.status != 200:
            raise RuntimeError(f"PIN was not issued (HTTP {resp.status})")
        data = json.loads(resp.read(2048))
        field, pattern = ("password", r"[A-Za-z0-9_-]{22}") if reusable else ("pin", r"\d{4}")
        if data.get("username") != username or not re.fullmatch(pattern, data.get(field, "")):
            raise ValueError("Unexpected response")
        return data
    finally:
        conn.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("username")
    parser.add_argument("--password", action="store_true", help="issue or reset a reusable password")
    parser.add_argument("--origin", default=os.environ.get("DAILY_SCAN_PRIVATE_ORIGIN"))
    arg = parser.parse_args()
    if not arg.origin:
        parser.error("supply --origin with the protected Cloudflare address")
    result = issue(arg.origin, arg.username, getpass("Daily Scan owner token: "), arg.password)
    if arg.password:
        print(f"{result['username']}: {result['password']} (valid until reset or disabled)")
        raise SystemExit(0)
    print(f"{result['username']}: {result['pin']} (expires {result['expires_at']})")
