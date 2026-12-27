# Intraday pre-08:00 dashboard retention

Production: private portal Worker `ec96b1a7`, replacing `86234e19`. Pages still uses the existing service binding. This is a record of the narrowly scoped portal patch, not a standalone deployment artifact.

- Add the functions below to the active private portal source.
- Call `retainIntradayCards(json,previous)` immediately before the existing validated snapshot write. No additional KV access or scan dispatch is required.
- Call `patchOwnerIntradayCards(page)` on the rendered private owner dashboard HTML before the existing PDF reliability substitution. If the expected template anchors do not match, the view helper leaves the template alone.
- Verified synthetic retention, repeated WAIT, no cross-date copy, valid zero at 07:59, historical BUY fallback, 08:00 clearing and unchanged Delivery. Verified production at 05:03 IST: three dated logged BUY signals, stale WAIT status, missing counts not fabricated.

```js
function intradayCardArchive(s){
 const day=String(s?.session??s?.candle_end??'').slice(0,10),m=s?.metrics;
 if(s?.mode!=='intraday'||s.data_source!=='Upstox V3 OHLCV'||!['BUY','DO NOT BUY','DO_NOT_BUY'].includes(s.status)||!/^\d{4}-\d{2}-\d{2}$/.test(day)||String(s.candle_end??'').slice(0,10)!==day||!Number.isFinite(Date.parse(s.candle_end))||!(m?.received>0)||!['EARLY','OPENING_RANGE'].includes(m.phase))return null;
 const metrics={};
 for(const k of ['received','phase','bias','buy_count','watch_count','rejected_count'])if(m[k]!=null)metrics[k]=m[k];
 for(const k of ['gainers','losers','active'])if(Array.isArray(m[k]))metrics[k]=m[k].slice(0,5).map(x=>({symbol:x?.symbol,change:x?.change,turnover:x?.turnover}));
 return {session:day,candle_end:s.candle_end,mode:s.mode,status:s.status,data_source:s.data_source,metrics,breadth:s.breadth,context:s.context};
}

function retainIntradayCards(result,previous){
 if(result.mode!=='intraday')return;
 delete result.retained_intraday_cards;
 if(intradayCardArchive(result))return;
 const day=String(result.session??result.time_ist??'').slice(0,10),a=intradayCardArchive(previous)||intradayCardArchive(previous?.retained_intraday_cards);
 if(a?.session===day)result.retained_intraday_cards=a;
}

function ownerIntradayCardStats(d,c){
 if(isDelivery()||!ownerView())return null;
 const before=c.local.m<480,after=c.local.m>=930;
 const day=before?expectedDailySession(c.local):c.local.day;
 const match=x=>Boolean(day&&x?.session===day&&x?.candle_end&&x.status!=='WAIT'&&x.data_source==='Upstox V3 OHLCV'&&x.metrics?.received>0);
 if(!before&&sessionOf(c.snap)===day&&(!after||match(c.snap)))return null;
 const direct={...c.snap,session:sessionOf(c.snap)};
 const sample=match(direct)?direct:match(c.snap.retained_intraday_cards)?c.snap.retained_intraday_cards:null;
 const history=before||after?list(d.history).filter(r=>r.side==='BUY'&&r.symbol&&dateKey(r.session||r.time_ist)===day):[];
 return {sample,logged:history.length?new Set(history.map(r=>r.symbol)).size:null,label:sample?timestr(sample.candle_end)+' IST · not live':before&&day?'Previous session '+day+' · not live':after?'No completed Intraday figures retained':'Waiting for today’s Intraday scan'};
}

function patchOwnerIntradayCards(page){
 const start=page.indexOf('function drawSummary(d,c)'),end=page.indexOf('const checkLabels=',start);
 if(start<0||end<0)return page;
 let summary=page.slice(start,end);
 const coreEdits=[
  [' const completeStats=', ' const archivedCards=ownerIntradayCardStats(d,c);\n const completeStats='],
  [" set('marketTiles',q);", " set('marketTiles',q);\n if(archivedCards)plain('marketModeNote','Upstox NSE index feed · '+archivedCards.label+(archivedCards.sample?' · Model bias: '+(archivedCards.sample.metrics.bias||'Unavailable'):''));"],
  [' const status=norm(ov.decision);', " if(archivedCards){const a=archivedCards.sample?.metrics||{},label=archivedCards.label;set('signalTiles',[tile('BUY',num(a.buy_count??archivedCards.logged),archivedCards.logged!=null&&a.buy_count==null?'Logged BUY signals · '+label:label),tile('WATCH',num(a.watch_count),a.watch_count==null?'No verified count · '+label:label,'wait'),tile('Rejected',num(a.rejected_count),a.rejected_count==null?'No verified count · '+label:label,'bad')]);}\n const status=norm(ov.decision);"],
  ['const br=obj(s.breadth),up=', 'const br=obj(archivedCards?archivedCards.sample?.breadth:s.breadth),up='],
  ['const vals=list(m[k]);', 'const vals=list(archivedCards?archivedCards.sample?.metrics?.[k]:m[k]);']
 ];
 if(coreEdits.some(([a])=>summary.split(a).length!==2))return page;
 for(const [a,b] of coreEdits)summary=summary.replace(a,b);
 const patch="function ownerEnvironment(c){\n const s=c.snap,x=ownerQuoteContext(s);";
 if(page.split(patch).length!==2)return page;
 return (page.slice(0,start)+ownerIntradayCardStats.toString()+'\n'+summary+page.slice(end)).replace(patch,"function ownerEnvironment(c){\n const cards=ownerIntradayCardStats(currentModel(),c),s=cards?(cards.sample||{}):c.snap,x=ownerQuoteContext(s);");
}
```
