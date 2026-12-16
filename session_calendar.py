"""Fail closed outside the years verified against NSE equity circulars."""
import os
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from screener_status import read_json

VERIFIED_YEARS = {2026}


def session_status(day, holidays):
    if day.weekday() >= 5:
        return False, "Weekend (special sessions not scheduled)"
    if day.year not in VERIFIED_YEARS or not holidays:
        return False, "NSE equity holiday calendar not verified for this year"
    if day.isoformat() in holidays:
        return False, holidays[day.isoformat()]
    return True, "Scheduled regular NSE equity session"


def scanner_start(now, holidays, event):
    trading, reason = session_status(now.date(), holidays)
    # A delayed cron from yesterday can start before dawn, time out during
    # trading and hold the concurrency group through the 09:12 backup.
    if trading and event == "schedule" and now.time() < time(8, 45):
        return False, "Ignoring overnight cron before the scanner preparation window"
    return trading, reason


def already_complete(now, holidays, event):
    """A delayed scheduled run may follow a successful opening backup."""
    if event != "schedule" or now.time() < time(15, 50):
        return False
    day = now.date()
    reports = read_json("private_report_inventory.json", [])
    if not isinstance(reports, list) or any(
        f"{prefix}_report_{day}.pdf" not in reports for prefix in ("signals", "delivery")
    ):
        return False
    snapshot = read_json("delivery_snapshot.json", {})
    if (not isinstance(snapshot, dict) or snapshot.get("session") != str(day)
            or snapshot.get("status") not in ("BUY","WATCH","DO NOT BUY","DO_NOT_BUY")):
        return False
    upcoming = (day+timedelta(days=i) for i in range(1, 9))
    target = next((d for d in upcoming if session_status(d, holidays)[0]), None)
    if target is None:
        return False
    cache = read_json("session_shortlist.json", {})
    return (isinstance(cache, dict) and cache.get("date") == str(target)
            and isinstance(cache.get("symbols"), list) and bool(cache["symbols"]))


if __name__ == "__main__":
    current = datetime.now(ZoneInfo("Asia/Kolkata"))
    holidays = read_json("exchange_holidays.json", {})
    event = os.getenv("GITHUB_EVENT_NAME")
    trading, reason = scanner_start(current, holidays, event)
    print(f"{current.date()}: {reason}")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
        f.write(f"trading_day={str(trading).lower()}\n")
        if os.getenv("CHECK_RESTORED_SESSION") == "true":
            done = already_complete(current, holidays, event)
            if done:
                print("Both reports and the next opening shortlist are already recorded. Skipping duplicate jobs.")
            f.write(f"already_complete={str(done).lower()}\n")
