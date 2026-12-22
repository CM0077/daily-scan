import json
from datetime import date
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase, skipUnless
from unittest.mock import patch

import delivery_screener as d

DAY = date(2026, 12, 15)


def wide_snapshot():
    return {"status":"WATCH", "session": DAY.isoformat(), "candle_end": d.session_stamp(DAY).isoformat(),
            "report": f"reports/delivery_report_{DAY}.pdf", "lookup": [{"symbol":f"S{n:03}"} for n in range(500)],
            "metrics":{"index_constituents":500, "liquidity_received":496,"eligibility_universe":496,
                       "received":473,"universe":483}}


@skipUnless(hasattr(d, 'approved_wide_snapshot'), 'wide release code not enabled')
class DeliveryWideReleaseTests(TestCase):
    def test_freshness_coverage_and_research_flags(self):
        self.assertTrue(d.approved_wide_snapshot(wide_snapshot(), DAY))
        for key,value in (("status","WAIT"),("candle_end",None),("scoped",True),("replay",True),
                          ("session","2026-12-14"),("lookup",[{"symbol":"DUP"}]*500)):
            snapshot=wide_snapshot();snapshot[key]=value
            self.assertFalse(d.approved_wide_snapshot(snapshot, DAY), key)
        for key in ("received","liquidity_received"):
            snapshot=wide_snapshot();snapshot["metrics"][key]=100
            self.assertFalse(d.approved_wide_snapshot(snapshot, DAY), key)

    def test_timeout_or_rate_limit_preserves_existing_snapshot(self):
        with TemporaryDirectory() as folder:
            out=Path(folder)
            prior=out/d.FILES[0];prior.write_text('{"prior":true}')
            with patch.object(d.subprocess, "run", side_effect=subprocess.TimeoutExpired("test", 360)):
                self.assertFalse(d.try_live_nifty500(out, DAY))
            with patch.object(d.subprocess, "run", return_value=SimpleNamespace(returncode=0,stderr="YFRateLimitError",stdout="")):
                self.assertFalse(d.try_live_nifty500(out, DAY))
            self.assertEqual(prior.read_text(), '{"prior":true}')
            self.assertEqual(list(out.iterdir()), [prior])

    def test_promotes_complete_unscoped_report_and_carries_history(self):
        with TemporaryDirectory() as folder:
            out=Path(folder)
            (out/d.FILES[1]).write_text("prior-history")
            expected=wide_snapshot()
            def fake_runner(command, **kwargs):
                target=Path(command[command.index("--out")+1])
                self.assertEqual((target/d.FILES[1]).read_text(), "prior-history")
                for name in d.LIVE_WIDE_FILES:
                    (target/name).write_text("complete")
                (target/d.FILES[0]).write_text(json.dumps(expected))
                (target/"reports").mkdir()
                (target/expected["report"]).write_bytes(b"%PDF-1.4")
                return SimpleNamespace(returncode=0,stderr="",stdout="")
            with patch.object(d.subprocess,"run",side_effect=fake_runner):
                self.assertTrue(d.try_live_nifty500(out, DAY))
            self.assertEqual(json.loads((out/d.FILES[0]).read_text()),expected)
            self.assertEqual((out/expected["report"]).read_bytes(),b"%PDF-1.4")
