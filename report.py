#!/usr/bin/env python3
"""End-of-day PDF: every BUY signal of the day with its price at signal time, at 12:00, 15:15 and the 15:30 continuous-session reference.

    python report.py                 # today's report -> reports/signals_report_YYYY-MM-DD.pdf
    python report.py --date 2026-12-14

Prices are the close of the last completed 5-minute candle at or before each time (Yahoo data).
Research only. No orders are placed.
"""
from __future__ import annotations

import argparse
import json
import math
import time
from datetime import datetime, time as dtime
from pathlib import Path
from xml.sax.saxutils import escape

import pandas as pd
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

import nse_live_screener as scr

NOON, CLOSE_CHECK, FINAL_CHECK = dtime(12, 0), dtime(15, 15), dtime(15, 30)
GREEN, RED, GREY = "#1a7f37", "#c62828", "#777777"


def fetch_5m(symbols: list[str], day) -> dict[str, pd.DataFrame]:
    """Download 5-minute candles; for today's report, retry briefly until the 15:25-15:30 closing candle is available."""
    today = pd.Timestamp.now(tz=scr.IST).date()
    data: dict[str, pd.DataFrame] = {}
    for attempt in range(1, 5):
        data = {}
        for i in range(0, len(symbols), 40):
            try:
                data.update(scr.download_yahoo_batch(symbols[i:i + 40], interval="5m", period="1mo"))
            except Exception as exc:
                print(f"Yahoo batch failed: {str(exc)[:150]}")
        if day != today:
            break
        now = pd.Timestamp.now(tz=scr.IST)
        late = [s for s in symbols if (scr.price_at(data.get(s), day, FINAL_CHECK) is None
                or scr.price_at(data.get(s), day, FINAL_CHECK)[1] != pd.Timestamp(datetime.combine(day, FINAL_CHECK), tz=scr.IST))]
        if not late or attempt == 4 or now.time() >= dtime(15, 40) or now.time() < CLOSE_CHECK:
            break
        print(f"Attempt {attempt}: 15:30 closing price not yet available for {len(late)} stock(s); waiting 45 s...")
        time.sleep(45)
    return data


def money(x) -> str:
    return f"{x:,.2f}"


def session_index(day, start: dtime, end: dtime) -> pd.DatetimeIndex:
    return pd.date_range(pd.Timestamp(datetime.combine(day, start), tz=scr.IST),
                         pd.Timestamp(datetime.combine(day, end), tz=scr.IST),
                         freq=scr.CANDLE, inclusive="left")


def quality_frame(df: pd.DataFrame | None, *, for_replay=False) -> pd.DataFrame | None:
    """Only use ordered, finite, correctly time-zoned price rows."""
    if df is None or df.empty or not isinstance(df.index, pd.DatetimeIndex):
        return None
    columns = ["high", "low", "close", "open", "volume"] if for_replay else ["high", "low", "close"]
    if df.index.tz is None or not set(columns).issubset(df.columns):
        return None
    df = df.tz_convert(scr.IST).sort_index()
    df = df.loc[~df.index.duplicated(keep="last")].copy()
    df[columns] = df[columns].apply(pd.to_numeric, errors="coerce")
    valid = df[columns].apply(lambda c: c.map(math.isfinite)).all(axis=1)
    prices = [key for key in columns if key != "volume"]
    valid &= df["high"].ge(df[["low", "close"]].max(axis=1)) & df["low"].le(df["close"])
    if for_replay:
        valid &= df["open"].between(df["low"], df["high"]) & df["volume"].ge(0)
    return df.loc[valid & df[prices].gt(0).all(axis=1)]


def technical_context(df, day, hhmm: str) -> dict:
    """Reconstruct indicator evidence known at the signal; never substitute current news."""
    if df is None or "volume" not in df.columns:
        return {}
    when = pd.Timestamp(f"{day.isoformat()} {hhmm}", tz=scr.IST)
    prior = scr.completed(df, when)
    opens = session_index(day, dtime(9, 15), scr.OR_END)
    if prior.empty or not opens.isin(prior.index).all():
        return {}
    d = scr.add_indicators(prior)
    last = d.iloc[-1]
    if last.name + scr.CANDLE != when.floor("5min"):
        return {}
    rvol = scr.rel_volume(d, day, last.name.time())
    raw = {"opening_range_high": prior.loc[opens, "high"].max(), "vwap": last["vwap"],
           "adx": last["adx"], "rsi": last["rsi"], "rvol": rvol, "atr": last["atr"],
           "macd_hist": last["macd_hist"], "ema9": last["ema9"], "ema20": last["ema20"],
           "ema50": last["ema50"]}
    out = {k: round(float(v), 5) for k, v in raw.items() if v is not None and math.isfinite(v)}
    if "rvol" in out and "adx" in out:
        out["setup"] = ("RVOL >= 2x" if out["rvol"] >= 2 else "RVOL < 2x") + (
            " / ADX >= 25" if out["adx"] >= 25 else " / ADX < 25")
    return out


