import csv
import io
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import delivery_screener as delivery
from test_delivery import series


def constituents():
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Company Name", "Symbol", "Series"])
    for n in range(500):
        writer.writerow([f"Company {n}", f"NSE{n:03}", "EQ" if n < 496 else "RR"])
    return buf.getvalue()


class Nifty500StagingTests(TestCase):
    def test_invalid_or_duplicate_constituents_fail_closed(self):
        source = constituents()
        self.assertEqual(len(delivery.parse_nifty500(source)), 500)
        for invalid in ("<html>Blocked</html>", source.replace("NSE499", "NSE498"),
                        "\n".join(source.splitlines()[:-1]), source.replace(",EQ", ",RR")):
            with self.assertRaises(ValueError):
                delivery.parse_nifty500(invalid)

    def test_scoped_cli_keeps_all_members_and_protects_live_files(self):
        members = delivery.parse_nifty500(constituents())
        usable = series()
        with TemporaryDirectory() as tmp:
            out = Path(tmp)
            original = out / "delivery_snapshot.json"
            original.write_text('{"production_placeholder": true}')
            argv = ["delivery_screener.py", "--nifty500", "--date", "2026-12-14", "--out", tmp]
            with patch.object(sys, "argv", argv), patch.object(delivery, "fetch_nifty500", return_value=members), \
                    patch.object(delivery, "fetch", side_effect=lambda symbols, period: dict.fromkeys(symbols, usable)), \
                    patch.object(delivery, "fetch_benchmark", return_value=usable), \
                    patch.object(delivery, "add_news"):
                delivery.main()
            self.assertEqual(original.read_text(), '{"production_placeholder": true}')
            staged = out / "delivery_nifty500_validation" / "2026-12-14"
            data = json.loads((staged / "delivery_snapshot.json").read_text())
            self.assertTrue(data["scoped"])
            self.assertTrue(data["replay"])
            self.assertEqual(data["metrics"]["index_constituents"], 500)
            self.assertEqual(data["metrics"]["outside_eq"], 4)
            self.assertEqual(data["metrics"]["universe"], 496)
            self.assertEqual(data["metrics"]["received"], 496)
            self.assertEqual(len(data["lookup"]), 500)
            lookup = {row["symbol"]: row for row in data["lookup"]}
            self.assertEqual(lookup["NSE499"]["status"], "WAIT")
            self.assertNotIn("score", lookup["NSE499"])
            self.assertIn("series RR", lookup["NSE499"]["reason"])
            self.assertTrue((staged / data["report"]).read_bytes().startswith(b"%PDF-"))
