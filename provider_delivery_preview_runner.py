"""Bounded owner-only Delivery preview runner; never writes a confirmed snapshot."""
import json
from time import sleep

import pandas as pd

import extended_review as delivery
from provider_data import Client, FeedError
from provider_delivery_preview import IST, SLOTS, build_preview, due_slot, slot_time
from provider_owner_job import OwnerJob
from provider_owner_scan import NIFTY, ROOT, daily_bars, frame
from session_calendar import session_status

CAP = 16
HISTORY_REQUESTS = CAP + 1
# Start far enough ahead of 09:30 to load only completed histories.
OPENING_MINUTE = 9 * 60 + 10
END_MINUTE = 12 * 60 + 10


def run(job, feed, holidays, clock, pause):
    now = clock()
    day = now.date()
    minute = now.hour * 60 + now.minute
    if not session_status(day, holidays)[0] or not OPENING_MINUTE <= minute < END_MINUTE:
        print("Delivery preview: verified session/window not active.")
        return 0
    previous = delivery.latest_session(now, holidays)
    prior = job.state("delivery")
    ranked = prior.get("opening_liquidity_symbols", []) if prior.get("opening_liquidity_session") == previous.isoformat() else []
    keys = feed.instruments()
    chosen = [s for s in dict.fromkeys(s for s in ranked if isinstance(s, str)) if s in keys][:CAP]
    if not chosen:
        print("Delivery preview: no verified prior-session liquidity shortlist.")
        return 0
    history = {}
    for key in [NIFTY, *(keys[s] for s in chosen)]:
        try:
            history[key] = daily_bars(feed, key, clock(), previous)
        except FeedError as exc:
            if "rate limit" in str(exc).lower() or "http 429" in str(exc).lower():
                print("Delivery preview skipped: broker quota. No retry.")
                return 0
            raise
        pause(.35)
    count = 0
    for logical in SLOTS:
        t = slot_time(day, logical)
        # Do not queue a second scan during the 09:35 Intraday opening burst.
        # A complete 5-minute snapshot will still use only bars through the logical slot.
        scheduled = t + pd.Timedelta(seconds=130 if logical == 575 else 30)
        delay = (scheduled - clock()).total_seconds()
        if delay > 0:
            pause(delay)
        if due_slot(clock(), holidays) != t:
            continue
        frames = {}
        try:
            for key in [NIFTY, *(keys[s] for s in chosen)]:
                frames[key] = frame(feed.candles(key, "minutes", 5))
                pause(.35)
            result = build_preview(t, holidays,
                {s: (history[keys[s]], frames[keys[s]]) for s in chosen},
                (history[NIFTY], frames[NIFTY]))
            if due_slot(clock(), holidays) != t:
                continue
            job._post("result", result, 204)
            count += 1
            print("Delivery preview", t.strftime("%H:%M"), result["state"], result["evaluated"], flush=True)
        except FeedError as exc:
            # Do not retry or compete with the Intraday feed after any quota issue.
            if "rate limit" in str(exc).lower() or "http 429" in str(exc).lower():
                print("Delivery preview paused: broker quota. No retry.")
                return count
            raise
    return count


if __name__ == "__main__":
    holidays = json.loads((ROOT / "calendar_dates.json").read_text())
    job = OwnerJob()
    feed = Client("owner-bridge-placeholder-unused", reader=job.read)
    run(job, feed, holidays, lambda: pd.Timestamp.now(tz=IST), sleep)
