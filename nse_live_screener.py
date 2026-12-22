#!/usr/bin/env python3
"""NSE intraday screener: all main-board EQ symbols -> liquidity shortlist -> top signals.

Data: Yahoo Finance via yfinance (free, unofficial and potentially delayed/incomplete).
Execution: manual only in the user's broker app (e.g. Groww). This script never places orders.

Default workflow:
  1) Download NSE's current main-board equity EQ-series symbol list.
  2) Check daily Yahoo data for the full list and rank by average traded value.
  3) Download 5-minute candles for the most liquid symbols (default 300).
  4) Apply Nifty + stock filters and show up to 10 highest-scoring setups.
  5) Fetch one concise Yahoo news headline for each BUY candidate.

Cloud mode (--cloud): scans every 5 minutes from the 09:30 entry window and stops at 15:30 IST; report.py then builds the PDF.

Console output is intentionally kept simple: GREEN = BUY, RED = NO TRADE,
YELLOW = WAIT because market data is unavailable or incomplete.

IMPORTANT: Yahoo intraday data is not guaranteed live, complete or available for every NSE symbol.
A scan is not complete if downloads are skipped or data coverage is inadequate. No auto-trading.
"""

from __future__ import annotations

import argparse
import csv
import json
import shutil
import io
import logging
import os
import re
import sys
import time
from datetime import datetime, time as dtime, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

from screener_status import event, heartbeat, read_json, write_json
from session_calendar import session_status

IST = "Asia/Kolkata"
NSE_EQUITY_CSV = "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv"
UNIVERSE_CACHE = Path("nse_equity_universe.csv")
LOG_FILE = "signals_log.csv"

# Existing technical rules retained from the user's original screener.
MIN_RVOL = 1.5
ADX_MIN = 20
LONG_RSI = (55, 70)
SHORT_RSI = (30, 45)
T1_R, T2_R = 2.0, 3.0
MAX_RISK_ATR = 1.5
MAX_EXTENSION_ATR = 1.0
OR_END = dtime(9, 30)
FIRST_ENTRY, LAST_ENTRY = dtime(9, 20), dtime(14, 30)
FIRST_SIGNAL = FIRST_ENTRY
ORB_FIRST_SIGNAL = dtime(9, 35)
EARLY_MAX_AGE = 5
EARLY_SHORTLIST = 60
EARLY_SETUP = "EARLY_5M"
ORB_SETUP = "ORB_15M"
SESSION_END = dtime(15, 30)   # cloud run stops here; the PDF report is built right after
SKIP_SYMBOLS = {"GUJVICTORY", "TANFACIND"}   # Yahoo has no data for these (see yahoo_download.log)
CANDLE = pd.Timedelta(minutes=5)

# Yahoo download controls. The full official EQ list is checked on daily bars;
# 5-minute scanning is focused on the most liquid stocks to limit throttling.
DAILY_BATCH_SIZE = 80
INTRADAY_BATCH_SIZE = 60
DEFAULT_INTRADAY_SHORTLIST = 300
MIN_AVG_TURNOVER_CRORE = 2.0
MIN_DATA_COVERAGE = 0.60
MIN_DAILY_COVERAGE = 0.60
MAX_FEED_AGE_MINUTES = 25

# Small fixed sample is used only for the synthetic demo mode.
DEMO_UNIVERSE = [
    "RELIANCE", "HDFCBANK", "ICICIBANK", "INFY", "TCS", "SBIN", "BHARTIARTL", "ITC", "LT",
    "KOTAKBANK", "AXISBANK", "HINDUNILVR", "BAJFINANCE", "BAJAJFINSV", "MARUTI", "M&M",
    "SUNPHARMA", "TITAN", "ASIANPAINT", "ULTRACEMCO", "NTPC", "POWERGRID", "ONGC",
    "TATASTEEL", "JSWSTEEL", "HINDALCO", "ADANIENT", "ADANIPORTS", "HCLTECH", "WIPRO",
    "TECHM", "COALINDIA", "CIPLA", "DRREDDY", "APOLLOHOSP", "GRASIM", "INDUSINDBK",
    "SBILIFE", "HDFCLIFE", "BPCL", "TRENT", "ETERNAL", "SHRIRAMFIN", "BEL", "TATACONSUM",
    "EICHERMOT", "NESTLEIND", "BAJAJ-AUTO", "JIOFIN", "HEROMOTOCO",
]

# Console colours for Windows Command Prompt / Windows Terminal.
def enable_console_colours() -> bool:
    if os.environ.get("NO_COLOR"):
        return False
    if os.environ.get("FORCE_COLOR"):   # cloud logs are not a terminal but do show colours
        return True
    if os.name == "nt":
        try:
            import ctypes
            kernel32 = ctypes.windll.kernel32
            handle = kernel32.GetStdHandle(-11)
            mode = ctypes.c_uint()
            if kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
                return bool(kernel32.SetConsoleMode(handle, mode.value | 0x0004))
        except Exception:
            return False
    return bool(getattr(sys.stdout, "isatty", lambda: False)())


# Keep technical Yahoo/download warnings out of the main dashboard, but retain
# them in a local diagnostic file so failures are not silently discarded.
_YAHOO_LOG = Path("yahoo_download.log")
for _logger_name in ("yfinance", "peewee", "urllib3", "requests"):
    _logger = logging.getLogger(_logger_name)
    _logger.setLevel(logging.WARNING)
    _logger.propagate = False
    if not any(getattr(h, "_screener_file_handler", False) for h in _logger.handlers):
        _handler = logging.FileHandler(_YAHOO_LOG, encoding="utf-8")
        _handler.setLevel(logging.WARNING)
        _handler.setFormatter(logging.Formatter("%(asctime)s %(name)s %(levelname)s: %(message)s"))
        _handler._screener_file_handler = True
        _logger.addHandler(_handler)

USE_COLOUR = enable_console_colours()
RESET = "\033[0m"
BOLD = "\033[1m"
GREEN = "\033[1;37;42m"
RED = "\033[1;37;41m"
YELLOW = "\033[1;33m"
YELLOW_BG = "\033[1;30;43m"
CYAN = "\033[1;36m"


def colour(text: str, code: str) -> str:
    return f"{code}{text}{RESET}" if USE_COLOUR else text


def render_wait(reason: str, timestamp=None) -> None:
    """Simple yellow status: the data cannot safely support a trading decision."""
    print("\n" + "=" * 68)
    if timestamp is not None:
        try:
            print(f"NSE INTRADAY SCREENER  |  {timestamp:%d %b %Y, %H:%M} IST")
        except Exception:
            print("NSE INTRADAY SCREENER")
    else:
        print("NSE INTRADAY SCREENER")
    print("=" * 68)
    print(colour("  YELLOW  |  WAIT — DO NOT TRADE", YELLOW_BG))
    print("  Market data is missing, incomplete or too old.")
    short_reason = " ".join(str(reason).split())
    if len(short_reason) > 145:
        short_reason = short_reason[:142].rstrip() + "..."
    print(f"  Reason: {short_reason}")
    print("=" * 68)


NEWS_CACHE: dict[str, tuple[float, dict]] = {}
NEWS_CACHE_SECONDS = 15 * 60


SECTOR_KEYS = {"technology":"it","healthcare":"pharma","basic-materials":"metal",
               "real-estate":"realty","energy":"energy","consumer-defensive":"fmcg"}
SECTOR_CACHE = {}


def get_stock_sector(symbol):
    """Yahoo classification and closest tracked index, never inferred from price."""
    if symbol not in SECTOR_CACHE:
        try:
            import yfinance as yf
            info = yf.Ticker(f"{symbol}.NS").get_info()
            key, industry = info.get("sectorKey"), info.get("industryKey", "")
            index = SECTOR_KEYS.get(key)
            if industry in {"auto-manufacturers", "auto-parts", "auto-truck-dealerships"}:
                index = "auto"
            elif industry in {"banks-regional", "banks-diversified"}:
                index = "bank"
            SECTOR_CACHE[symbol] = {"name":info.get("sector"), "index_key":index}
        except Exception:
            return None
    return SECTOR_CACHE[symbol]


