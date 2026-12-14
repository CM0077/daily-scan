#!/usr/bin/env python3
"""End-of-day PDF: every BUY signal of the day with its price at signal time, at 12:00, 15:15 and the 15:30 close.

    python report.py                 # today's report -> reports/signals_report_YYYY-MM-DD.pdf
    python report.py --date 2026-12-14

Prices are the close of the last completed 5-minute candle at or before each time (Yahoo data).
Research only. No orders are placed.
"""
from __future__ import annotations

import argparse
import time
from datetime import datetime, time as dtime
from pathlib import Path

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
                or (datetime.combine(day, FINAL_CHECK) - scr.price_at(data.get(s), day, FINAL_CHECK)[1]
                    .tz_localize(None)).total_seconds() > 360)]
        if not late or now.time() >= dtime(15, 40) or now.time() < CLOSE_CHECK:
            break
        print(f"Attempt {attempt}: 15:30 closing price not yet available for {len(late)} stock(s); waiting 45 s...")
        time.sleep(45)
    return data


def money(x) -> str:
    return f"{x:,.2f}"


def build_rows(buys: pd.DataFrame, data: dict, day) -> list[dict]:
    rows = []
    for _, r in buys.iterrows():
        sym, hhmm = r["symbol"], str(r["time_ist"])[11:16]
        sig_time = datetime.strptime(hhmm, "%H:%M").time()
        df = data.get(sym)
        entry = float(r["entry"])

        def point(at: dtime):
            if sig_time >= at:
                return {"kind": "after"}
            hit = scr.price_at(df, day, at)
            if hit is None:
                return {"kind": "none"}
            price, end = hit
            lag = (datetime.combine(day, at) - end.tz_localize(None).to_pydatetime()).total_seconds() / 60
            return {"kind": "ok", "price": price, "chg": (price / entry - 1) * 100,
                    "asof": f"{end:%H:%M}" if lag > 0 else ""}

        rows.append({
            "sym": sym, "time": hhmm, "entry": entry, "stop": float(r["stop"]),
            "t1": float(r["target1"]), "t2": float(r["target2"]),
            "p12": point(NOON), "p315": point(CLOSE_CHECK), "p330": point(FINAL_CHECK),
            "result": scr.signal_outcome(df, day, hhmm, float(r["stop"]), float(r["target1"]),
                                         float(r["target2"]), FINAL_CHECK),
        })
    return rows


def build_pdf(rows: list[dict], day, out: Path) -> None:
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
        story.append(Paragraph("No BUY signals were generated today.", body))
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

    final = [r["p330"] for r in rows if r["p330"]["kind"] == "ok"]
    noon = [r["p12"] for r in rows if r["p12"]["kind"] == "ok"]
    up = sum(1 for p in final if p["chg"] > 0)
    parts = [f"<b>{len(rows)}</b> BUY signal(s)"]
    if final:
        parts.append(f"at 3:30 PM close: <b>{up}</b> up, <b>{len(final) - up}</b> down, average "
                     f"<b>{sum(p['chg'] for p in final) / len(final):+.2f}%</b> vs signal price")
    if noon:
        parts.append(f"at 12:00 PM: average <b>{sum(p['chg'] for p in noon) / len(noon):+.2f}%</b> "
                     f"({len(noon)} signal(s) given before noon)")
    story += [Paragraph(" &nbsp;|&nbsp; ".join(parts), body), Spacer(1, 4 * mm)]

    header = ["#", "Stock", "Signal time", "Initial buy (Rs)", "12:00 price (Rs)", "Change",
              "3:15 price (Rs)", "Change", "3:30 close (Rs)", "Change", "Stop", "Target 1", "Target 2", "Result by close"]
    table = [[Paragraph(h, head) for h in header]]
    for i, r in enumerate(rows, start=1):
        table.append([
            Paragraph(str(i), cell), Paragraph(f"<b>{r['sym']}</b>", cell), Paragraph(r["time"], cell),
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
    notes = [
        "Signal price is the price the screener showed when the signal was logged. 12:00 PM, 3:15 PM and 3:30 PM prices are the close of "
        "the last completed 5-minute candle at or before that time; where Yahoo's data lagged, the candle time used is shown as 'as of'.",
        "Result by close uses 5-minute highs and lows after the signal. If one candle touches both the stop and a target, the stop is assumed first.",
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

    buys = scr.read_buys(day)
    symbols = sorted(set(buys["symbol"])) if not buys.empty else []
    print(f"{len(buys)} BUY signal(s) logged on {day}.")
    data = fetch_5m(symbols, day) if symbols else {}
    rows = build_rows(buys, data, day) if symbols else []

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f"signals_report_{day.isoformat()}.pdf"
    build_pdf(rows, day, out)
    import json
    (out_dir / f'outcomes_{day.isoformat()}.json').write_text(json.dumps(rows, default=str), encoding='utf-8')
    print(f"Report saved: {out}")


if __name__ == "__main__":
    main()
