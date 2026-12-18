import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

// Inputs are the owner HTML (after its portal-only transforms), not the Pages proxy.
export const signalColourCode=String.raw`
function ownerExitIndex(d,strategy,asOf){
 const latest=new Map(), records=new Map(), byBuy=new Map();
 const entryTimeKey=at=>strategy==='intraday'?Math.floor(at/1000)*1000:at;
 const key=(r)=>String(r.symbol??r.sym??'').toUpperCase();
 for(const r of [...list(d.rows),...list(d.history)]){
  const symbol=key(r),session=dateKey(r.session??r.time_ist),at=timestamp(r.time_ist);
  if(r.side!=='BUY'||!symbol||!/^\d{4}-\d{2}-\d{2}$/.test(session)||session>asOf||!Number.isFinite(at))continue;
  const id=symbol+'|'+session+'|'+entryTimeKey(at);
  if(!records.has(id))records.set(id,r);
  if(!latest.has(symbol)||at>timestamp(latest.get(symbol).time_ist))latest.set(symbol,r);
 }
 const outputs=strategy==='delivery'?list(d.outcomes):[
  ...Object.entries(obj(d.outcome_sessions)).flatMap(([day,rows])=>list(rows).map(row=>({row,day}))),
  ...list(d.outcomes).map(row=>({row,day:d.outcome_date}))
 ];
 for(const item of outputs){
  const row=strategy==='delivery'?item:item.row,symbol=key(row);
  const buyDay=strategy==='delivery'?dateKey(row.session):dateKey(item.day);
  const exitDay=strategy==='delivery'?dateKey(row.stop_date):buyDay;
  const labels=strategy==='delivery'?['Stop hit','Target 1 then stop']:['Stop hit','T1 hit, then stop'];
  if(!labels.includes(row.result)||!/^\d{4}-\d{2}-\d{2}$/.test(exitDay)||exitDay<buyDay||exitDay>asOf)continue;
  if(strategy==='delivery'&&(row.status!=='resolved'||exitDay<=buyDay))continue;
  // Intraday outcome times are original signal times rounded down to IST seconds.
  if(strategy==='intraday'&&!/^\d{2}:\d{2}:\d{2}$/.test(String(row.time)))continue;
  const at=strategy==='intraday'?timestamp(buyDay+'T'+row.time+'+05:30'):timestamp(row.time);
  if(!Number.isFinite(at))continue;
  const prior=records.get(symbol+'|'+buyDay+'|'+at);
  if(!prior||!isNum(row.entry)||!isNum(prior.entry)||Number(prior.entry)<=0||Number(row.entry)!==Number(prior.entry))continue;
  byBuy.set(symbol+'|'+at,{symbol,buyDay,exitDay});
 }
 const bySymbol=new Map();
 for(const [symbol,prior] of latest){
  const exit=byBuy.get(symbol+'|'+entryTimeKey(timestamp(prior.time_ist)));
  if(exit)bySymbol.set(symbol,exit);
 }
 return {byBuy,bySymbol};
}
function ownerSignalName(node,status,until=0){
 const wrap=el('span',null,'owner-signal-name');
 wrap.dataset.signalTone=status==='BUY'&&until>Date.now()?'buy':status==='SELL'?'sell':status==='WATCH'||status==='WAIT'||status==='BUY'?'wait':'neutral';
 if(wrap.dataset.signalTone==='buy')wrap.dataset.signalNameUntil=String(until);
 wrap.append(node);return wrap;
}
function ownerExitLabel(exit){
 return 'SELL / EXIT · Stop hit · '+exit.exitDay+' · Recorded';
}
function ownerFrontSignal(r,v,until,strategy,exits){
 const exit=exits.find(e=>e.symbol===r.symbol&&e.buyDay===dateKey(r.session??r.time_ist));
 const active=v.kind==='current'&&until>Date.now();
 const name=ownerSignalName(growwLink(r,true),exit?'SELL':active?'BUY':'WAIT',until);
 name.append(el('small',exit?ownerExitLabel(exit):active?'BUY':v.kind==='logged'?'WAIT · Logged BUY':'WAIT','owner-signal-label'));
 return name;
}
function clearOwnerSignalTone(){
 for(const node of document.querySelectorAll('[data-signal-name-until]')){
  if(Number(node.dataset.signalNameUntil)>Date.now())continue;
  node.dataset.signalTone='wait';delete node.dataset.signalNameUntil;
  const label=node.querySelector('.owner-signal-label');if(label)label.textContent='WAIT';
  const badge=node.closest('summary,.buy-front-head')?.querySelector('[data-signal-buy-badge]');
  if(badge){badge.textContent='WAIT';badge.classList.remove('good');badge.classList.add('wait');}
 }
}
`;