def get_stock_news(symbol: str) -> dict:
    """Get latest Yahoo Finance headlines for a BUY candidate; never stop the screener."""
    cached = NEWS_CACHE.get(symbol)
    now_mono = time.monotonic()
    if cached and now_mono - cached[0] < NEWS_CACHE_SECONDS:
        return cached[1]

    try:
        import yfinance as yf
        ticker = yf.Ticker(f"{symbol}.NS")
        try:
            articles = ticker.get_news(count=3, tab="news")
        except (AttributeError, TypeError):
            articles = getattr(ticker, "news", []) or []

        results = []
        for item in articles or []:
            if not isinstance(item, dict):
                continue
            content = item.get("content") if isinstance(item.get("content"), dict) else item
            title = content.get("title") or item.get("title")
            if not title:
                continue
            provider = content.get("provider") or item.get("publisher") or item.get("provider")
            if isinstance(provider, dict):
                publisher = provider.get("displayName") or provider.get("name") or "Yahoo Finance source"
            else:
                publisher = str(provider) if provider else "Yahoo Finance source"
            published = (content.get("pubDate") or content.get("displayTime")
                         or item.get("pubDate") or item.get("providerPublishTime"))
            published_text = "time not provided"
            if published:
                try:
                    stamp = pd.to_datetime(published, utc=True, errors="coerce")
                    published_text = (stamp.tz_convert(IST).strftime("%d %b %Y, %H:%M IST")
                                      if not pd.isna(stamp) else str(published))
                except Exception:
                    published_text = str(published)
            link_value = (content.get("canonicalUrl") or content.get("clickThroughUrl")
                          or item.get("link") or item.get("url"))
            link = link_value.get("url", "") if isinstance(link_value, dict) else str(link_value or "")
            results.append({"title": str(title).strip(), "publisher": publisher,
                            "published": published_text, "link": link})
        result = {"status": "available", "articles": results[:2]} if results else {
            "status": "none", "articles": []}
    except Exception as exc:
        result = {"status": "error", "articles": [], "error": str(exc)[:180]}

    NEWS_CACHE[symbol] = (now_mono, result)
    return result


def normalize(df: pd.DataFrame) -> pd.DataFrame:
    """Normalize OHLCV columns and timestamps to Asia/Kolkata."""
    needed = ["open", "high", "low", "close", "volume"]
    work = df.copy()
    work.columns = [str(c).lower() for c in work.columns]
    work = work[needed].copy()
    idx = pd.to_datetime(work.index)
    work.index = idx.tz_localize(IST) if idx.tz is None else idx.tz_convert(IST)
    for col in needed:
        work[col] = pd.to_numeric(work[col], errors="coerce")
    work = work.dropna(subset=["open", "high", "low", "close"])
    return work[~work.index.duplicated()].sort_index()


def extract_ticker_frame(raw: pd.DataFrame, ticker: str) -> pd.DataFrame | None:
    if raw is None or raw.empty:
        return None
    try:
        if isinstance(raw.columns, pd.MultiIndex):
            if ticker in raw.columns.get_level_values(0):
                part = raw[ticker].copy()
            elif ticker in raw.columns.get_level_values(-1):
                part = raw.xs(ticker, axis=1, level=-1).copy()
            else:
                return None
        else:
            part = raw.copy()
        rename = {"Open": "open", "High": "high", "Low": "low",
                  "Close": "close", "Volume": "volume"}
        part = part.rename(columns=rename)
        if not all(c in part.columns for c in ["open", "high", "low", "close", "volume"]):
            return None
        part = part[["open", "high", "low", "close", "volume"]].dropna(subset=["close"])
        if part.empty:
            return None
        return normalize(part)
    except Exception:
        return None


def load_nse_equity_symbols(refresh: bool = True) -> tuple[list[str], str]:
    """Read current NSE main-board security list and keep ordinary EQ-series shares."""
    import requests

    csv_bytes = None
    source_note = "official NSE CSV"
    if refresh:
        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
            "Accept": "text/csv,text/plain,*/*",
            "Referer": "https://www.nseindia.com/",
        }
        try:
            response = requests.get(NSE_EQUITY_CSV, headers=headers, timeout=25)
            response.raise_for_status()
            if len(response.content) > 1000 and b"SYMBOL" in response.content[:5000].upper():
                csv_bytes = response.content
                UNIVERSE_CACHE.write_bytes(csv_bytes)
        except Exception as exc:
            print(colour(f"NSE symbol-list refresh failed: {str(exc)[:150]}", YELLOW))

    if csv_bytes is None and UNIVERSE_CACHE.exists():
        csv_bytes = UNIVERSE_CACHE.read_bytes()
        source_note = "cached NSE CSV (refresh failed)"
    if csv_bytes is None:
        raise SystemExit(
            "Could not download the NSE equity list and no cached list exists. "
            "Check internet access, then run again. The script will not pretend a 50-stock list is 'all NSE'."
        )

    try:
        table = pd.read_csv(io.BytesIO(csv_bytes))
        table.columns = [str(c).strip().upper() for c in table.columns]
        if "SYMBOL" not in table.columns or " SERIES" in table.columns:
            table.columns = [c.strip() for c in table.columns]
        if "SYMBOL" not in table.columns or "SERIES" not in table.columns:
            raise ValueError(f"Unexpected NSE CSV columns: {list(table.columns)[:10]}")
        table["SYMBOL"] = table["SYMBOL"].astype(str).str.strip().str.upper()
        table["SERIES"] = table["SERIES"].astype(str).str.strip().str.upper()
        # Main-board EQ-series ordinary shares only; exclude funds/trust units by company name.
        eligible = table["SERIES"].eq("EQ")
        name_col = next((c for c in table.columns if "NAME OF COMPANY" in c), None)
        if name_col:
            not_common_stock = table[name_col].astype(str).str.contains(
                r"\bETF\b|EXCHANGE TRADED FUND|\bREIT\b|\bINVIT\b", case=False, regex=True, na=False
            )
            eligible &= ~not_common_stock
        symbols = table.loc[eligible, "SYMBOL"].dropna().unique().tolist()
        symbols = [s for s in symbols if re.fullmatch(r"[A-Z0-9&._-]+", s) and s not in ({"NIFTY", "NIFTY50"} | SKIP_SYMBOLS)]
        if not symbols:
            raise ValueError("NSE CSV contained no EQ-series symbols.")
        return sorted(symbols), source_note
    except Exception as exc:
        raise SystemExit(f"Could not read NSE equity CSV: {exc}") from exc


def download_yahoo_batch(symbols: list[str], interval: str, period: str) -> dict[str, pd.DataFrame]:
    """Download one Yahoo batch, returning successful NSE symbol -> OHLCV DataFrame."""
    import yfinance as yf

    yahoo_tickers = [f"{s}.NS" for s in symbols]
    raw = yf.download(
        tickers=yahoo_tickers,
        period=period,
        interval=interval,
        group_by="ticker",
        auto_adjust=False,
        progress=False,
        threads=True,
        timeout=25,
        multi_level_index=True,
    )
    out = {}
    for symbol, ticker in zip(symbols, yahoo_tickers):
        frame = extract_ticker_frame(raw, ticker)
        if frame is not None and not frame.empty:
            out[symbol] = frame
    return out


