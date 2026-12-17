"""A staging-only Retired feed Delivery data validation via manual Screener tests."""
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import monotonic
import unittest

import pandas as pd

import delivery_screener as d


def on_staging_manual_run():
    return (os.environ.get("GITHUB_ACTIONS") == "true"
            and os.environ.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
            and os.environ.get("GITHUB_REF_NAME") == "delivery-nifty500-staging")


@unittest.skipUnless(on_staging_manual_run(), "manual staging benchmark only")
class Nifty500DataValidation(unittest.TestCase):
    def test_full_completed_delivery_session(self):
        root = Path(d.__file__).resolve().parent
        calendar = set(d.read_json(root / "exchange_holidays.json", {}))
        now = pd.Timestamp.now(tz=d.scr.IST)
        day = d.latest_session(now, calendar)
        self.assertTrue(any(h.startswith(f"{day.year}-") for h in calendar),
                        "No verified exchange calendar for this session")
        with TemporaryDirectory() as temp:
            start = monotonic()
            run = subprocess.run([sys.executable, "-u", str(root / "delivery_screener.py"),
                                  "--nifty500", "--date", day.isoformat(), "--out", temp],
                                 cwd=temp, timeout=420, capture_output=True, text=True)
            if run.returncode:
                self.fail("Staging scan failed: " + (run.stderr or run.stdout)[-2500:])
            artifact = Path(temp) / "delivery_nifty500_validation" / day.isoformat()
            data = json.loads((artifact / "delivery_snapshot.json").read_text())
            m = data["metrics"]
            pdf = (artifact / data["report"]).read_bytes().startswith(b"%PDF-")
            stats = {"session": data["session"], "latest_completed_expected": str(day),
                     "candle_end": data["candle_end"], "status": data["status"],
                     "seconds": round(monotonic() - start, 1), "lookup": len(data["lookup"]),
                     "eq_data": m["liquidity_received"], "eq_members": m["eligibility_universe"],
                     "evaluated": m["received"], "shortlisted": m["universe"], "pdf": pdf,
                     "data_gate": m["reason"],
                     "provider_rate_limit_messages": run.stderr.lower().count("too many requests")
                         + run.stderr.lower().count("yfratelimiterror")
                         + run.stderr.lower().count("invalid crumb")}
            print("NIFTY500_VALIDATION " + json.dumps(stats), flush=True)
            self.assertEqual(data["session"], day.isoformat())
            self.assertEqual(data["candle_end"], d.session_stamp(day).isoformat())
            self.assertTrue(data["scoped"] and data["replay"])
            self.assertEqual(len({row["symbol"] for row in data["lookup"]}), 500)
            self.assertTrue(pdf)
            self.assertEqual(stats["provider_rate_limit_messages"], 0, "Provider throttled the test")
            self.assertNotEqual(data["status"], "WAIT")
            self.assertGreaterEqual(m["liquidity_received"] / max(1, m["eligibility_universe"]), .95)
            self.assertGreaterEqual(m["received"] / max(1, m["universe"]), .95)
