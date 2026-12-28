"""No network. Exercise the live entry points against synthetic receipts."""
import sys
from contextlib import redirect_stdout
from io import StringIO
from copy import deepcopy
from unittest import TestCase
from unittest.mock import Mock, patch
import pandas as pd
import upstox_audit as audit
import upstox_owner_job as transport
import upstox_owner_scan as scan
from upstox_verify import verify
from test_upstox_owner_scan import DAY, HOLIDAYS, stamp

DAYKEY = str(DAY)


def at(hhmm):
    return stamp(f'{DAYKEY} {hhmm}')


def day_event():
    return dict(type='OWNER_AUDIT', days={DAYKEY: {str(i): 'ok' for i in range(560, 871, 5)}},
                partial={DAYKEY: {}})


def observation(t, count=60):
    return dict(status='DO NOT BUY', candle_end=t.isoformat(), signals=[],
                metrics=dict(received=count, universe=60))


class ReceiptIntegrity(TestCase):
    def test_every_expected_slot_must_be_timely_and_complete(self):
        event = day_event()
        state = dict(events=[event])
        slots = event['days'][DAYKEY]
        self.assertTrue(verify(state, at('14:38'), False))
        for key in list(slots):
            with self.subTest(slot=key):
                del slots[key]
                self.assertFalse(verify(state, at('14:38'), False))
                for value in ('late', 'WAIT', 'publish error'):
                    slots[key] = value
                    self.assertFalse(verify(state, at('14:38'), False))
                slots[key] = 'ok'
                event['partial'][DAYKEY][key] = [59, 60]
                self.assertFalse(verify(state, at('14:38'), False))
                self.assertEqual(verify(state, at('09:24'), True), key != '560')
                event['partial'][DAYKEY].clear()

    def test_missing_coverage_never_earns_a_streak(self):
        for missing in (None, {}, [], {DAYKEY: None}, {DAYKEY: []}, {'1999-01-01': {}}):
            event = dict(day_event(), partial=missing)
            self.assertFalse(verify(dict(events=[event]), at('14:38'), False))
            self.assertFalse(verify(dict(events=[event]), at('09:24'), True))
            self.assertEqual(audit.audit([event], at('14:38'), HOLIDAYS)['streak'], 0)
        self.assertEqual(audit.audit([day_event()], at('14:38'), HOLIDAYS)['streak'], 1)

    def test_malformed_receipts_fail_closed(self):
        for state in (None, [], {}, {'events': None}, {'events': [None]},
                      {'events': [dict(day_event(), days={DAYKEY: []})]}):
            self.assertFalse(verify(state, at('14:38'), False))

    def test_restart_does_not_infer_prior_coverage(self):
        event = day_event()
        del event['partial']
        del event['days'][DAYKEY]['870']
        current = audit.audit([event], at('14:30'), HOLIDAYS)
        t = at('14:30')
        audit.acknowledge(current, t, observation(t), t)
        self.assertFalse(verify(dict(events=[current]), at('14:38'), False))
        self.assertEqual(audit.audit([current], at('14:38'), HOLIDAYS)['streak'], 0)

    def test_duplicate_does_not_erase_partial_or_add_fills(self):
        t = at('09:20')
        event = audit.audit([], t, HOLIDAYS)
        audit.acknowledge(event, t, observation(t, 59), t)
        original = deepcopy(event)
        duplicate = dict(observation(t), status='BUY', signals=[dict(sym='EXAMPLE')])
        audit.acknowledge(event, t, duplicate, t)
        self.assertEqual(event, original)
        self.assertFalse(verify(dict(events=[event]), t, True))

    def test_missing_universe_or_replay_cannot_earn_receipt(self):
        t = at('09:20')
        for result in (dict(observation(t), metrics=dict(received=60)),
                       dict(observation(t), replay=True)):
            event = audit.audit([], t, HOLIDAYS)
            self.assertEqual(audit.acknowledge(event, t, result, t), 'WAIT')
            self.assertFalse(verify(dict(events=[event]), t, True))


class SessionWindows(TestCase):
    def test_delivery_cutoff_is_ist_and_calendar_aware(self):
        for hhmm, allowed in [('15:49', False), ('15:50', True), ('16:59:59', True),
                              ('17:00', False), ('18:37', False), ('21:47', False)]:
            self.assertEqual(scan.delivery_window(at(hhmm).tz_convert('UTC'), HOLIDAYS), allowed)
        self.assertFalse(scan.delivery_window(stamp('2026-12-25 16:10'), HOLIDAYS))
        self.assertFalse(scan.delivery_window(stamp('2026-12-26 16:10'), HOLIDAYS))

    def run_cli(self, mode, when, state):
        job = Mock()
        job.state.return_value = state
        with patch.object(transport, 'OwnerJob', return_value=job), \
             patch.object(scan, 'Client') as client, \
             patch.object(sys, 'argv', ['scan', mode, '--cloud-owner', '--out', '/tmp/unused']), \
             patch.object(pd, 'Timestamp', wraps=pd.Timestamp) as clock:
            clock.now.return_value = when
            with redirect_stdout(StringIO()):
                self.assertEqual(scan.main(), 4 if mode == 'close' else 2)
            client.return_value.instruments.assert_not_called()
            client.return_value.candles.assert_not_called()
            job.publish.assert_not_called()
        return job

    def test_late_delivery_never_starts_a_scan(self):
        self.run_cli('delivery', at('17:00'), {}).state.assert_not_called()

    def test_close_without_live_history_preserves_prior_day(self):
        state = dict(healthy_scan_session='1999-01-01',
                     dashboard_history=[dict(side='BUY', session=DAYKEY, replay=True)])
        self.run_cli('close', at('15:42'), state).state.assert_called_once_with('intraday')