const style=`<style id="owner-signal-name-colours">
.owner-signal-name[data-signal-tone="buy"],.owner-signal-name[data-signal-tone="buy"] a{color:var(--green)}
.owner-signal-name[data-signal-tone="sell"],.owner-signal-name[data-signal-tone="sell"] a{color:var(--red)}
.owner-signal-name[data-signal-tone="wait"],.owner-signal-name[data-signal-tone="wait"] a{color:var(--yellow)}
.owner-signal-name .owner-signal-label{display:block;color:inherit;font-size:.75rem;font-weight:500}
.owner-signal-exits{margin:.5rem 0;display:grid;gap:.35rem}
</style>`;

export function applySignalColours(html){
 if(html.includes('id="owner-signal-name-colours"'))throw new Error('Already applied');
 const patch=(before,after)=>{
  const a=html.indexOf(before);
  if(a<0||html.indexOf(before,a+before.length)>=0)throw new Error('Missing or ambiguous owner HTML anchor: '+before.slice(0,120));
  html=html.slice(0,a)+after+html.slice(a+before.length);
 };
 patch('</head>',style+'\n</head>');
 patch('function drawFrontBuys(){',signalColourCode+'\nfunction drawFrontBuys(){');
 patch('v:homeBuys(d,c)};','v:homeBuys(d,c),exits:[...ownerExitIndex(d,strategy,c.local.day).bySymbol.values()].filter(e=>e.exitDay===overviewDate(c.local))};');
 patch('({strategy,decision,reason,early,v,greenUntil})=>{','({strategy,decision,reason,early,v,greenUntil,exits})=>{');
 patch("growwLink(r,true,v.kind==='current'?greenUntil:0)","ownerFrontSignal(r,v,greenUntil,strategy,exits)");
 patch("const actions=el('div',null,'buy-front-actions');actions.append(more);",`if(exits.length){
   const exitList=el('div',null,'owner-signal-exits');
   exitList.append(el('strong','Recorded exits'));
   for(const exit of exits){
    const name=ownerSignalName(el('span',exit.symbol),'SELL');
    name.append(el('small',ownerExitLabel(exit),'owner-signal-label'));exitList.append(name);
   }
   card.append(exitList);
  }
  const actions=el('div',null,'buy-front-actions');actions.append(more);`);
 const linkedRows="growwLink(r,true,r.side==='BUY'?buyUntil:0)";
 if(html.includes(linkedRows))patch(linkedRows,"buyUntil&&r.side==='BUY'?ownerSignalName(growwLink(r,true),'BUY',buyUntil):growwLink(r,true)");
 else patch("r.side==='BUY'?growwLink(r,true,buyUntil):r.symbol","buyUntil&&r.side==='BUY'?ownerSignalName(growwLink(r,true),'BUY',buyUntil):r.side==='BUY'?growwLink(r,true):r.symbol");
 const liveWatch='growwLink({...w,symbol:w.symbol??w.sym},true)';
 const bundleWatch='const ticker=growwLink({...w,symbol},true);';
 if(html.includes(liveWatch))patch(liveWatch,`ownerSignalName(${liveWatch},'WATCH')`);
 else patch(bundleWatch,`const ticker=ownerSignalName(growwLink({...w,symbol},true),'WATCH');`);
 patch("if(fresh&&!watch&&r.side==='BUY')markCurrentBuy(title,buyNameExpires(c,mode));\n title.append(b(fresh?r.side:'Logged / last snapshot',fresh?colorFor(r.side):'neutral'));",`const until=fresh&&!watch&&r.side==='BUY'?buyNameExpires(c,mode):0;
 const exit=ownerExitIndex(d,mode,c.local.day).bySymbol.get(r.symbol);
 const status=exit&&exit.exitDay===overviewDate(c.local)?'SELL':until>Date.now()?'BUY':fresh&&watch?'WATCH':'WAIT';
 title.replaceChildren(ownerSignalName(el('span',r.symbol),status,until),
   b(status==='SELL'?ownerExitLabel(exit):status==='WAIT'&&!fresh?'WAIT · Logged / last snapshot':status,colorFor(status)));
 if(status==='BUY')title.lastElementChild.dataset.signalBuyBadge='true';`);
 patch("header.append(markCurrentBuy(el('h3',row.name||row.symbol),available&&decision==='BUY'?buyNameExpires(c,'delivery'):0),decisionBadge(decision));",`const until=available&&decision==='BUY'?buyNameExpires(c,'delivery'):0;
 const exit=ownerExitIndex(d,'delivery',c.local.day).bySymbol.get(row.symbol);
 const newBuy=until>Date.now()&&exit&&c.evaluated>exit.buyDay;
 const status=exit&&!newBuy?'SELL':until>Date.now()?'BUY':decision==='WATCH'?'WATCH':decision==='DO_NOT_BUY'?'DO_NOT_BUY':'WAIT';
 const heading=el('h3');heading.append(ownerSignalName(el('span',row.name||row.symbol),status,until));
 header.append(heading,status==='SELL'?b(ownerExitLabel(exit),'bad'):decisionBadge(status));
 if(status==='BUY')header.lastElementChild.dataset.signalBuyBadge='true';`);
 patch("plain('outcomeTitle',(isDelivery()?'Tracked Delivery lifecycle':'Latest checkpoint outcomes')",`const confirmed=ownerExitIndex(d,mode,session().day).byBuy;
 const outcomeName=o=>{
  const symbol=o.symbol??o.sym, day=isDelivery()?dateKey(o.session):dateKey(d.outcome_date);
  const at=isDelivery()?timestamp(o.time):timestamp(day+'T'+o.time+'+05:30');
  const exit=confirmed.get(symbol+'|'+at);
  if(!exit||!Number.isFinite(at))return growwLink({...o,symbol},true);
  const name=ownerSignalName(growwLink({...o,symbol},true),'SELL');
  name.append(el('small',ownerExitLabel(exit),'owner-signal-label'));return name;
 };
 plain('outcomeTitle',(isDelivery()?'Tracked Delivery lifecycle':'Latest checkpoint outcomes')`);
 const outcomesLink="growwLink({...o,symbol:o.symbol??o.sym},true)";
 let count=0;
 for(const line of html.split('\n')){
  if(line.includes("set('outcomeRows'")&&line.includes(outcomesLink)){patch(line,line.replace(outcomesLink,'outcomeName(o)'));count++;}
  else if(line.includes("set('outcomeRows'")&&line.includes('[o.symbol??o.sym,')){patch(line,line.replace('[o.symbol??o.sym,','[outcomeName(o),'));count++;}
 }
 if(count!==2)throw new Error('Expected two owner outcome tables');
 patch("ownerHealth();clearExpiredBuyMarks();","ownerHealth();clearExpiredBuyMarks();clearOwnerSignalTone();");
 return html;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [input,output]=process.argv.slice(2);if(!input||!output||input===output)throw new Error('Use distinct input and output files.');
 writeFileSync(output,applySignalColours(readFileSync(input,'utf8')));
}
