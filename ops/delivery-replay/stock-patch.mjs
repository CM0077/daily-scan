// Expand the existing verified stock directory across the protected HTML template.
function addStockLinks(page){
 if(!page.includes('function growwDestination(')||!page.includes('function growwLink('))return page;
 const changes=[
  ["function growwLink(",stockNameClient+"\nfunction growwLink("],
  ["const a=markCurrentBuy(safeLink(compact?row.symbol:action,link.url),until);",
   "const a=markCurrentBuy(safeLink(compact?row.symbol:action,link.url),until);if(compact)a.classList.add('dsTicker');"],
  ["function render(){const d=currentModel(),c=scans(d);","function render(){const d=currentModel(),c=scans(d);dsIndexStocks(c);"],
  ["for(const v of row){const d=el('td');","for(const [i,raw] of row.entries()){const v=dsStockCell(headers[i],raw);const d=el('td');"],
  ["ownerSignalName(el('span',exit.symbol),'SELL')","dsStockName(exit,'SELL')"],
  ["set('deliveryLookupOptions',visible.map(({r})=>{","const dsExits=typeof ownerExitIndex==='function'?ownerExitIndex(d,'delivery',c.local.day).bySymbol:null;set('deliveryLookupOptions',visible.map(({r})=>{"],
  [`const until=available&&decision==='BUY'?buyNameExpires(c,'delivery'):0;
 const exit=ownerExitIndex(d,'delivery',c.local.day).bySymbol.get(row.symbol);
 const newBuy=until>Date.now()&&exit&&c.evaluated>exit.buyDay;
 const status=exit&&!newBuy?'SELL':until>Date.now()?'BUY':decision==='WATCH'?'WATCH':decision==='DO_NOT_BUY'?'DO_NOT_BUY':'WAIT';`,
   "const {status,until,exit}=dsLookupState(row,c,dsExits);"],
  ["ownerSignalName(el('span',row.name||row.symbol),status,until)","dsStockName(row,status,until,row.name||row.symbol)"],
  ["ownerSignalName(el('span',r.symbol),status,until)","dsStockName(r,status,until)"],
  ["card.append(header,el('p',row.symbol+' · NSE'+(!row.directoryOnly&&c.evaluated?' · Session '+c.evaluated:''),'muted'));",
   "const tickerLine=el('p',null,'muted');tickerLine.append(dsStockName(row,status,until),' · NSE'+(!row.directoryOnly&&c.evaluated?' · Session '+c.evaluated:''));card.append(header,tickerLine);"],
  ["  return option;\n }));\n if(previous){for(const option of $('deliveryLookupOptions').children)if(option.dataset.lookupSymbol===previous){option.focus({preventScroll:true});break}}",
   "  return dsLookupOption(r,c,option,dsExits);\n }));\n if(previous){for(const item of $('deliveryLookupOptions').children)if(item.dataset.lookupSymbol===previous){item.querySelector('button')?.focus({preventScroll:true});break}}"],
  ["const card=el('details'),title=el('summary',r.symbol);","const card=el('details'),title=el('summary');title.append(dsStockName(r,'WAIT'));"],
  ["if(symbol)n.append(el('strong',symbol+' · '));","if(symbol)n.append(dsStockName({symbol}),' · ');"],
  ["el('span',(e.title||e.symbol||'')+(e.message?' · '+e.message:''))","dsEventLabel(e)"],
  ["if(!exit||!Number.isFinite(at))return growwLink({...o,symbol},true);","if(!exit||!Number.isFinite(at))return dsStockName({...o,symbol},'WAIT');"],
  ["const signalTable=(rows,fil,buyUntil=0)=>","const signalTable=(rows,fil,buyUntil=0,recorded=false)=>"],
  ["buyUntil&&r.side==='BUY'?ownerSignalName(growwLink(r,true),'BUY',buyUntil):growwLink(r,true)","dsStockName(r,r.side,buyUntil,r.symbol,recorded)"],
  ["signalTable(matches.slice(0,300),'No historical signals match these filters.')","signalTable(matches.slice(0,300),'No historical signals match these filters.',0,true)"]
 ];
 for(const [before,after] of changes){
  if(after.includes('dsExits')&&!after.startsWith('const dsExits=')&&!page.includes('const dsExits='))continue;
  page=page.replace(before,()=>after);
 }
 const a=page.indexOf('function deliveryRangeCharts(snapshot,symbol,intraday){');
 const end='\n return node;\n}',b=page.indexOf(end,a)+end.length;
 if(a>=0&&b>a&&page.slice(a,b).includes('delivery-range-charts')&&!page.slice(a+9,b).includes('\nfunction '))page=page.slice(0,a)+dsChartClient+'\n'+page.slice(b);
 return page;
}
