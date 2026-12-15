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
 const accounts=numeric==='accounts';
 const input=accounts?' minlength="4" maxlength="22"':numeric
   ? ' inputmode="numeric" minlength="7" maxlength="7" pattern="[0-9]{7}"'
   : ' minlength="6" maxlength="6" pattern="[A-Za-z0-9]{6}"';
 const label=accounts?'Password':numeric?'Access PIN':'Access key';
 const prompt=accounts?'Enter your username and password.':numeric?'Enter your seven-digit PIN to open the dashboard.':'Enter your six-character access key to open the dashboard.';
 const body=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark"><title>Daily Scan | Sign in</title><style>
 :root{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#eef5fc;background:#0a1019;line-height:1.5;color-scheme:dark}*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;padding:24px;background:radial-gradient(ellipse at 50% 0%,#172d3e 0%,#0a1019 55%)}main{width:min(100%,440px)}.card{padding:clamp(24px,7vw,42px);background:#111d2b;border:1px solid #35475a;border-radius:20px;box-shadow:0 24px 64px #0007}.brand{display:flex;gap:13px;align-items:center;margin-bottom:28px}.icon{width:44px;height:44px;color:#7be4c1;display:grid;place-items:center;background:#143631;border:1px solid #285950;border-radius:12px}.name{font-weight:750;letter-spacing:.02em}.tag{font-size:.76rem;color:#bbc9d8}.card h1{margin:0 0 8px;font-size:clamp(1.65rem,6vw,2rem);letter-spacing:-.035em;line-height:1.15}.card p{margin:0 0 20px;color:#bfccda;font-size:.95rem}label{font-size:.88rem;font-weight:650;display:block;margin-bottom:6px}input,button{width:100%;min-height:48px;border-radius:9px;font:inherit}input{padding:10px 13px;color:inherit;border:1px solid #617285;background:#0a1421;letter-spacing:.12em}button{border:1px solid transparent;background:#8ee9cc;color:#0a241e;font-weight:750;margin-top:14px;cursor:pointer}button:hover{background:#b0f6e2}button:focus-visible,input:focus-visible{outline:3px solid #a8d8ff;outline-offset:3px}.card .error{border:1px solid #a45c60;border-radius:8px;padding:8px 10px;margin:0 0 16px;background:#3d202c;color:#ffe0e2}.footer{text-align:center;color:#aebed0;margin-top:15px;font-size:.78rem}@media(max-width:360px){body{padding:14px}}
 </style></head><body><main><section class="card" aria-labelledby="title"><div class="brand"><span class="icon" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m4 17 6-6 4 4 6-7m-5 0h5v5"/></svg></span><div><div class="name">Daily Scan</div><div class="tag">NSE · Intraday &amp; Delivery</div></div></div><h1 id="title">Sign in to Daily Scan</h1><p>${prompt}</p>${error?'<p class="error" role="alert">'+error+'</p>':''}<form method="post" action="/access">${accounts?'<label for="username">Username</label><input id="username" name="username" type="text" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="32" required style="margin-bottom:12px;letter-spacing:normal">':''}<label for="access-key">${label}</label><input id="access-key" name="key" type="password" autocomplete="current-password"${input} required><button type="submit">Open dashboard</button></form></section><div class="footer">Access is by invitation. Ask the site owner for a password.</div></main></body></html>`;
 return reply(body,status,'text/html; charset=utf-8',{'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",...more});
}
const cookie=(value,maxAge)=>cookieName+'='+value+'; Path=/; Max-Age='+maxAge+'; HttpOnly; Secure; SameSite=Strict';
const redir=(key,maxAge)=>reply(null,303,'text/plain; charset=utf-8',{'Location':'/','Set-Cookie':cookie(key,maxAge)});
async function boundedForm(req){
 if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers.get('Content-Type')??'')||!req.body||Number(req.headers.get('Content-Length')??0)>128)return null;
 const reader=req.body.getReader();const buf=new Uint8Array(128);let pos=0;
 try{for(;;){const v=await reader.read();if(v.done)break;if(pos+v.value.length>128){await reader.cancel();return null;}buf.set(v.value,pos);pos+=v.value.length;}}
 finally{reader.releaseLock();}
 const form=new URLSearchParams(new TextDecoder().decode(buf.subarray(0,pos)));return form;
}
async function matchKey(given,wanted){
 const [a,b]=await Promise.all([given,wanted].map(s=>crypto.subtle.digest('SHA-256',enc.encode(s))));
 let diff=0;const x=new Uint8Array(a),y=new Uint8Array(b);for(let i=0;i<32;i++)diff|=x[i]^y[i];return diff===0;
}
const cfg=env=>(env.ENABLE_PIN_ACCOUNTS==='yes'||guard.test(env.ACCESS_KEY??''))&&/^[A-Za-z0-9_-]{43}$/.test(env.ACCESS_SESSION_SECRET??'')&&env.PRIVATE?.get;
async function signing(env){
 const seed=bytes(env.ACCESS_SESSION_SECRET);
 const accessBytes=enc.encode(env.ENABLE_PIN_ACCOUNTS==='yes'?'daily-scan-account-sessions':env.ACCESS_KEY);const raw=new Uint8Array(seed.length+accessBytes.length);raw.set(seed);raw.set(accessBytes,seed.length);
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
const namePattern=/^[a-z][a-z0-9_-]{2,31}$/;
const strongPassword=/^[A-Za-z0-9_-]{22}$/;
const issueWindow=20*60, accountPeriod=30*24*60*60;
function randomPin() {
 const n=new Uint32Array(1);
 do crypto.getRandomValues(n); while(n[0]>=4294960000);
 return String(n[0]%10000).padStart(4,'0');
}
const macFor=async(key,value)=>b64(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(value))));
async function ownerIssue(req,env,key) {
 if(req.method!=='POST'||!/^[A-Za-z0-9_-]{43}$/.test(env.OWNER_TOKEN??''))return reply('Not found.',404);
 const token=req.headers.get('Authorization')??'';
 if(!/^Bearer [A-Za-z0-9_-]{43}$/.test(token)||!await matchKey(token.slice(7),env.OWNER_TOKEN))return reply('Forbidden.',403);
 const f=await boundedForm(req);
 const username=f?.getAll('username');
 if(!username||username.length!==1||!namePattern.test(username[0]))return reply('Invalid username.',400);
 const requested=f.getAll('kind');
 if(requested.length>1||(requested.length===1&&requested[0]!=='password'))return reply('Invalid credential kind.',400);
 if(requested[0]==='password'){
  const n=username[0], password=b64(crypto.getRandomValues(new Uint8Array(16))), salt=b64(crypto.getRandomValues(new Uint8Array(16))), version=b64(crypto.getRandomValues(new Uint8Array(16)));
  const tag=await macFor(key,'reusable-password|'+n+'|'+salt+'|'+password);
  const row=await env.ACCESS_DB.prepare('UPDATE access_users SET password_tag=?1,password_salt=?2,session_version=?3,pin_digest=NULL,pin_expires=0,pin_tries=0 WHERE username=?4 AND disabled=0 RETURNING username')
   .bind(tag,salt,version,n).first();
  if(!row)return reply('Enabled username not found.',404);
  return reply(JSON.stringify({username:n,password}),200,'application/json; charset=utf-8');
 }
 const pin=randomPin(), version=b64(crypto.getRandomValues(new Uint8Array(16))), until=expires()+issueWindow;
 const digest=await macFor(key,'account-pin|'+username[0]+'|'+version+'|'+pin);
 const row=await env.ACCESS_DB.prepare('UPDATE access_users SET pin_digest=?1, pin_expires=?2, pin_tries=0, session_version=?3 WHERE username=?4 AND disabled=0 AND password_tag IS NULL RETURNING username')
  .bind(digest,until,version,username[0]).first();
 if(!row)return reply('Enabled username not found.',404);
 return reply(JSON.stringify({username:username[0],pin,expires_at:new Date(until*1000).toISOString()}),200,'application/json; charset=utf-8');
}
async function accountSignIn(req,env,key,origin,limit) {
 const f=await boundedForm(req);
 const ns=f?.getAll('username'), ps=f?.getAll('key');
 if(ns?.length!==1||ps?.length!==1||!namePattern.test(ns[0]))return null;
 const n=ns[0], provided=ps[0];
 if(strongPassword.test(provided)){
  if(!await limit(env.ACCESS_DB,key,'username',n,5))return null;
  const row=await env.ACCESS_DB.prepare('SELECT password_tag,password_salt,session_version FROM access_users WHERE username=?1 AND disabled=0 AND password_tag IS NOT NULL').bind(n).first();
  if(!row||!strongPassword.test(row.password_salt??'')||!strongPassword.test(row.session_version??'')||!/^[A-Za-z0-9_-]{43}$/.test(row.password_tag??''))return null;
  const expected=await macFor(key,'reusable-password|'+n+'|'+row.password_salt+'|'+provided);
  if(!await matchKey(expected,row.password_tag))return null;
  return createAccountToken(key,origin,n,row.session_version);
 }
 if(!/^\d{4}$/.test(provided))return null;
 const row=await env.ACCESS_DB.prepare('UPDATE access_users SET pin_tries=pin_tries+1 WHERE username=?1 AND disabled=0 AND password_tag IS NULL AND pin_digest IS NOT NULL AND pin_expires>?2 AND pin_tries<5 RETURNING pin_digest,session_version')
  .bind(n,expires()).first();
 if(!row||!/^[A-Za-z0-9_-]{22}$/.test(row.session_version??''))return null;
 const expected=await macFor(key,'account-pin|'+n+'|'+row.session_version+'|'+ps[0]);
 if(!await matchKey(expected,row.pin_digest))return null;
 const used=await env.ACCESS_DB.prepare('UPDATE access_users SET pin_digest=NULL,pin_expires=0 WHERE username=?1 AND pin_digest=?2 AND session_version=?3 AND disabled=0 AND password_tag IS NULL AND pin_expires>?4 RETURNING username')
  .bind(n,row.pin_digest,row.session_version,expires()).first();
 if(!used)return null;
 return createAccountToken(key,origin,n,row.session_version);
}
async function createAccountToken(key,origin,n,version){
 const body=[n,version,expires()+accountPeriod,b64(crypto.getRandomValues(new Uint8Array(16)))].join('.');
 return 'A.'+body+'.'+await macFor(key,'account-session|'+origin+'|'+body);
}
async function validateAccount(req,env,key,origin){
 const values=(req.headers.get('Cookie')??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(cookieName+'='));
 if(values.length!==1)return false;
 const s=values[0].slice(cookieName.length+1);
 const p=/^A\.([a-z][a-z0-9_-]{2,31})\.([A-Za-z0-9_-]{22})\.(\d{10})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(s);
 if(!p)return false;
 const [,n,version,exp,nonce,signature]=p, now=expires();
 if(Number(exp)<=now||Number(exp)>now+accountPeriod)return false;
 if(!await crypto.subtle.verify('HMAC',key,bytes(signature),enc.encode('account-session|'+origin+'|'+[n,version,exp,nonce].join('.'))))return false;
 const row=await env.ACCESS_DB.prepare('SELECT username FROM access_users WHERE username=?1 AND session_version=?2 AND disabled=0').bind(n,version).first();
 return row?{username:n,version,remaining:Number(exp)-now}:null;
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
async function currentMarketNews(newsFetch) {
 try {
  // Fixed, public, same-project editorial feed. No session or service credentials are forwarded.
  const r=await newsFetch('https://raw.githubusercontent.com/CM0077/daily-scan/refs/heads/market-impact-feed/docs/market-impact.json',
   {redirect:'error',cf:{cacheEverything:true,cacheTtl:180}});
  if(!r.ok)return null;
  const buf=await r.arrayBuffer();
  if(buf.byteLength>32*1024)return null;
  const news=JSON.parse(new TextDecoder().decode(buf));
  if(news.version!==1||!Array.isArray(news.items)||news.items.length>4||!Number.isFinite(Date.parse(news.checked_at)))return null;
  return buf;
 }catch{return null;}
}
export function createApp({limit=limiter,newsFetch=fetch}={}){return {async fetch(req,env){
 try{
 const u=new URL(req.url),p=u.pathname;
 if(env.ENABLE_ACCESS!=='yes'||u.origin!==env.SITE_ORIGIN||u.protocol!=='https:'||!cfg(env)||!env.ACCESS_DB?.prepare)return reply('Access is not configured.',503);
 if(p.startsWith('/_publish/'))return await transfer(req,env,p);
 const accounts=env.ENABLE_PIN_ACCOUNTS==='yes';
 const mode=accounts?'accounts':env.ACCESS_KEY.length===7;
 const key=await signing(env);
 if(p==='/_owner/pin')return accounts?await ownerIssue(req,env,key):reply('Not found.',404);
 if(req.method==='POST'){
  if(req.headers.get('Origin')!==u.origin)return reply('Forbidden.',403);
  if(p==='/logout'){
   if(accounts){
    const current=await validateAccount(req,env,key,u.origin);
    if(current){
     const revoked=b64(crypto.getRandomValues(new Uint8Array(16)));
     await env.ACCESS_DB.prepare('UPDATE access_users SET session_version=?1,pin_digest=NULL,pin_expires=0 WHERE username=?2 AND session_version=?3').bind(revoked,current.username,current.version).run();
    }
   }
   return redir('',0);
  }
  if(p!=='/access')return reply('Not found.',404);
  const ip=req.headers.get('CF-Connecting-IP');
  if(!ip||!(await limit(env.ACCESS_DB,key,'client',ip,5))||!(await limit(env.ACCESS_DB,key,'global','site',60)))
   return gate('Too many attempts. Wait a minute and try again.',429,{'Retry-After':'60'},mode);
  if(accounts){
   const token=await accountSignIn(req,env,key,u.origin,limit);
   return token?redir(token,accountPeriod):gate('Sign-in failed. Check your username and password.',403,{},mode);
  }
  const values=(await boundedForm(req))?.getAll('key');const value=values?.length===1&&guard.test(values[0])?values[0]:null;
  if(!value||!await matchKey(value,env.ACCESS_KEY))return gate('That code didn’t match. Try again.',403,{},mode);
  const body=(expires()+lifetime)+'.'+b64(crypto.getRandomValues(new Uint8Array(16)));
  const mac=b64(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode('session|'+u.origin+'|'+body))));
  return redir(body+'.'+mac,lifetime);
 }
 if(req.method!=='GET'&&req.method!=='HEAD')return reply('Method not allowed.',405);
 const pdf=safeAsset.test(p);
 if(!Object.hasOwn(files,p)&&!pdf)return reply('Not found.',404);
 const signedIn=await (accounts?validateAccount(req,env,key,u.origin):validate(req,key,u.origin));
 if(!signedIn){
  if(p==='/'||p==='/index.html')return req.method==='HEAD'?reply(null,200,'text/html; charset=utf-8'):gate('',200,{},mode);
  return reply('Access key required.',401);
 }
 const news=p==='/market-impact.json'?await currentMarketNews(newsFetch):null;
 const v=news??await env.PRIVATE.get(p==='/'?'index.html':p.slice(1),'arrayBuffer');
 if(!v)return reply('Not found.',404);
 const headers=pdf?{'Content-Disposition':'inline; filename="'+p.split('/').at(-1)+'"'}:{};
 if(accounts&&req.method==='GET'&&(p==='/'||p==='/index.html')&&signedIn.remaining<=lifetime){
  headers['Set-Cookie']=cookie(await createAccountToken(key,u.origin,signedIn.username,signedIn.version),accountPeriod);
 }
 return reply(req.method==='HEAD'?null:v,200,pdf?'application/pdf':files[p],headers);
 }catch{return reply('Access temporarily unavailable.',503);}
}};}
export default createApp();