def outcome_details(df, day, hhmm: str, stop: float, t1: float, t2: float,
                    *, available_at: pd.Timestamp, opening_range_high=None) -> dict:
    close = pd.Timestamp(datetime.combine(day, FINAL_CHECK), tz=scr.IST)
    available = min(available_at, close)
    start = pd.Timestamp(f"{day.isoformat()} {hhmm}", tz=scr.IST).ceil("5min")
    expected = pd.date_range(start, close, freq=scr.CANDLE, inclusive="left") if start < close else []
    if df is None or not len(expected):
        return {"result": "No data", "status": "missing", "missing_candles": len(expected),
                "false_breakout": None}
    not_yet = expected[expected + scr.CANDLE > available]
    due = expected[expected + scr.CANDLE <= available]
    missing = int((~due.isin(df.index)).sum())
    if missing or len(not_yet):
        detail = "Missing candles" if missing else "Session incomplete"
        return {"result": detail, "status": "missing" if missing else "pending",
                "missing_candles": missing, "false_breakout": None}
    # The existing rule resolves both stop and target in one candle conservatively.
    result = scr.signal_outcome(df.loc[expected], day, hhmm, stop, t1, t2, FINAL_CHECK)
    false_breakout = None
    if opening_range_high is not None:
        false_breakout = False
        for candle in df.loc[expected].itertuples():
            if candle.high >= t1:
                break
            if candle.close <= opening_range_high:
                false_breakout = True
                break
            if candle.low <= stop:
                break
    return {"result": result, "status": "neither" if result == "Open" else "resolved",
            "missing_candles": 0, "false_breakout": false_breakout}


def build_rows(buys: pd.DataFrame, data: dict, day, *, signal_context=None, available_at=None) -> list[dict]:
    rows = []
    signal_context = signal_context or {}
    available_at = available_at if available_at is not None else pd.Timestamp.now(tz=scr.IST)
    for _, r in buys.iterrows():
        sym, hhmm = r["symbol"], str(r["time_ist"])[11:19]
        sig_time = dtime.fromisoformat(hhmm)
        df = quality_frame(data.get(sym))
        entry, stop, t1, t2 = (float(r[k]) for k in ("entry", "stop", "target1", "target2"))
        if not all(math.isfinite(v) for v in (entry, stop, t1, t2)) or not 0 < stop <= entry < t1 <= t2:
            continue
        def point(at: dtime):
            if sig_time > at:
                return {"kind": "after"}
            if pd.Timestamp(datetime.combine(day, at), tz=scr.IST) > available_at:
                return {"kind": "none"}
            hit = scr.price_at(df, day, at)
            if hit is None:
                return {"kind": "none"}
            price, end = hit
            if end < pd.Timestamp(datetime.combine(day, sig_time), tz=scr.IST):
                return {"kind": "none"}
            lag = (datetime.combine(day, at) - end.tz_localize(None).to_pydatetime()).total_seconds() / 60
            return {"kind": "ok", "price": price, "chg": (price / entry - 1) * 100,
                    "asof": f"{end:%H:%M}" if lag > 0 else ""}
        technical = technical_context(df, day, hhmm)
        stored = signal_context.get(sym, {})
        if not isinstance(stored, dict):
            stored = {}
        supplied = stored.get("technical", {})
        if isinstance(supplied, dict):
            for field in ("rvol", "adx", "rsi", "vwap", "opening_range_high"):
                value = supplied.get(field)
                if isinstance(value, (int, float)) and math.isfinite(value):
                    technical[field] = value
        if "rvol" in technical and "adx" in technical:
            technical["setup"] = ("RVOL >= 2x" if technical["rvol"] >= 2 else "RVOL < 2x") + (
                " / ADX >= 25" if technical["adx"] >= 25 else " / ADX < 25")
        headline = stored.get("news_headline") or r.get("news_headline")
        rows.append({
            "sym": sym, "time": hhmm, "entry": entry, "stop": stop, "t1": t1, "t2": t2,
            "p12": point(NOON), "p315": point(CLOSE_CHECK), "p330": point(FINAL_CHECK),
            "technical": technical, "news_headline": headline if isinstance(headline, str) and headline.strip() else None,
            **outcome_details(df, day, hhmm, stop, t1, t2, available_at=available_at,
                              opening_range_high=technical.get("opening_range_high")),
        })
    return rows

