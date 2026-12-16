"""Independent private receipt check. Only generic health messages leave the runner."""
import json
import sys
from pathlib import Path
import pandas as pd
from upstox_owner_job import OwnerJob
from session_calendar import session_status
from upstox_audit import audit_event, OPEN, LAST


def verify(state, now, opening):
    event=audit_event(state.get('events',[]))
    slots=event.get('days',{}).get(str(now.date()),{})
    return all(slots.get(str(i))=='ok' for i in range(OPEN, (OPEN if opening else LAST)+1,5))


if __name__=='__main__':
    now=pd.Timestamp.now(tz='Asia/Kolkata')
    holidays=json.loads(Path('exchange_holidays.json').read_text())
    ok,reason=session_status(now.date(),holidays)
    if not ok:
        if 'verified' in reason:
            sys.exit('Calendar requires verification.')
        sys.exit(0)
    if not verify(OwnerJob().state('intraday'),now,sys.argv[1]=='open'):
        sys.exit('Upstox publication missing, late or incomplete. Check the private owner dashboard.')
    print('Verified owner publication receipts.')
