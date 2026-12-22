import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import dashboard


class DashboardPayloadTests(unittest.TestCase):
    def test_lists_history_events_state_calendar_and_archives(self):
        files = {
            "signals_log.csv": "time_ist,symbol,side\n2026-12-14 10:15,ABC,BUY\n2026-12-13 11:00,XYZ,SELL\n",
            "events.json": '[{"id":"one","type":"DATA_WARNING","time_ist":"2026-12-14T10:15:00+05:30"}]',
            "system_status.json": '{"status":"ONLINE"}',
            "exchange_holidays.json": '{"2026-12-25":"Christmas"}',
            "reports/backtest_2026-12-14.json": '{"date":"2026-12-14"}',
            "reports/backtest_2026-12-14.pdf": "test fixture",
            "reports/outcomes_2026-12-14.json": '[{"sym":"ABC"}]',
        }
        with tempfile.TemporaryDirectory() as tmp, patch.object(dashboard, "ROOT", Path(tmp)):
            for name, source in files.items():
                p = Path(tmp, name)
                p.parent.mkdir(exist_ok=True)
                p.write_text(source, encoding="utf-8")
            d = dashboard.snapshot()
        self.assertEqual([r["symbol"] for r in d["history"]], ["ABC", "XYZ"])
        self.assertEqual(d["history_counts"], {"2026-12-14": 1})
        self.assertEqual(d["events"][0]["type"], "DATA_WARNING")
        self.assertEqual(d["system"]["status"], "ONLINE")
        self.assertEqual(d["holidays"]["2026-12-25"], "Christmas")
        self.assertEqual(d["calendar_years"], ["2026"])
        self.assertEqual(d["report_files"], ["backtest_2026-12-14.pdf"])
        self.assertEqual(d["backtest"]["date"], "2026-12-14")
        self.assertEqual(d["outcomes"][0]["sym"], "ABC")

    def test_partial_export_keeps_dashboard_available(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(dashboard, "ROOT", Path(tmp)):
            Path(tmp, "indices.json").write_text("{", encoding="utf-8")
            Path(tmp, "events.json").write_text('{"events":[{"id":"one"}]}', encoding="utf-8")
            result = dashboard.snapshot()
        self.assertEqual(result["indices"], {})
        self.assertEqual(result["events"], [{"id": "one"}])

    def test_empty_event_lists_and_legacy_envelopes(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(dashboard, "ROOT", Path(tmp)):
            Path(tmp, "events.json").write_text("[]")
            Path(tmp, "market_snapshot.json").write_text('{"events":[{"id":"fallback"}]}')
            Path(tmp, "delivery_events.json").write_text('{"events":[{"id":"delivery"}]}')
            result = dashboard.snapshot()
            self.assertEqual(result["events"], [{"id":"fallback"}])
            self.assertEqual(result["delivery"]["events"], [{"id":"delivery"}])
            Path(tmp, "delivery_events.json").write_text("[]")
            self.assertEqual(dashboard.snapshot()["delivery"]["events"], [])
            Path(tmp, "delivery_events.json").write_text('{"events":"corrupt"}')
            self.assertEqual(dashboard.snapshot()["delivery"]["events"], [])