def build_pdf(rows: list[dict], day, out: Path, run_status: str = "unknown") -> None:
    styles = getSampleStyleSheet()
    cell = ParagraphStyle("cell", parent=styles["Normal"], fontSize=8.5, leading=10.5)
    cellr = ParagraphStyle("cellr", parent=cell, alignment=2)
    head = ParagraphStyle("head", parent=cell, textColor=colors.white, fontName="Helvetica-Bold", alignment=1)
    small = ParagraphStyle("small", parent=styles["Normal"], fontSize=7.5, leading=9.5, textColor=colors.HexColor(GREY))
    body = ParagraphStyle("body", parent=styles["Normal"], fontSize=9.5, leading=13)

    doc = SimpleDocTemplate(str(out), pagesize=landscape(A4), leftMargin=14 * mm, rightMargin=14 * mm,
                            topMargin=12 * mm, bottomMargin=12 * mm,
                            title=f"NSE BUY signals {day.isoformat()}", author="NSE intraday screener")
    story = [Paragraph(f"NSE Intraday Screener &mdash; BUY Signal Report", styles["Title"]),
             Paragraph(f"{day:%A, %d %B %Y} &nbsp;|&nbsp; generated {pd.Timestamp.now(tz=scr.IST):%d %b %Y, %H:%M} IST "
                       f"&nbsp;|&nbsp; Yahoo Finance 5-minute data", body), Spacer(1, 5 * mm)]

    if not rows:
        story.append(Paragraph("No BUY signals were recorded. An empty log does not show that the scan ran successfully.", body))
        story.append(Paragraph(f"Recorded scanner state: {escape(run_status)}", body))
        doc.build(story)
        return

    def colour_pct(p):
        if p["kind"] != "ok":
            return "&mdash;"
        c = GREEN if p["chg"] >= 0 else RED
        return f'<font color="{c}"><b>{p["chg"]:+.2f}%</b></font>'

    def price_cell(p):
        if p["kind"] == "after":
            return Paragraph('&mdash;<br/><font size="6.5" color="%s">signal came later</font>' % GREY, cellr)
        if p["kind"] == "none":
            return Paragraph("n/a", cellr)
        extra = f'<br/><font size="6.5" color="{GREY}">as of {p["asof"]}</font>' if p["asof"] else ""
        return Paragraph(money(p["price"]) + extra, cellr)

    final = [r["p330"] for r in rows if r["p330"]["kind"] == "ok" and not r["p330"].get("asof")]
    noon = [r["p12"] for r in rows if r["p12"]["kind"] == "ok" and not r["p12"].get("asof")]
    up = sum(p["chg"] > 0 for p in final)
    down = sum(p["chg"] < 0 for p in final)
    parts = [f"<b>{len(rows)}</b> BUY signal(s)"]
    if final:
        parts.append(f"at 3:30 PM continuous-session end: <b>{up}</b> up, <b>{down}</b> down, <b>{len(final) - up - down}</b> flat, average "
                     f"<b>{sum(p['chg'] for p in final) / len(final):+.2f}%</b> vs signal price")
    if noon:
        parts.append(f"at 12:00 PM: average <b>{sum(p['chg'] for p in noon) / len(noon):+.2f}%</b> "
                     f"({len(noon)} signal(s) given before noon)")
    story += [Paragraph(" &nbsp;|&nbsp; ".join(parts), body), Spacer(1, 4 * mm)]

    header = ["#", "Stock", "Signal time", "Initial buy (Rs)", "12:00 price (Rs)", "Change",
              "3:15 price (Rs)", "Change", "3:30 ref. (Rs)", "Change", "Stop", "Target 1", "Target 2", "Result by 3:30"]
    table = [[Paragraph(h, head) for h in header]]
    for i, r in enumerate(rows, start=1):
        table.append([
            Paragraph(str(i), cell), Paragraph(f"<b>{escape(str(r['sym']))}</b>", cell), Paragraph(r["time"], cell),
            Paragraph(money(r["entry"]), cellr),
            price_cell(r["p12"]), Paragraph(colour_pct(r["p12"]), cellr),
            price_cell(r["p315"]), Paragraph(colour_pct(r["p315"]), cellr),
            price_cell(r["p330"]), Paragraph(colour_pct(r["p330"]), cellr),
            Paragraph(money(r["stop"]), cellr), Paragraph(money(r["t1"]), cellr), Paragraph(money(r["t2"]), cellr),
            Paragraph(r["result"], cell),
        ])
    widths = [7, 19, 13, 20, 20, 14, 20, 14, 20, 14, 17, 17, 17, 24]
    scale = (landscape(A4)[0] - 28 * mm) / sum(w * mm for w in widths)
    t = Table(table, colWidths=[w * mm * scale for w in widths], repeatRows=1)
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1f3a5f")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f2f5f9")]),
        ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#c9d1dc")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    story += [t, Spacer(1, 5 * mm)]
    counts = {key: sum(r.get("status") == key for r in rows)
              for key in ("resolved", "neither", "pending", "missing")}
    story.append(Paragraph("Outcome coverage: " + ", ".join(f"{key} {value}" for key, value in counts.items()), body))
    story.append(Spacer(1, 4 * mm))
    for r in rows:
        tech = r.get("technical", {})
        hn = r.get("news_headline")
        if not tech and not hn:
            continue
        details = ", ".join(f"{key.upper()} {tech[key]:.2f}" for key in ("rvol", "adx", "rsi", "vwap") if key in tech)
        story.append(Paragraph(f"<b>{escape(str(r['sym']))}</b>: {escape(details or 'Technical values unavailable')}. "
                               f"{escape('Recorded news: ' + hn if hn else 'No contemporaneous headline recorded.')}", small))
    story.append(Spacer(1, 3 * mm))
    notes = [
        "Signal price is the price the screener showed when the signal was logged. 12:00 PM, 3:15 PM and 3:30 PM prices are the close of "
        "the last completed 5-minute candle at or before that time; where Yahoo's data lagged, the candle time used is shown as 'as of'.",
        "The 3:30 PM value is a Yahoo end-of-continuous-session reference, not the official exchange closing price.",
        "Result by 3:30 uses 5-minute highs and lows after the signal. If one candle touches both the stop and a target, the stop is assumed first.",
        "Only BUY signals are listed; SELL setups, if any, are left out. Data is free, unofficial Yahoo Finance data and may be delayed or incomplete. "
        "Research only, not investment advice; the screener never places orders.",
    ]
    story += [Paragraph(n, small) for n in notes]
    doc.build(story)


