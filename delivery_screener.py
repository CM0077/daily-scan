#!/usr/bin/env python3
"""NSE delivery-style (5–20 session) research. Free Yahoo data; no order placement."""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
from datetime import date, time, datetime, timedelta
import math
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from xml.sax.saxutils import escape

import numpy as np
import pandas as pd
import nse_live_screener as scr
from screener_status import read_json, write_json

READY_AFTER = time(15, 50)  # Yahoo session bar is still separately validated.
MARKET_CLOSE = time(15, 30)
HORIZON = 20
PRICE_HIT_PCT = 5
NEWS_LIMIT = 5
NIFTY100_URL = "https://archives.nseindia.com/content/indices/ind_nifty100list.csv"
NIFTY500_URL = "https://archives.nseindia.com/content/indices/ind_nifty500list.csv"
MIN_TURNOVER = 10.0  # crore INR of mean daily close × volume, preceding 20 sessions
MIN_RVOL = 1.5
MIN_COVERAGE = 0.75
LOOKBACK = 20
MIN_DAILY_ROWS = 250
MIN_WEEKLY_ROWS = 26
FILES = ("delivery_snapshot.json", "delivery_signal_history.csv", "delivery_events.json", "delivery_outcomes.json")
HISTORY = ["time_ist", "symbol", "side", "entry", "stop", "target1", "target2", "score", "session",
           "horizon_sessions", "rsi", "rvol", "adx", "news_headline"]


def session_stamp(day: date) -> pd.Timestamp:
    return pd.Timestamp(datetime.combine(day, MARKET_CLOSE), tz=scr.IST)


def trading_days(start: date, end: date, holidays: set[str]) -> list[date]:
    return [d.date() for d in pd.date_range(start, end, freq="B") if d.date().isoformat() not in holidays]


def latest_session(now: pd.Timestamp, holidays: set[str]) -> date:
    now = now.tz_convert(scr.IST)
    last = now.date() if now.time() >= READY_AFTER else now.date() - timedelta(days=1)
    return trading_days(last - timedelta(days=20), last, holidays)[-1]


def validate(frame: pd.DataFrame | None, day: date, *, benchmark=False) -> pd.DataFrame:
    if frame is None or not isinstance(frame.index, pd.DatetimeIndex):
        return pd.DataFrame()
    keys = ["open", "high", "low", "close", "volume"]
    if not set(keys) <= set(frame.columns):
        return pd.DataFrame()
    frame = frame[keys].copy()
    frame.index = (frame.index.tz_localize(scr.IST) if frame.index.tz is None
                   else frame.index.tz_convert(scr.IST)).normalize()
    frame = frame.loc[frame.index.date <= day].sort_index()
    frame = frame.loc[~frame.index.duplicated(keep="last")].apply(pd.to_numeric, errors="coerce")
    prices = frame[keys[:4]]
    valid = np.isfinite(prices).all(axis=1) & prices.gt(0).all(axis=1)
    valid &= (frame["high"] >= prices[["open", "low", "close"]].max(axis=1))
    valid &= (frame["low"] <= prices[["open", "high", "close"]].min(axis=1))
    if not benchmark:
        valid &= np.isfinite(frame["volume"]) & frame["volume"].gt(0)
    return frame.loc[valid]


def has_recent(frame: pd.DataFrame, day: date, holidays: set[str], bars: int) -> bool:
    if len(frame) < bars or frame.index[-1].date() != day:
        return False
    expected = trading_days(day - timedelta(days=2 * bars + 10), day, holidays)[-bars:]
    # Require all normal sessions; an exceptional NSE session in supplied data doesn't remove one.
    return set(expected) <= set(frame.index.date)


def preceding_turnover(frame: pd.DataFrame, day: date, holidays: set[str]) -> float | None:
    if not has_recent(frame, day, holidays, LOOKBACK + 1):
        return None
    past = frame.iloc[-LOOKBACK-1:-1]
    return float((past["close"] * past["volume"]).mean() / 10_000_000)


def weekly_trend(frame: pd.DataFrame, day: date) -> bool | None:
    # Drop the partial current week; Friday's completed bar is usable only after the close.
    weekly = frame["close"].resample("W-FRI").last().dropna()
    weekly = weekly[weekly.index.date <= day]
    if len(weekly) < MIN_WEEKLY_ROWS:
        return None
    ema = weekly.ewm(span=20, adjust=False, min_periods=20).mean()
    return bool(weekly.iloc[-1] > ema.iloc[-1] > ema.iloc[-2])


def market_bias(frame: pd.DataFrame, day: date, holidays: set[str]) -> str:
    if not has_recent(frame, day, holidays, LOOKBACK + 1) or len(frame) < 55:
        return "UNKNOWN"
    weekly = weekly_trend(frame, day)
    if weekly is None:
        return "UNKNOWN"
    close = frame["close"]
    ema20, ema50 = [float(close.ewm(span=n, adjust=False).mean().iloc[-1]) for n in (20, 50)]
    px = float(close.iloc[-1])
    if weekly and px > ema20 > ema50:
        return "BULLISH"
    if px < ema20 < ema50 and not weekly:
        return "BEARISH"
    return "NEUTRAL"