def build_liquid_shortlist(all_symbols: list[str], max_symbols: int, min_turnover_cr: float,
                           as_of_date=None) -> tuple[list[str], int, int]:
    """Check daily data across all EQ shares, then shortlist by 20-session traded value.

    When as_of_date is supplied, only daily bars strictly before that date are used.
    """
    turnover: dict[str, float] = {}
    downloaded = 0
    total_batches = (len(all_symbols) + DAILY_BATCH_SIZE - 1) // DAILY_BATCH_SIZE
    for batch_no, start in enumerate(range(0, len(all_symbols), DAILY_BATCH_SIZE), start=1):
        batch = all_symbols[start:start + DAILY_BATCH_SIZE]
        progress = int(batch_no * 100 / total_batches)
        print(f"\rChecking NSE stocks for liquidity: {progress:3d}%", end="", flush=True)
        try:
            records = download_yahoo_batch(batch, interval="1d", period="3mo")
        except Exception as exc:
            print(colour(f"\nYahoo daily batch {batch_no} failed: {str(exc)[:120]}", YELLOW))
            continue
        for symbol, frame in records.items():
            daily = frame.copy()
            # Exclude the current/incomplete day, or avoid look-ahead for a historical snapshot.
            cutoff_date = as_of_date or pd.Timestamp.now(tz=IST).date()
            daily = daily[daily.index.date < cutoff_date]
            if daily.empty:
                continue
            traded_value = (daily["close"] * daily["volume"]).replace([np.inf, -np.inf], np.nan).dropna()
            traded_value = traded_value[traded_value > 0].tail(20)
            if len(traded_value) < 5:
                continue
            avg_value_cr = float(traded_value.mean() / 10_000_000)
            if avg_value_cr >= min_turnover_cr:
                turnover[symbol] = avg_value_cr
        downloaded += len(records)
        time.sleep(0.15)
    print("\rChecking NSE stocks for liquidity: 100%  Done.        ")
    if not turnover:
        raise SystemExit(
            "Yahoo returned no usable daily turnover data for the NSE EQ list. "
            "Try again later; the screener will not fall back silently to a small list."
        )
    ranked = sorted(turnover, key=turnover.get, reverse=True)
    shortlist = ranked[:max_symbols]
    print(f"NSE stocks: {len(all_symbols):,}  |  Yahoo daily data: {downloaded:,}  |  Intraday shortlist: {len(shortlist):,}")
    return shortlist, downloaded, len(all_symbols)


def fetch_intraday_yahoo(symbols: list[str]) -> tuple[dict[str, pd.DataFrame], int]:
    out: dict[str, pd.DataFrame] = {}
    batches = [symbols[i:i + INTRADAY_BATCH_SIZE] for i in range(0, len(symbols), INTRADAY_BATCH_SIZE)]
    for batch_no, batch in enumerate(batches, start=1):
        progress = int(batch_no * 100 / max(1, len(batches)))
        print(f"\rDownloading intraday data: {progress:3d}%", end="", flush=True)
        try:
            out.update(download_yahoo_batch(batch, interval="5m", period="1mo"))
        except Exception as exc:
            print(colour(f"\nYahoo intraday batch {batch_no} failed: {str(exc)[:150]}", YELLOW))
        time.sleep(0.2)
    print("\rDownloading intraday data: 100%  Done.        ")

    # Download Nifty separately; it is the market-direction filter.
    try:
        import yfinance as yf
        raw = yf.download(tickers=["^NSEI"], period="1mo", interval="5m", group_by="ticker",
                          auto_adjust=False, progress=False, threads=False, timeout=25,
                          multi_level_index=True)
        nifty = extract_ticker_frame(raw, "^NSEI")
        if nifty is not None:
            out["NIFTY"] = nifty
    except Exception as exc:
        print(colour(f"Nifty index download failed: {str(exc)[:150]}", YELLOW))
    return out, len(out) - (1 if "NIFTY" in out else 0)


def fetch_demo(symbols: list[str]) -> dict[str, pd.DataFrame]:
    """Synthetic data to test formatting and pipeline offline. NOT market prices."""
    rng = np.random.default_rng(5)
    days = pd.bdate_range(end="2026-12-11", periods=22)
    out = {}
    chosen = symbols[:50]
    for i, sym in enumerate(chosen + ["NIFTY"]):
        px = 25900.0 if sym == "NIFTY" else float(rng.uniform(300, 3000))
        trend = 0.0004 if (sym == "NIFTY" or i % 9 == 0) else (-0.0004 if i % 9 == 4 else 0.0)
        parts = []
        for day in days:
            today = day == days[-1]
            n = 24 if today else 75
            idx = pd.date_range(day.normalize() + pd.Timedelta(hours=9, minutes=15), periods=n,
                                freq="5min", tz=IST)
            ret = rng.normal(trend if today else 0.0, 0.0012, n)
            close = px * np.cumprod(1 + ret)
            open_ = np.r_[px, close[:-1]]
            high = np.maximum(open_, close) * (1 + np.abs(rng.normal(0, 0.0005, n)))
            low = np.minimum(open_, close) * (1 - np.abs(rng.normal(0, 0.0005, n)))
            vol = rng.lognormal(11, 0.4, n) * (2.2 if today and trend != 0 else 1.0)
            parts.append(pd.DataFrame({"open": open_, "high": high, "low": low,
                                       "close": close, "volume": vol}, index=idx))
            px = close[-1]
        out[sym] = pd.concat(parts)
    return out


def completed(df: pd.DataFrame, now: pd.Timestamp) -> pd.DataFrame:
    return df[df.index + CANDLE <= now]


def _wilder(values: pd.Series, period: int, start: int = 1) -> pd.Series:
    """Wilder smoothing with an arithmetic seed, not a first-value EMA seed."""
    out = pd.Series(np.nan, index=values.index, dtype=float)
    end = start + period
    if len(values) >= end and np.isfinite(values.iloc[start:end]).all():
        seeded = values.iloc[end-1:].copy()
        seeded.iloc[0] = values.iloc[start:end].mean()
        out.iloc[end-1:] = seeded.ewm(alpha=1 / period, adjust=False).mean().to_numpy()
    return out


def add_indicators(df: pd.DataFrame) -> pd.DataFrame:
    d = df.copy()
    c, h, l, v = d["close"], d["high"], d["low"], d["volume"]
    d["day"] = d.index.date
    pv = ((h + l + c) / 3 * v).groupby(d["day"]).cumsum()
    d["vwap"] = pv / v.groupby(d["day"]).cumsum().replace(0, np.nan)
    for n in (9, 20, 50):
        d[f"ema{n}"] = c.ewm(span=n, adjust=False).mean()
    period = 14
    delta = c.diff()
    gains = _wilder(delta.clip(lower=0), period)
    losses = _wilder(-delta.clip(upper=0), period)
    movement = gains + losses
    d["rsi"] = (100 * gains / movement.where(movement.gt(0))).mask(movement.eq(0), 0)
    macd = c.ewm(span=12, adjust=False).mean() - c.ewm(span=26, adjust=False).mean()
    d["macd_hist"] = macd - macd.ewm(span=9, adjust=False).mean()
    pc = c.shift()
    tr = pd.concat([h - l, (h - pc).abs(), (l - pc).abs()], axis=1).max(axis=1)
    d["atr"] = _wilder(tr, period)
    up_move, dn_move = h.diff(), -l.diff()
    plus_dm = pd.Series(np.where((up_move > dn_move) & (up_move > 0), up_move, 0.0), index=d.index)
    minus_dm = pd.Series(np.where((dn_move > up_move) & (dn_move > 0), dn_move, 0.0), index=d.index)
    def directional_sum(values):
        if len(values) < period:
            return pd.Series(np.nan, index=d.index, dtype=float)
        seeded = values.iloc[period-1:].copy()
        seeded.iloc[0] = values.iloc[1:period].sum() / period
        return seeded.ewm(alpha=1 / period, adjust=False).mean().reindex(d.index)
    plus, minus = directional_sum(plus_dm), directional_sum(minus_dm)
    total = plus + minus
    dx = (100 * (plus - minus).abs() / total.where(total.gt(0))).mask(total.eq(0), 0)
    d["adx"] = _wilder(dx, period, start=period)
    return d


