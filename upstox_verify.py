"""Check private publication health without logging prices, symbols or credentials."""
import json
from datetime import timedelta
from pathlib import Path
import sys
from time import sleep

import pandas as pd

from session_calendar import session_status
from upstox_audit import audit_event, receipt_counts
from upstox_data import Client, FeedError
from upstox_owner_job import OwnerJob


def due_session(now, opening):
    """Use the latest elapsed weekday check in IST, even after a midnight delay."""
    local = now.tz_convert("Asia/Kolkata")
    deadline = local.normalize() + pd.Timedelta(hours=9 if opening else 14,
                                               minutes=24 if opening else 38)
    if local < deadline:
        deadline -= pd.Timedelta(days=1)
    while deadline.weekday() >= 5:
        deadline -= pd.Timedelta(days=1)
    return deadline


def verify(state, now, opening):
    event = audit_event(state.get("events", []))
    counts = receipt_counts(event, now.date(), opening)
    return counts["timely"] == sum(counts.values())


def summary(state, session, opening=False):
    counts = receipt_counts(audit_event(state.get("events", [])), session, opening)
    return (f"{session} IST: {counts['timely']}/{sum(counts.values())} on time, "
            f"{counts['late']} late, {counts['wait']} WAIT, "
            f"{counts['missing']} unconfirmed.")


def confirmed(job, now, opening, delay=sleep, report=None):
    """Allow a newly persisted receipt to propagate, keeping the original deadline."""
    last = None
    for pause in (0, 10, 20):
        if pause:
            delay(pause)
        try:
            last = job.state("intraday")
        except FeedError as exc:
            if any(x in str(exc).lower() for x in ("token", "authorization", "403", "rate limit")):
                raise
            continue
        if verify(last, now, opening):
            if report:
                report(summary(last, now.date(), opening))
            return True
    if report:
        report(summary(last, now.date(), opening) if last is not None
               else f"{now.date()} IST: private receipt storage unavailable.")
    return False


def release_check(job, now, holidays):
    """Read the last completed report inventory. Never publish or replay a scan."""
    from delivery_screener import latest_session
    session = latest_session(now, holidays)
    if not session_status(session, holidays)[0]:
        raise FeedError("Calendar requires verification.")
    missing = []
    for mode in ("intraday", "delivery"):
        state = job.state(mode)
        if mode == "intraday":
            print(summary(state, session))
            if not verify(state, pd.Timestamp(session), False):
                print("::warning::Previous session has incomplete receipt coverage.")
        if f"upstox_{mode}_{session}.pdf" not in state.get("report_files", []):
            missing.append(mode)
    if missing:
        raise FeedError(f"{session} missing report receipts: {', '.join(missing)}")
    print(f"{session} IST: both private report receipts verified.")
    # Avoid competing with the active scanner for candle quota.
    if now.hour < 8 or now.hour >= 18:
        client = Client("owner-bridge-placeholder-unused", reader=job.read)
        key = "NSE_INDEX|Nifty 50"
        history = client.candles(key, "days", 1, session - timedelta(days=10), session)
        def recent(rows):
            return any(pd.Timestamp(row[0]).tz_convert("Asia/Kolkata").date() == session
                       for row in rows)

        if recent(history):
            print("Read-only Upstox daily history verified for the report date.")
        elif recent(client.candles(key, "days", 1)):
            print("::warning::Daily history is delayed. Verified the exact report date on the daily session feed.")
        else:
            raise FeedError("No completed benchmark bar for the report date on either daily feed.")


def main(check):
    if check not in ("open", "full", "release"):
        sys.exit("Unknown publication check.")
    now = pd.Timestamp.now(tz="Asia/Kolkata")
    holidays = json.loads(Path("exchange_holidays.json").read_text())
    if check == "release":
        release_check(OwnerJob(), now, holidays)
        return
    opening = check == "open"
    target = due_session(now, opening)
    active, reason = session_status(target.date(), holidays)
    if not active:
        if "verified" in reason:
            sys.exit("Calendar requires verification.")
        print(f"{target.date()} IST: no regular session scheduled.")
        return
    if not confirmed(OwnerJob(), target, opening, report=print):
        sys.exit(f"{target.date()} IST: Upstox publications missing, late or incomplete.")


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except FeedError as exc:
        sys.exit(str(exc))
