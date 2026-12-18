"""Offline daytime Delivery candidates; never publishes a confirmed signal."""
import pandas as pd

import extended_review as delivery
from session_calendar import session_status

IST = "Asia/Kolkata"
CANDLE = pd.Timedelta(minutes=5)
COLUMNS = ["open", "high", "low", "close", "volume"]
SLOTS = tuple(9 * 60 + 30 + 5 * (2**n - 1) for n in range(6))


def slot_time(day, slot):
    return pd.Timestamp(day, tz=IST) + pd.Timedelta(minutes=slot)


def due_slot(now, holidays, consumed=()):
    """Run at most once per logical slot. Never catch up a missed slot."""
    if now.tzinfo is None:
        raise ValueError("An aware clock is required")
    now = now.tz_convert(IST)
    if not session_status(now.date(), holidays)[0]:
        return None
    for minute in SLOTS:
        slot = slot_time(now.date(), minute)
        if slot <= now < slot + CANDLE and slot not in consumed:
            return slot
    return None


def partial_daily(history, candles, slot, holidays, *, benchmark=False):
    """Aggregate only a contiguous set of closed 5-minute Upstox candles."""
    day = slot.date()
    previous = delivery.latest_session(slot, holidays)
    history = delivery.validate(history, previous, benchmark=benchmark)
    if history.empty or history.index[-1].date() != previous:
        return None
    if not isinstance(candles, pd.DataFrame) or not isinstance(candles.index, pd.DatetimeIndex):
        return None
    if candles.index.tz is None or not set(COLUMNS) <= set(candles.columns):
        return None
    start = slot.normalize() + pd.Timedelta(hours=9, minutes=15)
    expected = pd.date_range(start, slot - CANDLE, freq=CANDLE)
    bars = candles[COLUMNS].tz_convert(IST).sort_index().loc[lambda x: (x.index >= start) & (x.index < slot)]
    if not len(expected) or not bars.index.equals(expected):
        return None
    # Validate without collapsing individual candles onto the same calendar day.
    vals = bars.apply(pd.to_numeric, errors="coerce")
    for _, bar in vals.iterrows():
        if any(not float("-inf") < bar[k] < float("inf") for k in COLUMNS):
            return None
        if min(bar.open, bar.high, bar.low, bar.close) <= 0 or bar.volume < 0:
            return None
        if bar.high < max(bar.open, bar.close, bar.low) or bar.low > min(bar.open, bar.close):
            return None
    partial = pd.DataFrame(
        [[vals.open.iloc[0], vals.high.max(), vals.low.min(), vals.close.iloc[-1], vals.volume.sum()]],
        columns=COLUMNS, index=[slot.normalize()],
    )
    if not benchmark and partial.volume.iloc[0] <= 0:
        return None
    return pd.concat([history, partial])


def build_preview(slot, holidays, figures, benchmark, *, evaluate=delivery.evaluate):
    """Score the specified equity universe. Input is per-symbol (daily, five-minute)."""
    if slot.tzinfo is None:
        raise ValueError("An aware clock is required")
    slot = slot.tz_convert(IST)
    if slot != due_slot(slot, holidays):
        raise ValueError("Not a scheduled Delivery preview slot")
    day = slot.date()
    base = {
        "kind": "delivery_preview", "provisional": True,
        "session": day.isoformat(), "as_of": slot.isoformat(),
        "scope": len(figures), "evaluated": 0, "candidates": [],
    }
    daily_benchmark = partial_daily(*benchmark, slot, holidays, benchmark=True)
    if daily_benchmark is None:
        return {**base, "state": "unavailable", "reason": "Missing benchmark candles"}
    bias = delivery.market_bias(daily_benchmark, day, holidays)
    if bias == "UNKNOWN":
        return {**base, "state": "unavailable", "reason": "Incomplete benchmark history"}
    candidates = []
    evaluated = 0
    liquidity_received = 0
    eligible = 0
    for symbol, series in figures.items():
        daily = partial_daily(*series, slot, holidays)
        if daily is None:
            continue
        turnover = delivery.preceding_turnover(daily, day, holidays)
        if turnover is None:
            continue
        liquidity_received += 1
        if turnover < delivery.MIN_TURNOVER:
            continue
        eligible += 1
        state, row = evaluate(symbol, daily, day, holidays, bias)
        if state == "missing":
            continue
        evaluated += 1
        if state in ("buy", "watch"):
            candidates.append({"symbol": symbol, "score": float(row["score"]),
                               "label": "Candidate" if state == "buy" else "Watch"})
    base["evaluated"] = evaluated
    if not figures or liquidity_received / len(figures) < delivery.MIN_COVERAGE:
        return {**base, "state": "unavailable", "reason": "Incomplete equity candle coverage"}
    if eligible and evaluated / eligible < delivery.MIN_COVERAGE:
        return {**base, "state": "unavailable", "reason": "Incomplete eligible-stock evaluation"}
    candidates.sort(key=lambda row: (-row["score"], row["symbol"]))
    return {**base, "state": "ready", "candidates": candidates[:10]}
