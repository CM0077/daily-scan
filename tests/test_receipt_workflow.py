"""Guard the private checker's interpretation of the owner scan plan."""
import re
import unittest
from pathlib import Path


WORKFLOWS = Path(__file__).resolve().parents[1] / ".github" / "workflows"


class ReceiptWorkflowTests(unittest.TestCase):
    def test_scan_and_receipts_use_the_same_engine(self):
        if not any((WORKFLOWS / name).exists() for name in ("upstox-owner.yml", "upstox-receipts.yml")):
            self.skipTest("No private workflows in this source tree")
        scanner = (WORKFLOWS / "upstox-owner.yml").read_text(encoding="utf-8")
        checker = (WORKFLOWS / "upstox-receipts.yml").read_text(encoding="utf-8")
        def checkout(source):
            refs = re.findall(r"""(?m)^ *ref: *['"]?([0-9a-f]{40})['"]? *(?:#.*)?$""", source)
            self.assertEqual(len(refs), 1, "Expected one immutable engine checkout")
            return refs[0]

        # The original reader assumes all 63 intervals, even for a stored six-slot plan.
        self.assertEqual(checkout(scanner), checkout(checker),
                         "Verify the same per-session scan plans that the owner writes")

    def test_standard_session_and_evening_cutoff(self):
        path = WORKFLOWS / "upstox-owner.yml"
        if not path.exists():
            self.skipTest("No private scanner in this source tree")
        scanner = path.read_text(encoding="utf-8")
        self.assertNotRegex(scanner, r"(?m)^ *OWNER_INTRADAY_CADENCE:")
        self.assertIn("10#$hhmm >= 1700", scanner)
        self.assertIn('if [[ "$SCAN_MODE" != close ]]', scanner)
        schedules = re.findall(r"""(?m)^ *- cron: ['"]([^'"]+)['"]""", scanner)
        self.assertCountEqual(schedules, [
            "19 3 * * 1-5", "04 10 * * 1-5", "27 10 * * 1-5",
            "40 10 * * 1-5", "12 11 * * 1-5",
        ])

class ReportReceiptTests(unittest.TestCase):
    def setUp(self):
        from textwrap import dedent
        from unittest.mock import Mock

        path = WORKFLOWS / "upstox-receipts.yml"
        if not path.is_file():
            self.skipTest("No private receipt workflow in this tree")
        source = path.read_text(encoding="utf-8")
        script = re.search(r"python - <<'REPORTS'\n(.*?)\n +REPORTS\n", source, re.S)
        self.assertIsNotNone(script, "Missing scheduled report inventory check")
        # Load only the definitions. The entry point and real transport never run.
        namespace = {"__name__": "synthetic_receipts"}
        exec(compile(dedent(script[1]), str(path), "exec"), namespace)
        self.check = namespace["check_reports"]
        self.job = Mock(spec_set=["state"])
        self.holidays = {"2026-12-25": "Christmas"}
        self.files = {mode: [f"upstox_{mode}_2026-12-18.pdf"]
                      for mode in ("intraday", "delivery")}
        self.job.state.side_effect = lambda mode: {"report_files": self.files[mode]}

    def check_at(self, stamp):
        from datetime import datetime
        return self.check(self.job, datetime.fromisoformat(stamp), self.holidays)

    def test_previous_session_before_grace_and_at_weekend(self):
        for stamp in ("2026-12-19T12:00+05:30", "2026-12-21T17:29:59+00:00"):
            self.assertEqual(str(self.check_at(stamp)), "2026-12-18")
        self.assertEqual(self.job.state.call_count, 4)

    def test_missing_report_fails_even_with_old_or_unrelated_receipt(self):
        for mode in self.files:
            with self.subTest(mode=mode):
                original = self.files[mode]
                self.files[mode] = [f"upstox_{mode}_2026-12-17.pdf", "unrelated.pdf"]
                with self.assertRaisesRegex(SystemExit, "2026-12-18.*" + mode):
                    self.check_at("2026-12-19T13:55+05:30")
                self.files[mode] = original

    def test_at_2300_ist_both_today_are_due(self):
        with self.assertRaisesRegex(SystemExit, "2026-12-21.*intraday.*delivery"):
            self.check_at("2026-12-21T17:30:00+00:00")

    def test_holiday_and_unknown_year(self):
        self.files = {m: [f"upstox_{m}_2026-12-24.pdf"] for m in self.files}
        self.assertEqual(str(self.check_at("2026-12-28T09:24+05:30")), "2026-12-24")
        self.job.reset_mock()
        with self.assertRaisesRegex(SystemExit, "calendar"):
            self.check_at("2027-01-05T10:00+05:30")
        self.job.state.assert_not_called()

    def test_invalid_inventory_fails_closed(self):
        self.files["delivery"] = "upstox_delivery_2026-12-18.pdf"
        with self.assertRaisesRegex(SystemExit, "delivery"):
            self.check_at("2026-12-19T10:00+05:30")
