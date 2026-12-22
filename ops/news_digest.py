"""Prepare a private news edition. Public source reads have no publishing credentials."""
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from http.client import HTTPException
from html import unescape
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import sys
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree as ET

MAX_BYTES = 32768
RSS_LIMIT = 2_000_000
FRESH = timedelta(hours=8)
WINDOW = timedelta(hours=37)
SKEW = timedelta(minutes=5)
SOURCES = {
    "RBI": ("rbi.org.in", "https://rbi.org.in/pressreleases_rss.xml"),
    "PIB": ("pib.gov.in", "https://www.pib.gov.in/AllRelease.aspx?lang=1&reg=3"),
    "Federal Reserve": ("federalreserve.gov", "https://www.federalreserve.gov/feeds/press_monetary.xml"),
    "US EIA": ("eia.gov", "https://www.eia.gov/rss/todayinenergy.xml"),
}
# Only the release title identifies the topic. Never infer a rate change from minutes.
RULES = {
    "RBI": [
        ("RBI", r"monetary policy (?:committee|statement)|policy repo rate|cash reserve ratio",
         "Check the RBI release for the policy decision, voting record and effective dates. Minutes describe an earlier meeting."),
    ],
    "PIB": [
        ("INFLATION", r"consumer price index|wholesale price index|all.india inflation rate",
         "Compare the inflation reading with the previous period. Retail and wholesale indexes measure different prices."),
        ("INDIA_TAX", r"customs dut(?:y|ies)|export dut(?:y|ies)|excise dut(?:y|ies)|gst rates?",
         "Check the affected goods and effective dates before assessing changes in input costs."),
        ("TRADE", r"free trade agreement|tariff (?:cut|hike|reduction)|export (?:ban|restrictions)",
         "Check which products and countries are covered, and when the trade terms apply."),
        ("CRUDE", r"crude oil (?:prices?|supply|imports?)|petroleum products? prices?",
         "Changes in oil supply and import costs can affect fuel expenses in India."),
    ],
    "Federal Reserve": [
        ("FED", r"fomc statement|minutes of the federal open market committee|federal funds rate",
         "Fed policy can affect the dollar and rupee. Check the release date and meeting date before interpreting it."),
    ],
    "US EIA": [
        ("CRUDE", r"(?:brent|crude oil|world oil|global oil).*(?:prices?|suppl|exports?|imports?|inventor|production|outlook)",
         "This energy report provides context for oil supply and costs. It does not give a live price for Indian imports."),
    ],
}
CATEGORIES = {"CRUDE","TRADE","INDIA_TAX","RBI","FED","INFLATION","FX","GLOBAL","INDIA_POLICY"}
STATES = {"confirmed","announced","proposed","in_force","market_move"}


def secure_url(url, domain=None):
    parts = urlsplit(url)
    return (parts.scheme == "https" and bool(parts.hostname)
            and parts.username is None and parts.password is None and parts.port in (None, 443)
            and not any(c.isspace() or c == "\\" for c in url)
            and (domain is None or parts.hostname in (domain, "www." + domain)))


def validate(feed, now):
    stamp = datetime.fromisoformat(feed["checked_at"])
    if stamp.tzinfo is None or stamp > now + SKEW:
        raise ValueError("Invalid check time")
    items = feed["items"]
    if (feed.get("version") != 1 or feed.get("status") not in ("verified", "partial")
            or not isinstance(items, list) or len(items) > 4
            or (not items and feed["status"] == "partial")):
        raise ValueError("Invalid edition")
    for item in items:
        date = datetime.fromisoformat(item["published_at"])
        if (date.tzinfo is None or not stamp - WINDOW <= date <= stamp + SKEW
                or date > now + SKEW or not secure_url(item["url"])
                or item["category"] not in CATEGORIES or item["status"] not in STATES):
            raise ValueError("Invalid news source, date or category")
        for key, limit in (("headline",110), ("impact",205), ("source",48)):
            value = item[key]
            if not isinstance(value, str) or not value.strip() or len(value) > limit:
                raise ValueError("Invalid story text")
    return stamp