def evaluate(symbol: str, frame: pd.DataFrame, day: date, holidays: set[str], bias: str) -> tuple[str, dict]:
    turnover = preceding_turnover(frame, day, holidays)
    if turnover is None or len(frame) < MIN_DAILY_ROWS:
        return "missing", {}
    weekly = weekly_trend(frame, day)
    if weekly is None:
        return "missing", {}
    indicators = scr.add_indicators(frame)
    row, prev = indicators.iloc[-1], frame.iloc[-LOOKBACK-1:-1]
    px, atr, rsi, adx, macd, hist_before = map(float, (row["close"], row["atr"], row["rsi"],
                                                       row["adx"], row["macd_hist"], indicators.iloc[-2]["macd_hist"]))
    peak = float(prev["high"].max())
    rvol = float(row["volume"] / prev["volume"].mean())
    ema20, ema50, ema200 = [float(frame["close"].ewm(span=n, adjust=False).mean().iloc[-1])
                             for n in (20, 50, 200)]
    # Zero-loss sequences report RSI 100 and still fail the BUY range.
    if not all(map(math.isfinite, (atr, adx, macd, hist_before, rvol))) or atr <= 0:
        return "missing", {}
    valid_rsi = math.isfinite(rsi)
    extension = (px - peak) / atr
    benchmark_ok = bias == "BULLISH"
    checklist = {
        "liquidity": turnover >= MIN_TURNOVER,
        "ema_trend": px > ema20 > ema50 > ema200,
        "weekly_trend": weekly,
        "benchmark": benchmark_ok,
        "rsi": valid_rsi and 52 <= rsi <= 72,
        "macd": macd > 0 and macd >= hist_before,
        "adx": adx >= 20,
        "rvol": rvol >= MIN_RVOL,
        "breakout": px > peak,
        "atr_extension": 0 < extension <= 1.5,
    }
    # Transparent ranking score (not probability): more confirming conditions first;
    # volume/trend tie-breaks capped so extreme readings do not dominate.
    score = int(8 * sum(checklist.values()) + min(rvol, 3) * 3 + min(adx, 55) / 5)
    base = {
        "sym": symbol, "symbol": symbol, "price": round(px, 2), "breakout": round(peak, 2),
        "score": score, "ema20": round(ema20, 2), "ema50": round(ema50, 2), "ema200": round(ema200, 2),
        "atr": round(atr, 3), "rsi": round(rsi, 2) if valid_rsi else None, "rvol": round(rvol, 2),
        "adx": round(adx, 2), "turnover_cr": round(turnover, 2), "checklist": checklist,
        "horizon_sessions": HORIZON, "signal_time": session_stamp(day).isoformat(), "session": day.isoformat(),
    }
    if all(checklist.values()):
        enter = scr.tick(px)
        stop = scr.tick(max(px - 2.5 * atr, min(px - 1.5 * atr, peak - 0.25 * atr)))
        if 0 < stop < enter:
            risk = enter - stop
            return "buy", {**base, "side": "BUY", "enter": enter, "stop": stop,
                           "t1": scr.tick(enter + 2 * risk), "t2": scr.tick(enter + 3 * risk)}
    ideal = all(checklist[k] for k in ("liquidity", "ema_trend", "weekly_trend", "rsi"))
    if ideal and -1.25 <= extension <= 1.5 and bias != "BEARISH":
        return "watch", {**base, "side": "WATCH"}
    return "rejected", base


def fetch(symbols: list[str], period: str) -> dict:
    records = {}
    for start in range(0, len(symbols), 48):
        batch = symbols[start:start+48]
        try:
            records.update(scr.download_yahoo_batch(batch, interval="1d", period=period))
        except Exception as exc:
            print(f"Yahoo daily batch {1 + start // 48} failed: {str(exc)[:140]}", flush=True)
        print(f"Delivery Yahoo {period}: {min(start + len(batch), len(symbols))}/{len(symbols)} requested", flush=True)
    return records


def fetch_benchmark():
    try:
        import yfinance as yf
        raw = yf.download(tickers=["^NSEI"], period="2y", interval="1d", group_by="ticker",
                          auto_adjust=False, progress=False, threads=False, timeout=25, multi_level_index=True)
        return scr.extract_ticker_frame(raw, "^NSEI")
    except Exception as exc:
        print(f"Nifty daily data unavailable: {str(exc)[:140]}", flush=True)
        return None


def nse_company_names(path=None) -> dict[str, str]:
    """Company labels from the existing NSE equity directory, not market measurements."""
    path = path or Path(__file__).resolve().with_name("nse_equity_universe.csv")
    try:
        with path.open(encoding="utf-8-sig", newline="") as f:
            records = csv.reader(f)
            fields = [x.strip().upper() for x in next(records, [])]
            symbol, name = fields.index("SYMBOL"), fields.index("NAME OF COMPANY")
            return {r[symbol].strip().upper():r[name].strip() for r in records
                    if len(r) > max(symbol, name) and r[symbol].strip() and r[name].strip()}
    except (OSError, ValueError, csv.Error):
        return {}


def delivery_lookup(universe, scored, turnover, names, gate_reason):
    """Publish per-stock decisions, including rows that did not qualify."""
    rows = []
    for symbol in sorted(set(universe)):
        assessment = scored.get(symbol, {})
        value = turnover.get(symbol)
        if assessment:
            status, data = assessment["status"], assessment["data"]
            reason = {"BUY":"All Delivery checks passed.",
                      "WATCH":"Near the breakout area, but not all checks passed.",
                      "DO NOT BUY":"This stock did not meet every Delivery rule."}[status]
        elif value is not None and value < MIN_TURNOVER:
            status, data = "DO NOT BUY", {"turnover_cr":round(value, 2), "checklist":{"liquidity":False}}
            reason = f"Average daily traded value was below ₹{MIN_TURNOVER:g} crore. Not scored."
        else:
            status, data = "WAIT", {}
            reason = ("It was outside the deep-analysis shortlist or lacks enough completed daily/weekly candles."
                      if value is not None else "Completed price and volume history was insufficient to score.")
        # The market-wide coverage gate remains authoritative. Do not publish a BUY or
        # a misleading score when the overall scan cannot establish a usable result.
        if gate_reason:
            status, data, reason = "WAIT", {}, gate_reason
        fields = ("score","checklist","price","rsi","rvol","adx","atr","ema20","ema50","ema200",
                  "breakout","turnover_cr","enter","stop","t1","t2")
        rows.append({"symbol":symbol,"name":names.get(symbol) or symbol,"status":status,"reason":reason,
                     **{k:data[k] for k in fields if k in data}})
    return rows


