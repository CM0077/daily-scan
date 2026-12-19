"""Offline checks of the private edition selector and its trust boundaries."""
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
from io import StringIO
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
from xml.sax.saxutils import escape

from ops import news_digest as news

NOW = datetime(2026, 12, 19, 9, 0, tzinfo=timezone.utc)
LINK = "https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=123"


def edition(age=9):
    return dict(version=1, checked_at=(NOW - timedelta(hours=age)).isoformat(),
                status="verified", items=[])


def row(age=1, title="Monetary Policy Committee minutes", url=LINK):
    date = format_datetime(NOW - timedelta(hours=age))
    return f"<item><title>{escape(title)}</title><link>{escape(url)}</link><pubDate>{date}</pubDate></item>"


def feed(*items):
    return ("<rss><channel>" + "".join(items) + "</channel></rss>").encode()


class NewsTest(unittest.TestCase):
    def setUp(self):
        out = redirect_stdout(StringIO())
        out.__enter__()
        self.addCleanup(out.__exit__, None, None, None)

    def test_fresh_editorial_has_priority(self):
        src = edition(8)
        self.assertIs(news.select(src, NOW, lambda _: self.fail("public read")), src)

    def test_newer_only_partial_and_deduplicated(self):
        def fetch(source):
            if source == "RBI":
                return feed(row(), row(), row(10, url=LINK+"1"))
            raise TimeoutError
        result = news.select(edition(), NOW, fetch)
        self.assertEqual(result["status"], "partial")
        self.assertEqual(len(result["items"]), 1)
        story = result["items"][0]
        self.assertEqual(story["published_at"], (NOW-timedelta(hours=1)).isoformat())
        self.assertEqual((story["url"], story["category"]), (LINK, "RBI"))
        self.assertEqual(news.validate(result, NOW), NOW)

    def test_no_rebranding_old_stories_as_new(self):
        old = edition()
        self.assertIsNone(news.select(old, NOW, lambda _: feed(row(12), row(38), row(.5, "Auction result"))))
        self.assertEqual(old, edition())

    def test_all_unavailable_is_visible_failure(self):
        with self.assertRaises(RuntimeError):
            news.select(edition(), NOW, lambda _: b"<html>temporarily unavailable</html>")

    def test_reject_cross_domain_credentials_future_and_undated(self):
        for bad in ("https://rbi.org.in.example.org/story", "https://user@rbi.org.in/press",
                    "https://www.rbi.org.in:1234/other", "javascript:alert(0)"):
            with self.assertRaises(ValueError):
                news.parse("RBI", feed(row(url=bad)), NOW)
        with self.assertRaises(ValueError):
            news.parse("RBI", feed(row(-1)), NOW)
        with self.assertRaises(ValueError):
            news.published("2026-12-18 09:00:00", "RBI")
        with self.assertRaises(ValueError):
            news.OfficialRedirect("rbi.org.in").redirect_request(None,None,302,"",{},"https://example.org/")

    def test_reject_oversized_xml_entities_or_bad_editorial(self):
        for bad in (b"<!DOCTYPE rss>"+feed(row()), b"x"*(news.RSS_LIMIT+1)):
            with self.assertRaises(ValueError):
                news.parse("RBI", bad, NOW)
        with self.assertRaises(ValueError):
            news.select(edition(-1), NOW, lambda _: self.fail("public read"))
        with self.assertRaises(ValueError):
            news.validate(dict(edition(),status="partial"), NOW)

    def test_indian_local_release_clock_only(self):
        local = "Fri, 18 Dec 2026 19:05:00"
        self.assertEqual(news.published(local, "RBI").isoformat(), "2026-12-18T13:35:00+00:00")
        self.assertEqual(news.published(local + " GMT", "RBI").hour, 19)
        for bad, source in ((local, "Federal Reserve"), ("2026-12-18", "RBI"), ("2026-12-18 19:05", "PIB")):
            with self.assertRaises(ValueError):
                news.published(bad, source)
        recent = feed(row()).replace(format_datetime(NOW-timedelta(hours=1)).encode(), local.encode())
        self.assertEqual(news.parse("RBI", recent, NOW)[0]["category"], "RBI")

    def test_topics_time_zones_and_size(self):
        self.assertEqual(news.published("Sat, 19 Dec 2026 14:30:00 IST", "PIB"), NOW)
        examples = [("US EIA","Crude oil prices in November","CRUDE"),
                    ("PIB","Consumer Price Index release for December","INFLATION"),
                    ("PIB","Free Trade Agreement takes effect","TRADE"),
                    ("PIB","Change in customs duties","INDIA_TAX"),
                    ("Federal Reserve","Federal Reserve issues FOMC statement","FED")]
        for source, title, category in examples:
            story = news.parse(source, feed(row(title=title,url="/release/123")), NOW)[0]
            self.assertEqual(story["category"], category)
        stories = news.official(NOW, lambda _: feed(*(row(n+1, "Policy repo rate "+str(n), LINK+str(n)) for n in reversed(range(7)))))
        self.assertEqual([s["url"] for s in stories],[LINK+str(n) for n in range(4)])

    def test_probe_never_approves_publication(self):
        with TemporaryDirectory() as tmp, patch.dict(os.environ, {"RUNNER_TEMP":tmp}, clear=True):
            with patch.object(news,"official",return_value=[]) as sources:
                news.main("probe")
                sources.assert_called_once()
            self.assertEqual(list(Path(tmp).iterdir()),[])
            os.environ["DAILY_SCAN_PUBLISH_TOKEN"] = "fixture"
            with self.assertRaises(ValueError):
                news.main("probe")

    def test_publisher_revalidates_and_cannot_call_sources(self):
        publisher=Mock()
        with TemporaryDirectory() as tmp, patch.dict(os.environ,{
            "RUNNER_TEMP":tmp,"DAILY_SCAN_PUBLISH_TOKEN":"fixture","DAILY_SCAN_PRIVATE_ORIGIN":"https://fixture.pages.dev"
        },clear=True), patch.dict("sys.modules",{"publish_news":publisher}), patch.object(news,"official",side_effect=AssertionError):
            path=Path(tmp)/"private-news.json"
            current=dict(edition(),checked_at=datetime.now(timezone.utc).isoformat())
            path.write_text(json.dumps(current))
            news.main("publish")
            self.assertEqual(publisher.transfer.call_args.args[2:4], ("PUT","market-impact.json"))
            current["checked_at"]=(datetime.now(timezone.utc)-timedelta(hours=9)).isoformat()
            path.write_text(json.dumps(current))
            with self.assertRaises(ValueError):
                news.main("publish")
            publisher.transfer.assert_called_once()

