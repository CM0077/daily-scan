// Presentation-only function for the current private portal after its cadence transform.
export function ownerDisplayContext(html){
  const edit=(a,b)=>{if(!html.includes(b)&&html.split(a).length===2)html=html.replace(a,()=>b)};
  edit("if(line.textContent!==note)line.textContent=note;", "line.hidden=isDelivery();if(line.textContent!==note)line.textContent=note;");
  edit("plain('ownerTrend',c.live?", "plain('ownerTrend',c.live&&(!isDelivery()||sessionOf(s)===overviewDate(c.local))?");
  edit("'Daily close loaded'", "'Close · '+last");
  edit("modeButtons();showRoute();render()", "modeButtons();showRoute();render();drawRefresh()");
  edit("const available=dateKey(q.time)===day&&isNum(q.price);", "const available=dateKey(q.time)===day&&isNum(q.price)&&Number.isFinite(timestamp(q.time))&&age(q.time)>=0;");
  edit("const context=available?(day!==actualDay?' · Previous day':q.delayed?' · Delayed':''):'';", "const context=available?' · '+timestr(q.time).slice(11,16)+' IST'+(day!==actualDay?' · Previous day':q.delayed?' · Delayed':''):'';");
  edit("line.append(b(delta===null?'WAIT':delta===0?'NEUTRAL':tone.toUpperCase(),delta===null?'wait':tone),", "const oldQuote=available&&(failed||q.delayed||day!==actualDay||!(age(q.time)>=0&&age(q.time)<5));line.append(oldQuote?b('SNAPSHOT','neutral'):b(delta===null?'WAIT':delta===0?'NEUTRAL':tone.toUpperCase(),delta===null?'wait':tone),");
  edit("const watch=c.ready?list(s.watches):[];", `const stamp=timestamp(s.candle_end), published=timestamp(s.time_ist);
 const watchMinute=(stamp-timestamp(c.local.day+'T00:00:00+05:30'))/60000;
 const recordedWatch=!c.ready&&!failed&&!isDelivery()&&ownerView()&&!historicalScan(s)
   &&s.mode==='intraday'&&s.data_source==='Upstox V3 OHLCV'&&['BUY','DO_NOT_BUY'].includes(norm(s.status))
   &&m.received>0&&list(s.watches).length>0&&m.watch_count===s.watches.length
   &&published>=stamp&&published<=Date.now()&&age(s.candle_end)>=5
   &&ownerSessionPlan(c.local.day).includes(watchMinute)&&ownerSlot(c.local).slots[String(watchMinute)]==='ok';
 const watch=c.ready||recordedWatch?list(s.watches):[];
 if(recordedWatch)plain('watchIntro','Recorded WATCH · '+timestr(s.candle_end)+' · Historical prices only. No current entry signal.');
 if(c.ready&&isDelivery()&&c.evaluated!==c.local.day)plain('watchIntro','Delivery WATCH · Close '+c.evaluated+' · Previous session. No current entry signal.');`);
  edit("strategy==='delivery'?'Waiting for today’s completed Delivery scan.':", "strategy==='delivery'?(c.local.m>=1020&&expectedDailySession(c.local)===today?'No verified Delivery scan for today. The 5 PM cutoff has passed.':'Waiting for today’s completed Delivery scan.'):");
  edit("return {sample,logged:history.length?", `if(!failed&&after&&!sample&&day===d.outcome_date&&c.snap.status==='WAIT'&&c.snap.mode==='intraday'&&c.snap.data_source==='Upstox V3 OHLCV'&&!historicalScan(c.snap)&&Array.isArray(d.outcomes)&&d.outcomes.length===0&&history.length===0&&list(d.report_files).includes('upstox_intraday_'+day+'.pdf')){
  const slots=ownerSlot(c.local).slots,plan=ownerSessionPlan(day);
  if(plan.length&&plan.every(i=>slots[String(i)]==='ok'))return {sample:null,logged:0,label:'Closing report · '+day};
 }
 return {sample,logged:history.length?`);
  edit(" $('stockMore').hidden=matched<=stockLimit;", ` if(f&&ownerView()&&!failed){
  for(const r of list(d.history)){
   if(!r?.symbol||!r.symbol.toUpperCase().includes(f)||names.has(r.symbol)||!Number.isFinite(timestamp(r.time_ist)))continue;
   names.add(r.symbol);matched++;if(cards.length>=stockLimit)continue;
   const card=el('details'),title=el('summary',r.symbol);
   card.dataset.symbol=r.symbol;card.open=open.has(r.symbol)||r.symbol.toUpperCase()===f;
   title.append(b('History · '+timestr(r.time_ist),'neutral'));
   const grid=el('div',null,'grid');
   grid.append(tile('Recorded entry',money(r.entry)),tile('Stop-loss',money(r.stop)),tile('Target 1',money(r.target1)),tile('Target 2',money(r.target2)),tile('Score',num(r.score,1)));
   card.append(title,el('p','Historical record only. No current entry signal.','muted'),grid,growwLink(r));
   cards.push(card);
  }
 }
 $('stockMore').hidden=matched<=stockLimit;`);
  edit("function ownerHealth(){",String.raw`// Executed only inside the authenticated owner page. A selected local export is
// held in this tab. No upload, persistence, price requests or signal writes.
let yahooFile=null,yahooCache=[],yahooReadAt=0,yahooError='',yahooLoading=false,yahooDay='';
function yahooWindow(s,v,delivery,now){
 const gate=s?.research_fallback,stamp=timestamp(s?.time_ist);
 return !!(gate?.source==='Yahoo Finance'&&gate.cause==='upstox_429'&&Number.isSafeInteger(gate.until)&&gate.until>now&&
  s.status==='WAIT'&&s.data_source==='Upstox V3 OHLCV'&&s.mode===(delivery?'delivery':'intraday')&&
  !s.replay&&!s.private_pdf&&Array.isArray(s.signals)&&!s.signals.length&&
  dateKey(s.time_ist)===v.day&&stamp<=now&&now-stamp<(delivery?3000000:300000)&&
  (delivery?v.m>=970&&v.m<1020: v.open&&v.m>=560&&v.m<875));
}
function yahooRows(text){
 if(typeof text!=='string'||text.length>1048576)return [];
 const src=text.trim();
 if(src.startsWith('{')){
  const quotes=JSON.parse(src)?.quoteResponse?.result;
  if(!Array.isArray(quotes))return [];
  return quotes.slice(0,3000).filter(q=>q?.exchange==='NSI'&&q.currency==='INR'&&
   Number.isSafeInteger(q.regularMarketTime)&&(q.exchangeDataDelayedBy==null||q.exchangeDataDelayedBy===0))
   .map(q=>({symbol:q.symbol,price:q.regularMarketPrice,at:q.regularMarketTime*1000}));
 }
 // Yahoo portfolio CSV. Read only quote columns. A quoted field can contain
 // commas and escaped quotes. Reject broken or multi-line records.
 function csv(line){
  const fields=[],cell=/(?:"((?:[^"]|"")*)"|([^",]*))(?:,|$)/y;
  while(cell.lastIndex<line.length){
   const part=cell.exec(line);if(!part)throw Error('bad csv');
   fields.push((part[1]??part[2]).trim());
   if(fields.length>100)throw Error('too many columns');
  }
  if(line.endsWith(','))fields.push('');
  return fields;
 }
 const [header,...lines]=src.split(/\r?\n/);
 const cols=csv(header).map(x=>x.toLowerCase()),ix=cols.indexOf('symbol'),
  px=cols.findIndex(x=>['current price','last price','price (intraday)'].includes(x)),
  date=cols.indexOf('date'),time=cols.indexOf('time');
 if([ix,px,date,time].includes(-1)||new Set(cols).size!==cols.length)return [];
 const rows=[];
 for(const line of lines.slice(0,3000)){
  if(!line.trim())continue;
  const f=csv(line);if(f.length!==cols.length)continue;
  const symbol=f[ix].toUpperCase();
  const d=f[date].replace(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/,(_,m,d,y)=>y+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0'));
  const t=/^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?\s*(AM|PM)?\s*(?:IST|\+05:30)?$/i.exec(f[time]);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!t||!/^(\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(f[px]))continue;
  let hour=Number(t[1]);
  if(t[4]){
   if(hour<1||hour>12)continue;
   hour=hour%12+(t[4].toUpperCase()==='PM'?12:0);
  }else if(hour>23)continue;
  const at=Date.parse(d+'T'+String(hour).padStart(2,'0')+':'+t[2]+':'+(t[3]||'00')+'+05:30');
  if(!Number.isFinite(at)||new Date(at+19800000).toISOString().slice(0,10)!==d)continue;
  rows.push({symbol,price:Number(f[px].replaceAll(',','')),at});
 }
 return rows;
}
function yahooFresh(rows,day,delivery,now){
 const base=Date.parse(day+'T00:00:00+05:30'),seen=new Map();
 for(const q of rows){
  const {symbol,price,at}=q;
  if(typeof symbol!=='string'||!/^[A-Z0-9][A-Z0-9&-]{0,25}\.NS$/.test(symbol)||
   !Number.isFinite(price)||price<=0||!Number.isSafeInteger(at)||at>now||
   at<base+555*60000||at>=base+970*60000)continue;
  if(delivery?at<base+930*60000:now-at>=300000)continue;
  if(!seen.has(symbol)||seen.get(symbol).at<at)seen.set(symbol,q);
 }
 return [...seen.values()].sort((a,b)=>a.symbol.localeCompare(b.symbol));
}
async function yahooRead(input){
 if(yahooLoading)return;
 yahooLoading=true;yahooReadAt=Date.now();yahooError='';
 try{
  const file=input.getFile?await input.getFile():input;
  if(!file.size||file.size>1048576)throw Error('size');
  const rows=yahooRows(await file.text());
  if(input===yahooFile)yahooCache=rows;
 }catch{
  if(input===yahooFile){yahooCache=[];yahooError='Could not read this file. Select a Yahoo CSV or quote JSON up to 1 MB.'}
 }finally{yahooLoading=false}
}
function yahooPanel(v){
 const now=Date.now(),delivery=isDelivery(),s=currentModel()?.snapshot;
 if(yahooDay!==v.day){yahooFile=null;yahooCache=[];yahooDay=v.day}
 let box=$('yahooReference');
 if(failed||!ownerView()||!yahooWindow(s,v,delivery,now)){
  if(box)box.remove();
  yahooCache=[];yahooReadAt=0;yahooError='';
  if(!yahooFile?.getFile)yahooFile=null;
  return;
 }
 if(!box){
  box=el('div');box.id='yahooReference';
  box.style.cssText='margin:10px 0;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--panel-2)';
  const intro=el('strong','Yahoo Finance · Reference only');
  const hint=el('p','Upstox is rate-limited. Signals stay on WAIT. Choose a Yahoo export for NSE prices. This tab reads it during outages today. Nothing is uploaded.','muted');
  const choose=el('button','Open Yahoo file');choose.type='button';
  const file=el('input');file.type='file';file.accept='.csv,.json';file.hidden=true;
  const select=f=>{if(!f||yahooLoading)return;yahooFile=f;yahooCache=[];void yahooRead(f)};
  file.onchange=()=>{select(file.files[0]);file.value=''};
  choose.onclick=async()=>{
   if(!window.showOpenFilePicker){file.click();return}
   try{
    const [selected]=await window.showOpenFilePicker({types:[{description:'Yahoo quotes',accept:{'text/csv':['.csv'],'application/json':['.json']}}]});
    select(selected);
   }catch(e){if(e.name!=='AbortError')file.click()}
  };
  const forget=el('button','Disconnect file');forget.type='button';forget.id='yahooForget';
  forget.onclick=()=>{yahooFile=null;yahooCache=[];yahooError='';box.remove()};
  const info=el('p',null,'muted');info.id='yahooInfo';
  const view=el('div',null,'grid');view.id='yahooPrices';view.style.cssText='max-height:15rem;overflow:auto';
  const link=el('a','Open Yahoo Finance');link.href='https://in.finance.yahoo.com/portfolios/';
  link.target='_blank';link.rel='noopener noreferrer';link.style.marginLeft='10px';
  box.append(intro,hint,choose,file,forget,link,info,view);$('ownerReceipt').after(box);
 }
 if(yahooFile?.getFile&&!yahooLoading&&now-yahooReadAt>=60000)void yahooRead(yahooFile);
 const fresh=yahooFresh(yahooCache,v.day,delivery,now);
 const info=$('yahooInfo'),view=$('yahooPrices'),button=$('yahooForget');
 button.hidden=!yahooFile;
 const msg=!yahooFile?'CSV columns · Symbol (.NS), Current Price, Date (MM/DD/YYYY or YYYY-MM-DD), Time (IST). Yahoo quote JSON also works.':
  yahooError||(yahooLoading?'Checking file…':(fresh.length?fresh.length+(delivery?' closing quotes':' quotes under 5 min old')+' · IST':
  (delivery?'No closing quotes from today after 15:30 IST.':'No NSE quotes from the last 5 minutes.'))+
  (yahooFile.getFile?' File checked each minute during the outage.':' Select a new export to refresh.'));
 if(info.textContent!==msg)info.textContent=msg;
 const key=JSON.stringify(fresh);
 if(view.lastQuotes===key)return;
 view.lastQuotes=key;
 view.replaceChildren(...fresh.map(q=>tile(q.symbol,money(q.price),new Date(q.at+19800000).toISOString().slice(11,19)+' IST')));
}
function ownerHealth(){`);
  edit("line.hidden=isDelivery();if(line.textContent!==note)line.textContent=note;", "try{yahooPanel(v)}catch{$('yahooReference')?.remove()}line.hidden=isDelivery();if(line.textContent!==note)line.textContent=note;");
  return html;
}
