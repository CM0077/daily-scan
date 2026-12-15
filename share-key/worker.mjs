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
function gate(error='',status=200,more={},numeric=false){
 const input=numeric
   ? ' inputmode="numeric" minlength="7" maxlength="7" pattern="[0-9]{7}"'
   : ' minlength="6" maxlength="6" pattern="[A-Za-z0-9]{6}"';
 const label=numeric?'Access PIN':'Access key';
 const prompt=numeric?'Enter your seven-digit PIN to open the dashboard.':'Enter your six-character access key to open the dashboard.';
 const body=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark"><title>Daily Scan | Sign in</title><style>
 :root{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#eef5fc;background:#0a1019;line-height:1.5;color-scheme:dark}*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;padding:24px;background:radial-gradient(ellipse at 50% 0%,#172d3e 0%,#0a1019 55%)}main{width:min(100%,440px)}.card{padding:clamp(24px,7vw,42px);background:#111d2b;border:1px solid #35475a;border-radius:20px;box-shadow:0 24px 64px #0007}.brand{display:flex;gap:13px;align-items:center;margin-bottom:28px}.icon{width:44px;height:44px;color:#7be4c1;display:grid;place-items:center;background:#143631;border:1px solid #285950;border-radius:12px}.name{font-weight:750;letter-spacing:.02em}.tag{font-size:.76rem;color:#bbc9d8}.card h1{margin:0 0 8px;font-size:clamp(1.65rem,6vw,2rem);letter-spacing:-.035em;line-height:1.15}.card p{margin:0 0 20px;color:#bfccda;font-size:.95rem}label{font-size:.88rem;font-weight:650;display:block;margin-bottom:6px}input,button{width:100%;min-height:48px;border-radius:9px;font:inherit}input{padding:10px 13px;color:inherit;border:1px solid #617285;background:#0a1421;letter-spacing:.12em}button{border:1px solid transparent;background:#8ee9cc;color:#0a241e;font-weight:750;margin-top:14px;cursor:pointer}button:hover{background:#b0f6e2}button:focus-visible,input:focus-visible{outline:3px solid #a8d8ff;outline-offset:3px}.card .error{border:1px solid #a45c60;border-radius:8px;padding:8px 10px;margin:0 0 16px;background:#3d202c;color:#ffe0e2}.footer{text-align:center;color:#aebed0;margin-top:15px;font-size:.78rem}@media(max-width:360px){body{padding:14px}}
 </style></head><body><main><section class="card" aria-labelledby="title"><div class="brand"><span class="icon" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m4 17 6-6 4 4 6-7m-5 0h5v5"/></svg></span><div><div class="name">Daily Scan</div><div class="tag">NSE · Intraday &amp; Delivery</div></div></div><h1 id="title">Sign in to Daily Scan</h1><p>${prompt}</p>${error?'<p class="error" role="alert">'+error+'</p>':''}<form method="post" action="/access"><label for="access-key">${label}</label><input id="access-key" name="key" type="password" autocomplete="current-password"${input} required><button type="submit">Open dashboard</button></form></section><div class="footer">Access is by invitation. No account required.</div></main></body></html>`;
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
async function transfer(req,env,p) {
 const marker='/_publish/';
 const path=p.slice(marker.length);
 const state=path==='runtime/state.json';
 const valid=state||Object.hasOwn(files,'/'+path)||safeAsset.test('/'+path);
 if (!valid||!env.PRIVATE?.put||!/^[A-Za-z0-9_-]{43}$/.test(env.PUBLISH_TOKEN??'')) return reply('Not found.',404);
 const token=req.headers.get('Authorization')??'';
 if (!/^Bearer [A-Za-z0-9_-]{43}$/.test(token)||!await matchKey(token.slice(7),env.PUBLISH_TOKEN)) return reply('Forbidden.',403);
 if (req.method==='GET'&&state) {
  const b=await env.PRIVATE.get(path,'arrayBuffer');
  return b?reply(b,200,'application/json; charset=utf-8'):reply('Not found.',404);
 }
 if(req.method!=='PUT')return reply('Method not allowed.',405);
 const bound=20*1024*1024;
 const len=req.headers.get('Content-Length')??'';
 if (!req.body||!/^\d{1,8}$/.test(len)||Number(len)<1||Number(len)>bound) return reply('Invalid size.',413);
 const r=req.body.getReader(), parts=[];let n=0;
 try {
  for (;;) {
   const x=await r.read(); if(x.done)break;
   n+=x.value.length;
   if(n>Number(len)||n>bound){await r.cancel();return reply('Invalid size.',413);}
   parts.push(x.value);
  }
 } finally {r.releaseLock();}
 if(n!==Number(len))return reply('Invalid size.',400);
 const v=new Uint8Array(n); let offset=0;
 for(const part of parts){v.set(part,offset);offset+=part.length;}
 try {
  if(path.endsWith('.json')){
   const j=JSON.parse(new TextDecoder().decode(v));
   if(!j||typeof j!=='object')return reply('Invalid data.',400);
  }
  if(path.endsWith('.pdf')&&new TextDecoder().decode(v.subarray(0,5))!=='%PDF-')return reply('Invalid PDF.',400);
 } catch {return reply('Invalid data.',400);}
 await env.PRIVATE.put(path,v);
 return reply(null,204);
}
export function createApp({limit=limiter}={}){return {async fetch(req,env){
 try{
 const u=new URL(req.url),p=u.pathname;
 if(env.ENABLE_ACCESS!=='yes'||u.origin!==env.SITE_ORIGIN||u.protocol!=='https:'||!cfg(env)||!env.ACCESS_DB?.prepare)return reply('Access is not configured.',503);
 if(p.startsWith('/_publish/'))return await transfer(req,env,p);
 const key=await signing(env);
 if(req.method==='POST'){
  if(req.headers.get('Origin')!==u.origin)return reply('Forbidden.',403);
  if(p==='/logout')return redir('',0);
  if(p!=='/access')return reply('Not found.',404);
  const ip=req.headers.get('CF-Connecting-IP');
  if(!ip||!(await limit(env.ACCESS_DB,key,'client',ip,5))||!(await limit(env.ACCESS_DB,key,'global','site',60)))
   return gate('Too many attempts. Wait a minute and try again.',429,{'Retry-After':'60'},env.ACCESS_KEY.length===7);
  const value=await boundedForm(req);
  if(!value||!await matchKey(value,env.ACCESS_KEY))return gate('That code didn’t match. Try again.',403,{},env.ACCESS_KEY.length===7);
  const body=(expires()+lifetime)+'.'+b64(crypto.getRandomValues(new Uint8Array(16)));
  const mac=b64(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode('session|'+u.origin+'|'+body))));
  return redir(body+'.'+mac,lifetime);
 }
 if(req.method!=='GET'&&req.method!=='HEAD')return reply('Method not allowed.',405);
 const pdf=safeAsset.test(p);
 if(!Object.hasOwn(files,p)&&!pdf)return reply('Not found.',404);
 if(!await validate(req,key,u.origin)){
  if(p==='/'||p==='/index.html')return req.method==='HEAD'?reply(null,200,'text/html; charset=utf-8'):gate('',200,{},env.ACCESS_KEY.length===7);
  return reply('Access key required.',401);
 }
 const v=await env.PRIVATE.get(p==='/'?'index.html':p.slice(1),'arrayBuffer');
 if(!v)return reply('Not found.',404);
 return reply(req.method==='HEAD'?null:v,200,pdf?'application/pdf':files[p],pdf?{'Content-Disposition':'inline; filename="'+p.split('/').at(-1)+'"'}:{});
 }catch{return reply('Access temporarily unavailable.',503);}
}};}
export default createApp();
