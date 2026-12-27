import csv
import json
import subprocess
import sys
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from candle_fallback_replay import FIELDS, IST, ReplayFeed, load_bars
from provider_owner_scan import NIFTY

EQUITY = "NSE_EQ|TEST"
AS_OF = datetime(2026, 12, 22, 9, 35, tzinfo=IST)


class CandleReplayTests(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)

    def fixture(self, name, rows):
        path = self.root / name
        with path.open("w", newline="") as f:
            w = csv.writer(f)
            w.writerow(FIELDS)
            w.writerows(rows)
        return path

    def row(self, key, stamp, price=100, volume=1000):
        return (key, stamp.isoformat(), price, price + 1, price - 1, price, volume)

    def test_cutoff_conflicts_and_primary_precedence(self):
        start = AS_OF.replace(minute=15)
        primary = self.fixture("up.csv", [
            self.row(EQUITY, start, 100),
            self.row(EQUITY, start+timedelta(minutes=5), 101),
            self.row(EQUITY, start+timedelta(minutes=5), 108),
            self.row(EQUITY, AS_OF, 999),
            self.row(EQUITY, start+timedelta(minutes=6), 999),
        ])
        backup = self.fixture("other.csv", [
            self.row(EQUITY, start, 105),
            self.row(EQUITY, start+timedelta(minutes=5), 106),
            self.row(EQUITY, start+timedelta(minutes=10), 103),
            self.row(EQUITY, start+timedelta(minutes=15), 104, -1),
            self.row(EQUITY, start.replace(tzinfo=None)+timedelta(minutes=15), 111),
        ])
        left, conflicts = load_bars(primary, AS_OF, {})
        right, _ = load_bars(backup, AS_OF, {})
        feed = ReplayFeed(left, right, conflicts, AS_OF.date())
        self.assertEqual([r[4] for r in feed.candles(EQUITY, "minutes", 5)], [100, 103])
        self.assertEqual(len(feed.used), 1)
        self.assertFalse(feed.candles("NSE_EQ|OTHER", "minutes", 5))

    def test_cli_recovers_missing_open_and_history_without_publishing(self):
        sessions = []
        day = AS_OF - timedelta(days=1)
        while len(sessions) < 11:
            if day.weekday() < 5:
                sessions.append(day)
            day -= timedelta(days=1)
        history = [
            self.row(key, day.replace(hour=9, minute=15)+timedelta(minutes=i*5), 100+i/100)
            for day in sessions for i in range(75) for key in (NIFTY, EQUITY)
        ]
        opening = [
            self.row(key, AS_OF.replace(minute=15)+timedelta(minutes=i*5), 101+i/100)
            for i in range(4) for key in (NIFTY, EQUITY)
        ]
        primary = self.fixture("up.csv", opening[2:])
        alternate = self.fixture("other.csv", opening[:2]+history)
        keys = self.root / "instruments.json"
        keys.write_text(json.dumps({"TEST": EQUITY}))
        result = subprocess.run(
            [sys.executable, "candle_fallback_replay.py", "--upstox", str(primary), "--alternate",
             str(alternate), "--instruments", str(keys), "--as-of", AS_OF.isoformat()],
            check=True, capture_output=True, text=True,
        )
        data = json.loads(result.stdout)
        self.assertEqual(data["upstox_only"]["scanner_status"], "WAIT")
        self.assertEqual(data["upstox_plus_local_alternate"]["scanner_status"], "EVALUATED")
        self.assertEqual(data["upstox_plus_local_alternate"]["scanner_coverage"]["received"], 1)
        self.assertNotIn("signals", result.stdout)
        self.assertNotIn("current_price", result.stdout)


if __name__ == "__main__":
    unittest.main()
