"""Transport, receipt and budget regression tests. No external I/O."""
import os
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch
from datetime import date

import upstox_data as data
from upstox_owner_job import OwnerJob
from upstox_verify import verify
from upstox_audit import coverage

class ReleaseTests(TestCase):
    def test_provider_retry_hint_stops_worker_before_next_send(self):
        def fake(command, **kw):
            Path(command[command.index('--dump-header')+1]).write_bytes(b'HTTP/2 429\r\nretry-after: 825\r\n\r\n')
            return SimpleNamespace(returncode=0,stdout=b'429')
        with patch.dict(os.environ,DAILY_SCAN_PUBLISH_TOKEN='a'*43), patch('subprocess.run',side_effect=fake) as calls:
            job=OwnerJob()
            client=data.Client('mock'*10,reader=job.read)
            with self.assertRaisesRegex(data.FeedError,'rate limit'):
                client.check_token()
            with self.assertRaisesRegex(data.FeedError,'cooldown'):
                client.check_token()
            self.assertEqual(calls.call_count,1)
            self.assertGreaterEqual(client.budget()['cooldownSeconds'],824)
            self.assertEqual(job._request_counts,dict(candle=1,http_429=1))
            self.assertEqual(client.counts()['currentReads'],1)

    def test_no_price_request_on_private_state_check_and_timeout_counted(self):
        with patch.dict(os.environ,DAILY_SCAN_PUBLISH_TOKEN='a'*43), patch('subprocess.run',return_value=SimpleNamespace(returncode=28,stdout=b'000')) as calls:
            job=OwnerJob()
            with self.assertRaises(data.FeedError):
                job.state('intraday')
            self.assertEqual(job._request_counts,dict(state=1,transport_failure=1))
            self.assertEqual(calls.call_count,1)

    def test_full_day_with_partial_universe_fails(self):
        slots={str(i):'ok' for i in range(560,871,5)}
        now=SimpleNamespace(date=lambda:date(2027,1,4))
        event=dict(type='OWNER_AUDIT',days={'2027-01-04':slots},partial={'2027-01-04':{'565':[261,270]}})
        state=dict(events=[event])
        self.assertTrue(verify(state,now,True))
        self.assertFalse(verify(state,now,False))
        self.assertFalse(coverage(slots,event['partial']['2027-01-04'])['complete'])
        event['partial'].clear()
        self.assertFalse(verify(state,now,False))
        self.assertFalse(verify(state,now,True))
        event['partial']['2027-01-04'] = {}
        self.assertTrue(verify(state,now,False))
        for i in range(560,871,5):
            slots[str(i)]='WAIT'
            self.assertFalse(verify(state,now,False))
            slots[str(i)]='ok'