@unittest.skipUnless(os.environ.get('GITHUB_ACTIONS') == 'true' and os.environ.get('GITHUB_EVENT_NAME') == 'pull_request', 'public RSS integration check on PR')
class LiveOfficialFeedFormats(unittest.TestCase):
    """Check public response formats on the host that runs the news mirror."""
    def test_source_compatibility(self):
        import xml.etree.ElementTree as xml
        import re
        from urllib.parse import urlsplit
        self.assertNotIn("DAILY_SCAN_PUBLISH_TOKEN", os.environ)
        for name in ("RBI","PIB"):
            try:
                data=news.download(name)
                html=bool(re.search(br"<html|<!DOCTYPE html",data[:1000],re.I))
                rss=b"<rss" in data[:1000]
                print("News format", name, "length",len(data),"html",html,"rss",rss,"has_doctype",b"<!DOCTYPE" in data,"nul",b"\\x00" in data)
                if html or not rss or len(data)>news.RSS_LIMIT or b'<!ENTITY' in data: continue
                root=xml.fromstring(data.decode("utf-8-sig"))
                items=root.findall("./{*}channel/{*}item")
                print("News format",name,"items",len(items))
                if items:
                    e=items[0]
                    stamp=(e.findtext("{*}pubDate") or e.findtext("{*}date") or "")
                    if not re.fullmatch("[A-Za-z0-9: .,/-]+[+]?[0-9]*", stamp): stamp="unsupported format"
                    host=urlsplit(e.findtext("{*}link","")).hostname
                    print("News format", name, "fields", [f for f in ("title","link","pubDate","date","description","guid") if e.find("{*}"+f) is not None],"official_link",host in (news.SOURCES[name][0],"www."+news.SOURCES[name][0]),"time",stamp[:45])
                news.parse(name,data,datetime.now(timezone.utc))
            except (ValueError,xml.ParseError,OSError) as e:
                reason = str(e) if str(e) in ("No readable dated releases","Unexpected redirect","Unexpected response","Unsupported XML") else type(e).__name__
                print("News format",name,"cause",reason)