class OfficialRedirect(HTTPRedirectHandler):
    def __init__(self, domain):
        self.domain = domain

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not secure_url(newurl, self.domain):
            raise ValueError("Unexpected redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download(source, detail=None):
    domain, url = SOURCES[source]
    if detail is not None:
        if source != "PIB" or not secure_url(detail, domain):
            raise ValueError("Invalid release destination")
        url = detail
    request = Request(url, headers={"User-Agent":"DailyScanNews/1.0", "Accept":"application/rss+xml, application/xml, text/xml"})
    with build_opener(OfficialRedirect(domain)).open(request, timeout=10) as response:
        if response.status != 200 or not secure_url(response.geturl(), domain):
            raise ValueError("Unexpected response")
        return response.read(RSS_LIMIT + 1)


def published(value, source):
    if source in ("RBI", "PIB") and value.endswith(" IST"):
        value = value[:-4] + " +0530"
    try:
        stamp = datetime.fromisoformat(value)
    except ValueError:
        stamp = parsedate_to_datetime(value)
    # Indian release feeds also use a local RFC-style clock without the IST suffix.
    # Do not apply this assumption to date-only strings or foreign sources.
    if (stamp.tzinfo is None and source in ("RBI", "PIB")
            and re.fullmatch(r"[A-Za-z]{3}, \d{1,2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2}", value)):
        stamp = stamp.replace(tzinfo=timezone(timedelta(hours=5, minutes=30)))
    if stamp.tzinfo is None:
        raise ValueError("Missing time zone")
    return stamp.astimezone(timezone.utc)


class ReleaseIndex(HTMLParser):
    """Extract only release IDs, titles and publication dates from PIB's list."""
    def __init__(self):
        super().__init__()
        self.rows = []
        self.release = None
        self.title = []
        self.date = []
        self.inside = False

    def handle_starttag(self, tag, attrs):
        if tag == "li":
            self.release, self.title, self.date, self.inside = None, [], [], False
        if tag == "a":
            href = dict(attrs).get("href") or ""
            match = re.search(r"[?&]PRID=(\d{5,10})(?:&|$)", href, re.I)
            if match and secure_url(urljoin(SOURCES["PIB"][1], href), "pib.gov.in"):
                self.release = match[1]
                self.inside = True

    def handle_data(self, data):
        if self.release:
            (self.title if self.inside else self.date).append(data)

    def handle_endtag(self, tag):
        if tag == "a":
            self.inside = False
        if tag == "li" and self.release:
            text = " ".join(" ".join(self.title).split())
            posted = re.search(r"(\d{1,2} [A-Za-z]{3} \d{4})", " ".join(" ".join(self.date).split()))
            if posted and text:
                self.rows.append((self.release, text, posted[1]))
            self.release = None


def pib_releases(raw, now, read):
    if len(raw) > RSS_LIMIT:
        raise ValueError("Oversized index")
    index = ReleaseIndex()
    index.feed(raw.decode("utf-8-sig"))
    if not index.rows:
        raise ValueError("No readable dated releases")
    ist = timezone(timedelta(hours=5, minutes=30))
    recent = {}
    for release, title, date in index.rows:
        try:
            day = datetime.strptime(date, "%d %b %Y").date()
        except ValueError:
            continue
        if ((now-WINDOW).astimezone(ist).date() <= day <= now.astimezone(ist).date()
                and any(re.search(p, title, re.I) for _,p,_ in RULES["PIB"])):
            recent[release] = (day, title)
    stories = []
    for ident, (day, title) in sorted(recent.items(), key=lambda r: r[1][0], reverse=True)[:4]:
        # Read the article iframe by numeric ID. The surrounding page shows
        # a site-wide update time which is unrelated to this press release.
        url = "https://www.pib.gov.in/PressReleasePage.aspx?PRID=" + ident
        page = read("PIB", url)
        if len(page) > RSS_LIMIT:
            raise ValueError("Oversized release")
        plain = " ".join(unescape(re.sub("<[^>]*>", " ", page.decode("utf-8-sig"))).split())
        post = re.search(r"(?:Posted (?:On|Date)\s*:?\s*)?(\d{1,2} [a-z]{3} \d{4})\s+(\d{1,2}:\d{2})\s*([AP]M)\s+by PIB\b", plain, re.I)
        if not post or title.casefold() not in plain.casefold():
            continue
        when = datetime.strptime(" ".join(post.groups()), "%d %b %Y %I:%M %p").replace(tzinfo=ist)
        if when.date() == day and now-WINDOW <= when <= now:
            item = classify("PIB", title, url, when.astimezone(timezone.utc))
            if item:
                stories.append(item)
    if recent and not stories:
        print("::warning::PIB release times could not be confirmed in the news window.")
    return stories


def classify(source, title, link, stamp):
    for category, pattern, impact in RULES[source]:
        if re.search(pattern, title, re.I):
            headline = title if len(title) <= 110 else title[:109].rsplit(" ", 1)[0] + "…"
            return dict(category=category, status="announced", headline=headline,
                        impact=impact, source=source, url=link, published_at=stamp.isoformat())
    return None


def parse(source, raw, now):
    if len(raw) > RSS_LIMIT or b"\0" in raw or re.search(br"<!\s*(DOCTYPE|ENTITY)", raw, re.I):
        raise ValueError("Unsupported XML")
    root = ET.fromstring(raw.decode("utf-8-sig"))
    domain, origin = SOURCES[source]
    valid = 0
    stories = []
    for entry in root.findall("./{*}channel/{*}item")[:300]:
        try:
            title = " ".join(entry.findtext("{*}title", "").split())
            href = entry.findtext("{*}link", "").strip()
            link = urljoin(origin, href)
            if link.startswith("http://"):
                link = "https://" + link[7:]
            value = entry.findtext("{*}pubDate") or entry.findtext("{*}date") or ""
            stamp = published(value.strip(), source)
            if (not title or not href or len(title) > 500 or len(link) > 1000
                    or not secure_url(link, domain) or stamp > now + SKEW):
                continue
        except (ValueError, TypeError, OverflowError):
            continue
        valid += 1
        if not now - WINDOW <= stamp <= now:
            continue
        item = classify(source, title, link, stamp)
        if item:
            stories.append(item)
    if not valid:
        raise ValueError("No readable dated releases")
    return stories


def official(now, fetch=download):
    stories = []
    healthy = 0
    for source in SOURCES:
        try:
            raw = fetch(source)
            rows = pib_releases(raw, now, fetch) if source == "PIB" else parse(source, raw, now)
        except (OSError, ValueError, ET.ParseError, HTTPException) as error:
            print(f"::warning::{source} unavailable ({type(error).__name__})")
            continue
        healthy += 1
        print(f"{source} checked, {len(rows)} recent matching releases")
        stories.extend(rows)
    if not healthy:
        raise RuntimeError("All official sources unavailable. The previous edition was retained.")
    unique = {}
    for item in sorted(stories, key=lambda s: s["published_at"], reverse=True):
        if item["url"] not in unique and all(i["headline"] != item["headline"] for i in unique.values()):
            unique[item["url"]] = item
    return list(unique.values())[:4]


def select(editorial, now, fetch=download):
    checked = validate(editorial, now)
    if now - checked <= FRESH:
        return editorial
    updates = [s for s in official(now, fetch) if datetime.fromisoformat(s["published_at"]) > checked]
    if not updates:
        return None  # Never re-date old stories or replace them with a false all-clear.
    links = {s["url"] for s in updates}
    kept = [s for s in editorial["items"] if s["url"] not in links
            and now - WINDOW <= datetime.fromisoformat(s["published_at"]) <= now]
    result = dict(version=1, checked_at=now.isoformat(), status="partial", items=(updates + kept)[:4])
    validate(result, now)
    return result


def read(path):
    if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= MAX_BYTES:
        raise ValueError("Invalid news file")
    return json.loads(path.read_bytes())


def main(command):
    now = datetime.now(timezone.utc)
    target = Path(os.environ["RUNNER_TEMP"]) / "private-news.json"
    if command == "publish":
        # This step alone has the publishing credential. No public fetches here.
        from publish_private import transfer
        data = read(target)
        if now - validate(data, now) > FRESH:
            raise ValueError("Prepared news expired")
        transfer(os.environ["DAILY_SCAN_PRIVATE_ORIGIN"], os.environ["DAILY_SCAN_PUBLISH_TOKEN"],
                 "PUT", "market-impact.json", json.dumps(data, ensure_ascii=False).encode())
        print(f'Published {len(data["items"])} items checked at {data["checked_at"]}')
        return
    if command not in ("prepare", "probe") or "DAILY_SCAN_PUBLISH_TOKEN" in os.environ:
        raise ValueError("Use a credential-free preparation step")
    if command == "probe":
        official(now)
        return
    data = select(read(Path("news-source/docs/market-impact.json")), now)
    if data is None:
        print("::notice::No newer qualifying official releases. Previous edition and check time retained.")
        return
    payload = json.dumps(data, ensure_ascii=False).encode()
    if len(payload) > MAX_BYTES:
        raise ValueError("Prepared news too large")
    target.write_bytes(payload)
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        print("publish=yes", file=output)


if __name__ == "__main__":
    main(sys.argv[1])
