"""Synthetic tests for private chart fields; no feed or publisher calls."""
from datetime import date
import unittest
from unittest.mock import patch

import pandas as pd

import extended_review as delivery
from provider_insights import compact
from provider_owner_scan import intraday_chart_row


class ChartWindowsTest(unittest.TestCase):
    def test_intraday_keeps_aligned_closes_and_rejects_mislabeled_rows(self):
        starts = pd.date_range("2026-12-17 09:15", periods=3, freq="5min", tz="Asia/Kolkata")
        close = pd.Series([100.123, float("nan"), -1.0], index=starts)
        self.assertEqual(intraday_chart_row(close, starts), [100.12, None, None])
        self.assertIsNone(intraday_chart_row(close.iloc[1:], starts))
        self.assertIsNone(intraday_chart_row(close.iloc[[0, 0, 2]], starts))

    def test_year_uses_week_final_sessions_and_partial_current_week(self):
        sessions = delivery.year_chart_sessions(date(2026, 12, 17), {"2026-12-11"})
        self.assertEqual(sessions[-2:], [date(2026, 12, 10), date(2026, 12, 17)])
        self.assertGreaterEqual(sessions[0], date(2025, 12, 17))
        self.assertIn(len(sessions), (52, 53))

    def test_leap_day(self):
        sessions = delivery.year_chart_sessions(date(2024, 2, 29), set())
        self.assertEqual(sessions[-1], date(2024, 2, 29))

    def test_delivery_adds_only_real_existing_closes_and_keeps_legacy(self):
        day = date(2026, 12, 17)
        tz = "Asia/Kolkata"
        days = pd.date_range("2025-08-01", day, freq="B", tz=tz).difference(
            pd.DatetimeIndex(["2026-12-11"], tz=tz)
        )
        frame = pd.DataFrame({"open": 100.0, "high": 101.0, "low": 99.0,
                              "close": 100.5, "volume": 5000}, index=days)
        with patch.object(delivery, "market_bias", return_value="LONG"), patch.object(
            delivery, "evaluate", return_value=("rejected", {"sym": "SYNTH", "score": 20})
        ):
            snap = delivery.scan(["SYNTH"], ["SYNTH"], {"SYNTH": frame}, frame, day,
                                 set(), pd.Timestamp("2026-12-17 16:10", tz=tz),
                                 liquidity_received=1, source="fixture")
            wait = delivery.scan(["SYNTH"], ["SYNTH"], {"SYNTH": frame}, frame, day,
                                 set(), pd.Timestamp("2026-12-17 16:10", tz=tz),
                                 liquidity_received=0, source="fixture")
        self.assertEqual(snap["status"], "DO NOT BUY")
        self.assertEqual(len(snap["price_history"]["sessions"]), 60)
        chart = snap["chart_1y"]
        self.assertEqual(chart["sessions"][-1], "2026-12-17")
        self.assertEqual(chart["close"]["SYNTH"][-1], 100.5)
        self.assertIsNone(chart["close"]["SYNTH"][chart["sessions"].index("2026-12-11")])
        self.assertNotIn("chart_1y", wait)

    def test_new_payload_fields_are_optional_under_the_existing_cap(self):
        payload = {"charts": {"SYNTH": [100]}, "price_history": {"close": {"SYNTH": [100]}},
                   "chart_1y": {"oversized_fixture": "x" * 1450000}}
        compact(payload)
        self.assertNotIn("chart_1y", payload)
        self.assertIn("charts", payload)
        self.assertIn("price_history", payload)
        self.assertNotIn("research_trimmed", payload)


if __name__ == "__main__":
    unittest.main()
