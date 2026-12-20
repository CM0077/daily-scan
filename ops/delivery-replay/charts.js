// Prices are held in this signed-in page only. The scanner and its results stay unchanged.
const dsChartLoads=new Map();
const dsChartErrors=new Set();
let dsArchivePrices=null,dsRetryAfter=0;
// Only a user action releases a failed lookup. The dashboard refresh timer
// must never turn a missing series into repeated upstream requests.
function dsRetryCharts(){
 if(Date.now()<dsRetryAfter)return false;
 dsRetryAfter=0;
 for(const path of dsChartErrors)dsChartLoads.delete(path);
 dsChartErrors.clear();
 return true;
}
const dsGoodClose=p=>Number.isFinite(p)&&p>0;
const dsDayTime=d=>Date.parse(d+'T00:00:00Z');
function dsStart(end,months){
 const d=new Date(dsDayTime(end)),start=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()-months,1));
 if(!Number.isFinite(+start))return '';
 start.setUTCDate(Math.min(d.getUTCDate(),new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate()));
 return start.toISOString().slice(0,10);
}
function dsReadSaved(){
 if(!dsArchivePrices)dsArchivePrices=fetch('/owner?data=upstox-data&replay=2026-12-18',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(16000)})
  .then(r=>{if(!r.ok)throw Error('Archive unavailable');return r.json()})
  .then(a=>{if(!a.hypothetical||a.session!=='2026-12-18'||a.source!=='Upstox V3'||a.engine!=='0f5b8eec'||a.rows?.length!==500||a.dates?.at(-1)!==a.session)throw Error('Wrong archive');return a})
  .catch(error=>{dsArchivePrices=null;throw error});
 return dsArchivePrices;
}
function dsJoinedHistory(archive,symbol,end,known){
 const row=archive?.rows?.find(r=>r.symbol===symbol);
 if(!row||row.series!=='EQ'||row.closes.length!==archive.dates.length)return [];
 const start=dsStart(end,12),saved=new Map();
 archive.dates.forEach((date,i)=>{
  if(date>=start&&date<=end)saved.set(date,dsGoodClose(row.closes[i])?row.closes[i]/100:null);
 });
 let shared=0;
 for(const {time,price} of known){
  if(time<start||time>end||!dsGoodClose(price))continue;
  if(dsGoodClose(saved.get(time))){
   if(Math.abs(saved.get(time)-price)>.011)return [];
   shared++;
  }
  saved.set(time,price);
 }
 if(!dsGoodClose(saved.get(end))||(!shared&&known.some(x=>dsGoodClose(x.price))))return [];
 return [...saved.keys()].sort().map(time=>({time,price:saved.get(time)}));
}
function dsChartPath(symbol,session,range,scope='delivery'){
 return '/owner?'+new URLSearchParams({data:'delivery-chart',symbol,session,range,scope});
}
function dsQuoteChart(symbol,session,range,scope='delivery'){
 const path=dsChartPath(symbol,session,range,scope);
 if(dsChartLoads.has(path))return dsChartLoads.get(path);
 if(dsRetryAfter)return Promise.resolve([]);
 const call=fetch(path,{headers:{'X-Daily-Chart':'lookup'},credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)})
 .then(async resp=>{
  if(!resp.ok){
   if([401,403,429,503].includes(resp.status)){
    const wait=Number(resp.headers?.get('Retry-After'));
    dsRetryAfter=Math.max(dsRetryAfter,Date.now()+1000*Math.max(60,Number.isFinite(wait)?wait:0));
   }
   return [];
  }
  const q=await resp.json();
  if(q.scope!==scope||q.symbol!==symbol||q.session!==session||q.range!==range||!Array.isArray(q.bars))return [];
  return q.bars.filter(x=>typeof x.time==='string'&&dsGoodClose(x.price)&&(range==='day'?dateKey(x.time)===session:x.time>=dsStart(session,12)&&x.time<=session));
 }).catch(()=>[]).then(rows=>{
  if(rows.length<2&&dsChartLoads.get(path)===call)dsChartErrors.add(path);
  return rows.length>=2?rows:[];
 });
 if(dsChartLoads.size>=64){
  const first=dsChartLoads.keys().next().value;
  dsChartLoads.delete(first);dsChartErrors.delete(first);
 }
 dsChartLoads.set(path,call);
 return call;
}
function dsLocalBars(snapshot,symbol,intraday,end){
 const compact=(series,key)=>{
  const times=list(series?.[key]),prices=list(series?.close?.[symbol]);
  return times.length===prices.length?times.map((time,i)=>({time,price:prices[i]})):[];
 };
 const daily=compact(snapshot.price_history,'sessions');
 const known=(daily.length?daily:list(snapshot.charts?.[symbol])).map(p=>({time:dateKey(p.time),price:p.price})).filter(p=>p.time<=end);
 const year=compact(snapshot.chart_1y,'sessions').filter(p=>p.time>=dsStart(end,12)&&p.time<=end);
 const slot=compact(intraday.chart_1d,'times');
 const raw=slot.length?slot:list(intraday.charts?.[symbol]),advance=slot.length||intraday.chart_time_basis==='candle_end'?0:300000;
 const oneDay=[],start=Date.parse(end+'T09:15:00+05:30');
 for(const p of raw){
  const t=timestamp(p.time)+advance;
  if(t>start&&t<=start+75*300000&&(t-start)%300000===0&&dsGoodClose(p.price))
   oneDay.push({time:new Date(t).toISOString(),price:p.price});
 }
 return {known,year,oneDay};
}
const dsValid=rows=>rows.filter(p=>dsGoodClose(p.price));
const dsYearOK=(series,end)=>{const v=dsValid(series);return v.length>=2&&v.at(-1).time===end&&dsDayTime(end)-dsDayTime(v[0].time)>=350*86400000};
function dsPlot(panel,title,symbol,rows,unit,detail,missing){
 const header=el('div',null,'delivery-range-header');header.append(el('h4',title));
 panel.replaceChildren(header);delete panel.dataset.trend;
 const graph=closingChart({charts:{[symbol]:rows},chart_time_basis:'candle_end'},symbol,unit);
 if(!graph){panel.append(empty(missing));return}
 const value=Number(Number(graph.dataset.changePct).toFixed(2));
 panel.dataset.trend=value>0?'up':value<0?'down':'flat';
 const delta=el('strong',(value>0?'+':value<0?'−':'')+Math.abs(value).toFixed(2)+'%','range-change');
 delta.title='First to last plotted close';header.append(delta);
 const caption=graph.querySelector('figcaption');
 if(caption)caption.textContent=caption.textContent.replace(/^.*?(?= · Last)/,detail);
 const valid=dsValid(rows),daily=unit==='delivery';
 if(daily){
  const axis=graph.querySelector('.chart-axis');
  const fmt=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  if(axis){axis.firstElementChild.textContent=fmt.format(dsDayTime(valid[0].time));axis.lastElementChild.textContent=fmt.format(dsDayTime(valid.at(-1).time))}
 }
 panel.append(graph);
}
function dsChartRetry(panel,retry){
 const btn=el('button','Retry chart');
 btn.type='button';
 btn.onclick=()=>{
  if(!dsRetryCharts()){
   btn.textContent='Retry in '+Math.ceil((dsRetryAfter-Date.now())/1000)+' seconds';
   setTimeout(()=>{if(btn.isConnected)btn.textContent='Retry chart'},3000);
   return;
  }
  btn.remove();retry();
 };
 panel.append(btn);
}
function dsPaintDay(panel,symbol,end,bars,pending=false,scope='delivery'){
 const count=dsValid(bars).length;
 dsPlot(panel,'1 Day',symbol,bars,'intraday',end+' · 5-minute closes'+(count<75?' · Partial':''),pending?'Loading 5-minute closes…':'No verified 5-minute closes for '+end+'.');
 if(!pending&&count<75&&(dsRetryAfter||dsChartErrors.has(dsChartPath(symbol,end,'day',scope)))){
  dsChartRetry(panel,async()=>{
   dsPaintDay(panel,symbol,end,bars,true,scope);
   const fresh=await dsQuoteChart(symbol,end,'day',scope);
   if(panel.isConnected)dsPaintDay(panel,symbol,end,fresh.length>count?fresh:bars,false,scope);
  });
 }
}
function deliveryRangeCharts(snapshot,symbol,intraday){
 const node=el('div',null,'delivery-range-charts');node.setAttribute('aria-label','Upstox price charts');
 const [day,month,year]=[1,2,3].map(()=>el('section',null,'delivery-range-chart'));node.append(day,month,year);
 const end=dateKey(snapshot.session??snapshot.candle_end);
 const start=dsStart(end,1),validDate=!!start&&/^20\d\d-\d\d-\d\d$/.test(end);
 const saved=dsLocalBars(snapshot,symbol,intraday,end);
 const monthBars=rows=>rows.filter(p=>p.time>=start&&p.time<=end);
 const enoughMonth=rows=>{const v=dsValid(monthBars(rows));return v.length>=2&&v.at(-1).time===end&&dsDayTime(v[0].time)-dsDayTime(start)<=7*86400000};
 const paintMonth=(bars,pending)=>dsPlot(month,'1 Month',symbol,monthBars(bars),'delivery',enoughMonth(bars)?'Completed daily closes':'Available daily closes · Partial',pending?'Loading daily closes…':'No verified recent daily closes.');
 const paintYear=(bars,weekly,pending)=>dsPlot(year,'1 Year',symbol,bars,'delivery',(weekly?'Weekly closes':'Daily closes')+(dsYearOK(bars,end)?'':' · Partial'),pending?'Loading one-year history…':'No verified annual history for this stock.');
 let daily=saved.known,annual=saved.year,minutes=saved.oneDay;
 dsPaintDay(day,symbol,end,minutes,validDate);paintMonth(daily,validDate);paintYear(annual,true,validDate);
 if(!validDate)return node;
 const visible=()=>node.isConnected&&node.getClientRects().length&&document.visibilityState!=='hidden'&&location.hash==='#stocks'&&isDelivery()&&!mainInReplay();
 const mainInReplay=()=>!!node.closest('main.dsArchiveMode');
 async function prices(){
  if(minutes.length<75){
   const fresh=await dsQuoteChart(symbol,end,'day');
   if(!node.isConnected)return;
   if(fresh.length>minutes.length)minutes=fresh;
   dsPaintDay(day,symbol,end,minutes);
  }
 }
 async function longer(){
  const needMonth=!enoughMonth(daily),needYear=!dsYearOK(annual,end);
  if(!needMonth&&!needYear)return;
  let history=[];
  if(end>='2026-12-12'&&dsDayTime(end)-dsDayTime('2026-12-18')<100*86400000){
   try{history=dsJoinedHistory(await dsReadSaved(),symbol,end,daily)}catch{}
  }
  if(!node.isConnected)return;
  if((needYear&&!dsYearOK(history,end))||(needMonth&&!enoughMonth(history))){
   if(!visible()){started=false;observer?.observe(node);return}
   const more=await dsQuoteChart(symbol,end,'daily');
   if(!node.isConnected)return;
   if(more.length>=2&&more.at(-1).time===end)history=more;
  }
  if(needMonth)paintMonth(dsValid(monthBars(history)).length>dsValid(monthBars(daily)).length?history:daily,false);
  if(needYear){
   const use=dsYearOK(history,end)||dsValid(history).length>dsValid(annual).length;
   paintYear(use?history:annual,!use,false);
  }
  if(dsChartErrors.has(dsChartPath(symbol,end,'daily'))||dsRetryAfter){
   const retryPanel=needYear&&!dsYearOK(history,end)?year:needMonth&&!enoughMonth(history)?month:null;
   if(retryPanel)dsChartRetry(retryPanel,()=>{if(visible())longer()});
  }
 }
 let started=false;
 const load=()=>{
  if(started||!visible())return;
  started=true;observer?.disconnect();
  prices().catch(()=>dsPaintDay(day,symbol,end,minutes));
  longer().catch(()=>{paintMonth(daily,false);paintYear(annual,true,false)});
 };
 const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))load()},{rootMargin:'300px'}):null;
 setTimeout(()=>{if(!node.isConnected)return;observer?.observe(node);load()},450);
 return node;
}
