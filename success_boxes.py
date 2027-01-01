"""Display-only success boxes. Counts per IST date: wins, decided, unknown, neutral.

Read existing BUY reports and bars only. Never feed these counts back to a scan,
paper trade, performance report or learning model.
"""
from datetime import date, timedelta
from math import isfinite

INTRADAY = 2
DELIVERY = 4


def paise(value):
    try:
        scaled = float(value) * 100
        if isfinite(scaled) and scaled >= 1:
            return round(scaled)
    except (TypeError, ValueError, OverflowError):
        pass
    return None


def next_session(day, holidays):
    day += timedelta(days=1)
    while day.weekday() >= 5 or day.isoformat() in holidays:
        day += timedelta(days=1)
    return day


def qualifying_level(signal, threshold):
    """Use integer paise and round the percentage hurdle up, never down."""
    entry = paise(signal.get("entry"))
    if not entry:
        return None
    levels = [(entry * (100 + threshold) + 99) // 100]
    for key, short in (("target1", "t1"), ("target2", "t2")):
        target = paise(signal.get(key, signal.get(short)))
        if target and target > entry:
            levels.append(target)
    return min(levels)


def first_result(signal, bars, threshold):
    """Read complete, chronological post-entry bars. Only an open proves order within a bar."""
    level = qualifying_level(signal, threshold)
    stop = paise(signal.get("stop"))
    if not level or not stop or stop > paise(signal["entry"]):
        return "unmeasured"
    observed = False
    for bar in bars:
        high, low = paise(bar.high), paise(bar.low)
        opening = paise(getattr(bar, "open", None))
        if not high or not low or low > high or (opening and not low <= opening <= high):
            return "unmeasured"
        observed = True
        if opening and opening <= stop:
            return "miss"
        if opening and opening >= level:
            return "hit"
        if low <= stop and high >= level:
            return "unmeasured"
        if low <= stop:
            return "miss"
        if high >= level:
            return "hit"
    return "neutral" if observed else "unmeasured"


def historical_result(row):
    """Older reports contain peaks and target outcomes, but not the complete price path."""
    peak = paise(row.get("peak"))
    level = qualifying_level(row, INTRADAY)
    if not peak or not level or row.get("status") in ("missing", "pending"):
        return "unmeasured"
    result = row.get("result")
    if result in ("Target 1 hit", "Target 2 hit", "T1 hit, then stop"):
        return "hit"
    if result in ("Open", "No stop or target reached"):
        return "hit" if peak >= level else "neutral"
    if result == "Stop hit":
        # If the percentage hurdle was below T1 it might have been reached
        # earlier. An old full-day peak cannot establish event order.
        t1 = paise(row.get("t1", row.get("target1")))
        if peak < level or (t1 and t1 <= level):
            return "miss"
    return "unmeasured"


def counts(results):
    hits = measured = missing = neutral = 0
    for status in results:
        if status in ("hit", "miss"):
            measured += 1
            hits += status == "hit"
        elif status == "neutral":
            neutral += 1
        else:
            missing += 1
    return [hits, measured, missing, neutral]


def update_day(days, day, current):
    """Replace a date on retry, retaining better evidence across partial reads."""
    prior = days.get(day)
    if prior:
        if sum(current[1:]) < sum(prior[1:]) or current[2] > prior[2]:
            return
    days[day] = current


def intraday_counts(day, outcomes, frames, receipts=None):
    """The report verifies the session. Recheck only complete post-publication bars."""
    import pandas as pd

    def status(row):
        symbol = row["sym"]
        frame = frames.get(symbol)
        if not paise(row.get("peak")) or frame is None or frame.empty or not frame.index.is_unique:
            return "unmeasured"
        start = pd.Timestamp(f'{day} {row["time"]}', tz="Asia/Kolkata")
        receipt = (receipts or {}).get(symbol)
        if receipt:
            stamp = pd.Timestamp(receipt)
            if stamp.tzinfo is None:
                stamp = stamp.tz_localize(start.tz)
            else:
                stamp = stamp.tz_convert(start.tz)
            start = max(start, stamp)
        close = pd.Timestamp(f"{day} 15:30", tz="Asia/Kolkata")
        expected = pd.date_range(start.ceil("5min"), close, freq="5min", inclusive="left")
        if not len(expected) or not expected.isin(frame.index).all():
            return "unmeasured"
        return first_result(row, frame.loc[expected].itertuples(), INTRADAY)

    unique = {}
    for row in sorted(outcomes, key=lambda r: r["time"]):
        unique.setdefault(row["sym"], row)
    return counts(status(row) for row in unique.values())


def delivery_days(history, frames, cutoff, holidays, previous=None):
    """A closing BUY can be scored only on the first trading day after publication."""
    import pandas as pd
    from delivery_screener import validate

    days = dict(previous or {})
    batches = {cutoff.isoformat(): {}}
    for row in history:
        if row.get("side") != "BUY" or row.get("replay"):
            continue
        start = date.fromisoformat(row.get("session") or row["time_ist"][:10])
        day = next_session(start, holidays)
        if day <= cutoff:
            batches.setdefault(day.isoformat(), {}).setdefault(row["symbol"], row)

    checked = {}
    for day, signals in batches.items():
        old = days.get(day)
        if old and not old[2] and sum(old[1:]) >= len(signals):
            continue
        stamp = pd.Timestamp(day, tz="Asia/Kolkata")
        results = []
        for symbol, signal in signals.items():
            if symbol not in checked:
                checked[symbol] = validate(frames.get(symbol), cutoff)
            frame = checked[symbol]
            if stamp not in frame.index or not paise(signal.get("entry")):
                results.append("unmeasured")
                continue
            bar = frame.loc[stamp]
            # Exclude possible corporate actions just as the daily data checks do.
            if abs(float(bar.open) / float(signal["entry"]) - 1) >= 0.35:
                results.append("unmeasured")
                continue
            results.append(first_result(signal, [bar], DELIVERY))
        update_day(days, day, counts(results))
    return days
