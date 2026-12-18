"""Guard the private checker's interpretation of the owner scan plan."""
import re
import unittest
from pathlib import Path


WORKFLOWS = Path(__file__).resolve().parents[1] / ".github" / "workflows"


class ReceiptWorkflowTests(unittest.TestCase):
    def test_variable_cadence_uses_the_same_receipt_reader(self):
        if not any((WORKFLOWS / name).exists() for name in ("upstox-owner.yml", "upstox-receipts.yml")):
            self.skipTest("No private workflows in this source tree")
        scanner = (WORKFLOWS / "upstox-owner.yml").read_text(encoding="utf-8")
        checker = (WORKFLOWS / "upstox-receipts.yml").read_text(encoding="utf-8")
        if not re.search(r"(?m)^ *OWNER_INTRADAY_CADENCE:", scanner):
            self.skipTest("The owner uses the original fixed cadence")

        def checkout(source):
            refs = re.findall(r"""(?m)^ *ref: *['"]?([0-9a-f]{40})['"]? *(?:#.*)?$""", source)
            self.assertEqual(len(refs), 1, "Expected one immutable engine checkout")
            return refs[0]

        # The original reader assumes all 63 intervals, even for a stored six-slot plan.
        self.assertEqual(checkout(scanner), checkout(checker),
                         "Verify the same per-session scan plans that the owner writes")
