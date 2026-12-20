// Display-only helpers for the private owner dashboard.
function dsClosed(v){
 return Boolean(v.holiday||['Saturday','Sunday'].includes(v.p?.weekday));
}
function dsQuoteDay(v){
 return dsClosed(v)?expectedDailySession(v):overviewDate(v);
}
function dsPast(v){
 const rows=obj(v.checkpoints),seen=new Set(),out=[];
 for(const day of Object.keys(rows).sort().reverse()){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day))continue;
  for(const r of list(rows[day])){
   const sym=r?.sym||r?.symbol;
   if(!sym||r.session!==day)continue;
   const key=day+'|'+sym+'|'+r.time;
   if(seen.has(key))continue;
   seen.add(key);out.push(r);
  }
 }
 return out;
}
function dsHistoryView(d,delivery,day,side,filter){
 const symbol=r=>String(r?.symbol??r?.sym??'').toUpperCase();
 const base=delivery?list(d.outcomes):dsPast(d);
 return base.filter(r=>r&&(!day||dateKey(r.session)===day)&&(!side||(r.side||'BUY')===side)&&symbol(r).includes(filter));
}
function dsPaperSet(d){
 return isDelivery()?list(d.outcomes):dsPast(d);
}
function dsReceiptContext(v){
 const {a}=ownerSlot(v);
 for(const date of Object.keys(obj(a.days)).sort().reverse()){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date>v.day)continue;
  const plan=ownerSessionPlan(date),slots=obj(a.days[date]),n=plan.filter(m=>slots[String(m)]==='ok'&&(date<v.day||m<=v.m));
  if(n.length)return {date,time:ownerCadenceLabel(n.at(-1)),count:n.length,expected:plan.length};
 }
 return null;
}
function dsPriorCards(s){
 const r=s?.retained_intraday_cards;
 return r&&r.mode==='intraday'&&r.data_source==='Upstox V3 OHLCV'&&r.status!=='WAIT'&&
  r.session===dateKey(r.candle_end)&&r.metrics?.received>0&&r.session<=session().day&&!historicalScan(r)?r:null;
}
function dsSlotTile(d,c){
 const last=c.h.last_successful_scan_ist;
 if(last)return tile('Last successful scan',timestr(last),c.snap.status||'Recorded');
 const r=!isDelivery()&&dsReceiptContext(c.local);
 if(r)return tile('Last confirmed slot',r.date+' '+r.time+' IST',r.count+'/'+r.expected+' on time · Scheduled candle time');
 return tile('Last successful session',dateKey(c.snap.healthy_scan_session)||'Unverified','Exact scan time unavailable');
}
function dsCandleTile(c){
 const saved=dsPriorCards(c.snap),at=c.snap.candle_end||saved?.candle_end;
 if(!at){
  const r=dsReceiptContext(c.local);
  return tile('Latest Upstox candle','Not retained',r?'Receipt times shown separately':'No saved candle time');
 }
 return tile('Latest Upstox candle',timestr(at),!c.snap.candle_end?'Saved scan · Historical':c.local.open&&Number.isFinite(c.candles)?num(Math.max(0,c.candles),1)+' min old':'Completed candle');
}
function dsCoverageTile(c){
 const m=c.m;
 if(isNum(m.universe))return tile('Scan coverage',isNum(m.completion_pct)?num(m.completion_pct,1)+'%':'—',num(m.received??m.downloaded)+' / '+num(m.universe)+' shortlist');
 const a=!isDelivery()&&dsPriorCards(c.snap);
 if(a&&a.metrics?.received>0)return tile('Saved scan',num(a.metrics.received)+' evaluated',timestr(a.candle_end)+' · Historical');
 const r=!isDelivery()&&dsReceiptContext(c.local);
 return r?tile('On-time slots',r.count+' / '+r.expected,r.date+' · Symbol coverage unavailable'):tile('Scan coverage','Unverified','No coverage record');
}
function dsMarketRows(s,delivery){
 const m=obj(s.metrics),r={gainers:list(m.gainers),losers:list(m.losers),active:list(m.active),avg:false};
 if(!delivery||s.data_source!=='Upstox V3 OHLCV'||s.status==='WAIT'||historicalScan(s))return r;
 const ph=obj(s.price_history),days=list(ph.sessions),date=sessionOf(s);
 const i=days.length-1,changes=[],avg=[];
 for(const row of list(s.lookup)){
  if(!row?.symbol)continue;
  const symbol=row.symbol,closes=list(ph.close?.[symbol]);
  if(i>=1&&days[i]===date&&days[i-1]<date&&closes.length===days.length&&
     [closes[i],closes[i-1]].every(n=>Number.isFinite(n)&&n>0)){
    changes.push({symbol,change:100*(closes[i]/closes[i-1]-1)});
  }
  if(Number.isFinite(row.turnover_cr)&&row.turnover_cr>0)avg.push({symbol,turnover:row.turnover_cr*10000000});
 }
 if(!r.gainers.length)r.gainers=changes.filter(x=>x.change>0).sort((x,y)=>y.change-x.change).slice(0,5);
 if(!r.losers.length)r.losers=changes.filter(x=>x.change<0).sort((x,y)=>x.change-y.change).slice(0,5);
 if(!r.active.length&&avg.length){r.active=avg.sort((x,y)=>y.turnover-x.turnover).slice(0,5);r.avg=true}
 return r;
}
function dsMarketDates(d,s){
 const dates=[...new Set(Object.values(obj(d.indices)).map(x=>dateKey(timestr(x?.time))).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x)))].sort();
 const day=dateKey(s.candle_end||s.session);
 const msg='Index readings '+(dates.join(' · ')||'unavailable')+'  /  '+(isDelivery()?'Delivery':'Intraday')+' scan '+(day||'unavailable');
 return msg+(day&&dates.some(x=>x!==day)?' · Different sessions. Compare dates before using these figures.':day&&day!==session().day?' · Historical data.':'');
}
function dsCaption(id,parent,text){
 let n=$(id);
 if(!n){n=el('p',null,'muted');n.id=id;$(parent).before(n)}
 n.textContent=text;n.hidden=!text;
}
function dsRepairStatus(d,c){
 const last=ownerReadiness(c.local).rows[0],miss=last?.recorded?[!last.intraday?'Intraday':'',!last.delivery?'Delivery':''].filter(Boolean):[];
 const date=last?.day||'';
 const info=miss.length?date+' · Missing live PDF — '+miss.join(' and ')+(date==='2026-12-18'&&miss.includes('Delivery')?' · The Delivery replay is historical only.':''):'';
 dsCaption('dsReportAlert','pdfFiles',info);
 dsCaption('dsMissing','systemTiles',info);
 dsCaption('dsMissingHome','frontBuys',info);
 dsCaption('dsLearnDate','pdfFiles',d.learning_day?'Learning report through '+d.learning_day:'');
 const year=Number(c.local.day.slice(0,4)),years=list(d.calendar_years);
 const target=years.includes(String(year))?year+1:year;
 const msg=!years.includes(String(target))?'NSE '+target+' calendar unverified. Automatic scans remain blocked for that year.':'';
 dsCaption('dsCalendarNotice','calendarRows',msg);
 dsCaption('dsCalendarStatus','systemTiles',msg);
}