def scan(universe: list[str], shortlist: list[str], frames: dict, benchmark_ohlcv, day: date,
         holidays: set[str], now: pd.Timestamp, *, liquidity_received: int, source: str,
         turnover_by_symbol: dict | None = None, company_names: dict | None = None) -> dict:
    benchmark = validate(benchmark_ohlcv, day, benchmark=True)
    bias = market_bias(benchmark, day, holidays)
    signals, watches, charts, daily_moves = [], [], {}, []
    chart_days = trading_days(day - timedelta(days=120), day, holidays)[-60:]
    price_history = {"sessions":[d.isoformat() for d in chart_days],"close":{}}
    rejected = 0
    missing, scored = [], {}
    for sym in shortlist:
        frame = validate(frames.get(sym), day)
        state, row = evaluate(sym, frame, day, holidays, bias)
        if state == "missing":
            missing.append(sym)
            continue
        scored[sym] = {"status":{"buy":"BUY","watch":"WATCH","rejected":"DO NOT BUY"}[state],"data":row}
        if state == "buy":
            signals.append(row)
        elif state == "watch":
            watches.append(row)
        else:
            rejected += 1
        close = frame["close"]
        indexed = {stamp.date():float(value) for stamp,value in close.items()}
        price_history["close"][sym] = [
            round(indexed[d], 2) if d in indexed and math.isfinite(indexed[d]) else None
            for d in chart_days
        ]
        daily_moves.append((sym, float((close.iloc[-1] / close.iloc[-2] - 1) * 100)))
        if state in ("buy", "watch"):
            charts[sym] = [{"time": i.date().isoformat(), "price": round(float(v), 2)}
                           for i, v in close.tail(100).items()]
    shortlist_coverage = (len(shortlist) - len(missing)) / len(shortlist) if shortlist else 1.
    intake_coverage = liquidity_received / len(universe) if universe else 0.
    reason = ""
    if bias == "UNKNOWN":
        reason = "Nifty 50 completed daily/weekly data is missing or stale."
    elif intake_coverage < MIN_COVERAGE:
        reason = "Yahoo delivered too few recent NSE equity bars to rank liquidity reliably."
    elif shortlist_coverage < MIN_COVERAGE:
        reason = "Too many shortlisted stocks have missing or stale daily/weekly data."
    gate_reason = reason
    if reason:
        signals, watches, charts = [], [], {}
        price_history["close"] = {}
        status = "WAIT"
    else:
        status = "BUY" if signals else "WATCH" if watches else "DO NOT BUY"
        reason = ("BUY research alerts evaluated against the completed daily bar and prior completed weeks." if signals else
                  "No BUY passed. WATCH candidates are near the breakout area but still need confirmation." if watches else
                  "No stock passed all delivery filters in the eligible shortlist.")
    signals.sort(key=lambda x: (-x["score"], x["sym"]))
    watches.sort(key=lambda x: (-x["score"], x["symbol"]))
    adv, dec, flat = [sum(func(move, 0) for _, move in daily_moves) for func in
                      (float.__gt__, float.__lt__, float.__eq__)]
    return {
        "mode": "delivery", "time_ist": now.isoformat(), "session": day.isoformat(),
        "candle_end": session_stamp(day).isoformat() if not benchmark.empty and benchmark.index[-1].date() == day else None,
        "status": status, "data_source": "Yahoo Finance daily OHLCV; weekly values aggregate completed daily bars.",
        "universe_source": source, "signals": signals, "watches": watches, "charts": charts,
        "lookup": delivery_lookup(universe, scored, turnover_by_symbol or {}, company_names or {}, gate_reason),
        "price_history": price_history,
        "breadth": {"advances": adv, "declines": dec, "unchanged": flat, "sample": len(daily_moves),
                    "scope": "Evaluated delivery shortlist", "advance": adv, "decline": dec, "flat": flat},
        "metrics": {"bias": bias, "buy_count": len(signals), "watch_count": len(watches),
                    "rejected_count": rejected, "received": len(shortlist) - len(missing),
                    "universe": len(shortlist), "eligibility_universe": len(universe),
                    "liquidity_received": liquidity_received, "completion_pct": round(100 * min(shortlist_coverage, intake_coverage), 1),
                    "missing_count": len(missing), "missing_symbols": missing,
                    "reason": reason, "expected_date": day.isoformat()},
    }


def headline_mentions_company(title: str, symbol: str, name: str) -> bool:
    """Do not list generic Yahoo feed stories under an unrelated stock."""
    words = re.findall(r"[A-Z0-9]+", title.upper())
    symbol = symbol.upper()
    if len(symbol) >= 3 and re.search(rf"(?<![A-Z0-9]){re.escape(symbol)}(?![A-Z0-9])", title.upper()):
        return True
    brand = [w for w in re.findall(r"[A-Z0-9]+", name.upper())
             if w not in {"LTD", "LIMITED", "INDIA", "COMPANY", "CORPORATION", "INC"}][:2]
    if len(brand) == 1:
        return len(brand[0]) >= 5 and brand[0] in words
    if len(brand) != 2:
        return False
    for x, y in zip(words, words[1:]):
        if x == brand[0] and (y == brand[1] or (len(y) >= 4 and brand[1].startswith(y))):
            return True
    return False


def add_news(snapshot: dict, now: pd.Timestamp) -> None:
    """Decorate up to five live BUY rows; headlines are never a signal input."""
    if snapshot.get("replay") or snapshot.get("status") != "BUY":
        return
    names = {row["symbol"]:row.get("name","") for row in snapshot.get("lookup",[])}
    for signal in snapshot["signals"][:NEWS_LIMIT]:
        try:
            supplied = scr.get_stock_news(signal["sym"])
            articles = []
            for item in supplied.get("articles", [])[:5]:
                try:
                    stamp = pd.Timestamp(datetime.strptime(item["published"], "%d %b %Y, %H:%M IST"), tz=scr.IST)
                except (TypeError, KeyError, ValueError):
                    continue  # Never imply unknown-timestamp content belongs to this scan.
                if not now - timedelta(days=7) <= stamp <= now:
                    continue
                title = str(item.get("title", "")).strip()[:250]
                if title and headline_mentions_company(title, signal["sym"], names.get(signal["sym"], "")):
                    href = str(item.get("link", ""))
                    articles.append({"title": title, "published": item["published"],
                                     "publisher": str(item.get("publisher") or "Yahoo Finance source")[:80],
                                     "link": href if href.startswith("https://") else ""})
                    if len(articles) == 2:
                        break
            status = "available" if articles else "error" if supplied.get("status") == "error" else "none"
            signal["news"] = {"status": status, "articles": articles}
            if articles:
                signal["news_headline"] = articles[0]["title"]
        except Exception:
            signal["news"] = {"status": "error", "articles": []}


