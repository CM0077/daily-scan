// Links are display-only. No ticker searches, network lookup or feed writes.
const dsStockState=new Map();
function dsIndexStocks(c){
 dsStockState.clear();
 if(!c.live||historicalScan(c.snap))return;
 const until=buyNameExpires(c,mode);
 for(const r of list(c.snap.lookup))dsStockState.set(r.symbol,[r.status,until]);
 for(const w of list(c.snap.watches))dsStockState.set(w.symbol??w.sym,['WATCH',0]);
 for(const r of list(c.snap.signals))dsStockState.set(r.symbol??r.sym,[r.side,until]);
}
function dsStockName(row,status,until=0,label,recorded=false){
 const symbol=String(row?.symbol??row?.sym??'').trim().toUpperCase();
 if(!symbol)return el('span',label||'—');
 if(!status)[status,until]=dsStockState.get(symbol)||['WAIT',0];
 const key=norm(status);
 const buy=key==='BUY'&&(recorded||until>Date.now());
 const red=['SELL','EXIT','DO_NOT_BUY','STOP','STOP_HIT','REJECTED'].includes(key);
 const link=growwDestination(symbol,row.groww_url);
 const direct=link.direct&&/^https:\/\/groww\.in\/stocks\/[a-z0-9-]+\/?$/.test(link.url);
 const n=el(direct?'a':'span',label||symbol,'dsStockName');
 n.dataset.signalTone=buy?'buy':red?'sell':'wait';
 if(buy&&!recorded)n.dataset.signalNameUntil=String(until);
 if(direct){
  n.href=link.url;n.target='_blank';n.rel='noopener noreferrer';
  n.title='Open '+symbol+' on Groww';
  n.setAttribute('aria-label',(label&&label.endsWith(' · '+symbol)?label:(label&&label!==symbol?label+' · ':'')+symbol)+' on Groww (opens in a new tab)');
 }else n.title='No verified Groww stock page for '+symbol;
 return n;
}
function dsStockCell(header,v){
 if(typeof v!=='string'||!['Stock','Symbol','Paper estimate'].includes(header)||!(/^[A-Z0-9&._-]{1,32}$/.test(v)))return v;
 return dsStockName({symbol:v});
}
function dsEventLabel(e){
 const n=el('span'),symbol=String(e.symbol||'').trim(),text=(e.title||symbol)+(e.message?' · '+e.message:'');
 if(!symbol){n.textContent=text;return n}
 const start=text.indexOf(symbol);
 if(start<0){n.append(dsStockName({symbol}),' · ',text);return n}
 n.append(text.slice(0,start),dsStockName({symbol}),text.slice(start+symbol.length));return n;
}
function dsLookupState(r,c,exits){
 const available=!r.directoryOnly&&c.live&&!historicalScan(c.snap);
 const decision=available?norm(r.status):'WAIT';
 const until=decision==='BUY'?buyNameExpires(c,'delivery'):0;
 const exit=exits?.get(r.symbol);
 const newBuy=until>Date.now()&&exit&&c.evaluated>exit.buyDay;
 const status=exit&&!newBuy?'SELL':until>Date.now()?'BUY':decision==='WATCH'||decision==='DO_NOT_BUY'?decision:'WAIT';
 return {status,until,exit};
}
function dsLookupOption(r,c,option,exits){
 const {status,until}=dsLookupState(r,c,exits);
 const item=el('div',null,'dsLookupItem');
 item.dataset.lookupSymbol=r.symbol;
 const name=(r.name&&r.name!==r.symbol?r.name+' · ':'')+r.symbol;
 const link=dsStockName(r,status,until,name);
 option.textContent='View';option.setAttribute('aria-label','View '+r.symbol+' in Daily Scan');
 item.append(link,option);return item;
}
