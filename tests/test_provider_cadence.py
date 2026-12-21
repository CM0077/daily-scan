import unittest
import pandas as pd
import provider_audit as audit
import provider_owner_scan as scan

DAY='2026-12-18'
OLD='2026-12-17'
def time(hhmm):
    return pd.Timestamp(f'{DAY}T{hhmm}',tz='Asia/Kolkata')

class Cadence(unittest.TestCase):
    def test_boundary_sequence_and_cutoff(self):
        slots=audit.configured_slots('double-v1')
        self.assertEqual(slots,(560,565,575,595,635,715))
        now=time('08:49')
        stamps=[]
        while (target:=scan.next_slot(now,slots)) is not None:
            stamps.append(target.strftime('%H:%M:%S'))
            now=target
        self.assertEqual(stamps,['09:20:08','09:25:08','09:35:08','09:55:08','10:35:08','11:55:08'])
        self.assertIsNone(scan.next_slot(time('14:29'),slots))
        self.assertEqual(scan.next_slot(time('14:29')).strftime('%H:%M:%S'),'14:30:08')

    def test_restart_between_scheduled_minutes_never_runs_extra_scan(self):
        for now,expected in [('09:29','09:35:08'),('10:35:05','10:35:08'),('10:35:08','11:55:08')]:
            self.assertEqual(scan.next_slot(time(now),audit.DOUBLING_SLOTS).strftime('%H:%M:%S'),expected)

    def test_receipts_keep_historical_denominator(self):
        initial={'type':'OWNER_AUDIT','days':{OLD:{str(i):'ok' for i in audit.REGULAR_SLOTS}}}
        event=audit.audit([initial],time('09:00'),{},audit.DOUBLING_SLOTS)
        event['days'][DAY].update({'560':'ok','565':'late','575':'WAIT','580':'ok','715':'ok'})
        self.assertEqual(audit.receipt_counts(event,OLD),dict(timely=63,late=0,wait=0,missing=0))
        self.assertEqual(audit.receipt_counts(event,DAY),dict(timely=2,late=1,wait=1,missing=2))
        self.assertEqual(audit.receipt_counts(event,DAY,True),dict(timely=1,late=0,wait=0,missing=0))
        rebuilt=audit.audit([event],time('15:34'),{})
        self.assertEqual(audit.expected_slots(rebuilt,DAY),audit.DOUBLING_SLOTS)
        self.assertEqual(audit.expected_slots(rebuilt,OLD),audit.REGULAR_SLOTS)

    def test_invalid_config_fails_closed(self):
        with self.assertRaises(ValueError):
            audit.configured_slots('maybe')

    def test_unscheduled_receipt_cannot_be_logged(self):
        event=audit.audit([],time('09:00'),{},audit.DOUBLING_SLOTS)
        self.assertEqual(audit.acknowledge(event,time('09:40:08'),{},time('09:42')),'unscheduled')
        self.assertNotIn('580',event['days'][DAY])

    def test_fallback_wait_publication_preserves_shared_schedule(self):
        value={'status':'WAIT','metrics':{'received':0}}
        scan.label_intraday_plan(value,audit.DOUBLING_SLOTS)
        self.assertEqual(value['metrics']['scheduled_slots'],[560,565,575,595,635,715])