def main() -> None:
    ap = argparse.ArgumentParser(description="Build the end-of-day BUY signal PDF.")
    ap.add_argument("--date", help="YYYY-MM-DD (default: today, IST)")
    ap.add_argument("--out", default="reports", help="output folder")
    args = ap.parse_args()
    day = (datetime.strptime(args.date, "%Y-%m-%d").date() if args.date
           else pd.Timestamp.now(tz=scr.IST).date())

    if day > pd.Timestamp.now(tz=scr.IST).date():
        ap.error("Cannot report a future date")
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    try:
        context = json.loads((out_dir / f"signal_context_{day}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        context = {}
    if not isinstance(context, dict):
        context = {}
    buys = scr.read_buys(day)
    symbols = sorted(set(buys["symbol"])) if not buys.empty else []
    print(f"{len(buys)} BUY signal(s) logged on {day}.")
    data = fetch_5m(symbols, day) if symbols else {}
    rows = build_rows(buys, data, day) if symbols else []

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f"signals_report_{day.isoformat()}.pdf"
    status = "historical/scan status not recorded"
    try:
        h = json.loads(Path("system_status.json").read_text(encoding="utf-8"))
        if str(h.get("heartbeat_ist", ""))[:10] == day.isoformat():
            status = h.get("status", status)
    except (OSError, ValueError, TypeError):
        pass
    build_pdf(rows, day, out, run_status=status)
    outcomes = out_dir / f"outcomes_{day.isoformat()}.json"
    tmp = outcomes.with_suffix(".tmp")
    tmp.write_text(json.dumps(rows, default=str, allow_nan=False), encoding="utf-8")
    tmp.replace(outcomes)
    print(f"Report saved: {out}")


if __name__ == "__main__":
    main()
