
import unittest
from unittest.mock import Mock, patch
import pandas as pd
from upstox_data import FeedError
import upstox_owner_scan as scan
import upstox_audit as qa

class FixedCheckpoint(unittest.TestCase):
    def at(self, clock):
        return pd.Timestamp("2026-12-18 " + clock, tz="Asia/Kolkata")

    def test_exact_candle_and_late_rejection(self):
        for prep, slot in [("09:40", "09:45"), ("11:25", "11:30")]:
            self.assertEqual(scan.checkpoint_target(self.at(prep), slot), self.at(slot + ":08"))
        with self.assertRaises(FeedError):
            scan.checkpoint_target(self.at("09:47"), "09:45")

    def test_checkpoint_executes_once(self):
        now = self.at("09:45:10")
        result = {"status":"DO NOT BUY","candle_end":self.at("09:45").isoformat(),
                  "signals":[],"metrics":{"received":270}}
        job=Mock(spec=["state","publish","news"])
        job.state.return_value={"events":[]}
        direct=Mock()
        with patch.object(scan, "session_status", return_value=(True,"")), \
             patch.object(scan.delivery, "trading_days", return_value=[now.date()]), \
             patch.object(scan.delivery, "latest_session", return_value=now.date()), \
             patch.object(scan, "intraday_pass", return_value=result) as run, \
             patch.object(scan, "write_private"):
            scan.watch_intraday(job, None, lambda:direct, ["S"], {}, clock=lambda:now,
                                delay=lambda _:None, checkpoint="09:45")
        run.assert_called_once()
        self.assertEqual(job.publish.call_args.args[0]["events"][0]["days"][str(now.date())], {"585":"ok"})
        self.assertIn("11:30 unverified",job.publish.call_args.args[0]["events"][0]["message"])

    def test_checkpoint_receipt_formats_both_times(self):
        self.assertEqual(qa.checkpoint_message({"585":"ok","690":"WAIT"}),
                         "Scheduled checkpoints · 09:45 ok · 11:30 WAIT")