def rel_volume(d: pd.DataFrame, today, upto: dtime) -> float | None:
    """Compare only sessions with all 5-minute volumes through the identical IST bar."""
    start = dtime(9, 15)
    if upto < start or upto > dtime(15, 25) or upto.second or upto.minute % 5:
        return None
    if d.empty or d.index.tz is None:
        return None
    zone = d.index.tz
    totals = {}
    for day, g in d.loc[d["day"] <= today].groupby("day"):
        if not g.index.is_unique:
            continue
        expected = pd.date_range(pd.Timestamp(datetime.combine(day, start), tz=zone),
                                 pd.Timestamp(datetime.combine(day, upto), tz=zone), freq=CANDLE)
        v = g["volume"].reindex(expected)
        if np.isfinite(v).all() and v.ge(0).all() and v.sum() > 0:
            totals[day] = float(v.sum())
    base = [totals[k] for k in sorted(totals) if k < today][-20:]
    if len(base) < 10 or today not in totals:
        return None
    return float(totals[today] / (sum(base) / len(base)))


def tick(x: float) -> float:
    return round(round(x / 0.05) * 0.05, 2)


def market_bias(nifty: pd.DataFrame | None, now: pd.Timestamp, support: float | None) -> str:
    if nifty is None:
        return "UNKNOWN"
    d = add_indicators(completed(nifty, now))
    if d.empty or d[["ema9", "ema20"]].iloc[-1].isna().any():
        return "UNKNOWN"
    last = d.iloc[-1]
    up = last["close"] > last["ema20"] and last["ema9"] > last["ema20"]
    dn = last["close"] < last["ema20"] and last["ema9"] < last["ema20"]
    if support:
        up = up and last["close"] > support
        dn = dn and last["close"] < support
    return "LONG" if up else "SHORT" if dn else "NEUTRAL"


def evaluate(sym: str, raw: pd.DataFrame, now: pd.Timestamp, sides: set[str]) -> dict | None:
    d = add_indicators(completed(raw, now))
    today = now.date()
    t, p = d[d["day"] == today], d[d["day"] < today]
    if p.empty or t.empty:
        return None
    # Skip a symbol if its most recent completed Yahoo candle is stale.
    symbol_candle_end = t.index[-1] + CANDLE
    if (now - symbol_candle_end).total_seconds() > MAX_FEED_AGE_MINUTES * 60:
        return None
    last = t.iloc[-1]
    required = ["vwap", "rsi", "macd_hist", "ema9", "ema20", "ema50", "adx", "atr"]
    if not np.isfinite(last[required].to_numpy(dtype=float)).all() or last["atr"] <= 0:
        return None
    yday = p[p["day"] == p["day"].iloc[-1]]
    pdh, pdl = yday["high"].max(), yday["low"].min()
    rv = rel_volume(d, today, last.name.time())
    if rv is None or rv < MIN_RVOL:
        return None
    px, atr = last["close"], last["atr"]
    # 09:20 is opening momentum, not a break of the incomplete 15-minute range.
    if FIRST_SIGNAL <= symbol_candle_end.time() < ORB_FIRST_SIGNAL:
        opening = pd.Timestamp(datetime.combine(today, dtime(9, 15)), tz=IST)
        expected = pd.date_range(opening, last.name, freq=CANDLE)
        if (not expected.isin(t.index).all() or symbol_candle_end != now
                or "BUY" not in sides or "open" not in t.columns):
            return None
        first = t.loc[opening]
        if len(expected) == 1:
            span = last["high"] - last["low"]
            opening_move = (span > 0 and px > last["open"] and
                            (px-last["low"])/span >= .70 and px-last["open"] <= MAX_EXTENSION_ATR*atr)
        else:
            opening_move = px > first["high"] and px-first["high"] <= MAX_EXTENSION_ATR*atr
        risk = max(atr, px-last["low"])
        if (opening_move and px > last["vwap"] and last["ema9"] > last["ema20"] > last["ema50"]
                and last["adx"] > ADX_MIN and LONG_RSI[0] <= last["rsi"] <= LONG_RSI[1]
                and last["macd_hist"] > 0 and risk <= MAX_RISK_ATR*atr
                and (pdh <= px or pdh-px >= T1_R*risk)):
            return {"sym":sym,"side":"BUY","enter":tick(px),"stop":tick(px-risk),
                    "t1":tick(px+T1_R*risk),"t2":tick(px+T2_R*risk),"setup":EARLY_SETUP,
                    "opening_high":float(first["high"]),"score":float(rv*last["adx"]),
                    "rvol":float(rv),"adx":float(last["adx"])}
        return None

    if symbol_candle_end.time() < ORB_FIRST_SIGNAL or len(t) < 4:
        return None
    orb = t[t.index.time < OR_END]
    if len(orb) < 3:
        return None
    or_hi, or_lo = orb["high"].max(), orb["low"].min()

    if "BUY" in sides and px > last["vwap"] and px > or_hi and px - or_hi <= MAX_EXTENSION_ATR * atr \
            and last["ema9"] > last["ema20"] > last["ema50"] and last["adx"] > ADX_MIN \
            and LONG_RSI[0] <= last["rsi"] <= LONG_RSI[1] and last["macd_hist"] > 0:
        risk = max(atr, px - last["low"])
        if risk <= MAX_RISK_ATR * atr and (pdh <= px or pdh - px >= T1_R * risk):
            return {"sym": sym, "side": "BUY", "enter": tick(px), "stop": tick(px - risk),
                    "t1": tick(px + T1_R * risk), "t2": tick(px + T2_R * risk),
                    "setup": ORB_SETUP, "score": float(rv * last["adx"]), "rvol": float(rv), "adx": float(last["adx"])}

    if "SELL" in sides and px < last["vwap"] and px < or_lo and or_lo - px <= MAX_EXTENSION_ATR * atr \
            and last["ema9"] < last["ema20"] < last["ema50"] and last["adx"] > ADX_MIN \
            and SHORT_RSI[0] <= last["rsi"] <= SHORT_RSI[1] and last["macd_hist"] < 0:
        risk = max(atr, last["high"] - px)
        if risk <= MAX_RISK_ATR * atr and (pdl >= px or px - pdl >= T1_R * risk):
            return {"sym": sym, "side": "SELL", "enter": tick(px), "stop": tick(px + risk),
                    "t1": tick(px - T1_R * risk), "t2": tick(px - T2_R * risk),
                    "setup": ORB_SETUP, "score": float(rv * last["adx"]), "rvol": float(rv), "adx": float(last["adx"])}
    return None


def scan(data: dict[str, pd.DataFrame], symbols: list[str], now: pd.Timestamp,
         support: float | None, ignore_market: bool, top: int) -> tuple[str, list[dict]]:
    bias = market_bias(data.get("NIFTY"), now, support)
    sides = {"LONG": {"BUY"}, "SHORT": {"SELL"}}.get(
        bias, {"BUY", "SELL"} if ignore_market else set())
    sigs = []
    early = FIRST_SIGNAL <= now.time() < ORB_FIRST_SIGNAL
    if early:
        # The early phase never bypasses the Nifty trend, even in an experimental local run.
        sides = {"BUY"} if bias == "LONG" else set()
        symbols = symbols[:EARLY_SHORTLIST]
    for sym in symbols:
        if sym in data and sides:
            try:
                candidate = evaluate(sym, data[sym], now, sides)
            except Exception:
                candidate = None
            if candidate:
                sigs.append(candidate)
    sigs.sort(key=lambda s: s["score"], reverse=True)
    return bias, sigs[:top]


