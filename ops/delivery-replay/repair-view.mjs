// Derive a separate read model for private history. Do not rewrite the stored
// snapshot or feed the historical rows back to live exits and notifications.
function savedCheckpoints(s,today){
 const byDay={};
 if(s.mode!=='intraday'||s.data_source!=='Upstox V3 OHLCV'||s.replay||s.hypothetical)return byDay;
 const saved=s.outcome_sessions||{};
 const add=(day,batch)=>{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||day>today||!Array.isArray(batch))return;
  const rows=batch.filter(x=>x&&x.session===day&&(x.sym||x.symbol)&&!x.hypothetical&&!x.replay&&
   [x,x.paper].every(a=>a?.provider==null||String(a.provider).toLowerCase()==='upstox'));
  if(!rows.length)return;
  byDay[day]=rows.map(r=>{
   const {session,sym,symbol,time,entry,noon_peak,peak,p12,p1200,p315,p330,result,screen_v1,paper}=r;
   const {stop,t1,target1}=r;
   const card={session,sym:sym||symbol,time,entry,stop,t1,target1,noon_peak,peak,p12,p1200,p315,p330,result};
   if(screen_v1?.version==='confirmation-1'){
    const {version,decision,net_rr,stress_rr,break_even,missing,failed}=screen_v1;
    card.screen_v1={version,decision,net_rr,stress_rr,break_even,missing,failed};
   }
   if(paper?.version==='owner-v1'){
    const {state,first,fill,exit,fees,net,pct,ended}=paper;
    card.paper={state,first,fill,exit,fees,net,pct,ended};
   }
   return card;
  });
 };
 for(const d of Object.keys(saved).sort().reverse().slice(0,90))add(d,saved[d]);
 if(!byDay[s.outcome_date])add(s.outcome_date,s.outcomes);
 return byDay;
}
function repairDashboardPage(original){
 let page=original;
 function change(a,b){
  if(page.split(a).length!==2)throw Error('Dashboard template drift at '+a.slice(0,78));
  page=page.replace(a,()=>b);
 }
 try{
  change("const primary=['dashboard','stocks','watchlist'];","const primary=['dashboard','live','stocks','watchlist'];");
  change("if(f&&ownerView()&&!failed){","if(ownerView()&&!failed){");
  change("for(const r of list(d.history)){\n   if(!r?.symbol","for(const r of list(d.history).slice().sort((a,b)=>timestamp(b.time_ist)-timestamp(a.time_ist))){\n   if(!r?.symbol");
  change("c.reason+(m.reason&&!c.ready?' '+m.reason:'')","c.reason");
  change("const r=s.replay;","if(s.hypothetical)return true;\n const r=s.replay;");
  change("const decision=ready?(status==='DO_NOT_BUY'",`const live=ready&&evaluated===local.day&&local.m>=930&&!dsClosed(local);
  const decision=live?(status==='DO_NOT_BUY'`);
  change(":status==='WATCH'?'Near breakout. No confirmed BUY.'",":!live?'Previous Delivery session '+evaluated+' · Historical only.':status==='WATCH'?'Near breakout. No confirmed BUY.'");
  change("local,ready,live:ready,decision,candles,expected","local,ready,live,decision,candles,expected");
  change("const summary=!available?'Latest session is not verified.", "const summary=c.ready&&!c.live?'Recorded session '+c.evaluated+' · Historical score only.':!available?'Latest session is not verified.");
  change("const overdue=receipt?.missing&&receipt.due===Math.floor(local.m/5)*5;",`const minute=Math.floor(local.m/5)*5;
 const mark=receipt?.slots?.[String(minute)];
 const overdue=owner&&(!ownerSessionPlan(local.day).includes(minute)||(mark!=null&&mark!=='ok')||(receipt.missing&&receipt.due===minute));`);
  change("!ready?(m.reason?String(m.reason):'Waiting for verified '+expected+' daily close.')",
   "!ready?(evaluated&&evaluated!==expected?'Last scan '+evaluated+' · Missing verified close for '+expected+'.':m.reason?String(m.reason):'Waiting for verified '+expected+' daily close.')");
  change("const today=overviewDate(c.local);\n const sameSession=",`const today=overviewDate(c.local);
 if(dsClosed(c.local)&&!failed){
  const message=strategy==='delivery'&&c.expected&&c.evaluated!==c.expected?
    'Missing live Delivery for '+c.expected+'. Last recorded session '+(c.evaluated||'unavailable')+'.':
    c.local.label+' · No scan due today. See Signal History for earlier results.';
  return {...c,snap:{},m:{},ready:false,live:false,decision:'WAIT',lastBar:'',reason:message};
 }
 const sameSession=`);
  change("const before=c.local.m<480,after=c.local.m>=930;","const before=c.local.m<480||dsClosed(c.local),after=c.local.m>=930;");
  change("if(!failed&&after&&!sample&&day===d.outcome_date","if(!failed&&(after||before)&&!sample&&day&&day===d.outcome_date");
  change("const slots=ownerSlot(c.local).slots,plan=ownerSessionPlan(day);","const slots=obj(obj(ownerSlot(c.local).a.days)[day]),plan=ownerSessionPlan(day);");
  change("compactQuotes(d,idx,overviewDate(c.local),c.local.day)","compactQuotes(d,idx,dsQuoteDay(c.local),c.local.day)");
  change("day!==actualDay?' · Previous day'","day!==actualDay?' · '+day+' · Historical'");
  change(":' Waiting for today’s quote'",":dsClosed(session())?' Market closed · No verified quote for the last session':' Waiting for today’s quote'");
  change("el('span',(isDelivery()?'Delivery':'Intraday')+' · '+ov.reason)","el('span',' '+(isDelivery()?'Delivery':'Intraday'))");
  change("plain('dashboardHealth',isDelivery()||!ov.ready?ov.reason:'Feed '","plain('dashboardHealth',isDelivery()||!ov.ready?'':'Feed '");
  change("+' min old · ':'')+ov.reason);","+' min old':'') );");
  change("line.hidden=isDelivery();if(line.textContent!==note)","line.hidden=isDelivery()||(dsClosed(v)&&!failed);if(line.textContent!==note)");
  change("const note=[alert,priorMissing?", "const note=dsClosed(v)&&!failed?v.label+' · No Intraday scans scheduled today.':[alert,priorMissing?");
  change("const actions=el('div',null,'buy-front-actions');actions.append(more);",`const actions=el('div',null,'buy-front-actions');
  if(v.kind==='current'&&moreRows){
   const all=el('a','All BUY →','buy-front-more');all.href='?data=upstox-scan&mode='+strategy+'#live';actions.append(all);
  }
  actions.append(more);`);
  change("const symbol=o.symbol??o.sym, day=isDelivery()?dateKey(o.session):dateKey(d.outcome_date);","const symbol=o.symbol??o.sym, day=dateKey(o.session||d.outcome_date);");
  change("Object.entries(obj(d.outcome_sessions))","Object.entries(obj(d.checkpoints))");
  change("...list(d.outcomes).map(row=>({row,day:d.outcome_date}))","...list(d.checkpoints?[]:d.outcomes).map(row=>({row,day:d.outcome_date}))");
  change("if(!labels.includes(row.result)||","if(row.hypothetical||row.replay||!labels.includes(row.result)||");
  change("if(!['BUY','DO_NOT_BUY','WATCH'].includes(e.key))return true;", "if(e.summaryOnly)return false;\n  if(!['BUY','DO_NOT_BUY','WATCH'].includes(e.key))return true;");
  change("byBuy.set(symbol+'|'+at,{symbol,buyDay,exitDay});","byBuy.set(symbol+'|'+at,{symbol,buyDay,exitDay,entry:Number(row.entry)});");
  change('<label>Side <select id="historySide">','<label>Signal or outcome <select id="historySide">');
  change('<option value="SELL">SELL</option>', '<option value="STOP">Stop hit</option>');
  change("const confirmed=ownerExitIndex(d,mode,session().day).byBuy;","");
  change("function drawHistory(d){const filter=","function drawHistory(d){const confirmed=ownerExitIndex(d,mode,session().day).byBuy;const filter=");
  change("(!side||x.side===side)","(!side||(side==='STOP'?dsConfirmedExit(x,isDelivery(),confirmed):x.side===side))");
  change("const exit=confirmed.get(symbol+'|'+at);","const exit=dsConfirmedExit(o,isDelivery(),confirmed);");
  change("const name=ownerSignalName(growwLink({...o,symbol},true),'SELL');","const name=dsStockName({...o,symbol},'SELL');");
  change("card.append(title,el('p','Historical record only.", "dsAddCheckpoints(grid,d,r);\n   card.append(title,el('p','Historical record only.");
  change('<div id="historyRows" class="scroll"></div>',`<div class="pager" id="historyPager" hidden>
  <button type="button" id="historyPrev" aria-label="Previous signal page">Previous</button>
  <p id="historyPage" class="countbar" aria-live="polite"></p>
  <button type="button" id="historyNext" aria-label="Next signal page">Next</button>
 </div><div id="historyRows" class="scroll"></div>`);
  change("set('historyRows',[signalTable(matches.slice(0,300),'No historical signals match these filters.',0,true)]);",
   "dsHistoryTable(matches,JSON.stringify([mode,day,side,filter]));");
  change("+' total in the log. Up to 1,000 most recent records available here.'","+' saved records · Latest 1,000 retained.'");
  change("<main>\n<section id=\"dashboard\">",`<div id="dsSessionExpired" role="alert" hidden style="padding:1rem;text-align:center">Your session has expired. Prices are no longer current. <a href="/">Sign in to Daily Scan</a></div>
<main>
<section id="dashboard">`);
  change("if(!response.ok)continue;const data=obj(await response.json());","if(response.status===401){$('dsSessionExpired').hidden=false;break}if(!response.ok)continue;const data=obj(await response.json());");
  change("if(result){model=result;lastDashboardCheck=","if(result){$('dsSessionExpired').hidden=true;model=result;lastDashboardCheck=");
  change("$('refresh').onclick=refresh;","$('refresh').onclick=()=>{dsRetryCharts();return refresh()};");
  change("plain('outcomeTitle',(isDelivery()?'Tracked Delivery lifecycle':'Latest checkpoint outcomes')+(d.outcome_date?' · '+d.outcome_date:''));",
   "const filteredRows=dsHistoryView(d,isDelivery(),day,side,filter,confirmed);\n plain('outcomeTitle',(isDelivery()?'Tracked Delivery lifecycle':'Intraday checkpoints')+' · '+(day||'All saved sessions')+' · '+filteredRows.length+' matching');");
  change("const outcomes=list(d.outcomes).filter(o=>(o.symbol??o.sym??'').toUpperCase().includes(filter)&&(!day||o.session===day)), count=","const outcomes=filteredRows, count=");
  change("['Stock','Entry',...extraHighs,'12:00','15:15','15:30','Recorded outcome'],list(d.outcomes).map(o=>[outcomeName(o),money(o.entry)","['Stock','Session','Entry',...extraHighs,'12:00','15:15','15:30','Recorded outcome'],filteredRows.map(o=>[outcomeName(o),o.session,money(o.entry)");
  change("'No post-close outcome rows published.'","'No saved Intraday checkpoints match these filters.'");
  change("const p=obj(s.paper_summary), outcomes=list(d.outcomes);","const p=obj(s.paper_summary), outcomes=dsPaperSet(d);");
  change("return [x.sym,x.session??d.outcome_date,x.screen_v1","return [x.sym??x.symbol,x.session??d.outcome_date,x.screen_v1");
  change("q.oninput=paint;paint();","const editing=document.activeElement===q;\n  q.oninput=paint;paint();");
  change("separately.'),q,grid);","separately.'),q,grid);\n  if(editing)q.focus({preventScroll:true});");
  change("'Waiting for private outcomes.'","isNum(p.closed)&&p.closed>0?'Summary available. Individual outcomes were not retained.':'No completed paper outcomes available yet.'");
  change("const groups=[['gainers','Top gainers'],['losers','Top losers'],['active','Most active by traded value']];",`const src=archivedCards?archivedCards.sample||{}:s, market=dsMarketRows(src,isDelivery());
 const dates=dsMarketDates(d,src);
 dsCaption('dsQuoteDates','marketTiles',dates);
 dsCaption('dsSectorDates','sectorTiles',dates);
 const groups=[['gainers','Top gainers'],['losers','Top losers'],['active',market.avg?'Highest average traded value · prior 20 sessions':'Most active by traded value']];`);
  change("const vals=list(archivedCards?archivedCards.sample?.metrics?.[k]:m[k]);","const vals=market[k];");
  change("table(['Stock',k==='active'?'Traded value':'Change']","table(['Stock',k==='active'?(market.avg?'Daily average':'Traded value'):'Change']");
  change("'No completed values.'","'No verified values saved for this scan.'");
  const a=page.indexOf("tile('Last successful scan',timestr(h.last_successful_scan_ist)");
  const b=page.indexOf("tile('Missing or stale candles'",a);
  if(a<0||b<a||b-a>1500)throw Error('Status tiles missing');
  change(page.slice(a,b),"dsSlotTile(d,c),isDelivery()?tile('Completed daily session',c.lastBar||'Unavailable',c.expected?'Expected session '+c.expected:'Calendar not verified'):dsCandleTile(c),");
  const start=page.indexOf("tile('Scan coverage',isNum(m.completion_pct)");
  const end=page.indexOf("]);plain('systemError'",start);
  if(start<0||end<start||end-start>500)throw Error('Coverage not found');
  change(page.slice(start,end),"dsCoverageTile(c)");
  change("drawPerformance(d);assets(d);drawSystem(d,c);ownerResearch(d,c);","drawPerformance(d);assets(d);drawSystem(d,c);ownerResearch(d,c);dsRepairStatus(d,c);");
  change("const es=events(d);set('dashboardEvents',eventRows(es.filter(e=>dateKey(e.at)===overviewDay).slice(0,5)));",`const es=events(d),recent=es.filter(e=>dateKey(e.at)===overviewDay);
 set('dashboardEvents',recent.length?eventRows(recent.slice(0,5)):es.length?[empty('Previous scanner events · Historical'),...eventRows(es.slice(0,5))]:[empty('No scanner events recorded yet.')]);`);
  change("n.append(b(eventTitles[e.key]||e.key||'Event'","n.append(b(e.key==='OWNER_AUDIT'?'Scan receipts only':eventTitles[e.key]||e.key||'Event'");
  change("function dsEventLabel(e){","function dsEventLabel(e){\n if(e.key==='OWNER_AUDIT')return el('span',String(e.message||'').replace('complete sessions','sessions with scans on time')+' · Report receipts checked separately.');");
  change("impactEdition.status==='partial'?'Partial source check · ':'Checked '","impactEdition.status==='partial'?'Partial edition · ':'News edition · '");
  change("plain('clock',last?'NSE '+last:'Completed daily candles');","plain('clock',(dsClosed(v)?v.label+' · ':'')+(last?'NSE '+last:'Completed daily candles'));");
  change("const sections={dashboard:",dsRepairClient+"\nconst sections={dashboard:");
  return page;
 }catch(err){
  if(typeof WorkerEntrypoint==='undefined'||typeof HTMLRewriter==='undefined')throw err;
  console.error('Dashboard view update skipped',err.message);
  return original;
 }
}
