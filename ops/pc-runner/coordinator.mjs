// Staging-only, private coordinator. The existing owner bridge remains unchanged.
const IST=330*60000, TTL=90_000;
const actorKeys={pc:'PC_KEY',cloud:'CLOUD_KEY'};
const modes=new Set(['intraday','close','delivery']);
const preferences=new Set(['AUTO','PC','CLOUD']);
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
export class Coordinator {
 constructor(state,env,clock=Date.now){this.state=state;this.env=env;this.clock=clock;this.tail=Promise.resolve()}
 // Serialize acquisition, preference and publication; reads can run concurrently.
 serial(fn){const p=this.tail.then(fn,fn);this.tail=p.catch(()=>{});return p}
 async control(body,actor){
  const now=this.clock(),store=this.state.storage,
   h=JSON.parse(this.env.VERIFIED_HOLIDAYS||'{}'),s=session(now,h);
  if(!Object.keys(h).some(d=>d.startsWith('2026-')))return json({error:'calendar unavailable'},503);
  const old=(await store.get('control'))||{preference:'CLOUD',lease:null};
  let {lease,preference}=old;
  const alive=lease&&lease.until>now&&lease.day===s.day;
  const valid=alive&&lease.actor===actor&&lease.id===body.id&&lease.mode===body.mode;
  if(body.op==='status')return json({enabled:this.env.HYBRID_ACTIVE==='yes',preference,active:alive?lease.actor:null,mode:alive?lease.mode:null,until:alive?lease.until:null});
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
   if(now-(await store.get(key)||0)<300000)return json({dispatch:false});
   await store.put(key,now);return json({dispatch:true});
  }
  if(body.op==='claim'){
   if(alive)return json({error:'busy'},409);
   if(preference==='PC'&&actor!=='pc'||preference==='CLOUD'&&actor!=='cloud')return json({error:'mode excluded'},409);
   // In AUTO reserve the opening for the PC until the independent 09:12 cloud backup.
   if(preference==='AUTO'&&actor==='cloud'&&body.mode==='intraday'&&s.m<552)return json({error:'PC opening priority'},409);
   // Reserve each report's normal start for PC for up to 2 minutes.
   if(preference==='AUTO'&&actor==='cloud'&&body.mode!=='intraday'&&s.m<(body.mode==='close'?936:972))return json({error:'PC report priority'},409);
   lease={id:crypto.randomUUID(),actor,mode:body.mode,day:s.day,until:now+TTL};
   await store.put('control',{preference,lease});return json(lease);
  }
  if(!valid)return json({error:'lease expired'},409);
  if(body.op==='renew'){lease.until=now+TTL;await store.put('control',{preference,lease});return json(lease)}
  if(body.op==='release'){await store.put('control',{preference,lease:null});return json({ok:true})}
  return json({error:'unknown operation'},400);
 }
 async bridge(body,actor){
  if(this.env.HYBRID_ACTIVE!=='yes')return json({error:'hybrid inactive'},409);
  const record=await this.state.storage.get('control'),l=record?.lease,now=this.clock();
  const s=session(now,JSON.parse(this.env.VERIFIED_HOLIDAYS||'{}'));
  if(!l||l.until<=now||l.id!==body.id||l.actor!==actor||l.mode!==body.mode||l.day!==s.day||!(due(l.mode,s)||(l.mode==='intraday'&&s.active&&s.m>=871&&s.m<875)))return json({error:'lease expired'},409);
  const path=body.path, payload=body.payload;
  if(!['read','result','state'].includes(path)||!payload||typeof payload!=='object')return json({error:'bad route'},400);
  const strategy=l.mode==='close'?'intraday':l.mode;
  if(path==='result'&&(payload.mode!==strategy||payload.kind||String(payload.session??payload.time_ist??'').slice(0,10)!==s.day))return json({error:'bad snapshot'},400);
  if(!/^https:\/\/[a-z0-9.-]+\.pages\.dev$/.test(this.env.BRIDGE_ORIGIN||'')||!this.env.BACKEND?.fetch)return json({error:'bridge unavailable'},503);
  const data=JSON.stringify(payload), size=new TextEncoder().encode(data).length;
  if(size>(path==='result'?1500000:512))return json({error:'too large'},413);
  const request=new Request(this.env.BRIDGE_ORIGIN+'/_publish/upstox/'+path,{method:'POST',headers:{'Content-Type':'application/json','Content-Length':String(size)},body:data});
  // BACKEND must target the private named CoordinatorBridge service entrypoint,
  // never the publicly reachable default Worker fetch handler.
  const result=await this.env.BACKEND.fetch(request);
  if(result.status===204&&path==='result'&&l.mode!=='intraday'&&payload.private_pdf?.name)
   await this.state.storage.put('done:'+s.day+':'+l.mode,true);
  const headers=new Headers({'Cache-Control':'no-store','Content-Type':result.headers.get('Content-Type')||'application/json'});
  return new Response(result.body,{status:result.status,headers});
 }
 async fetch(req){
  if(req.method!=='POST'||new URL(req.url).pathname!=='/coordinate')return json({error:'not found'},404);
  let body;try{const raw=await req.text();if(raw.length>1_600_000)return json({error:'too large'},413);body=JSON.parse(raw)}catch{return json({error:'bad request'},400)}
  if(!/^[A-Za-z0-9_-]{43,}$/.test(this.env.PC_KEY||'')||!/^[A-Za-z0-9_-]{43,}$/.test(this.env.CLOUD_KEY||'')||this.env.PC_KEY===this.env.CLOUD_KEY)return json({error:'not configured'},503);
  const actor=body?.actor;
  if(!Object.hasOwn(actorKeys,actor)||!same(req.headers.get('Authorization'),'Bearer '+this.env[actorKeys[actor]])||!this.env[actorKeys[actor]]||this.env[actorKeys[actor]].length<43)return json({error:'forbidden'},403);
  if(body.op==='bridge')return body.path==='result'?this.serial(()=>this.bridge(body,actor)):this.bridge(body,actor);
  return this.serial(()=>this.control(body,actor));
 }
}
export async function fallback(env, now=Date.now(),request=fetch){
 const s=session(now,JSON.parse(env.VERIFIED_HOLIDAYS||'{}'));
 if(env.HYBRID_ACTIVE!=='yes'||!env.GITHUB_DISPATCH_TOKEN||!s.active)return;
 const mode=['intraday','delivery','close'].find(m=>due(m,s));
 if(!mode)return;
 const target=env.COORDINATOR.get(env.COORDINATOR.idFromName('owner'));
 const repo=await request('https://api.github.com/repos/CM0077/daily-scan',{headers:{Authorization:'Bearer '+env.GITHUB_DISPATCH_TOKEN,'User-Agent':'DailyScanCoordinator',Accept:'application/vnd.github+json'}});
 if(!repo.ok)throw Error('Repository check failed');
 const info=await repo.json();if(info.id!==1495913792||!info.private)throw Error('Wrong repository');
 const claim=await target.fetch(new Request('https://coordinator.invalid/coordinate',{method:'POST',headers:{Authorization:'Bearer '+env.CLOUD_KEY},body:JSON.stringify({op:'fallback',actor:'cloud',mode})}));
 if(!claim.ok||!(await claim.json()).dispatch)return;
 const r=await request('https://api.github.com/repos/CM0077/daily-scan/actions/workflows/hybrid-cloud.yml/dispatches',{method:'POST',headers:{Authorization:'Bearer '+env.GITHUB_DISPATCH_TOKEN,'User-Agent':'DailyScanCoordinator','Content-Type':'application/json',Accept:'application/vnd.github+json'},body:JSON.stringify({ref:'professional-upgrade',inputs:{mode}})});
 if(!r.ok)throw Error('Backup dispatch failed');
}
export default {fetch(req,env){return env.COORDINATOR.get(env.COORDINATOR.idFromName('owner')).fetch(req)},scheduled(_event,env,ctx){ctx.waitUntil(fallback(env))}};
