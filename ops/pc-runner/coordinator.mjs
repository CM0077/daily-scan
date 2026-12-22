import {FullFeed, checkFullFeed} from './full-feed.mjs';
// Private coordinator. No scans until both the portal and the coordinator agree.
const IST=330*60000, TTL=90_000;
const actorKeys={pc:'PC_KEY',cloud:'CLOUD_KEY'};
const modes=new Set(['intraday','close','delivery']);
const preferences=new Set(['AUTO','PC','CLOUD']);
const pauseKey='upstox:candles:pause',readKey='upstox:reads',budgetKey='upstox:budget:until';
const held=(seconds,source)=>new Response('Candle requests paused.',{status:429,
 headers:{'Cache-Control':'no-store','Retry-After':String(seconds),'X-Scan-Pause':source}});
// Include the partial second at the start of every rolling window. After
// one minute round UP to the end of each ten-second bucket. No early expiry.
export function reserveRead(history,now){
 const sec=Math.floor(now/1000),buckets=[];
 let second=0,minute=0,total=0;
 for(const [stamp,count] of history){
  if(stamp<sec-1800)continue;
  const end=stamp<sec-60?Math.floor(stamp/10)*10+9:stamp;
  const last=buckets.at(-1);
  if(last?.[0]===end)last[1]+=count;
  else buckets.push([end,count]);
  total+=count;
  if(end>=sec-60)minute+=count;
  if(end>=sec-1)second+=count;
 }
 // Reserve headroom for non-scanner use. The engine keeps its own
 // stricter 1,900-candle limit. This ledger includes supplemental reads.
 let retry=0;
 for(const [span,n,max] of [[1,second,40],[60,minute,450],[1800,total,1950]]){
  if(n<max)continue;
  const first=buckets.find(([end])=>end>=sec-span);
  retry=Math.max(retry,first[0]+span+1-sec);
 }
 if(!retry){
  if(buckets.at(-1)?.[0]===sec)buckets.at(-1)[1]++;
  else buckets.push([sec,1]);
 }
 return {buckets,retry};
}
function waitSummary(payload,actor,s){
 const owner=actor==='pc'?'PC':'Cloud';
 if(payload.mode!=='intraday'||s.m<560||s.m>=875||!Array.isArray(payload.events))return owner;
 const audit=payload.events.find(e=>e?.type==='OWNER_AUDIT'&&e.days?.[s.day]);
 if(!audit)return owner;
 const slots=audit.days[s.day],plan=audit.scan_plans?.[s.day];
 const minutes=Array.isArray(plan)?plan:Array.from({length:63},(_,i)=>560+5*i);
 let wait=0,missing=0;
 for(const minute of minutes){
  if(!Number.isInteger(minute)||minute<560||minute>870||minute>s.m)continue;
  if(slots[minute]==='WAIT')wait++;
  else if(!['ok','late'].includes(slots[minute]))missing++;
 }
 return owner+' · '+wait+' WAIT · '+missing+' unconfirmed';
}
const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
const same=(a,b)=>{
 if(typeof a!=='string'||typeof b!=='string'||b.length<43||a.length!==b.length)return false;
 let delta=0; for(let i=0;i<a.length;i++)delta|=a.charCodeAt(i)^b.charCodeAt(i); return delta===0;
};
export function session(now,holidays){
 const d=new Date(now+IST),day=d.toISOString().slice(0,10),m=d.getUTCHours()*60+d.getUTCMinutes();
 return {day,m,active:d.getUTCFullYear()===2026&&d.getUTCDay()>0&&d.getUTCDay()<6&&!Object.hasOwn(holidays,day)};
}
export function due(mode,s){return s.active&&s.m<1020&&(mode==='intraday'?s.m>=525&&s.m<871:mode==='close'?s.m>=932:s.m>=970)}
async function connections(env, requireExclusive=true) {
 try {
  if(!env.BACKEND?.fetch || !env.DISPATCH?.fetch || !env.BRIDGE_ORIGIN)return false;
  const [bridge,dispatch]=await Promise.all([
   env.BACKEND.fetch(new Request(env.BRIDGE_ORIGIN+'/_hybrid/ready',{method:'POST'})),
   env.DISPATCH.fetch(new Request('https://dispatch.invalid/ready',{method:'POST'}))
  ]);
  if(bridge.status!==200||dispatch.status!==204)return false;
  const check=await bridge.json();
  return check.bridge===true&&(!requireExclusive||check.exclusive===true);
 }catch{return false}
}
const benchmarkKeys=['Nifty 50','Nifty Bank','India VIX','Nifty IT','Nifty Auto','Nifty Pharma',
 'Nifty FMCG','Nifty Metal','Nifty Realty','Nifty Energy'].map(name=>'NSE_INDEX|'+name);

