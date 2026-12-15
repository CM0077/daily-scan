const enc=new TextEncoder();
const cookieName='__Host-screener_access', lifetime=4*60*60;
const guard=/^(?:[A-Za-z0-9]{6}|[0-9]{7})$/;
const safeAsset=/^\/reports\/[A-Za-z0-9][A-Za-z0-9_.-]{0,120}\.pdf$/;
const files={'/':'text/html; charset=utf-8','/index.html':'text/html; charset=utf-8','/snapshot.json':'application/json; charset=utf-8','/delivery-directory.json':'application/json; charset=utf-8','/market-impact.json':'application/json; charset=utf-8','/favicon.svg':'image/svg+xml'};
const b64=arr=>btoa(String.fromCharCode(...arr)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const bytes=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const expires=()=>Math.floor(Date.now()/1000);
const strike='INSERT INTO auth_limits (bucket, slot, hits) VALUES (?1, ?2, 1) ON CONFLICT(bucket) DO UPDATE SET slot=excluded.slot, hits=CASE WHEN auth_limits.slot=excluded.slot THEN auth_limits.hits+1 ELSE 1 END WHERE auth_limits.slot<>excluded.slot OR auth_limits.hits<?3 RETURNING hits';
async function limiter(db,key,scope,value,limit){
 const opaque=b64(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode('rate|'+scope+'|'+value))));
 const r=await db.prepare(strike).bind(opaque,Math.floor(Date.now()/60000),limit).first();
 return Number.isSafeInteger(r?.hits)&&r.hits>=1&&r.hits<=limit;
}
function reply(body,status=200,type='text/plain; charset=utf-8',more={}){
 return new Response(body,{status,headers:{'Content-Type':type,'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'same-origin','X-Frame-Options':'DENY',...more}});
}
function gate(error='',status=200,more={}){
 const body='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>NSE PRO Screener</title><style>body{font:16px system-ui,sans-serif;background:#0e141f;color:#f6f8fd;margin:0;min-height:100dvh;display:grid;place-items:center}main{box-sizing:border-box;width:min(92vw,420px);padding:2rem;background:#151e2c;border:1px solid #314057;border-radius:15px}h1{font-size:1.5rem;margin:0 0 .75rem}p{color:#c8d4e5}label,input,button{display:block}input,button{box-sizing:border-box;width:100%;padding:.72rem;margin:.45rem 0 1rem;font:inherit;border-radius:8px}input{background:#0e141f;color:white;border:1px solid #62748e}button{font-weight:650;background:#add3ff;color:#071a30;border:0;cursor:pointer}.error{color:#ffc6c5}</style></head><body><main><h1>NSE PRO Screener</h1><p>Enter the access key or PIN.</p>'+(error?'<p class="error" role="alert">'+error+'</p>':'')+'<form method="post" action="/access"><label for="access-key">Access key</label><input id="access-key" name="key" type="password" minlength="6" maxlength="7" pattern="(?:[A-Za-z0-9]{6}|[0-9]{7})" autocomplete="current-password" required><button>Open screener</button></form></main></body></html>';
 return reply(body,status,'text/html; charset=utf-8',{'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",...more});
}
const cookie=(value,maxAge)=>cookieName+'='+value+'; Path=/; Max-Age='+maxAge+'; HttpOnly; Secure; SameSite=Strict';
const redir=(key,maxAge)=>reply(null,303,'text/plain; charset=utf-8',{'Location':'/','Set-Cookie':cookie(key,maxAge)});
async function boundedForm(req){
 if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers.get('Content-Type')??'')||!req.body||Number(req.headers.get('Content-Length')??0)>128)return null;
 const reader=req.body.getReader();const buf=new Uint8Array(128);let pos=0;
 try{for(;;){const v=await reader.read();if(v.done)break;if(pos+v.value.length>128){await reader.cancel();return null;}buf.set(v.value,pos);pos+=v.value.length;}}
 finally{reader.releaseLock();}
 const form=new URLSearchParams(new TextDecoder().decode(buf.subarray(0,pos)));let k=form.getAll('key');return k.length===1&&guard.test(k[0])?k[0]:null;
}
async function matchKey(given,wanted){
 const [a,b]=await Promise.all([given,wanted].map(s=>crypto.subtle.digest('SHA-256',enc.encode(s))));
 let diff=0;const x=new Uint8Array(a),y=new Uint8Array(b);for(let i=0;i<32;i++)diff|=x[i]^y[i];return diff===0;
}
const cfg=env=>guard.test(env.ACCESS_KEY??'')&&/^[A-Za-z0-9_-]{43}$/.test(env.ACCESS_SESSION_SECRET??'')&&env.PRIVATE?.get;
async function signing(env){
 const seed=bytes(env.ACCESS_SESSION_SECRET);
 const accessBytes=enc.encode(env.ACCESS_KEY);const raw=new Uint8Array(seed.length+accessBytes.length);raw.set(seed);raw.set(accessBytes,seed.length);
 return crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',raw),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}
async function validate(req,key,origin){
 const vals=(req.headers.get('Cookie')??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(cookieName+'='));
 if(vals.length!==1)return false;
 const s=vals[0].slice(cookieName.length+1);
 if(!/^\d{10}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/.test(s))return false;
 const [exp,nonce,signature]=s.split('.');const until=Number(exp),now=expires();
 if(until<=now||until>now+lifetime)return false;
 try{return await crypto.subtle.verify('HMAC',key,bytes(signature),enc.encode('session|'+origin+'|'+exp+'.'+nonce));}catch{return false;}
}
export function createApp({limit=limiter}={}){return {async fetch(req,env){
 try{
 const u=new URL(req.url),p=u.pathname;
 if(env.ENABLE_ACCESS!=='yes'||u.origin!==env.SITE_ORIGIN||u.protocol!=='https:'||!cfg(env)||!env.ACCESS_DB?.prepare)return reply('Access is not configured.',503);
 const key=await signing(env);
 if(req.method==='POST'){
  if(req.headers.get('Origin')!==u.origin)return reply('Forbidden.',403);
  if(p==='/logout')return redir('',0);
  if(p!=='/access')return reply('Not found.',404);
  const ip=req.headers.get('CF-Connecting-IP');
  if(!ip||!(await limit(env.ACCESS_DB,key,'client',ip,5))||!(await limit(env.ACCESS_DB,key,'global','site',60)))
   return gate('Too many attempts. Wait a minute and try again.',429,{'Retry-After':'60'});
  const value=await boundedForm(req);
  if(!value||!await matchKey(value,env.ACCESS_KEY))return gate('That access key didn’t match.',403);
  const body=(expires()+lifetime)+'.'+b64(crypto.getRandomValues(new Uint8Array(16)));
  const mac=b64(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode('session|'+u.origin+'|'+body))));
  return redir(body+'.'+mac,lifetime);
 }
 if(req.method!=='GET'&&req.method!=='HEAD')return reply('Method not allowed.',405);
 const pdf=safeAsset.test(p);
 if(!Object.hasOwn(files,p)&&!pdf)return reply('Not found.',404);
 if(!await validate(req,key,u.origin)){
  if(p==='/'||p==='/index.html')return req.method==='HEAD'?reply(null,200,'text/html; charset=utf-8'):gate();
  return reply('Access key required.',401);
 }
 const v=await env.PRIVATE.get(p==='/'?'index.html':p.slice(1),'arrayBuffer');
 if(!v)return reply('Not found.',404);
 return reply(req.method==='HEAD'?null:v,200,pdf?'application/pdf':files[p],pdf?{'Content-Disposition':'inline; filename="'+p.split('/').at(-1)+'"'}:{});
 }catch{return reply('Access temporarily unavailable.',503);}
}};}
export default createApp();