def read_history(path: Path) -> list[dict]:
    if not path.exists():
        return []
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def update_history(path: Path, old: list[dict], snapshot: dict) -> list[dict]:
    seen = {(row["symbol"], row.get("session") or row["time_ist"][:10]) for row in old}
    for signal in snapshot["signals"]:
        sym, session = signal["sym"], snapshot["session"]
        if (sym, session) in seen:
            continue
        seen.add((sym, session))
        old.append({
            "symbol": sym, "session": session, "time_ist": signal["signal_time"], "side": "BUY",
            "entry": signal["enter"], "stop": signal["stop"], "target1": signal["t1"], "target2": signal["t2"],
            "score": signal["score"], "horizon_sessions": HORIZON, "rsi": signal["rsi"],
            "rvol": signal["rvol"], "adx": signal["adx"], "news_headline": signal.get("news_headline", ""),
        })
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", newline="", dir=path.parent, delete=False) as f:
        writer = csv.DictWriter(f, fieldnames=HISTORY, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(old)
        name = Path(f.name)
    name.replace(path)
    return old


def forward(row: dict, data: pd.DataFrame | None, cutoff: date, holidays: set[str]) -> dict:
    """Use only sessions after entry. Stop precedes target in ambiguous OHLC bars."""
    symbol = row["symbol"]
    entry_day = date.fromisoformat(row.get("session") or row["time_ist"][:10])
    entry, stop, t1, t2 = [float(row[k]) for k in ("entry", "stop", "target1", "target2")]
    horizon = int(row.get("horizon_sessions") or HORIZON)
    expected = trading_days(entry_day + timedelta(days=1), cutoff, holidays)[:horizon]
    frame = validate(data, cutoff)
    target1_date = target2_date = stop_date = last_session = last_price = None
    state, result, used = "pending", "Tracking", 0
    for day in expected:
        key = pd.Timestamp(day, tz=scr.IST)
        if key not in frame.index:
            state, result = "missing", "Missing forward daily bar"
            break
        bar = frame.loc[key]
        previous = last_price if last_price is not None else entry
        if abs(float(bar["open"]) / previous - 1) >= 0.35:
            state, result = "missing", "Large price discontinuity: verify corporate actions"
            break
        last_session, last_price = day.isoformat(), float(bar["close"])
        used += 1
        if float(bar["low"]) <= stop:
            stop_date = day.isoformat()
            result, state = ("Target 1 then stop" if target1_date else "Stop hit"), "resolved"
            break
        if float(bar["high"]) >= t2:
            target1_date = target1_date or day.isoformat()
            target2_date = day.isoformat()
            result, state = "Target 2 hit", "resolved"
            break
        if float(bar["high"]) >= t1 and target1_date is None:
            target1_date = day.isoformat()
            result = "Target 1 observed; tracking"
    if state == "pending" and used == horizon:
        result, state = ("Target 1 hit", "resolved") if target1_date else ("Neither target nor stop", "neither")
    return {
        "sym": symbol, "symbol": symbol, "time": row["time_ist"], "session": entry_day.isoformat(),
        "status": state, "result": result, "entry": entry, "stop": stop, "target1": t1, "target2": t2,
        "last_session": last_session, "last_price": last_price, "sessions_elapsed": used, "horizon_sessions": horizon,
        "change_pct": round((last_price / entry - 1) * 100, 2) if last_price is not None else None,
        "target1_date": target1_date, "target2_date": target2_date, "stop_date": stop_date,
    }


def delivery_price_hit(row, data, cutoff, holidays, previous=None):
    """Measure the daily high independently of the simulated stop/target trade."""
    start = date.fromisoformat(row.get("session") or row["time_ist"][:10])
    expected = trading_days(start + timedelta(days=1), cutoff, holidays)[:HORIZON]
    dates = [day.isoformat() for day in expected]
    maturity = dates[-1] if len(dates) == HORIZON else None
    previous = previous or {}
    if previous.get("threshold_pct") != PRICE_HIT_PCT or previous.get("horizon") != HORIZON:
        previous = {}
    if maturity and previous.get("status") == "miss" and previous.get("maturity_session") == maturity:
        return previous
    hit = previous.get("hit_session")
    if hit not in dates:
        hit = None
    if not hit and expected:
        frame = validate(data, cutoff)
        entry = float(row["entry"])
        entry_paise = round(entry * 100)
        last = entry
        observed = 0
        if entry_paise > 0:
            for day in expected:
                stamp = pd.Timestamp(day, tz=scr.IST)
                if stamp not in frame.index:
                    break
                bar = frame.loc[stamp]
                # Do not call a potential split or other discontinuity a price hit.
                if abs(float(bar["open"]) / last - 1) >= 0.35:
                    break
                last = float(bar["close"])
                observed += 1
                if round(float(bar["high"]) * 100) * 100 > entry_paise * (100 + PRICE_HIT_PCT):
                    hit = day.isoformat()
                    break
        status = "hit" if hit else "miss" if observed == HORIZON else "unmeasured" if maturity else "pending"
    else:
        status = "hit" if hit else "pending"
    return {"threshold_pct": PRICE_HIT_PCT, "horizon": HORIZON, "status": status,
            "hit_session": hit, "maturity_session": maturity}


def compute_outcomes(history: list[dict], old: list[dict], data: dict, day: date, holidays: set[str]) -> list[dict]:
    prior = {(row["sym"], row["session"]): row for row in old}
    rows = []
    for h in history:
        sym, date_text = h["symbol"], h.get("session") or h["time_ist"][:10]
        prev = prior.get((sym, date_text))
        if prev and prev.get("status") in ("resolved", "neither"):
            result = dict(prev)
        else:
            result = forward(h, data.get(sym), day, holidays)
            if (prev and prev.get("last_session") and result["status"] == "missing" and
                    (result.get("last_session") or "") < prev["last_session"]):
                # Retain the last documented price and milestones despite a fresh feed gap.
                result.update({k: prev.get(k) for k in ("last_session", "last_price", "change_pct",
                                                       "sessions_elapsed", "target1_date", "target2_date", "stop_date")})
        result["price_hit"] = delivery_price_hit(h, data.get(sym), day, holidays, (prev or {}).get("price_hit"))
        rows.append(result)
    return rows


def performance(rows: list[dict], asof: date) -> dict:
    starts = {"daily": asof, "weekly": asof - timedelta(days=asof.weekday()), "monthly": asof.replace(day=1),
              "90-day": asof - timedelta(days=89), "180-day": asof - timedelta(days=179),
              "365-day": asof - timedelta(days=364)}
    out = {}
    for period, start in starts.items():
        selected = [r for r in rows if start.isoformat() <= r["session"] <= asof.isoformat()]
        measured = [r for r in selected if r["status"] in ("resolved", "neither")]
        target = sum(bool(r["target1_date"]) for r in measured)
        counts = {name: sum(r["status"] == name for r in selected) for name in ("pending", "missing", "neither")}
        out[period] = {"start": start.isoformat(), "end": asof.isoformat(), "signals": len(selected),
                       "measured": len(measured), "target_hits": target,
                       "target_hit_rate": round(100 * target / len(measured), 1) if measured else None,
                       "stop_before_target": sum(r["result"] == "Stop hit" for r in measured),
                       "unresolved": len(selected) - len(measured), **counts}
    return out


def make_events(old: list[dict], snap: dict, outcomes: list[dict], previous: list[dict] | None = None) -> list[dict]:
    seen = {e["id"] for e in old}
    session = snap["session"]
    events = list(old)

    def add(kind, title, message, sym=None, key=None):
        stamp = f"{session}:{kind}:{key or sym or ''}" if kind not in ("TARGET_1", "TARGET_2", "STOP") else f"{kind}:{key}"
        if stamp in seen:
            return
        seen.add(stamp)
        events.append({"id": stamp, "time_ist": snap["time_ist"], "time": snap["time_ist"], "type": kind,
                       "symbol": sym, "title": title, "message": message, "mode": "delivery"})

    status = snap["status"]
    add("DATA_WARNING" if status == "WAIT" else "SYSTEM_ONLINE", "Delivery scan: " + status,
        snap["metrics"]["reason"])
    if status == "DO NOT BUY":
        add("DO_NOT_BUY", "Delivery: no qualifying setups", snap["metrics"]["reason"])
    for signal in snap["signals"]:
        sym = signal["sym"]
        add("BUY", f"Delivery BUY setup: {sym}", f"Reference ₹{signal['enter']:.2f}; no trade placed.", sym)
    for watch in snap["watches"][:30]:
        sym = watch["symbol"]
        add("WATCH", f"Delivery WATCH: {sym}", "Near the 20-session breakout area; confirmation required.", sym)
    prev = {(r["sym"], r["session"]): r for r in previous or []}
    for r in outcomes:
        old_row = prev.get((r["sym"], r["session"]), {})
        for field, kind in (("target1_date", "TARGET_1"), ("target2_date", "TARGET_2"), ("stop_date", "STOP")):
            if r.get(field) and r[field] != old_row.get(field):
                key = f"{r['session']}:{r['sym']}:{r[field]}"
                add(kind, f"Delivery {kind.replace('_', ' ')}: {r['sym']}",
                    f"Observed on {r[field]} for the {r['session']} alert. Not an execution receipt.", r["sym"], key)
    if snap.get("report"):
        add("REPORT_READY", "Delivery research PDF ready", f"Session {session}.")
    return events[-499:]


def build_pdf(snapshot: dict, outcomes: list[dict], summary: dict, path: Path):
    from reportlab.lib.colors import HexColor, white
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import LongTable, Paragraph, SimpleDocTemplate, Spacer, TableStyle

    def table(header, data):
        t = LongTable([header, *data], repeatRows=1, hAlign="LEFT")
        t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), HexColor("#163659")),
                               ("TEXTCOLOR", (0, 0), (-1, 0), white),
                               ("ROWBACKGROUNDS", (0, 1), (-1, -1), [white, HexColor("#eef4fa")]),
                               ("FONTSIZE", (0, 0), (-1, -1), 9)]))
        return t

    styles = getSampleStyleSheet()
    m = snapshot["metrics"]
    story = [Paragraph("NSE PRO Screener | Delivery research", styles["Title"]),
             Paragraph(escape(f"{snapshot['session']} | {snapshot['status']} | Nifty {m['bias']} | "
                              f"{m['received']}/{m['universe']} shortlist assessed"), styles["Normal"]),
             Paragraph(escape(f"Scope: {snapshot.get('universe_source', 'not reported')} | "
                              f"{m.get('liquidity_received', 'N/A')}/{m.get('eligibility_universe', 'N/A')} usable liquidity inputs"),
                       styles["Normal"]),
             Paragraph(escape(m["reason"]), styles["Normal"]), Spacer(1, 8)]
    if snapshot.get("scoped"):
        story.append(Paragraph(f"Scoped run: {m['eligibility_universe']} explicitly selected symbols, not the full NSE universe.",
                               styles["Normal"]))
    if snapshot.get("calendar_warning"):
        story.append(Paragraph(escape(snapshot["calendar_warning"]), styles["Normal"]))
    if snapshot.get("replay"):
        story.append(Paragraph("Historical point-in-time scan only. No forward validation or real fills. "
                               "A current universe may introduce survivorship bias.", styles["Normal"]))
    story.append(Paragraph("Reference holding horizon 5 to 20 trading sessions. Stops and targets can "
                           "be touched earlier. Prices are Yahoo research references, not executed fills. "
                           "No Groww integration or automatic trading.", styles["Normal"]))
    for title, rows in (("BUY research setups", snapshot["signals"]), ("WATCH candidates", snapshot["watches"])):
        story.append(Paragraph(title, styles["Heading2"]))
        if not rows:
            story.append(Paragraph("None published for this session.", styles["Normal"]))
            continue
        if title.startswith("BUY"):
            story.append(table(["Stock", "Entry (Rs)", "Stop", "T1 (2R)", "T2 (3R)", "RVOL", "RSI", "ADX", "Rank score"],
                               [[r["sym"], r["enter"], r["stop"], r["t1"], r["t2"], r["rvol"], r["rsi"], r["adx"], r["score"]]
                                for r in rows]))
        else:
            story.append(table(["Stock", "Reference", "20-session high", "RVOL", "RSI", "ADX", "Rank score"],
                               [[r["symbol"], r["price"], r["breakout"], r["rvol"], r["rsi"], r["adx"], r["score"]]
                                for r in rows]))
    news = [(row["sym"], row["news_headline"]) for row in snapshot["signals"] if row.get("news_headline")]
    if news:
        story.append(Paragraph("Recent Yahoo headlines at report time (context only)", styles["Heading2"]))
        for sym, title in news:
            story.append(Paragraph(escape(f"{sym}: {title}"), styles["Normal"]))
    if outcomes:
        story.append(Paragraph("Forward observations on actual logged alerts", styles["Heading2"]))
        story.append(Paragraph("Tracking starts the next exchange session. If a daily bar touches both "
                               "stop and target, stop is counted first; missing sessions are unmeasured.",
                               styles["Normal"]))
        story.append(table(["Period", "Logged", "Measured", "T1 or better", "Hit rate", "Pending", "Missing"],
                           [[k, v["signals"], v["measured"], v["target_hits"],
                             "N/A" if v["target_hit_rate"] is None else f'{v["target_hit_rate"]:.1f}%',
                             v["pending"], v["missing"]] for k, v in summary.items()]))
        story.append(Paragraph("Recorded outcomes: latest 30 alerts", styles["Heading2"]))
        recent = sorted(outcomes, key=lambda r: (r["session"], r["sym"]), reverse=True)[:30]
        story.append(table(["Entry date", "Stock", "Sessions", "Outcome", "Latest tracked date", "Latest tracked price"],
                           [[r["session"], r["sym"], r["sessions_elapsed"], r["result"], r["last_session"] or "-",
                             r["last_price"] if r["last_price"] is not None else "-"] for r in recent]))
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".pdf.tmp")
    SimpleDocTemplate(str(tmp), title=f"NSE delivery {snapshot['session']}", pagesize=landscape(A4)).build(story)
    tmp.replace(path)


