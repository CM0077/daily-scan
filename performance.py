import json
from pathlib import Path
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from collections import Counter
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table
from reportlab.lib.styles import getSampleStyleSheet
from xml.sax.saxutils import escape

def main():
    root = Path(__file__).resolve().parent / "reports"
    root.mkdir(exist_ok=True)
    today = datetime.now(ZoneInfo("Asia/Kolkata")).date()
    summary = {}
    for label, start in [("daily", today), ("weekly", today-timedelta(days=today.weekday())), ("monthly", today.replace(day=1)), ("90-day", today-timedelta(days=89)), ("180-day", today-timedelta(days=179)), ("365-day", today-timedelta(days=364))]:
        rows = []
        days = 0
        for p in sorted(root.glob("outcomes_*.json")):
            day = datetime.strptime(p.stem[9:], "%Y-%m-%d").date()
            if start <= day <= today:
                rows.extend(json.loads(p.read_text()))
                days += 1
        counts = Counter(str(r.get("result", "Unknown")) for r in rows)
        hits = sum(counts[k] for k in ("Target 1 hit","Target 2 hit","T1 hit, then stop"))
        measured = hits + counts["Stop hit"] + counts["Open"]
        moves = [r["p330"]["chg"] for r in rows if r.get("p330", {}).get("kind") == "ok" and not r["p330"].get("asof")]
        summary[label] = {"signals":len(rows), "report_days":days, "outcomes":dict(counts), "average_close_change":sum(moves)/len(moves) if moves else None, "close_samples":len(moves), "target_hit_rate":100*hits/measured if measured else None, "measured":measured, "target_hits":hits}
        styles = getSampleStyleSheet()
        story = [Paragraph(f"NSE {label.title()} signal performance", styles["Title"]), Paragraph(f"{start} to {today} | {days} recorded report days | {len(rows)} signals", styles["Normal"]), Spacer(1,12)]
        story.append(Paragraph(f"Target hits: {hits}/{measured} measured outcomes (not realized trade returns).", styles["Normal"]))
        story.append(Table([["Recorded outcome","Count"]]+[[escape(k),v] for k,v in sorted(counts.items())]))
        story.append(Paragraph("Recorded Yahoo candle outcomes, not actual executed trades. Missing sessions are not counted as successful or unsuccessful.", styles["Normal"]))
        SimpleDocTemplate(str(root / f"{label}_performance_{start}.pdf")).build(story)
    (root / "performance.json").write_text(json.dumps(summary), encoding="utf-8")

if __name__ == "__main__":
    main()