def render(bias: str, sigs: list[dict], now: pd.Timestamp, label: str,
           news_enabled: bool = True) -> None:
    """Render a compact dashboard that is easy to read in Windows Command Prompt."""
    print("\n" + "=" * 88)
    print(f"NSE INTRADAY SCREENER  |  {now:%a %d %b %Y, %H:%M} IST")
    print(f"NIFTY: {bias}  |  DATA: {label}")
    print("=" * 88)

    if not sigs:
        print(colour("  RED  |  NO TRADE TODAY — DO NOT BUY", RED))
        print("  No stock passed every required filter. Protect your capital.")
        print("=" * 88)
        return

    buy_sigs = [s for s in sigs if s["side"] == "BUY"]
    sell_sigs = [s for s in sigs if s["side"] == "SELL"]
    if buy_sigs:
        print(colour(f"  GREEN  |  {len(buy_sigs)} BUY SETUP(S) FOUND", GREEN))
    elif sell_sigs:
        print(colour("  RED  |  NO BUY SETUP — SHORT SETUPS ONLY", RED))
    print("\n  TOP OPPORTUNITIES  (ranked by volume and trend strength)")
    header = f"  {'#':<3} {'STOCK':<14} {'SIDE':<6} {'ENTRY':>11} {'STOP':>11} {'TARGET 1':>11} {'TARGET 2':>11}"
    print(header)
    print("  " + "-" * 84)

    for rank, signal in enumerate(sigs, start=1):
        side = signal["side"]

        row = (f"  {rank:<3} {signal['sym']:<14} {side:<6} "
               f"{signal['enter']:>11.2f} {signal['stop']:>11.2f} "
               f"{signal['t1']:>11.2f} {signal['t2']:>11.2f}")
        print(colour(row, GREEN if side == "BUY" else RED))

    # Keep news brief: at most one headline per BUY candidate.
    if buy_sigs:
        print("\n  BUY STOCK NEWS")
        for signal in buy_sigs:
            sym = signal["sym"]
            if not news_enabled:
                print(colour(f"  {sym}: historical news not checked", YELLOW))
                continue
            news = get_stock_news(sym)
            signal["news"] = news
            if news["status"] == "available" and news["articles"]:
                article = news["articles"][0]
                headline = " ".join(article["title"].split())
                if len(headline) > 130:
                    headline = headline[:127].rstrip() + "..."
                print(colour(f"  {sym} | NEWS AVAILABLE", CYAN))
                print(f"    {headline}")
                print(f"    {article['publisher']} | {article['published']}")
                if article["link"]:
                    print(f"    {article['link'][:115]}")
            elif news["status"] == "none":
                print(colour(f"  {sym}: no headline found in Yahoo news", YELLOW))
            else:
                print(colour(f"  {sym}: news check unavailable", YELLOW))

    if sell_sigs:
        print(colour("\n  SELL rows are short setups, not BUY signals. Check Groww availability and risks.", RED))
    print("\n  Confirm prices in Groww before acting. No orders are placed automatically.")
    print("=" * 88)


