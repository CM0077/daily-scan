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
