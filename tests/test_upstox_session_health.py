from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
from time import sleep
from unittest import TestCase
from unittest.mock import Mock, patch
import sys
import upstox_data as data
import upstox_owner_job as transport
import upstox_verify as verify
import upstox_audit as qa
import upstox_extra as extra
from test_upstox_owner_scan import DAY, HOLIDAYS, KEYS, Market, scan, stamp
from test_upstox_data import reply


def at(clock):
    return stamp(str(DAY)+' '+clock)


class SessionHealth(TestCase):
    def test_unexpected_slots_cannot_replace_missing_receipts(self):
        slots = {str(i):'ok' for i in range(560,871,5)}
        self.assertFalse(qa.coverage(slots)['complete'])
        self.assertTrue(qa.coverage(slots, {})['complete'])
        del slots['560']
        slots.update({'875':'ok','565':'late','570':'publish error','575':'WAIT'})
        self.assertEqual(qa.coverage(slots),dict(expected=63,timely=59,late=1,errors=1,missing=1,wait=1,complete=False))

    def test_watch_cli_signals_partial_session_and_does_not_republish(self):
        for timely, expected in [(29,4),(60,4),(63,0)]:
            job=Mock()
            job.state.return_value={}
            with patch.object(transport,'OwnerJob',return_value=job), \
                 patch.object(sys,'argv',['scan','intraday','--cloud-owner','--watch','--out','/tmp/no-output','--symbols','TEST']), \
                 patch.object(scan,'watch_intraday',return_value=qa.coverage({str(560+i*5):'ok' for i in range(timely)}, {})), \
                 redirect_stdout(StringIO()):
                self.assertEqual(scan.main(),expected)
            job.publish.assert_not_called()

    def test_lost_final_ack_cannot_make_a_complete_day(self):
        slots={str(i):'ok' for i in range(560,870,5)}
        job=Mock()
        job.state.return_value={'events':[dict(type='OWNER_AUDIT',days={str(DAY):slots},partial={str(DAY):{}})]}
        job.publish.side_effect=[None,data.FeedError('transport failure')]
        job.news=None
        class Feed(Market):
            def instruments(self):
                return KEYS
        clock=[at('14:29:58')]
        def delay(seconds):
            clock[0]+=scan.pd.Timedelta(seconds=seconds)
        result=dict(mode='intraday',status='DO NOT BUY',time_ist=at('14:30:08').isoformat(),
                    candle_end=at('14:30').isoformat(),signals=[],metrics=dict(received=270,universe=270))
        with TemporaryDirectory() as tmp,redirect_stdout(StringIO()),patch.object(scan,'intraday_pass',return_value=result):
            summary=scan.watch_intraday(job,Path(tmp)/'a.json',Feed,list(KEYS),HOLIDAYS,clock=lambda:clock[0],delay=delay)
        self.assertEqual(summary['timely'],63)
        self.assertTrue(summary['receiptWriteFailed'])
        self.assertFalse(summary['complete'])

    def test_impossible_stock_counts_never_record_fills(self):
        at_open=at('09:20')
        event=qa.audit([],at_open,HOLIDAYS)
        for n in [False,True,-1,0,61,1.0]:
            r=dict(status='BUY',signals=[dict(sym='TEST')],metrics=dict(received=n,universe=60),candle_end=at_open.isoformat())
            self.assertEqual(qa.acknowledge(event,at_open,r,at_open),'WAIT')
        self.assertFalse(event['fills'])

    def test_cutoff_uses_receipt_deadline_instead_of_next_price(self):
        market=Market()
        result=scan.intraday_pass(market,list(KEYS),KEYS,at('10:00'),HOLIDAYS,clock=lambda:at('10:02:24'))
        self.assertEqual((result['status'],market.calls),('WAIT',[]))

    def test_delayed_worker_rechecks_deadline_and_does_not_spend_budget(self):
        reader=Mock(return_value=reply())
        client=data.Client('mock'*10,reader)
        with patch.object(data,'sleep'):
            client.check_token()
            with self.assertRaisesRegex(data.FeedError,'deadline'):
                scan.completed_history(scan.SessionHistory(client),scan.NIFTY,DAY,can_start=lambda:False)
        self.assertEqual(reader.call_count,1)
        self.assertEqual(client.budget()['used'],1)

    def test_four_queued_workers_do_not_send_a_second_request_after_refusal(self):
        for message in ['HTTP 429', 'HTTP 401', 'HTTP 403']:
            ready=Barrier(4)
            def refusal(*args):
                sleep(.04)
                raise data.FeedError(message)
            reader=Mock(side_effect=refusal)
            client=data.Client('mock'*10,reader)
            def call(i):
                ready.wait(timeout=2)
                with self.assertRaises(data.FeedError):
                    client.check_token()
            with patch.object(data,'sleep'), ThreadPoolExecutor(max_workers=4) as workers:
                list(workers.map(call,range(4)))
            self.assertEqual(reader.call_count,1)
            self.assertEqual(client.budget()['used'],1)

    def test_slow_link_does_not_run_past_dispatch_cutoff(self):
        for latency,expected in ((.2,280),(.6,227)):
            now=[8.]
            def advance(t):
                now[0]+=t
            def request(*args):
                advance(latency)
                return reply()
            client=data.Client('mock'*10,request)
            with patch.object(data,'monotonic',side_effect=lambda:now[0]),patch.object(data,'sleep',side_effect=advance):
                for _ in range(280):
                    try:
                        client.candles(scan.NIFTY,'minutes',5,can_start=lambda:now[0] < qa.GRACE-scan.BRIDGE_RESERVE_SECONDS)
                    except data.FeedError as exc:
                        self.assertIn('deadline',str(exc))
                        break
                self.assertEqual(client.budget()['used'],expected)

    def test_verification_and_extras_stop_on_refusal(self):
        for message in ('HTTP 429','HTTP 401','403','Too many requests'):
            job=Mock()
            job.state.side_effect=job._post.side_effect=data.FeedError(message)
            with self.assertRaises(data.FeedError):
                verify.confirmed(job,at('10:00'),False,delay=lambda _:None)
            self.assertEqual(job.state.call_count,1)
            r=extra.supplemental(job,KEYS,list(KEYS),at('10:00'),True)
            self.assertTrue(r['paused'])
            self.assertEqual(job._post.call_count,1)

    def test_refused_write_does_not_retry(self):
        for message in ('rate limit','HTTP 429','HTTP 503 too many requests'):
            job=object.__new__(transport.OwnerJob)
            job._last_result=None
            with patch.object(job,'_post',side_effect=data.FeedError(message)) as sent, self.assertRaises(data.FeedError):
                job.publish(dict(mode='delivery'))
            self.assertEqual(sent.call_count,1)