def nifty100_universe(refresh=False):
    """Use the official index list; package a verified fallback for unavailable hosts."""
    def parse(csv_text):
        rows = csv.DictReader(io.StringIO(csv_text))
        symbols = sorted({str(r.get("Symbol") or "").strip().upper() for r in rows
                          if str(r.get("Series") or "").strip().upper() == "EQ"})
        if len(symbols) != 100 or any(not re.fullmatch(r"[A-Z0-9&._-]+", x) for x in symbols):
            return []
        return symbols

    if refresh:
        try:
            import requests
            r = requests.get(NIFTY100_URL, timeout=12)
            r.raise_for_status()
            symbols = parse(r.text.lstrip("\ufeff"))
            if symbols:
                return symbols, "NSE Indices Nifty 100 (current official constituent list)"
        except (OSError, ValueError) as exc:
            print(f"Delivery universe refresh unavailable: {type(exc).__name__}", flush=True)
    path = Path(__file__).resolve().parent / "config" / "nifty100_members.csv"
    try:
        return parse(path.read_text(encoding="utf-8-sig")), "NSE Indices Nifty 100 (constituent snapshot verified 2026-12-14)"
    except OSError:
        return [], "NSE Nifty 100 constituent list unavailable"


def parse_nifty500(csv_text):
    """Validate the official list and preserve all series for the lookup."""
    reader = csv.DictReader(io.StringIO(csv_text.lstrip("\ufeff")))
    if not {"Symbol", "Series", "Company Name"}.issubset(reader.fieldnames or []):
        raise ValueError("Invalid Nifty 500 constituent CSV columns.")
    members = {}
    for row in reader:
        symbol = (row.get("Symbol") or "").strip().upper()
        series = (row.get("Series") or "").strip().upper()
        name = (row.get("Company Name") or "").strip()
        if (not re.fullmatch(r"[A-Z0-9&._-]+", symbol) or symbol in members
                or not re.fullmatch(r"[A-Z0-9]+", series) or not name):
            raise ValueError("Invalid or duplicate Nifty 500 constituent.")
        members[symbol] = {"name": name, "series": series}
    if len(members) != 500 or sum(row["series"] == "EQ" for row in members.values()) < 450:
        raise ValueError("Expected 500 Nifty 500 constituents and at least 450 EQ entries.")
    return members


