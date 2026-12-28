"""Independent private receipt check. Only generic health messages leave the runner."""
import json
import sys
from time import sleep
from upstox_data import FeedError
from pathlib import Path
import pandas as pd
from upstox_owner_job import OwnerJob
from session_calendar import session_status
from upstox_audit import audit_event, coverage, OPEN


def verify(state, now, opening):
    if not isinstance(state, dict):
        return False
    event = audit_event(state.get('events', []))
    day = str(now.date())
    days, records = event.get('days'), event.get('partial')
    if not isinstance(days, dict) or not isinstance(records, dict):
        return False
    slots, partial = days.get(day), records.get(day)
    if not isinstance(slots, dict) or not isinstance(partial, dict):
        return False
    if opening:
        return slots.get(str(OPEN)) == 'ok' and str(OPEN) not in partial
    return coverage(slots, partial)['complete']


def confirmed(job,now,opening,delay=sleep):
    """Allow a newly persisted receipt to propagate, keeping the original deadline."""
    for pause in (0,10,20):
        if pause:
            delay(pause)
        try:
            state=job.state('intraday')
        except FeedError as exc:
            if any(x in str(exc).lower() for x in ('token','authorization','401','403','429','too many requests','rate limit')):
                raise
            continue
        if verify(state,now,opening):
            return True
    return False


if __name__=='__main__':
    now=pd.Timestamp.now(tz='Asia/Kolkata')
    holidays=json.loads(Path('exchange_holidays.json').read_text())
    ok,reason=session_status(now.date(),holidays)
    if not ok:
        if 'verified' in reason:
            sys.exit('Calendar requires verification.')
        sys.exit(0)
    if not confirmed(OwnerJob(),now,sys.argv[1]=='open'):
        sys.exit('Upstox publication missing, late or incomplete. Check the private owner dashboard.')
    print('Verified owner publication receipts.')
