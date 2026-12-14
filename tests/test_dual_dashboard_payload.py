import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import dashboard


class DualDashboardPayloadTests(unittest.TestCase):
    def test_delivery_files_stay_separate_from_intraday(self):
        files = {
            "signals_log.csv": "time_ist,symbol,side\n2026-12-14 10:15,FAST,BUY\n",
            "market_snapshot.json": '{"status":"BUY","signals":[{"sym":"FAST"}]}',
            "events.json": '[{"id":"fast","type":"BUY"}]',
            "delivery_signal_history.csv": "time_ist,symbol,side,session,horizon_sessions\n2026-12-14 16:00,SLOW,BUY,2026-12-14,10\n2026-12-11 16:00,OLD,BUY,2026-12-11,10\n",
            "delivery_snapshot.json": '{"status":"BUY","session":"2026-12-14","signals":[{"sym":"SLOW"}]}',
            "delivery_events.json": '[{"id":"slow","type":"BUY"}]',
            "delivery_status.json": '{"status":"ONLINE"}',
            "delivery_outcomes.json": '[{"symbol":"SLOW","status":"open"}]',
            "reports/delivery_report_2026-12-14.pdf": "fixture",
            "reports/delivery_performance.json": '{"daily":{"signals":2}}',
            "reports/delivery_backtest_2026-12-14.json": '{"session":"2026-12-14","hypothetical":true}',
            "reports/signals_report_2026-12-14.pdf": "fixture",
        }
        with tempfile.TemporaryDirectory() as tmp, patch.object(dashboard, "ROOT", Path(tmp)):
            for name, content in files.items():
                p = Path(tmp, name)
                p.parent.mkdir(exist_ok=True)
                p.write_text(content, encoding="utf-8")
            d = dashboard.snapshot()
        self.assertEqual(d["snapshot"]["signals"][0]["sym"], "FAST")
        self.assertEqual(d["events"][0]["id"], "fast")
        self.assertEqual(d["report_files"], ["signals_report_2026-12-14.pdf"])
        delivery = d["delivery"]
        self.assertEqual(delivery["snapshot"]["signals"][0]["sym"], "SLOW")
        self.assertEqual([r["symbol"] for r in delivery["rows"]], ["SLOW"])
        self.assertEqual([r["symbol"] for r in delivery["history"]], ["SLOW", "OLD"])
        self.assertEqual(delivery["events"][0]["id"], "slow")
        self.assertEqual(delivery["report_files"], ["delivery_report_2026-12-14.pdf"])
        self.assertEqual(delivery["system"]["status"], "ONLINE")
        self.assertEqual(delivery["outcomes"][0]["symbol"], "SLOW")
        self.assertEqual(delivery["performance"]["daily"]["signals"], 2)
        self.assertTrue(delivery["backtest"]["hypothetical"])