def fetch_nifty500():
    import requests
    response = requests.get(NIFTY500_URL, timeout=20)
    response.raise_for_status()
    return parse_nifty500(response.text)


def add_nifty500_lookup_entries(snapshot, members):
    """List non-EQ members without generating a score or a BUY for them."""
    entries = snapshot["lookup"]
    for symbol, row in members.items():
        if row["series"] != "EQ":
            entries.append(dict(symbol=symbol, name=row["name"], status="WAIT",
                                reason=f"NSE series {row['series']} is not evaluated by this EQ-only scanner."))
    entries.sort(key=lambda row: row["symbol"])
    snapshot["metrics"]["index_constituents"] = len(members)
    snapshot["metrics"]["outside_eq"] = sum(row["series"] != "EQ" for row in members.values())


LIVE_WIDE_FILES = (*FILES, "delivery_status.json", "delivery_performance.json")
LIVE_WIDE_TIMEOUT = 360


def approved_wide_snapshot(snapshot, session):
    """Do not promote a thin, stale, scoped, or incomplete expanded run."""
    m = snapshot.get("metrics") or {}
    keys = ("liquidity_received", "eligibility_universe", "received", "universe")
    values = [m.get(k) for k in keys]
    if any(not isinstance(x, int) or isinstance(x, bool) for x in values):
        return False
    raw, eligible, evaluated, shortlisted = values
    rows = snapshot.get("lookup") or []
    return (
        snapshot.get("status") in {"BUY", "WATCH", "DO NOT BUY"}
        and not snapshot.get("scoped") and not snapshot.get("replay")
        and snapshot.get("session") == session.isoformat()
        and snapshot.get("candle_end") == session_stamp(session).isoformat()
        and len(rows) == len({r["symbol"] for r in rows}) == 500
        and m.get("index_constituents") == 500
        and 0 < shortlisted <= eligible <= 500
        and 0 <= raw <= eligible and 0 <= evaluated <= shortlisted
        and raw * 100 >= eligible * 95 and evaluated * 100 >= shortlisted * 95
    )


