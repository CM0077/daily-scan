// Staging-only: must be wired behind owner auth with a shared atomic request budget.
const ORIGIN='https://api.upstox.com';
const equity=/^NSE_EQ\|INE[A-Z0-9]{9}$/, index=/^(NSE_INDEX\|Nifty 50|NSE_INDEX\|Nifty Bank)$/, future=/^NSE_FO\|[0-9]{1,14}$/;
const names=new Set(['P/E','P/B','ROA','ROE','ROCE','EV/EBITDA']);
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const qty=v=>Number.isSafeInteger(v)&&v>=0;
const positive=v=>finite(v)&&v>0;
const round=v=>Math.round(v*10000)/10000;
const validKey=k=>typeof k==='string'&&(equity.test(k)||index.test(k));
function endpoint(path,query){const u=new URL(path,ORIGIN);if(query)u.search=new URLSearchParams(query).toString();return u.toString()}
export function plan(kind,key,contract,now){
 if(!validKey(key))return null;
 if(kind==='ratios'&&equity.test(key))return{url:endpoint('/v2/fundamentals/'+key.slice(7)+'/key-ratios'),ttl:21600};
 if(kind==='margin'&&equity.test(key))return{url:endpoint('/v2/fundamentals/'+key.slice(7)+'/income-statement',{type:'consolidated',time_period:'quarterly'}),ttl:21600};
 if(kind==='depth'&&equity.test(key))return{url:endpoint('/v3/market-quote/quotes',{instrument_key:key}),ttl:30};
 if(kind==='options')return{url:endpoint('/v2/option/chain',{instrument_key:key,expiry_date:key==='NSE_INDEX|Nifty 50'?'current_week':'current_month'}),ttl:60};
 if(kind==='basis'&&contract?.underlying===key&&typeof contract.key==='string'&&future.test(contract.key)&&finite(contract.expiresAt)&&contract.expiresAt>now&&contract.expiresAt-now<=100*86400000)
  return{url:endpoint('/v3/market-quote/quotes',{instrument_key:key+','+contract.key}),ttl:30};
 return null;
}
const ratioValue=v=>typeof v==='string'&&/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?%?$/.test(v)&&v.length<=18?v:null;
export function normalize(kind,key,data,now,contract){
 if(!finite(now)||!validKey(key))return null;
 if(kind==='ratios'&&Array.isArray(data)){
  const seen=new Set(),ratios=[];
  for(const x of data)if(names.has(x?.name)){
   if(seen.has(x.name))return null;
   seen.add(x.name);
   const company=ratioValue(x.company_value),sector=ratioValue(x.sector_value);
   if(company!==null||sector!==null)ratios.push({name:x.name,company,sector});
  }
  return ratios.length?{ratios}:null;
 }
 if(kind==='margin'){
  if(data?.type!=='consolidated'||data.time_period!=='quarterly'||data.units_in!=='crore')return null;
  const top=category=>Array.isArray(data.income_statement)?data.income_statement.find(x=>x.category===category)?.history?.[0]:null;
  const r=top('revenue'),p=top('net_profit');
  return typeof r?.period==='string'&&/^[A-Za-z]{3} 20[0-9]{2}$/.test(r.period)&&r.period===p?.period&&positive(r.value)&&finite(p.value)
   ?{margin_pct:round(100*p.value/r.value),reporting_period:r.period}:null;
 }
 if(kind==='options'){
  if(!Array.isArray(data)||!data.length||data.length>5000)return null;
  const expiry=data[0]?.expiry, end=typeof expiry==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(expiry)?Date.parse(expiry+'T15:30:00+05:30'):NaN;
  if(!finite(end)||end<now)return null;
  const strikes=new Set(); let call=0,put=0;
  for(const x of data){
   const c=x?.call_options?.market_data?.oi,p=x?.put_options?.market_data?.oi;
   if(x?.underlying_key!==key||x.expiry!==expiry||!positive(x.strike_price)||strikes.has(x.strike_price)||!qty(c)||!qty(p))return null;
   strikes.add(x.strike_price);call+=c;put+=p;
  }
  return qty(call)&&qty(put)&&call>0?{put_call_oi:round(put/call),expiry,strikes:strikes.size,provider_timestamp:null}:null;
 }
 const quote=k=>data&&typeof data==='object'&&!Array.isArray(data)?Object.values(data).find(v=>v?.instrument_token===k):null;
 const fresh=q=>{const quoteAt=Date.parse(q?.timestamp),tradeAt=Number(q?.last_trade_time);return finite(quoteAt)&&finite(tradeAt)&&quoteAt<=now+5000&&quoteAt>=now-90000&&tradeAt>=now-90000&&tradeAt<=now+5000;};
 const q=quote(key);if(!fresh(q))return null;
 if(kind==='depth'){
  const picked=xs=>Array.isArray(xs)&&xs.length>=1&&xs.length<=5&&xs.every(x=>qty(x?.quantity)&&finite(x.price)&&x.price>=0)?xs.filter(x=>x.quantity>0&&x.price>0):null;
  const b=picked(q.depth?.buy),a=picked(q.depth?.sell);
  if(!b?.length||!a?.length||Math.max(...b.map(x=>x.price))>=Math.min(...a.map(x=>x.price)))return null;
  const bid=b.reduce((s,x)=>s+x.quantity,0),ask=a.reduce((s,x)=>s+x.quantity,0);
  return qty(bid)&&qty(ask)?{depth_imbalance_pct:round(100*(bid-ask)/(bid+ask)),bid_levels:b.length,ask_levels:a.length,quote_at:q.timestamp}:null;
 }
 if(kind==='basis'&&contract?.underlying===key&&contract.expiresAt>now){
  const f=quote(contract.key);
  return fresh(f)&&positive(q.last_price)&&positive(f.last_price)&&Math.abs(Number(q.last_trade_time)-Number(f.last_trade_time))<=30000
   ?{basis_pct:round(100*(f.last_price/q.last_price-1)),future_expires_at:new Date(contract.expiresAt).toISOString(),spot_quote_at:q.timestamp,future_quote_at:f.timestamp}:null;
 }
 return null;
}
// Only accept the server's verified, current beginning-of-day instrument master.
export function resolveNseFuture(rows,key,now){
 if(!Array.isArray(rows)||!finite(now)||!validKey(key))return null;
 const candidates=new Map();
 for(const x of rows){
  if(x?.segment!=='NSE_FO'||x.exchange!=='NSE'||x.instrument_type!=='FUT'||x.underlying_key!==key||typeof x.instrument_key!=='string'||!future.test(x.instrument_key)||!Number.isSafeInteger(x.expiry)||x.expiry<now-86400000||x.expiry>now+100*86400000)continue;
  const day=new Date(x.expiry+19800000).toISOString().slice(0,10),expiresAt=Date.parse(day+'T15:30:00+05:30');
  if(expiresAt<=now)continue;
  if(candidates.has(expiresAt)&&candidates.get(expiresAt)!==x.instrument_key)return null;
  candidates.set(expiresAt,x.instrument_key);
 }
 if(!candidates.size)return null;
 const expiresAt=Math.min(...candidates.keys());
 return {key:candidates.get(expiresAt),underlying:key,expiresAt};
}
// The caller must supply a verified owner and durable, atomic global budget helpers.
export async function researchInput(req,u,env,dep){
 const json=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'same-origin'}});
 if(req.method!=='POST')return json(405,{error:'Use the owner input button.'});
 if(req.headers.get('Origin')!==u.origin)return json(403,{error:'Owner dashboard required.'});
 if(!env.UPSTOX_ANALYTICS_TOKEN||!dep.owner)return json(404,{error:'Research feed unavailable.'});
 const {kind,key}=Object.fromEntries(u.searchParams),now=dep.now();
 if(!validKey(key)||u.searchParams.getAll('kind').length!==1||u.searchParams.getAll('key').length!==1)return json(400,{error:'Invalid instrument or research tool.'});
 try{
  const contract=kind==='basis'?await dep.resolveContract(key):undefined;
  const call=plan(kind,key,contract,now);if(!call)return json(400,{error:'Invalid instrument or research tool.'});
  const id=[kind,key,contract?.key??''].join('/'),cached=await dep.cacheGet(id);
  if(cached&&cached.expiresAt>now&&cached.value&&typeof cached.value==='object')return json(200,cached.value);
  if(!await dep.reserve(now))return json(429,{error:'Research request budget reached. Use manual inputs or try again.'});
  const result=await dep.fetch(call.url,{method:'GET',headers:{Accept:'application/json',Authorization:'Bearer '+env.UPSTOX_ANALYTICS_TOKEN},redirect:'manual',signal:AbortSignal.timeout(6000)});
  if(result.status===429){
   await dep.cooldown(dep.now(),30*60000);
   return json(429,{error:'Upstox rate limited. Use manual inputs.'});
  }
  if(!result.ok||!result.headers.get('Content-Type')?.includes('application/json'))return json(502,{error:'Research data unavailable. Use manual inputs.'});
  const payload=await result.json(),done=dep.now(),data=payload?.status==='success'?normalize(kind,key,payload.data,done,contract):null;
  if(!data)return json(422,{error:'No verified data for this instrument. Use manual inputs.'});
  const value={source:'Upstox',fetched_at:new Date(done).toISOString(),kind,key,data};
  await dep.cachePut(id,{expiresAt:done+call.ttl*1000,value},Math.max(60,call.ttl));
  return json(200,value);
 }catch{return json(502,{error:'Research data unavailable. Use manual inputs.'});}
}
