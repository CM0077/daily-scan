// Immutable owner research archive, independent of current scans and the latest research PDF.
const deliveryArchiveKey='owner-upstox/research/delivery/2026-12-18.json';
async function archiveFriday(env,row){
 const a=row.archive, dates=a?.dates, rows=a?.rows;
 if(row.kind!=='research'||row.scope!=='delivery_history_20261218'||row.asof!=='2026-12-20'||
    archivePublishDay()!==row.asof||a?.session!=='2026-12-18'||a?.hypothetical!==true||
    a.metrics?.bias!=='BULLISH'||a.metrics.received!==475||a.metrics.eligibility_universe!==496||a.metrics.liquidity_received!==496||a.metrics.universe!==484||a.metrics.buy_count!==6||a.metrics.watch_count!==64||a.metrics.rejected_count!==405||a.metrics.missing_count!==9||
    a.source!=='Upstox V3'||a.engine!=='0f5b8eec'||!Array.isArray(dates)||dates.length!==252||
    dates.at(-1)!==a.session||!dates.every((s,i)=>/^202[56]-\d\d-\d\d$/.test(s)&&(!i||dates[i-1]<s))||
    !Array.isArray(rows)||rows.length!==500||!rows.every(r=>r&&/^[A-Z0-9&._-]{1,32}$/.test(r.symbol)&&
      typeof r.name==='string'&&['BUY','WATCH','DO NOT BUY','WAIT'].includes(r.status)&&
      Array.isArray(r.closes)&&r.closes.length===dates.length&&r.closes.every(p=>p===null||Number.isSafeInteger(p)&&p>0))||
    new Set(rows.map(r=>r.symbol)).size!==500||rows.filter(r=>r.closes.at(-1)!=null).length!==496||rows.filter(r=>r.status==='BUY').length!==6||
    rows.filter(r=>r.status==='WATCH').length!==64||rows.filter(r=>Number.isFinite(r.score)).length!==475||
    rows.filter(r=>r.status==='DO NOT BUY'&&Number.isFinite(r.score)).length!==405)
    return reply('Invalid historical dataset.',400);
 const prior=await env.PRIVATE.get('owner-upstox/research/backtest_delivery.json','json');
 if(!prior?.files?.includes('upstox_backtest_delivery_2026-12-18.pdf')||await env.PRIVATE.get(deliveryArchiveKey))return reply('Archive conflict.',409);
 await env.PRIVATE.put(deliveryArchiveKey,JSON.stringify(a));
 return reply(null,204);
}
async function readFriday(req,env,u){
 if(u.searchParams.get('replay')!=='2026-12-18')return reply('Unknown replay.',404);
 const value=await env.PRIVATE.get(deliveryArchiveKey);
 if(!value)return reply('Replay unavailable.',404);
 return reply(req.method==='HEAD'?null:value,200,'application/json');
}

function archivePublishDay(){return new Date(+new Date()+19800000).toISOString().slice(0,10)}
async function fridayArchiveStatus(env){
 const name='upstox_backtest_delivery_2026-12-18.pdf';
 const prior=await env.PRIVATE.get('owner-upstox/research/backtest_delivery.json','json');
 const pdf=prior?.files?.includes(name)&&await env.PRIVATE.get('owner-upstox/reports/'+name,'arrayBuffer');
 const data=await env.PRIVATE.get(deliveryArchiveKey,'json');
 const saved=typeof data==='string'?JSON.parse(data):data;
 const verified=!!pdf&&new TextDecoder().decode(new Uint8Array(pdf,0,5))==='%PDF-';
 return reply(JSON.stringify({replay:'2026-12-18',pdf:verified,ready:verified&&!saved&&archivePublishDay()==='2026-12-20',
  archived:!!saved,rows:saved?.rows?.length||0,closes:saved?.rows?.filter(r=>r.closes.at(-1)!=null).length||0,
  sessions:saved?.dates?.length||0,last:saved?.dates?.at(-1)||null,hypothetical:saved?.hypothetical===true}),200,'application/json');
}
