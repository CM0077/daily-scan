import json
from contextlib import chdir
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

import pandas as pd
import nse_live_screener as scanner
import screener_status as state
import session_calendar as cal
from dispatch_alerts import deliver


def frame(missing=None):
    times = [stamp for day in pd.bdate_range(end="2026-12-11", periods=12)
             for stamp in pd.date_range(day.strftime("%Y-%m-%d")+" 09:15", periods=5, freq="5min", tz=scanner.IST)]
    times += list(pd.date_range("2026-12-14 09:15", periods=5, freq="5min", tz=scanner.IST))
    if missing:
        times = [x for x in times if str(x.time()) != missing]
    return pd.DataFrame(dict(close=101., high=102., low=100., volume=100), index=pd.DatetimeIndex(times))


class OperationsTests(TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.ctx = chdir(self.temp.name)
        self.ctx.__enter__()
        self.addCleanup(self.ctx.__exit__, None, None, None)
        self.args = SimpleNamespace(any_time=False, support=0, ignore_market=False, top=1)

    def run_scan(self, stamp, quotes, candidates=None, watches=None):
        now = pd.Timestamp("2026-12-14 " + stamp, tz=scanner.IST)
        symbols = [s for s in quotes if s != "NIFTY"]
        with patch.object(scanner, "fetch_intraday_retired_feed", return_value=(quotes, len(symbols))), \
                patch.object(scanner, "market_bias", return_value="LONG"), \
                patch.object(scanner, "scan", return_value=("LONG", candidates or [])) as scan, \
                patch.object(scanner, "watch_candidates", return_value=watches or []):
            scanner.run_pass(self.args, symbols, None, set(), clock=lambda: now)
        return state.read_json("market_snapshot.json"), scan

    def test_930_watchlist_with_no_qualifying_early_buy(self):
        snap, scan = self.run_scan("09:30:00", {"NIFTY":frame(),"ABC":frame()},
                                   watches=[{"symbol":"ABC","price":101,"breakout":102,"score":1.6}])
        scan.assert_called_once()
        self.assertEqual(snap["status"], "DO NOT BUY")
        self.assertEqual(snap["metrics"]["phase"], "EARLY")
        self.assertEqual([w["symbol"] for w in snap["watches"]], ["ABC"])
        self.assertEqual([e["type"] for e in state.read_json("events.json")], ["WATCH","DO_NOT_BUY"])
        self.assertIn("last_successful_scan_ist", state.read_json("system_status.json"))

    def test_920_runs_before_935_and_919_never_signals(self):
        for stamp in ("09:19:59","09:20:10"):
            snap, scan = self.run_scan(stamp, {"NIFTY":frame(),"ABC":frame()})
            if stamp.startswith("09:19"):
                scan.assert_not_called()
                self.assertEqual(snap["status"],"WAIT")
            else:
                scan.assert_called_once()
                self.assertEqual(scan.call_args.args[2],pd.Timestamp("2026-12-14 09:20",tz=scanner.IST))
                self.assertEqual(snap["status"],"DO NOT BUY")
                self.assertEqual(snap["metrics"]["phase"],"EARLY")

    def test_935_does_not_replay_an_outdated_early_signal(self):
        stale_frame=frame().iloc[:-2]  # Last close 09:30.
        snap, scan=self.run_scan("09:35:15",{"NIFTY":stale_frame,"ABC":stale_frame})
        scan.assert_not_called()
        self.assertEqual(snap["status"],"WAIT")
        self.assertIn("09:35",snap["metrics"]["reason"])

    def test_missing_opening_candle_is_wait_not_rejected(self):
        snap, scan = self.run_scan("09:35:00", {"NIFTY":frame(),"ABC":frame("09:20:00")})
        scan.assert_not_called()
        self.assertEqual(snap["status"], "WAIT")
        self.assertEqual(snap["metrics"]["missing"], 1)
        self.assertNotIn("rejected_count", snap["metrics"])

    def test_no_buy_and_rejected_count_use_only_fresh_coverage(self):
        snap, scan = self.run_scan("09:35:00", {"NIFTY":frame(),"ABC":frame(),"XYZ":frame()})
        scan.assert_called_once()
        self.assertEqual(snap["status"], "DO NOT BUY")
        self.assertEqual(snap["metrics"]["rejected_count"], 2)
        self.assertEqual(snap["metrics"]["completion_pct"], 100.0)

    def test_scan_uses_common_verified_benchmark_end(self):
        benchmark = frame().iloc[:-1]  # Last Nifty close 09:35; ABC also has the 09:40 close.
        snap, scan = self.run_scan("09:41:00", {"NIFTY":benchmark,"ABC":frame()})
        self.assertEqual(scan.call_args.args[2], pd.Timestamp("2026-12-14 09:35", tz=scanner.IST))
        self.assertEqual(snap["candle_end"], "2026-12-14 09:35:00+05:30")

    def test_inadequate_matched_volume_is_wait(self):
        stocks = frame().iloc[-10:]  # Just one prior session.
        snap, scan = self.run_scan("09:35:00", {"NIFTY":frame(),"ABC":stocks})
        scan.assert_not_called()
        self.assertEqual(snap["status"],"WAIT")
        self.assertEqual(snap["metrics"]["relative_volume_missing"],1)

    def test_alerts_retries_and_dedupes_per_channel(self):
        n = pd.Timestamp("2026-12-14 09:30:00", tz=scanner.IST)
        state.event("WATCH",n,"Watch","Example","ABC")
        state.event("WATCH",n,"Watch","Example","ABC")
        flaky = Mock(side_effect=[TimeoutError, None])
        healthy = Mock()
        for _ in range(3):
            deliver("2026-12-14", {"telegram":flaky,"email":healthy})
        self.assertEqual(flaky.call_count, 2)
        self.assertEqual(healthy.call_count, 1)

    def test_nse_calendar_fails_closed_when_unverified(self):
        h = {"2026-12-25":"Christmas"}
        for d in (date(2026,12,25),date(2026,12,19),date(2027,1,4)):
            self.assertFalse(cal.session_status(d,h)[0])
        self.assertTrue(cal.session_status(date(2026,12,15),h)[0])

    def test_overnight_cron_cannot_block_the_opening_backup(self):
        holidays = {"2026-12-25": "Christmas"}
        def starts(clock, event="schedule", day="2026-12-16"):
            now = pd.Timestamp(f"{day} {clock}", tz=scanner.IST)
            return cal.scanner_start(now, holidays, event)[0]
        self.assertFalse(starts("05:16"))
        self.assertFalse(starts("08:44:59"))
        self.assertTrue(starts("09:05"))
        self.assertTrue(starts("09:12", "workflow_dispatch"))
        self.assertTrue(starts("05:16", "workflow_dispatch"))
        self.assertFalse(starts("09:12", "workflow_dispatch", "2026-12-25"))
