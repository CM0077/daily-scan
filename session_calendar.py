"""Fail closed outside the years verified against NSE equity circulars."""
import os
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo

from screener_status import read_json

_ROOT = Path(__file__).resolve().parent
_SOURCES = read_json(_ROOT / 'calendar_sources.json', {})
_PUBLISHED = read_json(_ROOT / 'exchange_holidays.json', {})
# Require the local calendar to contain the published weekday closures. A
# supplemental calendar may add closures, but may not reopen an NSE holiday.
VERIFIED_YEARS = frozenset(int(year) for year, source in _SOURCES.items()
                           if source.get('weekdays') and all(_PUBLISHED.get(d) for d in source['weekdays']))


def calendar_known(year, holidays):
    return (year in VERIFIED_YEARS and isinstance(holidays, dict) and
            any(isinstance(d, str) and d.startswith(f"{year}-") and _PUBLISHED.get(d)
                for d in holidays))


def calendar_with_closures(holidays):
    if not isinstance(holidays, dict):
        return {}
    years = {str(y) for y in VERIFIED_YEARS if calendar_known(y, holidays)}
    return {d: name for d, name in {**holidays, **_PUBLISHED}.items()
            if isinstance(d, str) and d[:4] in years}



def session_status(day, holidays):
    if day.weekday() >= 5:
        return False, "Weekend (special sessions not scheduled)"
    if not calendar_known(day.year, holidays):
        return False, "NSE equity holiday calendar not verified for this year"
    if day.isoformat() in _PUBLISHED:
        return False, _PUBLISHED[day.isoformat()]
    if day.isoformat() in holidays:
        return False, holidays[day.isoformat()]
    return True, "Scheduled regular NSE equity session"


if __name__ == "__main__":
    current = datetime.now(ZoneInfo("Asia/Kolkata"))
    trading, reason = session_status(current.date(), read_json("exchange_holidays.json", {}))
    print(f"{current.date()}: {reason}")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
        f.write(f"trading_day={str(trading).lower()}\n")
