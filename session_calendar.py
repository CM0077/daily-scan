"""Fail closed outside the years verified against NSE equity circulars."""
import os
from datetime import datetime, time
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


if __name__ == "__main__":
    current = datetime.now(ZoneInfo("Asia/Kolkata"))
    trading, reason = scanner_start(current, read_json("exchange_holidays.json", {}), os.getenv("GITHUB_EVENT_NAME"))
    print(f"{current.date()}: {reason}")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
        f.write(f"trading_day={str(trading).lower()}\n")
