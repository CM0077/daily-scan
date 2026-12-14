import unittest
import tempfile
from pathlib import Path
from unittest.mock import patch
import dashboard
import backtest
import nse_live_screener as scr
import pandas as pd

class IntegrationTests(unittest.TestCase):
    def test_dashboard_empty(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(dashboard,"ROOT",Path(tmp)):
            result=dashboard.snapshot()
            self.assertEqual(result["rows"],[])
            self.assertEqual(result["snapshot"],{})
    def test_dashboard_snapshot(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(dashboard,"ROOT",Path(tmp)):
            (Path(tmp)/"market_snapshot.json").write_text('{"status":"WAIT","watches":[]}',encoding="utf-8")
            self.assertEqual(dashboard.snapshot()["snapshot"]["status"],"WAIT")
    def test_watch_neutral(self):
        self.assertEqual(scr.watch_candidates({},[],pd.Timestamp.now(tz=scr.IST),"NEUTRAL",[],10),[])
    def test_replay_empty(self):
        with patch.object(scr,"scan",return_value=("NEUTRAL",[])):
            self.assertEqual(backtest.replay({},[],pd.Timestamp("2026-12-11").date()),[])
