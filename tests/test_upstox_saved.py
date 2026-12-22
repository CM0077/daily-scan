import copy
import unittest
from unittest.mock import Mock
from upstox_owner_job import OwnerJob, scan_summary


def job():
    client = object.__new__(OwnerJob)
    client._saved = {}
    client._last_result = None
    client._post = Mock(return_value=None)
    return client


def sample(mode='intraday'):
    return dict(mode=mode, data_source='Upstox V3 OHLCV', status='WATCH',
                time_ist='2026-12-22T14:30:08+05:30', candle_end='2026-12-22T14:30:00+05:30',
                signals=[], watches=[dict(symbol='EXAMPLE', price=22)],
                events=[dict(type='OWNER_AUDIT', id='audit', days={})],
                metrics=dict(received=270, universe=270))


class SavedScans(unittest.TestCase):
    def test_carry_across_workers_and_closing_report(self):
        old = sample()
        original = copy.deepcopy(old)
        a = job()
        a.publish(old)
        self.assertEqual(old,original)
        published = a._post.call_args.args[1]
        record = published['events'][0]['saved_scan']
        self.assertEqual(record['watch'], ['EXAMPLE'])
        self.assertNotIn('price', str(record))
        b = job()
        b._post.return_value = {'events':published['events']}
        b.state('intraday')
        closing = dict(mode='intraday',status='WAIT',events=[dict(type='OWNER_AUDIT',days={'today':{}})])
        b.publish(closing)
        out = b._post.call_args.args[1]
        self.assertEqual(out['status'],'WAIT')
        self.assertEqual(out['events'][0]['saved_scan'],record)
        self.assertEqual(out['events'][0]['days'],{'today':{}})
        self.assertNotIn('signals',out)

    def test_delivery_replaces_one_record_and_no_cross_mode_copy(self):
        d = sample('delivery')
        d['events'] = [{'id':'old','saved_scan':{'mode':'delivery'}},{'id':'new'}]
        a = job()
        a.publish(d)
        rows = a._post.call_args.args[1]['events']
        self.assertNotIn('saved_scan',rows[0])
        self.assertEqual(rows[-1]['saved_scan']['mode'],'delivery')
        b = job()
        b._post.return_value = {'events':rows}
        b.state('delivery')
        b.publish(dict(mode='intraday',status='WAIT',events=[{'type':'OWNER_AUDIT'}]))
        self.assertNotIn('saved_scan',b._post.call_args.args[1]['events'][0])

    def test_incomplete_and_replay_are_not_saved(self):
        for patch in [dict(status='WAIT'),dict(replay=True),dict(candle_end=None),
                      dict(data_source='Yahoo'),dict(metrics=dict(received=0,universe=1))]:
            self.assertIsNone(scan_summary(dict(sample(),**patch)))
