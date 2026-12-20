"""Rebuild the isolated dashboard patch against the private Worker export only."""
import csv, re, sys
import hashlib
import json
from pathlib import Path
u=Path('markup.html').read_text()
s=Path('base.mjs').read_text()
if hashlib.sha256(s.encode()).hexdigest()!='5edc90f0f74ea05a83b4bc051d35ede9a487f7814bfdbe6137996bb5f70ea936': raise ValueError('Base Worker version mismatch')
client=Path('stock-names.js').read_text()
directory=Path(sys.argv[1] if len(sys.argv)>1 else '../../directory_index.csv')
# Restrict the static EQ directory to mapped symbols. No broker auth or market history is bundled.
line=next(line for line in s.splitlines() if line.startswith('function withDirectGrowwLinks('))
slugs=json.loads(line.split('const edits=')[1].split('; if(edits')[0])[0][1]
symbols=set(json.loads(slugs.split('Object.entries(')[1].split('));')[0]))|{'TTML','IVALUE','SAKSOFT'}
isin={}
with directory.open(encoding='utf-8-sig',newline='') as f:
 for row in csv.reader(f):
  if len(row)<7 or row[0] not in symbols or row[2].strip()!='EQ':continue
  if row[0] in isin or not re.fullmatch('IN[A-Z0-9]{10}',row[6]):raise ValueError('Unexpected listing')
  isin[row[0]]=row[6]
if len(isin)!=499 or len(set(isin.values()))!=len(isin):raise ValueError('Check the updated EQ roster')
route="  if(['upstox-scan','upstox-data','upstox-directory','upstox-report'].includes(u.searchParams.get('data')))"
edits=[(route,"  if(u.searchParams.get('data')==='delivery-chart')return await dsReadChart(req,env,u,upstoxFetch,()=>limit(env.ACCESS_DB,key,'owner-upstox',env.ACTIVITY_OWNER_USERNAME,12));\n"+route),('safeOwnerCadence(safeOwnerSignalColours(patchOwnerIntradayCards(page)))','addStockLinks(safeOwnerCadence(safeOwnerSignalColours(patchOwnerIntradayCards(page))))'),('element.append(ownerDeliveryLookupMarkup,{html:true});','element.append(ownerDeliveryLookupMarkup+deliveryArchiveMarkup,{html:true});'),
 ("const path=u.searchParams.get('data');\n\n if(path==='upstox-scan'){","const path=u.searchParams.get('data');\n if(path==='upstox-data'&&u.searchParams.has('replay'))return readFriday(req,env,u);\n\n if(path==='upstox-scan'){"),
]
# The pinned export routes news through private storage and both scans through ownerDashboard.
for name in ('currentMarketNews','ownerUpstoxScanPage'):
 start=s.index('async function '+name+'(')
 edits.append((s[start:s.index('\n}\n',start)+3],''))
edits.append(('newsFetch=fetch,',''))
# Strip the adjacent calculator helper with the retired manual input form.
edits.append((r'\nfunction ownerInputs\(\)\{',
              r'\n(?:function ownerMetrics\(values\)\{[^{}]*\}\r?\n)?function ownerInputs\(\)\{'))
