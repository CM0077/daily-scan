"""Private publication and duplicate-job checks. Uses no real credentials."""
from contextlib import chdir
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import sys
from unittest import TestCase
from zoneinfo import ZoneInfo

import session_calendar as calendar

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'share-key'))
try:
    import publish_private as private
finally:
    sys.path.pop(0)


class Publication(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.export = self.root / 'export'
        self.export.mkdir()
        self.reports = self.root / 'reports'
        self.reports.mkdir()
        self.sent = {}
        self.first = 'signals_report_2026-12-16.pdf'
        self.second = 'delivery_report_2026-12-16.pdf'
        self.view = dict(report_files=[self.first],delivery=dict(report_files=[self.second]))
        (self.export/'snapshot.json').write_text(json.dumps(self.view))
        for name in (self.first,self.second):
            (self.reports/name).write_bytes(b'%PDF-1.7 synthetic')

    def publish(self,include=False):
        private.publish(self.root,self.export,self.sent.__setitem__,include_reports=include)
        return json.loads(self.sent['runtime/state.json']),json.loads(self.sent['snapshot.json'])

    def test_snapshot_only_does_not_claim_local_reports(self):
        runtime,view = self.publish()
        self.assertEqual(runtime['reports'],[])
        self.assertEqual(view['report_files'],[])
        self.assertEqual(view['delivery']['report_files'],[])
        self.assertEqual(list(self.sent),['runtime/state.json','snapshot.json'])

    def test_receipt_after_upload_and_restore(self):
        runtime,view = self.publish(True)
        self.assertEqual(view,self.view)
        self.assertEqual(list(self.sent)[-2:],['runtime/state.json','snapshot.json'])
        self.assertEqual(set(runtime['reports']),{self.first,self.second})
        self.sent.clear()
        self.publish(True)
        self.assertEqual(list(self.sent),['runtime/state.json','snapshot.json'])
        with TemporaryDirectory() as d:
            private.restore(Path(d),self.sent['runtime/state.json'])
            self.assertEqual(private.inventory(Path(d)),{self.first,self.second})

    def test_interrupted_upload_is_retried_before_publication(self):
        def send(key,data):
            if key=='reports/'+self.first:
                raise RuntimeError('outage')
            self.sent[key]=data
        with self.assertRaises(RuntimeError):
            private.publish(self.root,self.export,send,include_reports=True)
        self.assertNotIn('runtime/state.json',self.sent)
        self.assertNotIn('snapshot.json',self.sent)
        self.assertEqual(private.inventory(self.root),set())
        self.assertEqual(self.publish(True)[1],self.view)

    def test_malformed_pdf_cannot_be_advertised(self):
        (self.reports/self.second).write_bytes(b'not a PDF')
        with self.assertRaisesRegex(ValueError,'PDF'):
            self.publish(True)
        self.assertNotIn('snapshot.json',self.sent)

    def test_late_schedule_needs_both_receipts_and_a_valid_next_session(self):
        today=datetime(2026,12,16,20,19,tzinfo=ZoneInfo('Asia/Kolkata'))
        holidays={'2026-12-25':'Christmas'}
        def skip(event='schedule',now=today):
            return calendar.already_complete(now,holidays,event)
        with chdir(self.root):
            Path('delivery_snapshot.json').write_text(json.dumps(dict(status='WATCH',session='2026-12-16')))
            cache=Path('session_shortlist.json')
            cache.write_text(json.dumps(dict(date='2026-12-17',symbols=['TEST'])))
            self.assertFalse(skip())
            self.publish(True)
            self.assertTrue(skip())
            self.assertFalse(skip('workflow_dispatch'))
            self.assertFalse(skip(now=today.replace(hour=9)))
            cache.write_text(json.dumps(dict(date='2026-12-15',symbols=['TEST'])))
            self.assertFalse(skip())
            cache.write_text(json.dumps(dict(date='2026-12-17',symbols=[])))
            self.assertFalse(skip())
            cache.write_text(json.dumps(dict(date='2026-12-17',symbols=['TEST'])))
            Path('private_report_inventory.json').write_text(json.dumps([self.first]))
            self.assertFalse(skip())