export function previousRoster(snapshot,day,holidays,directory){
 const date=new Date(day+'T00:00:00Z');
 do{date.setUTCDate(date.getUTCDate()-1)}
 while([0,6].includes(date.getUTCDay())||Object.hasOwn(holidays,date.toISOString().slice(0,10)));
 const symbols=snapshot?.opening_liquidity_symbols;
 if(snapshot?.opening_liquidity_session!==date.toISOString().slice(0,10)||!Array.isArray(symbols))return [];
 const equities=symbols.slice(0,270).filter(symbol=>typeof symbol==='string'&&Object.hasOwn(directory,symbol))
  .map(symbol=>'NSE_EQ|'+directory[symbol]);
 return [...new Set([...benchmarkKeys,...equities])];
}

export class Coordinator {
 constructor(state,env,clock=Date.now){this.state=state;this.env=env;this.clock=clock;this.tail=Promise.resolve()}
 maintainFeed(lease,keys=[]){
  if(!this.feed || this.feed.day!==lease.day || this.feed.stopped){
   this.feed?.stop();
   this.feed=new FullFeed(this.env,this.clock,lease.day);
  }
  for(const key of keys){
   if(this.feed.keys.size<280)this.feed.keys.add(key);
  }
  const pending=this.feed.maintain(lease);
  if(pending)this.state.waitUntil(pending);
 }
 // Older desktop installations only send a lease renewal. Bootstrap from
 // the prior session even when the first REST history request was throttled.
 async bootstrapFeed(feed,holidays){
  try{
   const body=JSON.stringify({mode:'delivery'});
   const response=await this.env.BACKEND.fetch(new Request(this.env.BRIDGE_ORIGIN+'/_publish/upstox/state',{
    method:'POST',headers:{'Content-Type':'application/json','Content-Length':String(body.length)},body
   }));
   if(!response.ok)return;
   const keys=previousRoster(await response.json(),feed.day,holidays,NSE_EQUITIES);
   if(feed!==this.feed||feed.stopped||!keys.length)return;
   for(const key of keys)if(feed.keys.size<280)feed.keys.add(key);
   feed.bootstrapped=true;
   if(feed.socket)feed.subscribe();
  }catch{/* The existing candle reads remain available during a bridge outage. */}
 }
 // Serialize acquisition, preference and publication; reads can run concurrently.
 /** @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
 serial(fn){const p=this.tail.then(fn,fn);this.tail=p.then(()=>{},()=>{});return p}
 async control(body,actor){
  const now=this.clock(),store=this.state.storage,
   h=JSON.parse(this.env.VERIFIED_HOLIDAYS||'{}'),s=session(now,h);
  if(!Object.keys(h).some(d=>d.startsWith('2026-')))return json({error:'calendar unavailable'},503);
  const old=(await store.get('control'))||{preference:'CLOUD',lease:null};
  let {lease,preference}=old;
  const alive=lease&&lease.until>now&&lease.day===s.day;
  const valid=alive&&lease.actor===actor&&lease.id===body.id&&lease.mode===body.mode;
  if(body.op==='probe'){
   const report={connected:await connections(this.env,false),exclusive:await connections(this.env)};
   if(actor==='cloud'&&report.exclusive&&!alive&&this.env.HYBRID_ACTIVE==='yes'&&this.state.waitUntil){
    report.fullFeed=await checkFullFeed(this.env,this.clock,s.day);
   }
   return json(report);
  }
  if(body.op==='status')return json({enabled:this.env.HYBRID_ACTIVE==='yes',ready:this.env.HYBRID_ACTIVE==='yes'&&await connections(this.env),preference,
   feed:this.feed&&!this.feed.stopped?{connected:!!this.feed.socket,subscribed:this.feed.sent.size,
    received:this.feed.bars.minutes.size,hits:this.feed.hits,rest:this.feed.misses}:null,active:alive?lease.actor:null,mode:alive?lease.mode:null,until:alive?lease.until:null});
  if(body.op==='preference'){
   if(actor!=='pc'||!preferences.has(body.preference))return json({error:'invalid preference'},403);
   // Do not interrupt a scan already underway. Preference is applied on the next acquisition.
   await store.put('control',{preference:body.preference,lease});return json({preference:body.preference,active:alive?lease.actor:null});
  }
  if(this.env.HYBRID_ACTIVE!=='yes'&&body.op!=='release')return json({error:'hybrid inactive'},409);
  if(!modes.has(body.mode))return json({error:'invalid mode'},400);
  if(body.op!=='release'&&!(due(body.mode,s)||(body.op==='renew'&&body.mode==='intraday'&&s.active&&s.m>=871&&s.m<875)))return json({error:'outside window'},409);
  if(body.op==='fallback'){
   if(actor!=='cloud'||preference==='PC'||alive)return json({dispatch:false});
   const start=body.mode==='intraday'?552:body.mode==='close'?936:972;
   if(s.m<start)return json({dispatch:false});
   const key='dispatch:'+s.day+':'+body.mode;
   if(await store.get('done:'+s.day+':'+body.mode))return json({dispatch:false});
   // A Delivery run needs daily candles. Never dispatch a cloud read
   // into a known hold. A close may still use already recorded receipts.
   if(body.mode==='delivery'&&((await store.get(pauseKey))?.until>now||
       (await store.get(budgetKey))>now))return json({dispatch:false});
   if(body.mode==='close'&&(await store.get('close:defer:'+s.day))>now)return json({dispatch:false});
   if(now-(await store.get(key)||0)<300000)return json({dispatch:false});
   await store.put(key,now);return json({dispatch:true});
  }
  if(body.op==='claim'){
   if(alive)return json({error:'busy'},409);
   if(await store.get('done:'+s.day+':'+body.mode))return json({error:'receipt exists'},409);
   if(preference==='PC'&&actor!=='pc'||preference==='CLOUD'&&actor!=='cloud')return json({error:'mode excluded'},409);
   // In AUTO reserve the opening for the PC until the independent 09:12 cloud backup.
   if(preference==='AUTO'&&actor==='cloud'&&body.mode==='intraday'&&s.m<552)return json({error:'PC opening priority'},409);
   // Reserve each report's normal start for PC for up to 2 minutes.
   if(preference==='AUTO'&&actor==='cloud'&&body.mode!=='intraday'&&s.m<(body.mode==='close'?936:972))return json({error:'PC report priority'},409);
   if(!await connections(this.env))return json({error:'cutover pending'},503);
   lease={id:crypto.randomUUID(),actor,mode:body.mode,day:s.day,until:now+TTL};
   await store.put('control',{preference,lease});
   this.feed?.stop();
   this.feed=null;
   return json({...lease,fullFeed:body.mode==='intraday'});
  }
  if(!valid)return json({error:'lease expired'},409);
  if(body.op==='bars'&&lease.mode==='intraday'){
   const candles={};
   if(this.feed?.socket){
    for(const key of this.feed.sent){
     const snapshot=this.feed.bars.completed(key,now);
     if(snapshot)candles[key]=snapshot.data.candles;
    }
    this.feed.hits+=Object.keys(candles).length;
   }
   return json({boundary:Math.floor(now/300000)*300000,candles});
  }
  if(body.op==='renew'){
   lease.until=now+TTL;
   await store.put('control',{preference,lease});
   if(lease.mode==='intraday'){
    const keys=body.instruments;
    const validKeys=Array.isArray(keys)&&keys.length<=280&&keys.every(key=>typeof key==='string'&&
     /^(?:NSE_EQ\|[A-Z0-9]{12}|NSE_INDEX\|(?:Nifty (?:50|Bank|IT|Auto|Pharma|FMCG|Metal|Realty|Energy)|India VIX))$/.test(key));
    if(this.feed||validKeys||this.state.waitUntil)this.maintainFeed(lease,validKeys?keys:[]);
    const feed=this.feed;
    if(feed&&!validKeys&&this.state.waitUntil&&typeof NSE_EQUITIES!=='undefined'&&
       !feed.bootstrapped&&now>=(feed.retryRosterAt||0)){
     feed.retryRosterAt=now+300000;
     this.state.waitUntil(this.bootstrapFeed(feed,h));
    }
   }
   return json(lease);
  }
  if(body.op==='release'){this.feed?.stop();await store.put('control',{preference,lease:null});return json({ok:true})}
  return json({error:'unknown operation'},400);
 }
 async bridge(body,actor,canWait=true){
  if(this.env.HYBRID_ACTIVE!=='yes')return json({error:'hybrid inactive'},409);
  const record=await this.state.storage.get('control'),l=record?.lease,now=this.clock();
  const s=session(now,JSON.parse(this.env.VERIFIED_HOLIDAYS||'{}'));
  if(!l||l.until<=now||l.id!==body.id||l.actor!==actor||l.mode!==body.mode||l.day!==s.day||!(due(l.mode,s)||(l.mode==='intraday'&&s.active&&s.m>=871&&s.m<875)))return json({error:'lease expired'},409);
  const path=body.path, payload=body.payload;
  if(!['read','result','state'].includes(path)||!payload||typeof payload!=='object')return json({error:'bad route'},400);
  const strategy=l.mode==='close'?'intraday':l.mode;
  if(path==='state'&&!['intraday','delivery'].includes(payload.mode))return json({error:'bad state'},400);
  if(path==='result'&&(payload.mode!==strategy||payload.kind||(l.mode==='intraday'&&payload.private_pdf)||String(payload.session??payload.time_ist??'').slice(0,10)!==s.day))return json({error:'bad snapshot'},400);
  if(!/^https:\/\/[a-z0-9.-]+\.pages\.dev$/.test(this.env.BRIDGE_ORIGIN||'')||!this.env.BACKEND?.fetch)return json({error:'bridge unavailable'},503);
  // Keep the Upstox candle pause across restarts and PC/cloud lease changes.
  const candle=path==='read'&&typeof payload.path==='string'&&payload.path.startsWith('/v3/historical-candle/')&&!payload.resource;
  // The engine warms the same roster on desktop and cloud. Learn keys from
  // those validated 5-minute requests, including the benchmark and indices.
  const match=candle&&l.mode==='intraday'&&payload.path.match(
   /^\/v3\/historical-candle\/(intraday\/)?(NSE_(?:EQ%7C[A-Z0-9]{12}|INDEX%7C(?:Nifty%20(?:50|Bank|IT|Auto|Pharma|FMCG|Metal|Realty|Energy)|India%20VIX)))\/minutes\/5(\/20\d\d-\d\d-\d\d\/20\d\d-\d\d-\d\d)?$/);
  let streamKey,feed;
  if(match&&!!match[1]!==!!match[3]&&this.state.waitUntil&&Object.keys(payload).length===1){
   const key=decodeURIComponent(match[2]);
   if(!this.feed||this.feed.stopped||this.feed.day!==l.day)this.maintainFeed(l);
   feed=this.feed;
   if(feed.keys.size<280)feed.keys.add(key);
   if(match[1]&&feed.keys.has(key)){
    streamKey=key;
    const cached=feed.socket&&feed.bars.completed(key,now);
    if(cached){
     feed.hits++;
     return json(cached);
    }
    feed.misses++;
   }
  }
  const warning=path==='result'&&payload.status==='WAIT'&&/^(Upstox rate limit|Upstox candle pause|Shared request budget)/i.test(payload.metrics?.reason||'');
  let pause;
  if(warning){
   const store=this.state.storage;
   pause=await store.get(pauseKey);
   const budget=await store.get(budgetKey)||0;
   const until=Math.max(pause?.until||0,budget);
   if(until>now){
    const when=new Date(Math.ceil(until/1000)*1000+IST).toISOString();
    const resume=(when.slice(0,10)===s.day?'':when.slice(0,10)+' ')+when.slice(11,19);
    const cause=budget>=(pause?.until||0)?'Shared request budget.':'Upstox rate limit (HTTP 429).';
    payload.metrics.reason=cause+' Candle reads paused until at least '+resume+' IST.';
   }else if(/cooldown/i.test(payload.metrics.reason)){
    payload.metrics.reason='Runner cooldown. No new candle request for this scan.';
   }
   payload.metrics.reason+=' · '+waitSummary(payload,actor,s);
  }
  const data=JSON.stringify(payload), size=new TextEncoder().encode(data).length;
  if(size>(path==='result'?1500000:512))return json({error:'too large'},413);
  if(path==='read'){
   // Serialize reservations, never the network request. Re-check the lease
   // inside the queue so an old actor cannot spend the next actor's quota.
   const denied=await this.serial(async()=>{
    const store=this.state.storage,lease=(await store.get('control'))?.lease,at=this.clock();
    if(lease?.id!==l.id||lease.until<=at||session(at,{}).m>=1020)return json({error:'lease expired'},409);
    if(candle){
     pause=await store.get(pauseKey);
     if(pause?.until>at){
      const remaining=pause.until-at;
      if(canWait&&remaining<=3000)return remaining;
      return held(Math.ceil(remaining/1000),'cooldown');
     }
    }
    const {buckets,retry}=reserveRead(await store.get(readKey)||[],at);
    if(retry){
     const until=(Math.floor(at/1000)+retry)*1000;
     if((await store.get(budgetKey)||0)<until)await store.put(budgetKey,until);
     return held(retry,'budget');
    }
    await store.put(readKey,buckets);
   });
   if(typeof denied==='number'){
    // A scan starts eight seconds into a slot. A previous response can
    // arrive a fraction later. Wait outside the lock and fence again.
    await new Promise(resolve=>setTimeout(resolve,denied+20));
    return this.bridge(body,actor,false);
   }
   if(denied)return denied;
  }
  const request=new Request(this.env.BRIDGE_ORIGIN+'/_publish/upstox/'+path,{method:'POST',headers:{'Content-Type':'application/json','Content-Length':String(size)},body:data});
  // BACKEND must target the private named CoordinatorBridge service entrypoint,
  // never the publicly reachable default Worker fetch handler.
  const result=await this.env.BACKEND.fetch(request);
  // An all-WAIT session has no live report input. Keep the gap visible,
  // leave the PC retries intact and avoid five-minute cloud re-dispatches.
  if(l.mode==='close'&&path==='result'&&result.status===204&&payload.status==='WAIT'&&
     !payload.private_pdf&&payload.metrics?.reason==='No completed Intraday scan is available for a closing report.'){
   await this.state.storage.put('close:defer:'+s.day,now+15*60000);
  }
  if(candle&&result.status===429){
   const hint=Number(result.headers.get('Retry-After'));
   const retry=Number.isSafeInteger(hint)&&hint>0&&hint<=253402300799?hint:0;
   return this.serial(async()=>{
    const at=this.clock(),prev=await this.state.storage.get(pauseKey);
    // Concurrent responses belong to one failure. Only a longer provider hint extends it.
    const overlap=prev?.until>now;
    const failures=overlap?prev.failures:Math.min(4,(prev?.until>at-3600000?prev.failures:0)+1);
    const fallback=[0,240,480,960,1800][failures];
    const until=Math.max(overlap?prev.until:at+fallback*1000,at+retry*1000);
    if(until!==prev?.until)await this.state.storage.put(pauseKey,{until,failures});
    return held(Math.max(1,Math.ceil((until-at)/1000)),'provider');
   });
  }
  if(candle&&result.status===200&&pause){
   await this.serial(async()=>{
    const current=await this.state.storage.get(pauseKey);
    if(current?.until===pause.until)await this.state.storage.put(pauseKey,null);
   });
  }
  if(streamKey&&result.status===200&&feed===this.feed&&!feed.stopped){
   try{feed.bars.seed(streamKey,await result.clone().json(),now)}catch{}
  }
  // An accepted write can precede the stored PDF receipt. Suppress retries only after reading it back.
  if(result.status===200&&path==='state'&&l.mode!=='intraday'&&payload.mode===strategy){
   const saved=await result.clone().json();
   if(Array.isArray(saved.report_files)&&saved.report_files.includes('upstox_'+strategy+'_'+s.day+'.pdf'))
    await this.state.storage.put('done:'+s.day+':'+l.mode,true);
  }
  const headers=new Headers({'Cache-Control':'no-store','Content-Type':result.headers.get('Content-Type')||'application/json'});
  return new Response(result.body,{status:result.status,headers});
 }
 async fetch(req){
  if(req.method!=='POST'||new URL(req.url).pathname!=='/coordinate')return json({error:'not found'},404);
  let body;try{const raw=await req.text();if(raw.length>1_600_000)return json({error:'too large'},413);body=JSON.parse(raw)}catch{return json({error:'bad request'},400)}
  if(!/^[A-Za-z0-9_-]{43,}$/.test(this.env.PC_KEY||'')||!/^[A-Za-z0-9_-]{43,}$/.test(this.env.CLOUD_KEY||'')||this.env.PC_KEY===this.env.CLOUD_KEY)return json({error:'not configured'},503);
  const actor=body?.actor;
  if(!Object.hasOwn(actorKeys,actor)||!same(req.headers.get('Authorization'),'Bearer '+this.env[actorKeys[actor]])||!this.env[actorKeys[actor]]||this.env[actorKeys[actor]].length<43)return json({error:'forbidden'},403);
  if(body.op==='bridge')return body.path!=='read'?this.serial(()=>this.bridge(body,actor)):this.bridge(body,actor);
  return this.serial(()=>this.control(body,actor));
 }
}
export async function fallback(env, now=Date.now()){
 const s=session(now,JSON.parse(env.VERIFIED_HOLIDAYS||'{}'));
 if(env.HYBRID_ACTIVE!=='yes'||!s.active)return;
 const modes=['intraday','delivery','close'].filter(mode=>due(mode,s));
 if(!modes.length)return;
 const target=env.COORDINATOR.get(env.COORDINATOR.idFromName('owner'));
 for(const mode of modes){
  const check=await target.fetch(new Request('https://coordinator.invalid/coordinate',{
   method:'POST',headers:{Authorization:'Bearer '+env.CLOUD_KEY},
   body:JSON.stringify({op:'fallback',actor:'cloud',mode})}));
  if(!check.ok)throw Error('Coordinator check failed');
  if(!(await check.json()).dispatch)continue;
  if(!await connections(env))throw Error('Hybrid connections unavailable');
  const r=await env.DISPATCH.fetch(new Request('https://dispatch.invalid/dispatch',{
   method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({day:s.day,mode})}));
  if(r.status!==204)throw Error('Backup dispatch failed');
  return;
 }
}
export default {fetch(req,env){return env.COORDINATOR.get(env.COORDINATOR.idFromName('owner')).fetch(req)},scheduled(_event,env,ctx){ctx.waitUntil(fallback(env))}};