signed_out="  if(ownerPath)return reply('Sign in to Daily Scan at the dashboard first.',401);"
edits.append((signed_out,"""  // An installed app can reopen the owner page without a valid session.
  if(ownerPath&&req.method==='GET'&&u.searchParams.get('data')==='upstox-scan'&&
     (req.headers.get('Sec-Fetch-Mode')==='navigate'||(!req.headers.has('Sec-Fetch-Mode')&&req.headers.get('Accept')?.includes('text/html'))))
   return reply(null,303,'text/plain; charset=utf-8',{'Location':'/'});
"""+signed_out))
# Serialize this browser function at build time. It references helpers from
# the page and is never executed by the Worker.
card_start=s.index('function ownerIntradayCardStats(d,c){')
card_end=s.index('\n}\n\nfunction patchOwnerIntradayCards(page)',card_start)+2
browser_card=s[card_start:card_end]
entry="function gate(error='',status=200,more={},numeric=false,activity=false){"
edits.extend([
 (browser_card,'const browserCardSource='+json.dumps(browser_card,ensure_ascii=False)+';'),
 ('ownerIntradayCardStats.toString()', 'browserCardSource'),
 (entry, "/** @param {boolean|'accounts'} [numeric] */\n"+entry),
 ("const mode=accounts?'accounts':env.ACCESS_KEY.length===7;", "/** @type {boolean|'accounts'} */\n const mode=accounts?'accounts':env.ACCESS_KEY.length===7;"),
 ("new TextDecoder('utf-8',{fatal:true})", "new TextDecoder('utf-8',{fatal:true,ignoreBOM:false})"),
 # Legacy key validation returns a boolean, never a named account. Only
 # read account fields after the existing account validation succeeds.
 ("if(landing){\n  if(!activity||signedIn.username", "if(landing){\n  if(!activity||signedIn===true||signedIn.username"),
 ("if(ownerPath){\n  if(!activity||signedIn.username", "if(ownerPath){\n  if(!activity||signedIn===true||signedIn.username"),
 ("if(activity&&landing&&req.method==='GET')", "if(activity&&signedIn!==true&&landing&&req.method==='GET')"),
 ("if(accounts&&req.method==='GET'&&(p==='/'||p==='/index.html')&&signedIn.remaining", "if(accounts&&signedIn!==true&&req.method==='GET'&&(p==='/'||p==='/index.html')&&signedIn.remaining"),
])
edits.extend([
 ("s.status==='BUY'?'BUY':'DO_NOT_BUY',title:'Upstox '","s.status==='BUY'?'BUY':s.status==='WATCH'?'WATCH':['DO_NOT_BUY','DO NOT BUY'].includes(s.status)?'DO_NOT_BUY':'DATA_WARNING',summaryOnly:s.status==='WATCH',title:'Upstox '"),
 (" return {snapshot:snapshotSafe,rows,history:h,", " return {snapshot:snapshotSafe,checkpoints:mode==='intraday'?savedCheckpoints(s,today):{},rows,history:h,"),
 ("  m.report_files=[...names].sort().reverse();", "  m.report_files=[...names].sort().reverse();\n  if(learning?.asof)m.learning_day=learning.asof;"),
 ("?null:addStockLinks(safeOwnerCadence(", "?null:repairDashboardPage(addStockLinks(safeOwnerCadence("),
 ('17*60))){pending=row;continue}"),200,', '17*60))){pending=row;continue}")),200,'),
])
for a,b in edits:
 if s.count(a)!=1: raise ValueError("Expected one edit site")
 s=s.replace(a,b)
s+='\n'+Path('store.mjs').read_text()+'\nconst deliveryArchiveMarkup='+json.dumps(u,ensure_ascii=False)+';\n'
s+='\nconst stockNameClient='+json.dumps(client,ensure_ascii=False)+';\n'+Path('stock-patch.mjs').read_text()
s+='\nconst chartInstruments=new Map(Object.entries('+json.dumps(isin,separators=(',',':'),sort_keys=True)+'));\n'
s+=Path('chart-source.mjs').read_text()+'\nconst dsChartClient='+json.dumps(Path('charts.js').read_text(),ensure_ascii=False)+';\n'
s+='\nconst dsRepairClient='+json.dumps(Path('dashboard-repair.js').read_text(),ensure_ascii=False)+';\n'+Path('repair-view.mjs').read_text()
Path('candidate.mjs').write_text(s)
Path('probe.mjs').write_text(s.replace("import { WorkerEntrypoint } from 'cloudflare:workers';","class WorkerEntrypoint {}")+"\nexport {storeOwnerResearch, ownerDashboard, ownerScanJob,dsReadChart,dsChartBars,deliveryArchiveKey,deliveryArchiveMarkup,ownerModeModel,repairDashboardPage,savedCheckpoints};")
print('Verified',len(edits),'exact edit sites. Worker length',len(s))

