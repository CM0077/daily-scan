"""Box-only scoring on local fixtures, with no access to any price provider."""
from datetime import date
from unittest import TestCase

import pandas as pd

import success_boxes as box


class SuccessBoxes(TestCase):
    def setUp(self):
        self.day = date(2026, 12, 24)
        self.signal = dict(sym="ABC", symbol="ABC", side="BUY", session=str(self.day),
                           time="09:20:00", entry=100, stop=97, t1=105, t2=110, peak=110)
        self.frame = pd.DataFrame(
            [[100, 101, 99, 100, 50]] * 75, columns=["open", "high", "low", "close", "volume"],
            index=pd.date_range(f"{self.day} 09:15", periods=75, freq="5min", tz="Asia/Kolkata"))

    def score(self, **changes):
        row = {**self.signal, **changes}
        return box.intraday_counts(self.day, [row, row], {"ABC": self.frame},
                                   {"ABC": "2026-12-24 09:20:01"})

    def test_first_event_after_publication_and_neutral_exclusion(self):
        self.frame.iloc[1] = [100, 120, 90, 100, 50]  # Already underway.
        self.assertEqual(self.score(), [0, 0, 0, 1])
        self.frame.iloc[2] = [100, 102, 99, 100, 50]
        self.frame.iloc[3] = [100, 115, 90, 100, 50]
        self.assertEqual(self.score(), [1, 1, 0, 0])
        self.frame.iloc[2] = [100, 101, 97, 100, 50]
        self.assertEqual(self.score(), [0, 1, 0, 0])
        self.frame = self.frame.iloc[:-1]
        self.assertEqual(self.score(), [0, 0, 1, 0])

    def test_offset_receipts_start_with_first_full_bar_in_ist(self):
        self.frame.iloc[1] = [100, 101, 96, 100, 50]  # Stop before the first eligible bar.
        self.frame.iloc[2] = [100, 102, 99, 100, 50]  # Hit at 09:25 IST.
        for receipt in ("2026-12-24T09:20:01+05:30", "2026-12-24T03:50:01Z"):
            with self.subTest(receipt=receipt):
                result = box.intraday_counts(self.day, [self.signal], {"ABC": self.frame},
                                             {"ABC": receipt})
                self.assertEqual(result, [1, 1, 0, 0])

    def test_lower_targets_count_once_and_open_precedes_range(self):
        self.assertEqual(self.score(t1=101), [1, 1, 0, 0])
        self.assertEqual(self.score(t1=100.5, t2=101), [1, 1, 0, 0])
        for opening, expected in [(100, [0, 0, 1, 0]), (97, [0, 1, 0, 0]), (102, [1, 1, 0, 0])]:
            self.frame.iloc[2] = [opening, 112, 95, 100, 50]
            self.assertEqual(self.score(), expected)

    def test_legacy_peak_cannot_prove_order(self):
        rows = [dict(entry=100, t1=105, peak=110, result="Stop hit"),
                dict(entry=100, t1=101, peak=110, result="Stop hit"),
                dict(entry=100, t1=101, peak=101, result="T1 hit, then stop"),
                dict(entry=100, t1=105, peak=101, result="No stop or target reached")]
        self.assertEqual(box.counts(map(box.historical_result, rows)), [1, 2, 1, 1])

    def test_delivery_first_session_only_inclusive_threshold_and_retries(self):
        holiday = {"2026-12-25"}
        dates = pd.to_datetime(["2026-12-24", "2026-12-28", "2026-12-29"])
        bars = self.frame.iloc[:3].copy()
        bars.index = dates
        bars["high"] = [130., 104., 130.]
        history = [self.signal, self.signal, dict(self.signal, symbol="WATCH", side="WATCH")]
        def score(data, day=dates[-1].date(), previous=None):
            return box.delivery_days(history, {"ABC": data}, day, holiday, previous)
        self.assertEqual(score(bars, self.day), {"2026-12-24": [0, 0, 0, 0]})
        saved = score(bars)
        self.assertEqual(saved["2026-12-28"], [1, 1, 0, 0])
        self.assertEqual(score(None, previous=saved), saved)
        bars.loc[dates[1], "high"] = 103.99
        self.assertEqual(score(bars)["2026-12-28"], [0, 0, 0, 1])
        bars.loc[dates[1], "low"] = 97.
        self.assertEqual(score(bars)["2026-12-28"], [0, 1, 0, 0])
        self.assertEqual(score(bars.drop(dates[1]))["2026-12-28"], [0, 0, 1, 0])
        self.assertEqual(score(bars.assign(open=150., high=151.))["2026-12-28"], [0, 0, 1, 0])

    def test_preserve_older_dates_and_complete_groups(self):
        old = {"2026-12-15": [2, 3, 0, 1]}
        box.update_day(old, "2026-12-15", [1, 1, 0, 0])
        box.update_day(old, "2026-12-15", [1, 2, 1, 1])
        self.assertEqual(old["2026-12-15"], [2, 3, 0, 1])


class OwnerBoxIntegration(TestCase):
    def test_ninety_day_report_limit_does_not_reset_box(self):
        from datetime import timedelta
        from test_upstox_owner_scan import DAY, HOLIDAYS, KEYS, Market, scan, stamp
        now = stamp(f"{DAY} 15:35")
        sessions = {str(DAY - timedelta(days=i)): [{"entry": 100, "peak": 102, "result": "Open"}]
                    for i in range(1, 91)}
        prior = dict(healthy_scan_session=str(DAY), outcome_sessions=sessions)
        for _ in range(2):
            report = scan.closing_pass(Market(), KEYS, now, HOLIDAYS, prior)
            self.assertEqual(len(report["outcome_sessions"]), 90)
            days = report["entry_hit_rate"]["box_days"]
            self.assertEqual(sum(x[0] for x in days.values()), 90)
            self.assertEqual(days[str(DAY)], [0, 0, 0, 0])
            prior = dict(healthy_scan_session=str(DAY), outcome_sessions=report["outcome_sessions"],
                         events=report["events"])

    def test_delivery_preserves_legacy_metrics_and_archived_box(self):
        from test_upstox_owner_scan import DAY, HOLIDAYS, KEYS, Market, scan, stamp
        now = stamp(f"{DAY} 16:30")
        previous = dict(symbol="RELIANCE", side="BUY", session="2026-12-15",
                        time_ist="2026-12-15 16:00", entry=79, stop=65, target1=90, target2=100, score=85)
        prior = dict(dashboard_history=[previous], outcome_sessions={"box_days": {"2026-12-14": [0, 2, 0, 0]}})
        for _ in range(2):
            result = scan.delivery_pass(Market(), {"RELIANCE": dict(series="EQ", name="Reliance")},
                                        KEYS, now, HOLIDAYS, prior)
            stats = result["entry_hit_rate"]
            self.assertEqual((stats["threshold_pct"], stats["horizon"], stats["rate"]), (5, 20, None))
            self.assertEqual(stats["box_days"], {"2026-12-14": [0, 2, 0, 0], str(DAY): [1, 1, 0, 0]})
            prior = dict(dashboard_history=[previous], outcomes=result["outcomes"],
                         outcome_sessions=result["outcome_sessions"])
