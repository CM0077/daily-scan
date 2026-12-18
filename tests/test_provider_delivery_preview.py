from datetime import date
from unittest import TestCase
from unittest.mock import patch

import pandas as pd

from provider_delivery_preview import COLUMNS, IST, SLOTS, build_preview, due_slot, partial_daily

DAY = "2026-12-18"
HOLIDAYS = {"2026-12-25": "Christmas"}
SLOT = pd.Timestamp(DAY + " 09:30", tz=IST)


class DeliveryPreviewTests(TestCase):
    def setUp(self):
        self.history = pd.DataFrame([[100, 110, 90, 105, 500], [100, 120, 95, 115, 2000]],
            columns=COLUMNS, index=pd.to_datetime(["2026-12-17", DAY]).tz_localize(IST))
        self.bars = pd.DataFrame(
            [[100, 107, 95, 105, 10], [105, 110, 101, 109, 20],
             [109, 115, 103, 111, 30], [111, 150, 100, 145, 60]],
            columns=COLUMNS, index=pd.date_range(DAY + " 09:15", periods=4, freq="5min", tz=IST))

    def test_plan_and_no_catch_up(self):
        origin = SLOT.normalize()
        self.assertEqual([str((origin + pd.Timedelta(minutes=m)).time()) for m in SLOTS],
                         ["09:30:00", "09:35:00", "09:45:00", "10:05:00", "10:45:00", "12:05:00"])
        self.assertEqual(due_slot(SLOT + pd.Timedelta(minutes=4), HOLIDAYS), SLOT)
        self.assertIsNone(due_slot(SLOT, HOLIDAYS, consumed={SLOT}))
        self.assertIsNone(due_slot(SLOT + pd.Timedelta(minutes=11), HOLIDAYS))
        self.assertIsNone(due_slot(SLOT.replace(hour=14, minute=45), HOLIDAYS))

    def test_no_holiday_weekend_or_unknown_year(self):
        for day in ("2026-12-19", "2026-12-25", "2027-01-01"):
            self.assertIsNone(due_slot(pd.Timestamp(day + " 09:30", tz=IST), HOLIDAYS))

    def test_only_closed_candles_and_no_future_daily_bar(self):
        daily = partial_daily(self.history, self.bars, SLOT, HOLIDAYS)
        self.assertEqual(daily.iloc[-1].tolist(), [100, 115, 95, 111, 60])
        self.assertEqual(len(daily), 2)

    def test_missing_duplicate_naive_or_stale_candles_fail_closed(self):
        for bars in (self.bars.iloc[1:], pd.concat([self.bars.iloc[:1], self.bars]),
                     self.bars.tz_localize(None), self.bars.shift(1, freq="D")):
            self.assertIsNone(partial_daily(self.history, bars, SLOT, HOLIDAYS))

    def test_preview_is_not_a_confirmed_result(self):
        with patch("provider_delivery_preview.delivery.market_bias", return_value="LONG"), patch(
                "provider_delivery_preview.delivery.preceding_turnover", return_value=10**9):
            p = build_preview(SLOT, HOLIDAYS, {"TEST": (self.history, self.bars)},
                (self.history, self.bars), evaluate=lambda *args: ("buy", {"score": 89}))
        self.assertEqual(p["candidates"], [{"symbol": "TEST", "score": 89.0, "label": "Candidate"}])
        self.assertTrue(p["provisional"])
        self.assertFalse({"signals", "mode", "private_pdf", "dashboard_history", "outcomes"} & p.keys())

    def test_missing_data_does_not_produce_candidates(self):
        p = build_preview(SLOT, HOLIDAYS, {}, (self.history, self.bars.iloc[2:]))
        self.assertEqual(p["state"], "unavailable")
        self.assertEqual(p["candidates"], [])
        with self.assertRaises(ValueError):
            build_preview(SLOT + pd.Timedelta(minutes=1), HOLIDAYS, {}, (None, None))