def log_new(sigs: list[dict], now: pd.Timestamp, seen: set) -> None:
    new = [s for s in sigs if (now.date(), s["sym"], s["side"]) not in seen]
    if not new:
        return
    write_header = not os.path.exists(LOG_FILE)
    if not write_header:
        backup = Path("backups") / f"signals_{now:%Y-%m-%d}.csv"
        backup.parent.mkdir(exist_ok=True)
        if not backup.exists():
            shutil.copy2(LOG_FILE, backup)
    with open(LOG_FILE, "a", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        if write_header:
            writer.writerow(["time_ist", "symbol", "side", "entry", "stop", "target1", "target2", "score"])
        for s in new:
            writer.writerow([f"{now:%Y-%m-%d %H:%M:%S}", s["sym"], s["side"], s["enter"], s["stop"],
                             s["t1"], s["t2"], s["score"]])
            seen.add((now.date(), s["sym"], s["side"]))


def load_seen(day) -> set:
    """Signals already logged today, so a restarted run does not log them twice."""
    seen = set()
    try:
        if os.path.exists(LOG_FILE):
            log = pd.read_csv(LOG_FILE)
            for _, r in log.iterrows():
                if str(r["time_ist"])[:10] == day.isoformat():
                    seen.add((day, str(r["symbol"]), str(r["side"])))
    except Exception:
        pass
    return seen


def read_buys(day) -> pd.DataFrame:
    """BUY rows logged on `day` (SELL setups are left out on purpose)."""
    if not os.path.exists(LOG_FILE):
        return pd.DataFrame()
    log = pd.read_csv(LOG_FILE)
    if log.empty:
        return log
    log["time_ist"] = log["time_ist"].astype(str)
    log["symbol"] = log["symbol"].astype(str).str.strip()
    return log[(log["time_ist"].str[:10] == day.isoformat()) & (log["side"] == "BUY")].reset_index(drop=True)


def price_at(df, day, at: dtime):
    """Close of the last COMPLETED 5-min candle at or before `at` on `day`.
    Returns (price, candle_end_timestamp) or None when Yahoo has no candle by then."""
    if df is None or df.empty:
        return None
    target = pd.Timestamp(datetime.combine(day, at), tz=IST)
    part = df[(df.index.date == day) & (df.index + CANDLE <= target)]
    if part.empty:
        return None
    return float(part["close"].iloc[-1]), part.index[-1] + CANDLE


def signal_outcome(df, day, hhmm: str, stop: float, t1: float, t2: float, upto: dtime) -> str:
    """Walk the 5-min candles after the signal. If one candle touches both stop and a target,
    the stop is assumed to have come first (conservative)."""
    if df is None or df.empty:
        return "No data"
    start = pd.Timestamp(f"{day.isoformat()} {hhmm}", tz=IST).ceil("5min")
    end = pd.Timestamp(datetime.combine(day, upto), tz=IST)
    part = df[(df.index >= start) & (df.index + CANDLE <= end)].sort_index()
    # Do not infer order across a missing bar. It could have contained a stop.
    if part.empty or not part.index.is_unique or not pd.date_range(start, part.index[-1], freq=CANDLE).isin(part.index).all():
        return "No data"
    hit1 = False
    for _, c in part.iterrows():
        if c["low"] <= stop:
            return "T1 hit, then stop" if hit1 else "Stop hit"
        if c["high"] >= t2:
            return "Target 2 hit"
        if c["high"] >= t1:
            hit1 = True
    return "Target 1 hit" if hit1 else "Open"


def render_tracker(data: dict, now: pd.Timestamp) -> None:
    """Live P/L view of every BUY signal given today (entry vs latest completed candle)."""
    buys = read_buys(now.date())
    if buys.empty:
        return
    print("\n  TODAY'S BUY SIGNALS - LIVE TRACKER")
    print(f"  {'STOCK':<14} {'TIME':<6} {'ENTRY':>10} {'NOW':>10} {'CHANGE':>8}  STATUS")
    print("  " + "-" * 70)
    for _, r in buys.iterrows():
        sym, hhmm = r["symbol"], str(r["time_ist"])[11:19]
        frame = data.get(sym)
        done = completed_session(frame, now) if frame is not None else None
        if done is None or done.empty:
            print(f"  {sym:<14} {hhmm:<6} {r['entry']:>10.2f} {'n/a':>10}")
            continue
        last = float(done["close"].iloc[-1])
        chg = (last / float(r["entry"]) - 1) * 100
        status = signal_outcome(frame, now.date(), hhmm, float(r["stop"]), float(r["target1"]),
                                float(r["target2"]), now.time())
        row = f"  {sym:<14} {hhmm:<6} {r['entry']:>10.2f} {last:>10.2f} {chg:>+7.2f}%  {status}"
        print(colour(row, GREEN if chg >= 0 else RED))


def sleep_to_next_candle() -> None:
    now = pd.Timestamp.now(tz=IST)
    nxt = (now + timedelta(minutes=5 - now.minute % 5)).replace(second=20, microsecond=0)
    time.sleep(max(1.0, (nxt - now).total_seconds()))


def warm_next_session(args, now):
    holidays = read_json("exchange_holidays.json", {}) or {}
    next_days = [now.date() + timedelta(days=i) for i in range(1, 9)]
    trading = next((day for day in next_days if session_status(day, holidays)[0]), None)
    if trading is None:
        print("No next session in the verified NSE calendar; no shortlist cached.")
        return
    symbols, _ = load_nse_equity_symbols(refresh=not args.use_cached_universe)
    shortlist, received, total = build_liquid_shortlist(
        symbols, args.max_intraday_symbols, args.min_turnover_cr, as_of_date=trading)
    if shortlist and received / max(1, total) >= MIN_DAILY_COVERAGE:
        write_json("session_shortlist.json", {"date":trading.isoformat(), "symbols":shortlist,
                   "settings":[args.max_intraday_symbols, args.min_turnover_cr],
                   "prepared_at_ist":str(now)})
    else:
        print("Next-session shortlist was not cached: coverage below configured minimum.")


def opening_fallback_symbols(path=None):
    """Use the bundled verified Nifty 100 list only while the full shortlist is cold."""
    source = path or Path(__file__).resolve().parent / "config" / "nifty100_members.csv"
    try:
        with source.open(encoding="utf-8-sig", newline="") as f:
            return sorted({row.get("Symbol", "").strip().upper() for row in csv.DictReader(f)
                           if row.get("Series", "").strip().upper() == "EQ"
                           and re.fullmatch(r"[A-Za-z0-9&._-]+",row.get("Symbol","").strip())})
    except (OSError, csv.Error):
        return []


def run_yahoo(args) -> None:
    target_day = None
    if args.date:
        try:
            target_day = datetime.strptime(args.date, "%Y-%m-%d").date()
        except ValueError as exc:
            raise SystemExit("Invalid --date. Use YYYY-MM-DD, for example 2026-12-11.") from exc
        today_date = pd.Timestamp.now(tz=IST).date()
        if target_day > today_date:
            raise SystemExit("--date cannot be in the future.")
        if target_day < today_date - timedelta(days=28):
            raise SystemExit("Yahoo 5-minute history in this script is limited to the recent month. Choose a date within the last 28 calendar days.")
        if args.watch:
            raise SystemExit("Do not combine --date with --watch. Historical mode runs one snapshot.")

    if args.end and not target_day and pd.Timestamp.now(tz=IST).time() >= args.end:
        print(f"Session end ({args.end:%H:%M} IST) has already passed. Nothing to scan.")
        return

    if args.watch and not target_day:
        stamp = pd.Timestamp.now(tz=IST)
        heartbeat("STARTING", stamp, last_error=None)
        event("START", stamp, "System online", "Preparing the NSE liquidity shortlist.")
    print("\nNSE INTRADAY SCREENER")
    print("Loading NSE stocks and checking liquidity. This may take a few minutes...\n")
    shortlist = None
    cache = Path("session_shortlist.json")
    today = pd.Timestamp.now(tz=IST).date().isoformat()
    settings = [args.max_intraday_symbols, args.min_turnover_cr]
    if args.cloud and not target_day:
        cached = read_json(cache, {}) or {}
        if cached.get("date") == today and cached.get("settings") == settings:
            shortlist = cached.get("symbols")
    if not shortlist and args.watch and not target_day and pd.Timestamp.now(tz=IST).time() < ORB_FIRST_SIGNAL:
        opening_pool = opening_fallback_symbols()
        if opening_pool:
            try:
                provisional, ok, total = build_liquid_shortlist(
                    opening_pool, min(args.max_intraday_symbols, EARLY_SHORTLIST), args.min_turnover_cr)
            except SystemExit as exc:
                print(f"Early shortlist unavailable: {exc}", flush=True)
                provisional, ok, total = [], 0, 1
            if provisional and ok / max(1, total) >= MIN_DAILY_COVERAGE:
                stamp = pd.Timestamp.now(tz=IST)
                first = pd.Timestamp(datetime.combine(stamp.date(), FIRST_SIGNAL), tz=IST) + pd.Timedelta(seconds=5)
                provisional_seen = load_seen(stamp.date())
                if stamp < first:
                    print("Nifty 100 opening shortlist is ready. Waiting for the 09:20 check.", flush=True)
                    time.sleep((first-stamp).total_seconds())
                args.opening_scope = "Nifty 100 liquidity fallback"
                try:
                    while pd.Timestamp.now(tz=IST).time() < ORB_FIRST_SIGNAL:
                        try:
                            run_pass(args, provisional, None, provisional_seen)
                        except Exception as exc:
                            print(f"Opening scan failed; retrying at next candle: {str(exc)[:140]}", flush=True)
                            record_wait(pd.Timestamp.now(tz=IST),"Early scan failed; retrying at the next candle.")
                        if pd.Timestamp.now(tz=IST).time() < ORB_FIRST_SIGNAL:
                            sleep_to_next_candle()
                finally:
                    del args.opening_scope
                stamp = pd.Timestamp.now(tz=IST)
                record_wait(stamp,"Preparing the full shortlist for the confirmed opening-range setup.")
    while not shortlist:
        all_symbols, _ = load_nse_equity_symbols(refresh=not args.use_cached_universe)
        shortlist, daily_ok, total = build_liquid_shortlist(
            all_symbols, args.max_intraday_symbols, args.min_turnover_cr, as_of_date=target_day)
        daily_coverage = daily_ok / max(1, total)
        if shortlist and daily_coverage >= MIN_DAILY_COVERAGE:
            if args.cloud and not target_day:
                write_json(cache, {"date": today, "symbols": shortlist, "settings": settings})
            break
        reason = f"Yahoo daily data for {daily_ok}/{total} NSE EQ stocks; liquidity coverage is insufficient."
        stamp = pd.Timestamp.now(tz=IST)
        render_wait(reason, stamp)
        if not target_day:
            record_wait(stamp, reason)
        if not args.watch or (args.end and stamp.time() >= args.end):
            return
        shortlist = None
        sleep_to_next_candle()
    print("Universe: NSE main-board EQ shares. Five-minute checks: most liquid shortlist.")

    seen = set() if target_day else load_seen(pd.Timestamp.now(tz=IST).date())
    if args.watch and not target_day:
        now = pd.Timestamp.now(tz=IST)
        at = pd.Timestamp(datetime.combine(now.date(), FIRST_SIGNAL), tz=IST) + pd.Timedelta(seconds=5)
        if now < at:
            print("Shortlist ready. The first completed-candle check is after 09:20 IST.", flush=True)
            time.sleep((at-now).total_seconds())
    while True:
        try:
            run_pass(args, shortlist, target_day, seen)
        except Exception as exc:   # one bad pass must never end a whole trading day
            print(colour(f"\nScan pass failed, will retry next candle: {str(exc)[:200]}", YELLOW))
            if not target_day:
                stamp = pd.Timestamp.now(tz=IST)
                heartbeat("ERROR", stamp, last_error="Scanner pass failed; retrying automatically.")
                save_snapshot("WAIT", [], [], stamp, None, metrics={"reason": "Scanner pass failed."})
                event("ERROR", stamp, "Scanner error", "Scan failed; retrying at the next candle.")
        if not args.watch:
            break
        if args.end and pd.Timestamp.now(tz=IST).time() >= args.end:
            print(f"\nSession end {args.end:%H:%M} IST reached. Scanner stopped; no orders were placed.")
            break
        sleep_to_next_candle()


def watch_candidates(data, symbols, now, bias, signals, top):
    """Near-breakout candidates, never actionable BUY signals."""
    if bias != "LONG":
        return []
    excluded = {s["sym"] for s in signals}
    rows = []
    for sym in symbols:
        if sym in excluded or sym not in data:
            continue
        try:
            d = add_indicators(completed(data[sym], now))
            t = d[d["day"] == now.date()]
            if len(t) < 3 or now - (t.index[-1] + CANDLE) > pd.Timedelta(minutes=MAX_FEED_AGE_MINUTES):
                continue
            orb = t[t.index.time < OR_END]
            if len(orb) < 3:
                continue
            last = t.iloc[-1]
            px, high = float(last["close"]), float(orb["high"].max())
            rv = rel_volume(d, now.date(), last.name.time())
            if rv is not None and rv >= MIN_RVOL and px > last["vwap"] and last["ema9"] > last["ema20"] > last["ema50"] and 0 <= high-px <= last["atr"]:
                rows.append({"symbol":sym,"price":px,"breakout":high,"score":float(rv)})
        except Exception:
            continue
    return sorted(rows,key=lambda x:x["score"],reverse=True)[:top]


def save_snapshot(status, signals, watches, now, candle, breadth=None, charts=None, metrics=None):
    payload = {"status":status,"time_ist":str(now),"candle_end":str(candle) if candle is not None else None,"chart_time_basis":"candle_end",
               "signals":signals,"watches":watches,"breadth":breadth,"charts":charts or {}, "metrics":metrics or {}}
    write_json("market_snapshot.json", payload)


def record_wait(now, reason, candle=None, metrics=None):
    metrics = {**(metrics or {}), "reason": reason}
    save_snapshot("WAIT", [], [], now, candle, metrics=metrics)
    heartbeat("WAIT", now, last_error=reason, **metrics_status(metrics))
    event("DATA_WARNING", now, "Yahoo data warning", reason)


def metrics_status(metrics):
    return {k: metrics[k] for k in ("universe", "received", "missing", "delay_minutes") if k in metrics}


def completed_session(raw, now):
    done = completed(raw, now)
    return done[done.index.date == now.date()].between_time("09:15", "15:25")


def has_session_gaps(today):
    if today.empty:
        return True
    start = today.index[0].normalize() + pd.Timedelta(hours=9, minutes=15)
    expected = pd.date_range(start, today.index[-1], freq="5min")
    return len(expected.difference(today.index)) > 0


def persist_signal_context(sigs, now, seen):
    path = Path("reports") / f"signal_context_{now.date()}.json"
    items = read_json(path, {}) or {}
    new_buys = [s for s in sigs if s["side"] == "BUY" and (now.date(), s["sym"], "BUY") not in seen]
    for s in new_buys:
        articles = s.get("news", {}).get("articles", [])
        items[s["sym"]] = {"news_headline": articles[0].get("title") if articles else None,
                           "news": articles,
                           "entry_setup": s.get("setup",ORB_SETUP),
                           "technical": {"rvol":s["rvol"],"rsi":s["rsi"],"adx":s["adx"],
                                         **({"opening_range_high":s["breakout"]} if s.get("setup") != EARLY_SETUP else {})}}
    if new_buys:
        path.parent.mkdir(exist_ok=True)
        write_json(path, items)


def outcome_alerts(data, now):
    for _, row in read_buys(now.date()).iterrows():
        symbol = row["symbol"]
        frame = data.get(symbol)
        if frame is None:
            continue
        today = completed_session(frame, now)
        if has_session_gaps(today) or now - today.index[-1] - CANDLE > pd.Timedelta(minutes=MAX_FEED_AGE_MINUTES):
            continue
        result = signal_outcome(frame, now.date(), str(row["time_ist"])[11:19], float(row["stop"]),
                                float(row["target1"]), float(row["target2"]), min(now.time(), SESSION_END))
        for include, kind, title in (
            (result in {"Target 1 hit", "Target 2 hit", "T1 hit, then stop"}, "TARGET1", "Target 1 reached"),
            (result == "Target 2 hit", "TARGET2", "Target 2 reached"),
            (result in {"Stop hit", "T1 hit, then stop"}, "STOP", "Stop hit"),
        ):
            if include:
                event(kind, now, title, f"{symbol}: {result} on completed Yahoo candles.", symbol)


def rank_for_publication(signals, top):
    """Keep the existing featured limit, but retain every qualifying BUY."""
    ranked = sorted(signals, key=lambda signal: (-float(signal["score"]), signal["sym"]))
    featured = ranked[:top]
    extra = [signal for signal in ranked[top:] if signal["side"] == "BUY"]
    return {"featured": featured, "published": featured + extra}


def run_pass(args, shortlist: list[str], target_day, seen: set, *, clock=None) -> None:
    now_ist = clock or (lambda: pd.Timestamp.now(tz=IST))
    if not target_day:
        heartbeat("SCANNING", now_ist(), universe=len(shortlist))
    request_at = now_ist()
    early_request = not target_day and request_at.time() < ORB_FIRST_SIGNAL
    if early_request:
        shortlist = shortlist[:EARLY_SHORTLIST]
    data, intraday_ok = fetch_intraday_yahoo(shortlist)
    now = (pd.Timestamp(datetime.combine(target_day, dtime(14, 30)), tz=IST)
           if target_day else now_ist())
    nifty = data.get("NIFTY")
    if target_day:
        if nifty is None or intraday_ok / max(1, len(shortlist)) < MIN_DATA_COVERAGE:
            render_wait("Historical data coverage is insufficient.", now)
            return
        bias, sigs = scan(data, shortlist, now, args.support or None, args.ignore_market, args.top)
        render(bias, sigs, now, f"HISTORICAL SNAPSHOT ({target_day.isoformat()}) — RESEARCH ONLY", news_enabled=False)
        print("Historical 14:30 snapshot only; not a backtest.")
        return

    metrics = {"universe": len(shortlist), "received": 0, "downloaded": intraday_ok, "missing": len(shortlist),
               "phase": "EARLY" if early_request else "OPENING_RANGE",
               "scope": getattr(args,"opening_scope","NSE liquidity shortlist")}
    today_nifty = completed_session(nifty, now) if nifty is not None else None
    if today_nifty is None or today_nifty.empty:
        record_wait(now, "No completed Yahoo Nifty 5-minute candles for this session.", metrics=metrics)
        return
    last_end = today_nifty.index[-1] + CANDLE
    age = max(0., (now - last_end).total_seconds() / 60)
    metrics["delay_minutes"] = round(age, 2)
    if age > MAX_FEED_AGE_MINUTES or has_session_gaps(today_nifty):
        record_wait(now, "Nifty candles are stale or missing inside the session.", last_end, metrics)
        return
    if early_request and now.time() >= ORB_FIRST_SIGNAL:
        record_wait(now, "Early window has ended. Loading the full opening-range shortlist.", last_end, metrics)
        return
    if now.time() < FIRST_SIGNAL or last_end.time() < FIRST_SIGNAL:
        record_wait(now, "Waiting for the first completed 09:15–09:20 candle.", last_end, metrics)
        return
    if early_request and age > EARLY_MAX_AGE:
        record_wait(now, "Yahoo’s first candles arrived too late for an early BUY.", last_end, metrics)
        return
    if not early_request and last_end.time() < ORB_FIRST_SIGNAL:
        record_wait(now, "Waiting for the 09:35 opening-range confirmation candle.", last_end, metrics)
        return

    available, sessions, movers, charts = {"NIFTY": nifty}, {}, [], {}
    in_entry = args.any_time or FIRST_ENTRY <= now.floor("min").time() <= LAST_ENTRY
    needs_volume_baseline = in_entry and last_end.time() >= FIRST_ENTRY
    missing_baseline = 0
    breadth = dict(up=0, down=0, flat=0, universe=len(shortlist))
    for sym in shortlist:
        raw = data.get(sym)
        if raw is None:
            continue
        # Keep every stock on the same verified Nifty closing-bar boundary.
        today = completed_session(raw, last_end)
        prior = raw[raw.index.date < now.date()]
        if prior.empty or has_session_gaps(today) or today.index[-1] + CANDLE < last_end:
            continue
        if needs_volume_baseline:
            price_volume = raw.loc[raw.index + CANDLE <= last_end, ["volume"]].copy()
            price_volume["day"] = price_volume.index.date
            if rel_volume(price_volume, now.date(), today.index[-1].time()) is None:
                missing_baseline += 1
                continue
        a, z = float(prior["close"].iloc[-1]), float(today["close"].iloc[-1])
        if not np.isfinite(a) or a <= 0 or not np.isfinite(z):
            continue
        available[sym], sessions[sym] = raw, today
        breadth["up" if z > a else "down" if z < a else "flat"] += 1
        movers.append(dict(symbol=sym, change=100*(z/a-1), price=z, turnover=float((today.close*today.volume).sum())))
    metrics.update(received=len(sessions), missing=len(shortlist)-len(sessions), relative_volume_missing=missing_baseline, completion_pct=round(100*len(sessions)/max(1,len(shortlist)),1))
    if len(sessions)/max(1,len(shortlist)) < MIN_DATA_COVERAGE:
        record_wait(now, f"Only {len(sessions)}/{len(shortlist)} stocks had eligible candles and volume history.", last_end, metrics)
        outcome_alerts(data, now)
        return

    bias = market_bias(nifty, last_end, args.support or None)
    # Early and confirmed setups are distinct; the timing guards above reject stale early bars.
    can_signal = in_entry
    sigs, all_sigs = [], []
    if can_signal:
        bias, all_sigs = scan(available, shortlist, last_end, args.support or None, args.ignore_market, len(shortlist))
        ranked = rank_for_publication(all_sigs, args.top)
        sigs = ranked["published"]
        featured_buys = {s["sym"] for s in ranked["featured"] if s["side"] == "BUY"}
        render(bias, ranked["featured"], now, "YAHOO DATA — DELAYED/UNVERIFIED; RESEARCH ONLY")
        for sig in sigs:
            sig["time_ist"] = str(now)
            if sig["side"] == "BUY":
                early = sig.get("setup") == EARLY_SETUP
                sig["checklist"] = {k: True for k in ("vwap", "ema", "rvol", "rsi", "macd", "adx", "nifty")}
                sig["checklist"]["opening_move" if early else "orb"] = True
                sig["checklist"]["nifty"] = bias == "LONG"
                frame = sessions[sig["sym"]]
                last = add_indicators(completed(available[sig["sym"]], last_end)).iloc[-1]
                sig["breakout"] = sig["opening_high"] if early else float(frame[frame.index.time < OR_END].high.max())
                sig["rsi"] = float(last.rsi)
                sig["current_price"] = float(last.close)
                if (now.date(), sig["sym"], "BUY") not in seen:
                    if sig["sym"] in featured_buys:
                        sig["sector"] = get_stock_sector(sig["sym"])
                    event("BUY", now, ("Early BUY" if early else "Opening-range BUY")+" – research only", f"{sig['sym']} entry ₹{sig['enter']:.2f}. Manual execution only.", sig["sym"])
                elif sig["sym"] in SECTOR_CACHE:
                    sig["sector"] = SECTOR_CACHE[sig["sym"]]
        persist_signal_context(sigs, now, seen)
        log_new(sigs, now, seen)
    all_watches = watch_candidates(available, shortlist, last_end, bias, all_sigs, len(shortlist)) if in_entry and last_end.time() >= OR_END else []
    watches = all_watches
    for watch in watches[:args.top]:
        event("WATCH", now, "WATCH – near breakout", f"{watch['symbol']} is approaching its opening range. Not a BUY signal.", watch["symbol"])
    selected = {x["sym"] for x in sigs} | {x["symbol"] for x in watches} | set(read_buys(now.date()).get("symbol", []))
    for sym in selected.intersection(sessions):
        charts[sym] = [{"time":str(t + CANDLE),"price":float(v)} for t,v in sessions[sym]["close"].items() if np.isfinite(v)]
    classification = {s["sym"] for s in all_sigs} | {w["symbol"] for w in all_watches}
    buys = sum(x["side"] == "BUY" for x in all_sigs)
    status = ("BUY" if buys else "DO NOT BUY") if can_signal else "WAIT"
    if status == "DO NOT BUY":
        event("DO_NOT_BUY", now, "No BUY setup", "No stock qualified in the verified shortlist on this scan.")
    metrics.update(bias=bias, buy_count=buys if can_signal else None, watch_count=len(all_watches),
                   rejected_count=len(sessions)-len(classification) if can_signal else None,
                   gainers=sorted(movers,key=lambda x:x["change"],reverse=True)[:5],
                   losers=sorted(movers,key=lambda x:x["change"])[:5],
                   active=sorted(movers,key=lambda x:x["turnover"],reverse=True)[:5],
                   reason="Outside the entry window; tracking prior signals." if not can_signal else "")
    save_snapshot(status, sigs, watches, now, last_end, breadth, charts, metrics)
    heartbeat("ONLINE", now, last_successful_scan_ist=str(now), last_error=None, **metrics_status(metrics))
    render_tracker(available, now)
    outcome_alerts(data, now)

def run_demo(args) -> None:
    data = fetch_demo(DEMO_UNIVERSE)
    nifty = data.get("NIFTY")
    now = nifty.index[-1] + CANDLE if nifty is not None else pd.Timestamp.now(tz=IST)
    bias, sigs = scan(data, DEMO_UNIVERSE, now, None, args.ignore_market, args.top)
    render(bias, sigs, now, "DEMO DATA, NOT REAL", news_enabled=False)
    print("\nDEMO TEST ONLY — sample prices, not real market data.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Broad-universe NSE intraday screener (Yahoo data; Groww manual execution only).")
    parser.add_argument("--source", choices=["yahoo", "demo"], default="yahoo")
    parser.add_argument("--watch", action="store_true", help="repeat scans after each 5-minute candle (may trigger Yahoo rate limits)")
    parser.add_argument("--support", type=float, default=0, help="optional Nifty support; 0 disables the hardcoded level check")
    parser.add_argument("--top", type=int, default=10, help="number of highest-ranked qualifying setups to display (default 10)")
    parser.add_argument("--date", help="historical Yahoo snapshot date (YYYY-MM-DD), within the recent 28 days; research only")
    parser.add_argument("--max-intraday-symbols", type=int, default=DEFAULT_INTRADAY_SHORTLIST,
                        help=f"maximum liquid symbols to scan on 5-minute candles (default {DEFAULT_INTRADAY_SHORTLIST})")
    parser.add_argument("--min-turnover-cr", type=float, default=MIN_AVG_TURNOVER_CRORE,
                        help="minimum 20-session average daily traded value in crore rupees (default 2)")
    parser.add_argument("--end", help="stop watching at this IST time (HH:MM), e.g. 15:30")
    parser.add_argument("--cloud", action="store_true", help="unattended cloud run: --watch, stop at 15:30 IST")
    parser.add_argument("--any-time", action="store_true", help="ignore the 09:30-14:30 entry-time rule; does not create out-of-hours data")
    parser.add_argument("--ignore-market", action="store_true", help="allow both sides when Nifty bias is neutral/unknown")
    parser.add_argument("--use-cached-universe", action="store_true", help="do not refresh the NSE EQ symbol list")
    parser.add_argument("--prepare-next-session", action="store_true", help="after close, warm the next session's liquidity shortlist")
    args = parser.parse_args()
    if args.cloud:
        args.watch = True
        args.end = args.end or f"{SESSION_END:%H:%M}"
    if args.end:
        try:
            args.end = datetime.strptime(args.end, "%H:%M").time()
        except ValueError:
            parser.error("--end must look like 15:15")

    if args.date and args.source != "yahoo":
        parser.error("--date is only supported with --source yahoo")
    if args.top < 1 or args.top > 50:
        parser.error("--top must be between 1 and 50")
    if args.max_intraday_symbols < 20:
        parser.error("--max-intraday-symbols must be at least 20")
    if args.min_turnover_cr < 0:
        parser.error("--min-turnover-cr cannot be negative")
    if args.prepare_next_session:
        now = pd.Timestamp.now(tz=IST)
        if args.source != "yahoo" or args.date or now.time() < dtime(15, 45):
            parser.error("--prepare-next-session requires Yahoo, no historical date, and 15:45 IST or later")
        warm_next_session(args, now)
    elif args.source == "demo":
        if args.watch:
            parser.error("--watch is not supported in demo mode")
        run_demo(args)
    else:
        run_yahoo(args)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nStopped by user. No orders were placed.")
