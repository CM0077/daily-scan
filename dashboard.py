"""Local read-only dashboard. Run: python dashboard.py"""
import csv
import json
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
PAGE = """<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>NSE PRO SCREENER</title><style>
body{background:#101722;color:#e4eaf3;font:15px system-ui;margin:0;padding:28px}h1{font-size:26px;margin:0}p{color:#aab8cc}header,section{background:#192433;border:1px solid #304055;border-radius:12px;padding:20px;margin-bottom:18px}.stats{display:flex;gap:20px;flex-wrap:wrap}.stats div{flex:1;min-width:140px}strong{font-size:24px;display:block}small{color:#aab8cc}table{width:100%;border-collapse:collapse;white-space:nowrap}td,th{text-align:left;padding:12px;border-bottom:1px solid #304055}th{color:#aab8cc}.buy{color:#65e6a4}.sell{color:#ff8585}.scroll{overflow:auto}button{background:#304055;color:white;border:0;border-radius:6px;padding:10px;cursor:pointer}</style></head><body>
<header><h1>NSE PRO SCREENER</h1><p>Signal history · Yahoo Finance · Manual execution only</p><div class="stats"><div><small>Scheduled session (IST)</small><strong id="market">—</strong></div><div><small>BUY signals today</small><strong id="buys">—</strong></div><div><small>Latest logged signal today</small><strong id="latest">—</strong></div></div><p id="clock"></p><p>Session status is clock-based; exchange holidays are not verified. Logged prices are not live quotes.</p></header>
<section><h2>Latest scan</h2><p id="scan">No scan snapshot</p><div id="watch"></div></section><section><button onclick="refresh()">Refresh</button><p id="status" role="status">Loading signal history…</p><div class="scroll"><table><thead><tr><th>Time IST</th><th>Stock</th><th>Signal</th><th>Entry ₹</th><th>Stop ₹</th><th>Target 1 ₹</th><th>Target 2 ₹</th><th>Score</th></tr></thead><tbody id="rows"></tbody></table></div></section>
<script>
async function refresh(){try{const response=await fetch(location.protocol==='file:'?'snapshot.json':(location.hostname==='127.0.0.1'?' /api/signals'.trim():'snapshot.json'),{cache:'no-store'});if(!response.ok)throw Error('Unable to read signals');const d=await response.json();document.getElementById('market').textContent=d.market;document.getElementById('buys').textContent=d.rows.filter(r=>r.side==='BUY').length;document.getElementById('latest').textContent=d.rows[0]?.time_ist||'None';document.getElementById('clock').textContent='Dashboard refreshed: '+d.now+' IST';const snap=d.snapshot||{};document.getElementById('scan').textContent=(snap.status||'WAIT')+' | Scan: '+(snap.time_ist||'Unavailable')+' | Candle: '+(snap.candle_end||'Unavailable');document.getElementById('watch').textContent='WATCH (not BUY): '+(snap.watches||[]).map(w=>w.symbol+' ₹'+w.price.toFixed(2)).join(', ');const body=document.getElementById('rows');body.replaceChildren();for(const r of d.rows){const tr=document.createElement('tr');for(const k of ['time_ist','symbol','side','entry','stop','target1','target2','score']){const td=document.createElement('td');td.textContent=r[k]??'—';if(k==='side')td.className=r.side==='BUY'?'buy':'sell';tr.append(td)}body.append(tr)}document.getElementById('status').textContent=d.rows.length?'Today’s logged signals (not current trade recommendations).':'No signals logged today. This does not establish that a scan completed.'}catch(e){document.getElementById('status').textContent='Refresh failed; displayed data may be stale.'}}
refresh();setInterval(refresh,15000);
</script></body></html>"""

def snapshot():
    now = datetime.now(ZoneInfo("Asia/Kolkata"))
    minute = now.hour * 60 + now.minute
    market = "CLOSED"
    if now.weekday() < 5:
        if 540 <= minute < 555:
            market = "PRE-OPEN"
        elif 555 <= minute < 930:
            market = "OPEN"
    path = ROOT / "signals_log.csv"
    rows = []
    if path.exists():
        with path.open(encoding="utf-8", newline="") as f:
            rows = [r for r in csv.DictReader(f) if (r.get("time_ist") or "").startswith(now.date().isoformat()) and r.get("symbol") and r.get("side")]
    rows.sort(key=lambda r: r["time_ist"], reverse=True)
    snapshot_path = ROOT / "market_snapshot.json"
    latest = json.loads(snapshot_path.read_text(encoding="utf-8")) if snapshot_path.exists() else {}
    return {"snapshot": latest, "now": now.strftime("%Y-%m-%d %H:%M:%S"), "market": market, "rows": rows}

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/":
            data, kind = PAGE.encode("utf-8"), "text/html; charset=utf-8"
        elif self.path == "/api/signals":
            try:
                data, kind = json.dumps(snapshot()).encode("utf-8"), "application/json"
            except (OSError, csv.Error):
                self.send_error(503, "Signal log unavailable")
                return
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

if __name__ == "__main__":
    import sys
    if "--export" in sys.argv:
        out = ROOT / "site"
        out.mkdir(exist_ok=True)
        (out / "index.html").write_text(PAGE, encoding="utf-8")
        (out / "snapshot.json").write_text(json.dumps(snapshot()), encoding="utf-8")
        sys.exit(0)
    print("NSE PRO SCREENER: http://127.0.0.1:8765")
    ThreadingHTTPServer(("127.0.0.1", 8765), Handler).serve_forever()
