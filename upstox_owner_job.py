"""Private job transport: the broker token never leaves Cloudflare."""
import base64
import hashlib
import hmac
import json
import os
import re
from urllib.parse import urlsplit
from urllib.request import Request, build_opener
from urllib.error import HTTPError, URLError
from upstox_data import FeedError, NoRedirect, ROOT, MASTER, download

ORIGIN = "https://scan-k7m4q9.pages.dev"


class OwnerJob:
    def __init__(self):
        value = os.environ.get("DAILY_SCAN_PUBLISH_TOKEN","")
        if not re.fullmatch(r"[A-Za-z0-9_-]{43}",value):
            raise FeedError("Owner scanner publishing is not configured.")
        signature = hmac.new(value.encode(),b"daily-scan:owner-upstox-job:v1",hashlib.sha256).digest()
        self._proof = base64.urlsafe_b64encode(signature).decode().rstrip("=")

    def _post(self, path, payload, expect):
        if path not in ("read","result"):
            raise ValueError("Unknown owner job route")
        data=json.dumps(payload,separators=(",",":"),allow_nan=False).encode()
        request=Request(ORIGIN+"/_publish/upstox/"+path,data=data,headers={
            "Authorization":"Bearer "+self._proof,"Content-Type":"application/json","Accept":"application/json"},
            method="POST")
        try:
            with build_opener(NoRedirect()).open(request,timeout=22) as response:
                if response.status!=expect:
                    raise FeedError("Owner-only feed bridge returned an unexpected status.")
                if expect==204:
                    return None
                buf=response.read(4_000_001)
                if len(buf)>4_000_000:
                    raise FeedError("Upstox response exceeded the allowed size.")
                return json.loads(buf)
        except HTTPError as exc:
            if exc.code in (401,403):
                raise FeedError("Feed bridge or Upstox rejected the token.") from None
            if exc.code==429:
                raise FeedError("Upstox rate limit reached; no Yahoo fallback.") from None
            raise FeedError(f"Owner-only feed bridge returned HTTP {exc.code}.") from None
        except (TimeoutError,URLError,OSError,ValueError):
            raise FeedError("Owner-only feed bridge unavailable.") from None

    def read(self,url,token=None):
        if url==MASTER:
            return download(MASTER)
        parts=urlsplit(url)
        if not url.startswith(ROOT+"/") or parts.query or parts.fragment:
            raise FeedError("Unexpected Upstox candle endpoint.")
        return self._post("read",{"path":parts.path},200)

    def publish(self,result):
        kept={k:v for k,v in result.items() if k not in ("charts","price_history")}
        return self._post("result",kept,204)
