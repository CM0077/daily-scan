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
  return html;
}
