"""Local read-only dashboard. Run: python dashboard.py"""
import csv
import json
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
PAGE = """<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>NSE PRO SCREENER</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 64 64%27%3E%3Crect width=%2764%27 height=%2764%27 rx=%2712%27 fill=%27%23192333%27/%3E%3Cpath d=%27M10 48L25 32L36 39L53 15M39 15H53V29%27 fill=%27none%27 stroke=%27%2365e6a4%27 stroke-width=%276%27/%3E%3C/svg%3E"><style>
@media(max-width:600px){body{padding:10px!important}header,section{padding:12px!important}strong{font-size:19px!important}}body{background:#101722;color:#e4eaf3;font:15px system-ui;margin:0;padding:28px}h1{font-size:26px;margin:0}p{color:#aab8cc}header,section{background:#192433;border:1px solid #304055;border-radius:12px;padding:20px;margin-bottom:18px}.stats{display:flex;gap:20px;flex-wrap:wrap}.stats div{flex:1;min-width:140px}strong{font-size:24px;display:block}small{color:#aab8cc}table{width:100%;border-collapse:collapse;white-space:nowrap}td,th{text-align:left;padding:12px;border-bottom:1px solid #304055}th{color:#aab8cc}.buy{color:#65e6a4}.sell{color:#ff8585}.scroll{overflow:auto}button{background:#304055;color:white;border:0;border-radius:6px;padding:10px;cursor:pointer}.light{background:#eef2f7;color:#172334}.light section,.light header{background:white;color:#172334}.light p,.light small,.light th{color:#526174}a{color:#70aaff}.light a{color:#1459a0}input{padding:10px;border-radius:6px;margin-right:8px}nav{display:flex;gap:16px;flex-wrap:wrap;margin:12px 0} </style></head><body>
<header><div id='sessionBanner' style='padding:16px;border-radius:8px;background:#304055;font-weight:800;font-size:22px' >Checking session…</div><p id='calendarClock'></p><h1>NSE PRO SCREENER</h1><p>Signal history · Yahoo Finance · Manual execution only</p><div class="stats"><div><small>Scheduled session (IST)</small><strong id="market">—</strong></div><div><small>BUY signals today</small><strong id="buys">—</strong></div><div><small>Latest logged signal today</small><strong id="latest">—</strong></div></div><p id="clock"></p><p>Session status is clock-based; 2026 scheduled holidays per NSE circular CMTR71775; special sessions and later amendments not included. Logged prices are not live quotes.</p></header>
<nav><a href='#overview'>Market overview</a><a href='#history'>History and reports</a><a href='#signals'>Signals</a></nav><section id="overview"><h2>Market overview</h2><div class="stats"><div><small>Nifty 50</small><strong id="nifty">Unavailable</strong></div><div><small>Bank Nifty</small><strong id='bank'>Unavailable</strong></div><div><small>India VIX</small><strong id='vix'>Unavailable</strong></div></div><p id="health">Awaiting verified scan data</p><p id="countdown"></p><p id="metrics"></p><div id="movers"></div><h3>Sector momentum (first available candle to latest)</h3><div id="sectors"></div><p id="breadth"></p></section><section id="history"><h2>Signal history</h2><p id="performance"></p><p id="historyCounts">Awaiting recorded history</p><input id="filter" placeholder="Search stock symbol" aria-label="Search stock symbol"><button onclick="document.body.classList.toggle('light')">Toggle theme</button><p><a href="https://github.com/CM0077/nse-screener/tree/professional-upgrade/reports">PDF reports</a> · <a href="https://github.com/CM0077/nse-screener/actions">System execution</a> · <a href="https://www.nseindia.com/resources/exchange-communication-holidays">Official holiday calendar</a></p></section><section id='signals'><h2>Latest scan</h2><p id="scan">No scan snapshot</p><div id="watch"></div><button id="notify">Enable browser BUY alerts</button><div id="cards"></div></section><section><button onclick="refresh()">Refresh</button><p id="status" role="status">Loading signal history…</p><div class="scroll"><table><thead><tr><th>Time IST</th><th>Stock</th><th>Signal</th><th>Entry ₹</th><th>Stop ₹</th><th>Target 1 ₹</th><th>Target 2 ₹</th><th>Score</th></tr></thead><tbody id="rows"></tbody></table></div></section>
<script>
window.nseHolidays={"2026-01-26":"Republic Day","2026-03-03":"Holi","2026-03-26":"Ram Navami","2026-03-31":"Mahavir Jayanti","2026-04-03":"Good Friday","2026-04-14":"Ambedkar Jayanti","2026-05-01":"Maharashtra Day","2026-05-28":"Bakri Id","2026-06-26":"Muharram","2026-09-14":"Ganesh Chaturthi","2026-10-02":"Gandhi Jayanti","2026-10-20":"Dussehra","2026-11-10":"Diwali Balipratipada","2026-11-24":"Guru Nanak Jayanti","2026-12-25":"Christmas"};
let notified=new Set();let alerts=false;document.getElementById('notify').onclick=async()=>{if(!('Notification' in window)){alert('Browser notifications unavailable');return}alerts=(await Notification.requestPermission())==='granted';document.getElementById('notify').textContent=alerts?'Alerts enabled while page is open':'Alerts not enabled';};
async function refresh(){try{const response=await fetch(location.protocol==='file:'?'snapshot.json':(location.hostname==='127.0.0.1'?' /api/signals'.trim():'https://raw.githubusercontent.com/CM0077/nse-screener/professional-upgrade/docs/snapshot.json?t='+Date.now()),{cache:'no-store'});if(!response.ok)throw Error('Unable to read signals');const d=await response.json();document.getElementById('market').textContent=d.market;document.getElementById('buys').textContent=d.rows.filter(r=>r.side==='BUY').length;document.getElementById('latest').textContent=d.rows[0]?.time_ist||'None';document.getElementById('clock').textContent='Snapshot generated: '+d.now+' IST';const counts=Object.entries(d.history_counts||{}).sort((a,b)=>b[0].localeCompare(a[0]));document.getElementById('historyCounts').textContent=counts.length?counts.slice(0,10).map(([day,n])=>day+': '+n+' BUY signals').join(' | '):'No historical BUY counts published';const snap=d.snapshot||{};const age=(Date.now()-Date.parse(d.now.replace(' ','T')+'+05:30'))/60000; if(!Number.isFinite(age)||age>15){document.getElementById('scan').style.color='#ffd479'}else{document.getElementById('scan').style.color='inherit'}document.getElementById('scan').textContent=((!Number.isFinite(age)||age>15)?'STALE SNAPSHOT — WAIT':(snap.status||'WAIT'))+' | Scan: '+(snap.time_ist||'Unavailable')+' | Candle: '+(snap.candle_end||'Unavailable');document.getElementById('watch').textContent='WATCH (not BUY): '+(snap.watches||[]).map(w=>w.symbol+' ₹'+w.price.toFixed(2)).join(', ');document.getElementById('health').textContent='Last published scan: '+(snap.time_ist||'Unavailable')+' | Feed candle: '+(snap.candle_end||'Unavailable');for(const k of ['nifty','bank','vix']){const q=d.indices?.[k];document.getElementById(k).textContent=q?Number(q.price).toFixed(2)+' · '+q.time:'Unavailable'}document.getElementById('sectors').textContent=['it','auto','pharma','fmcg','metal','realty','energy'].map(k=>k.toUpperCase()+': '+(d.indices?.[k]?.session_change==null?'Unavailable':d.indices[k].session_change.toFixed(2)+'%')).join(' | ');document.getElementById('performance').textContent=Object.entries(d.performance||{}).map(([k,v])=>k+': '+v.signals+' signals across '+v.report_days+' report days; '+Object.entries(v.outcomes).map(([a,b])=>a+' '+b).join(', ')).join(' | ')||'No measured outcomes published';const m=snap.metrics||{};document.getElementById('metrics').textContent=m.universe?'Market bias: '+m.bias+' | Received '+m.received+'/'+m.universe+' ('+(100*m.received/m.universe).toFixed(1)+'%) | Nifty candle delay '+Number(m.delay_minutes).toFixed(1)+' min | Published BUY '+(snap.signals||[]).filter(x=>x.side==='BUY').length+' | WATCH '+(snap.watches||[]).length:'Scan metrics unavailable';document.getElementById('movers').textContent=['gainers','losers','active'].map(k=>k.toUpperCase()+': '+(m[k]||[]).map(x=>x.symbol+' '+Number(x.change).toFixed(2)+'%').join(', ')).join(' | ');const br=snap.breadth;document.getElementById('breadth').textContent=br?'Shortlist breadth vs previous close: '+br.up+' up / '+br.down+' down / '+br.flat+' flat; '+(br.up+br.down+br.flat)+' of '+br.universe+' fresh stocks':'Shortlist breadth unavailable';const cards=document.getElementById('cards');cards.replaceChildren();for(const r of d.rows.filter(r=>r.side==='BUY')){const el=document.createElement('details');const title=document.createElement('summary');title.textContent=r.symbol+' | Entry ₹'+r.entry;el.append(title);const info=document.createElement('p');info.textContent='Signal '+r.time_ist+' | Stop ₹'+r.stop+' | T1 ₹'+r.target1+' | T2 ₹'+r.target2+' | Score '+r.score;el.append(info);const sig=(snap.signals||[]).find(x=>x.sym===r.symbol&&x.side==='BUY');if(sig){const tech=document.createElement('p');tech.textContent='Current qualifying setup: VWAP, EMA alignment, OR breakout, RSI, MACD, ADX, relative volume and extension filters passed | RVOL '+sig.rvol+' | ADX '+sig.adx;el.append(tech);for(const article of sig.news?.articles||[]){const n=document.createElement('p');n.textContent=article.title+' — '+article.publisher;el.append(n)}}const groww=document.createElement('a');groww.href='https://groww.in/search?query='+encodeURIComponent(r.symbol);groww.textContent='Search on Groww';groww.target='_blank';groww.rel='noopener';el.append(groww);const pts=snap.charts?.[r.symbol]||[];if(pts.length>1){const cv=document.createElement('canvas');cv.width=320;cv.height=100;cv.style.maxWidth='100%';const ctx=cv.getContext('2d');const prices=pts.map(p=>p.price),lo=Math.min(...prices),hi=Math.max(...prices);ctx.strokeStyle='#65e6a4';ctx.beginPath();prices.forEach((v,i)=>{const x=5+i*310/(prices.length-1),y=95-(v-lo)*90/(hi-lo||1);i?ctx.lineTo(x,y):ctx.moveTo(x,y)});ctx.stroke();el.append(cv);const cap=document.createElement('p');cap.textContent='Completed candles · latest ₹'+prices.at(-1).toFixed(2)+' · '+pts.at(-1).time;el.append(cap)}cards.append(el);const key=r.symbol+r.time_ist;if(alerts&&!notified.has(key)&&age<=15&&snap.status==='BUY'&&Date.now()-Date.parse(r.time_ist.replace(' ','T').slice(0,16)+':00+05:30')<600000){new Notification('NSE BUY signal — research only',{body:r.symbol+' entry '+r.entry});notified.add(key)}}const body=document.getElementById('rows');body.replaceChildren();for(const r of d.rows.filter(r=>r.symbol.toUpperCase().includes(document.getElementById('filter').value.toUpperCase()))){const tr=document.createElement('tr');for(const k of ['time_ist','symbol','side','entry','stop','target1','target2','score']){const td=document.createElement('td');td.textContent=r[k]??'—';if(k==='side')td.className=r.side==='BUY'?'buy':'sell';tr.append(td)}body.append(tr)}document.getElementById('status').textContent=d.rows.length?'Today’s logged signals (not current trade recommendations).':'No signals logged today. This does not establish that a scan completed.'}catch(e){document.getElementById('status').textContent='Refresh failed; displayed data may be stale.'}}
function sessionClock(){
const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit',weekday:'long',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).map(p=>[p.type,p.value]));
const date=parts.year+'-'+parts.month+'-'+parts.day;
const weekend=['Saturday','Sunday'].includes(parts.weekday);
const m=Number(parts.hour)*60+Number(parts.minute);
const holiday=window.nseHolidays?.[date];
let status=weekend?'WEEKEND — MARKET OFF':holiday?'HOLIDAY — '+holiday:m<555?'NOT STARTED YET':m>=930?'REGULAR SCANNER SESSION CLOSED':m>=915?'15:15 CHECKPOINT — MARKET OPEN':m>=870?'ENTRY WINDOW CLOSED — TRACKING':m<570?'MARKET OPEN — OPENING RANGE':m<575?'WAIT — BREAKOUT CONFIRMATION':'MARKET OPEN — SCANNING WINDOW';
document.getElementById('countdown').textContent=!weekend&&!holiday&&m>=570&&m<870?'Next scheduled candle boundary in '+(299-((m%5)*60+Number(parts.second)))+' seconds (scan completion may vary)':'Outside entry scanning window';const b=document.getElementById('sessionBanner');b.textContent=status;b.style.color=weekend||holiday||m>=930?'#ff8585':m<575||m>=870?'#ffd479':'#65e6a4';
document.getElementById('calendarClock').textContent=parts.weekday+' · '+parts.day+'/'+parts.month+'/'+parts.year+' · '+parts.hour+':'+parts.minute+':'+parts.second+' IST · '+(weekend?'Weekend': 'Weekday')+' · '+(holiday?'Exchange holiday':parts.year==='2026'?'2026 scheduled holiday calendar':'Holiday calendar not verified for this year');
}
document.getElementById('filter').addEventListener('input',refresh);sessionClock();setInterval(sessionClock,1000);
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
    counts = {}
    if path.exists():
        with path.open(encoding="utf-8", newline="") as f:
            for r in csv.DictReader(f):
                if r.get("side") == "BUY" and r.get("time_ist"):
                    day = r["time_ist"][:10]
                    counts[day] = counts.get(day, 0) + 1
    snapshot_path = ROOT / "market_snapshot.json"
    latest = json.loads(snapshot_path.read_text(encoding="utf-8")) if snapshot_path.exists() else {}
    indices_path = ROOT / "indices.json"
    indices = json.loads(indices_path.read_text(encoding="utf-8")) if indices_path.exists() else {}
    perf_path = ROOT / "reports" / "performance.json"
    performance = json.loads(perf_path.read_text(encoding="utf-8")) if perf_path.exists() else {}
    return {"performance": performance, "indices": indices, "history_counts": counts, "snapshot": latest, "now": now.strftime("%Y-%m-%d %H:%M:%S"), "market": market, "rows": rows}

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
