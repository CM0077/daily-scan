import base64, unittest
from io import BytesIO
from pypdf import PdfReader
from upstox_owner_report import pdf

class ReportCoverage(unittest.TestCase):
    def render(self,mode,coverage=None,rows=()):
        data=base64.b64decode(pdf(mode,'2026-12-24',rows,coverage=coverage)['base64'])
        pages=PdfReader(BytesIO(data)).pages
        text=' '.join(' '.join(page.extract_text() for page in pages).split())
        self.assertNotIn('completed scan',text)
        return text

    def test_receipts(self):
        for timely,partial in ((29,1),(63,1),(63,0)):
            text=self.render('intraday',dict(timely=timely,expected=63,wait=63-timely,partialTimely=partial,partialVerified=True))
            self.assertEqual('Incomplete session' in text,timely<63 or partial>0)
            self.assertIn(f'WAIT {63-timely}',text)
    def test_missing(self):
        self.assertIn("Partial among timely receipts unverified",self.render("intraday",dict(timely=29,expected=63,wait=34)))
        self.assertIn("Incomplete session",self.render("intraday",dict(timely=63,expected=63)))
        for mode in ('intraday','delivery'):
            self.assertIn('coverage unverified',self.render(mode))
    def test_delivery(self):
        text=self.render('delivery',dict(received=472,universe=480),[{'sym':'TESTBUY'}])
        self.assertIn('Partial coverage',text)
        self.assertIn('TESTBUY',text)
        self.assertNotIn('No BUY rows',text)