def try_live_nifty500(out, session, max_symbols=None):
    """Run in a temporary directory so a timeout leaves today's output untouched."""
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".delivery-wide-", dir=out) as area:
        candidate = Path(area).resolve()
        for name in LIVE_WIDE_FILES:
            old = out / name
            if old.is_file():
                shutil.copy2(old, candidate / name)
        command = [sys.executable, "-u", str(Path(__file__).resolve()),
                   "--_wide-candidate", "--out", str(candidate)]
        if max_symbols is not None:
            command.extend(("--max-symbols", str(max_symbols)))
        try:
            run = subprocess.run(command, capture_output=True, text=True, timeout=LIVE_WIDE_TIMEOUT)
        except (OSError, subprocess.TimeoutExpired):
            print("Nifty 500 Delivery attempt did not finish; using Nifty 100 fallback.", flush=True)
            return False
        if run.returncode or any(marker in (run.stderr + run.stdout).lower()
                                 for marker in ("too many requests", "yfratelimiterror", "invalid crumb")):
            print("Nifty 500 Delivery data unavailable or throttled; using Nifty 100 fallback.", flush=True)
            return False
        try:
            snapshot = read_json(candidate / FILES[0], {})
            report = Path("reports") / f"delivery_report_{session.isoformat()}.pdf"
            ready = (approved_wide_snapshot(snapshot, session)
                     and snapshot.get("report") == report.as_posix()
                     and all((candidate / name).is_file() for name in LIVE_WIDE_FILES)
                     and (candidate / report).read_bytes().startswith(b"%PDF-"))
        except (OSError, TypeError, ValueError, KeyError):
            ready = False
        if not ready:
            print("Nifty 500 Delivery data did not pass the freshness and coverage checks; using Nifty 100 fallback.", flush=True)
            return False
        (out / "reports").mkdir(exist_ok=True)
        (candidate / report).replace(out / report)
        for name in (*LIVE_WIDE_FILES[1:], LIVE_WIDE_FILES[0]):
            (candidate / name).replace(out / name)
        m = snapshot["metrics"]
        print(f"Nifty 500 Delivery {session}: {m['received']}/{m['universe']} shortlisted stocks "
              f"evaluated; {m['liquidity_received']}/{m['eligibility_universe']} EQ intake. "
              f"PDF ready. Snapshot status: {snapshot['status']}.", flush=True)
        return True


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--date", type=date.fromisoformat, help="Isolated historical scan at completed session close")
    p.add_argument("--out", type=Path, default=Path("."), help="Output root; replay nests under delivery_replay/DATE")
    p.add_argument("--symbols", help="Explicit fixed universe; comma separated NSE cash-equity tickers")
    p.add_argument("--max-symbols", type=int, help="Maximum deep-analysis shortlist (default 300; Nifty 500: 500)")
    p.add_argument("--nifty500", action="store_true", help="Isolated Nifty 500 Delivery validation; never writes the live output")
    p.add_argument("--refresh-universe", action="store_true", help="Fetch the official universe list instead of only the bundled fallback")
    p.add_argument("--all-eq", action="store_true", help="Research the broader NSE cash-equity list instead of Nifty 100 (much slower)")
    p.add_argument("--_wide-candidate", action="store_true", help=argparse.SUPPRESS)
    a = p.parse_args()
    max_requested = a.max_symbols
    if a._wide_candidate and (a.date or a.symbols or a.all_eq or a.nifty500 or a.refresh_universe):
        p.error("Live candidate cannot be combined with another mode")
    if a.nifty500 and (a.symbols or a.all_eq):
        p.error("--nifty500 cannot be combined with --symbols or --all-eq")
    if a.max_symbols is None:
        a.max_symbols = 500 if a.nifty500 or a._wide_candidate else 300
    if not 1 <= a.max_symbols <= 1000:
        p.error("--max-symbols must be from 1 to 1000")
    now = pd.Timestamp.now(tz=scr.IST)
    known_holidays = read_json(Path(__file__).resolve().parent / "exchange_holidays.json", {})
    holidays = set(known_holidays)
    recent = latest_session(now, holidays)
    day = a.date or recent
    if day > recent or not trading_days(day, day, holidays):
        p.error("Choose a completed NSE session")
    if day < recent - timedelta(days=380):
        p.error("Older sessions lack enough warm-up in the free two-year source window")
    live_wide = a.refresh_universe and not (a.symbols or a.all_eq or a.nifty500 or a.date)
    fallback = False
    if live_wide and any(h.startswith(f"{day.year}-") for h in holidays):
        if try_live_nifty500(a.out, day, max_requested):
            return
        fallback = True
    index_members = {}
    if a.nifty500 or a._wide_candidate:
        try:
            index_members = fetch_nifty500()
        except (OSError, ValueError) as exc:
            p.error(f"Nifty 500 constituent list unavailable: {exc}")
        universe = sorted(symbol for symbol, row in index_members.items() if row["series"] == "EQ")
        source = "NSE Indices Nifty 500 (current official constituent list; EQ scoring only)"
    elif a.symbols:
        universe = list(dict.fromkeys(x.strip().upper() for x in a.symbols.split(",") if x.strip()))
        if not universe or any(not re.fullmatch(r"[A-Z0-9&._-]+", symbol) for symbol in universe):
            p.error("Supply valid NSE stock symbols")
        source = "Explicitly supplied symbol list"
    elif a.all_eq:
        try:
            universe, source = scr.load_nse_equity_symbols(refresh=a.refresh_universe and not a.date)
        except SystemExit as exc:
            print(exc, flush=True)
            universe, source = [], "NSE universe unavailable"
    else:
        universe, source = nifty100_universe(refresh=a.refresh_universe and not a.date)
    if a.nifty500:
        out = a.out / "delivery_nifty500_validation" / day.isoformat()
    elif a.date:
        out = a.out / "delivery_replay" / day.isoformat()
    elif a.symbols:
        scoped_snapshot = read_json(a.out / FILES[0], {})
        if a.out.resolve() == Path(".").resolve() or (scoped_snapshot and not scoped_snapshot.get("scoped")):
            token = hashlib.sha256(",".join(sorted(universe)).encode()).hexdigest()[:10]
            out = a.out / "delivery_scoped" / token
        else:
            out = a.out
    else:
        out = a.out
    out.mkdir(parents=True, exist_ok=True)
    calendar_verified = any(h.startswith(f"{day.year}-") for h in holidays)
    snap_path, hist_path, event_path, outcome_path = [out / f for f in FILES]
    old_snapshot = read_json(snap_path, {})
    if (not a.date and isinstance(old_snapshot, dict) and old_snapshot.get("session", "") > day.isoformat()):
        p.error("Refusing to overwrite a newer delivery snapshot")
    coverage = {}
    # Live shortlist uses the preceding 20 sessions' traded value; never includes the signal
    # day's turnover. Historical eligibility uses data ending at the replay date.
    age = (recent - day).days
    screen_period = "2y" if age > 320 else "1y" if age > 55 else "3mo"
    scan_enabled = calendar_verified or bool(a.date)
    # Nifty 100 or a fixed list can reuse one download for liquidity and technicals.
    quotes = fetch(universe, screen_period if a.all_eq else "2y") if scan_enabled else {}
    for sym, frame in quotes.items():
        value = preceding_turnover(validate(frame, day), day, holidays)
        if value is not None:
            coverage[sym] = value
    shortlist = sorted((s for s, t in coverage.items() if t >= MIN_TURNOVER),
                       key=lambda s: (-coverage[s], s))[:a.max_symbols]
    history = [] if a.date else read_history(hist_path)
    old_outcomes = [] if a.date else read_json(outcome_path, [])
    closed = {(r["sym"], r["session"]) for r in old_outcomes
              if r["status"] in ("resolved", "neither")
              and r.get("price_hit", {}).get("threshold_pct") == PRICE_HIT_PCT
              and r["price_hit"].get("status") in ("hit", "miss")}
    tracking = {r["symbol"] for r in history if (r["symbol"], r.get("session") or r["time_ist"][:10]) not in closed}
    targets = set(shortlist) | tracking
    if not scan_enabled:
        data = {}
    elif a.all_eq:
        data = fetch(sorted(targets), "2y")
    else:
        data = {sym:quotes[sym] for sym in targets if sym in quotes}
        data.update(fetch(sorted(targets - set(universe)), "2y"))
    benchmark = fetch_benchmark() if scan_enabled else None
    company_names = nse_company_names()
    company_names.update({symbol: row["name"] for symbol, row in index_members.items()})
    snapshot = scan(universe, shortlist, data, benchmark, day, holidays, now,
                    liquidity_received=len(coverage), source=source,
                    turnover_by_symbol=coverage, company_names=company_names)
    if index_members:
        add_nifty500_lookup_entries(snapshot, index_members)
    if fallback:
        snapshot["metrics"]["nifty500_fallback"] = True
    snapshot["replay"] = bool(a.date)
    snapshot["scoped"] = bool(a.symbols or a.nifty500)
    if a.date:
        snapshot["replay_scope"] = "Point-in-time price inputs; not point-in-time NSE membership."
    if not calendar_verified:
        snapshot["calendar_warning"] = "Exchange holidays for this year are unverified."
        if not scan_enabled:
            snapshot["metrics"]["reason"] = "WAIT: verified NSE exchange calendar required for this year."
    add_news(snapshot, pd.Timestamp.now(tz=scr.IST))
    if not a.date:
        history = update_history(hist_path, history, snapshot)
    outcomes = (compute_outcomes(history, old_outcomes, data, day, holidays) if scan_enabled else old_outcomes
                ) if not a.date else []
    summary = performance(outcomes, day)
    report = Path("reports") / f"delivery_report_{day.isoformat()}.pdf"
    build_pdf(snapshot, outcomes, summary, out / report)
    snapshot["report"] = report.as_posix()
    health_path = out / "delivery_status.json"
    previous_health = read_json(health_path, {}) or {}
    ready = snapshot["status"] != "WAIT"
    write_json(health_path, {"status": snapshot["status"], "heartbeat_ist": snapshot["time_ist"],
                            "last_successful_scan_ist": snapshot["time_ist"] if ready else previous_health.get("last_successful_scan_ist"),
                            "last_error": None if ready else snapshot["metrics"]["reason"],
                            "session": day.isoformat()})
    write_json(outcome_path, outcomes)
    write_json(out / "delivery_performance.json", summary)
    write_json(event_path, make_events(read_json(event_path, []), snapshot, outcomes, old_outcomes))
    if not a.date:
        from success_boxes import delivery_days
        previous = old_snapshot.get("box_days", {})
        snapshot["box_days"] = delivery_days(history, data, day, holidays, previous) if ready else previous
    write_json(snap_path, snapshot)
    print(f"Delivery {day}: {snapshot['status']} | {snapshot['metrics']['reason']} | {out / report}")


if __name__ == "__main__":
    main()
