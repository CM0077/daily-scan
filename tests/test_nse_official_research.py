import csv
from datetime import date, datetime
import io
import unittest
from zipfile import ZipFile

import nse_official_research as nse


DAY = date(2026, 12, 15)
AFTER = datetime(2026, 12, 16, tzinfo=nse.IST)
COLS = sorted(nse.REQUIRED)


def fixture(*, duplicate=False, wrong_date=False, thin=False, wrong_member=False):
    with io.StringIO(newline="") as text:
        out = csv.DictWriter(text, COLS)
        out.writeheader()
        for i in range(3 if thin else 500):
            out.writerow({
                "TradDt": "2026-12-14" if wrong_date else DAY.isoformat(), "BizDt": DAY.isoformat(),
                "Sgmt": "CM", "Src": "NSE", "FinInstrmTp": "STK", "TckrSymb": f"EQ{0 if duplicate else i}",
                "SctySrs": "EQ", "ISIN": ("INF" if i == 499 else "INE") + f"{i:09d}", "ClsPric": ("101", "99", "100")[i % 3], "PrvsClsgPric": "100",
                "TtlTradgVol": str(i + 1), "TtlTrfVal": str((i + 1) * 100),
            })
        value = text.getvalue()
    with io.BytesIO() as raw:
        with ZipFile(raw, "w") as zip_:
            zip_.writestr("wrong.csv" if wrong_member else f"BhavCopy_NSE_CM_0_0_0_{DAY:%Y%m%d}_F_0000.csv", value)
        return raw.getvalue()


class NSEResearchTests(unittest.TestCase):
    def test_official_url_schema_availability_and_benchmark(self):
        calls = []
        def fetch(url):
            calls.append(url)
            return fixture()
        value = nse.load_session(DAY, now=AFTER, fetch=fetch)
        self.assertEqual(calls, ["https://archives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_20261215_F_0000.csv.zip"])
        self.assertEqual(value["available_at"], AFTER)
        self.assertEqual(value["day"], DAY.isoformat())
        self.assertEqual(value["stocks"]["EQ0"], {"pct": 1.0, "turnover_inr": 100.0, "volume": 1, "isin": "INE000000000"})
        result = nse.summarize(value, top=2)
        self.assertEqual((result["advances"], result["declines"], result["unchanged"]), (167, 167, 166))
        self.assertEqual(result["most_active"][0][0], "EQ499")
        self.assertEqual(result["median_pct"], 0)
        corporate = nse.summarize(value, corporate_equities_only=True)
        self.assertEqual(corporate["count"], 499)
        self.assertEqual(corporate["most_active"][0][0], "EQ498")
        self.assertEqual(nse.summarize(value, ["EQ0", "nope"])["missing"], ["NOPE"])

    def test_point_in_time_guard_does_not_fetch(self):
        def unexpected(_):
            self.fail("Same-session data must not be requested for features")
        self.assertIsNone(nse.load_session(DAY, now=datetime(2026, 12, 15, 18, tzinfo=nse.IST), fetch=unexpected))

    def test_wrong_session_wrong_member_duplicate_or_thin_fail_closed(self):
        for options in ({"wrong_date": True}, {"wrong_member": True}, {"duplicate": True}, {"thin": True}):
            with self.subTest(options=options):
                self.assertIsNone(nse.load_session(DAY, now=AFTER, fetch=lambda _: fixture(**options)))

    def test_missing_or_non_zip_data_fail_closed(self):
        def unavailable(url):
            raise OSError("Not available")
        self.assertIsNone(nse.load_session(DAY, now=AFTER, fetch=unavailable))
        self.assertIsNone(nse.load_session(DAY, now=AFTER, fetch=lambda _: b"<html>Proxy error</html>"))

    def test_naive_asof_rejected(self):
        with self.assertRaises(ValueError):
            nse.load_session(DAY, now=datetime(2026, 12, 16))


if __name__ == "__main__":
    unittest.main()
