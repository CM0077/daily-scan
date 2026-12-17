import {researchInput,resolveNseFuture} from './upstox-research-input.mjs';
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
function gate(error='',status=200,more={},numeric=false,activity=false){
 const accounts=numeric==='accounts';
 const input=accounts?' minlength="4" maxlength="22"':numeric
   ? ' inputmode="numeric" minlength="7" maxlength="7" pattern="[0-9]{7}"'
   : ' minlength="6" maxlength="6" pattern="[A-Za-z0-9]{6}"';
 const label=accounts?'Password':numeric?'Access PIN':'Access key';
 const prompt=accounts?'Enter your username and password.':numeric?'Enter your seven-digit PIN to open the dashboard.':'Enter your six-character access key to open the dashboard.';
 const body=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark"><title>Daily Scan | Sign in</title><style>
 :root{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#eef5fc;background:#0a1019;line-height:1.5;color-scheme:dark}*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;padding:24px;background:radial-gradient(ellipse at 50% 0%,#172d3e 0%,#0a1019 55%)}main{width:min(100%,440px)}.card{padding:clamp(24px,7vw,42px);background:#111d2b;border:1px solid #35475a;border-radius:20px;box-shadow:0 24px 64px #0007}.brand{display:flex;gap:13px;align-items:center;margin-bottom:28px}.icon{width:44px;height:44px;color:#7be4c1;display:grid;place-items:center;background:#143631;border:1px solid #285950;border-radius:12px}.name{font-weight:750;letter-spacing:.02em}.tag{font-size:.76rem;color:#bbc9d8}.card h1{margin:0 0 8px;font-size:clamp(1.65rem,6vw,2rem);letter-spacing:-.035em;line-height:1.15}.card p{margin:0 0 20px;color:#bfccda;font-size:.95rem}label{font-size:.88rem;font-weight:650;display:block;margin-bottom:6px}input,button{width:100%;min-height:48px;border-radius:9px;font:inherit}input{padding:10px 13px;color:inherit;border:1px solid #617285;background:#0a1421;letter-spacing:.12em}button{border:1px solid transparent;background:#8ee9cc;color:#0a241e;font-weight:750;margin-top:14px;cursor:pointer}button:hover{background:#b0f6e2}button:focus-visible,input:focus-visible{outline:3px solid #a8d8ff;outline-offset:3px}.card .error{border:1px solid #a45c60;border-radius:8px;padding:8px 10px;margin:0 0 16px;background:#3d202c;color:#ffe0e2}.footer{text-align:center;color:#aebed0;margin-top:15px;font-size:.78rem}@media(max-width:360px){body{padding:14px}}
 </style></head><body><main><section class="card" aria-labelledby="title"><div class="brand"><span class="icon" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m4 17 6-6 4 4 6-7m-5 0h5v5"/></svg></span><div><div class="name">Daily Scan</div><div class="tag">NSE · Intraday &amp; Delivery</div></div></div><h1 id="title">Sign in to Daily Scan</h1><p>${prompt}</p>${error?'<p class="error" role="alert">'+error+'</p>':''}<form method="post" action="/access">${accounts?'<label for="username">Username</label><input id="username" name="username" type="text" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="32" required style="margin-bottom:12px;letter-spacing:normal">':''}<label for="access-key">${label}</label><input id="access-key" name="key" type="password" autocomplete="current-password"${input} required><button type="submit">Open dashboard</button></form></section><div class="footer">Access is by invitation. Ask the site owner for a password.${activity?'<br>We record successful sign-ins, approximate country and signed-in dashboard views for site administration.':''}</div></main></body></html>`;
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

const analyticsEnabled=env=>namePattern.test(env.ACTIVITY_OWNER_USERNAME??'');
const keepSeconds=30*24*60*60;
const dayFor=n=>Math.floor((n+19800)/86400);
const locationCode=req=>{
 const country=req.cf?.country;
 return typeof country==='string'&&/^[A-Z]{2}$/.test(country)&&country!=='XX'&&country!=='T1'?country:null;
};
function recordActivity(ctx,task){
 // Profile reads and publishing never depend on analytics.
 const safe=task.catch(()=>console.warn('Daily Scan activity write failed.'));
 if(ctx?.waitUntil){ctx.waitUntil(safe);return;}
 return safe;
}
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const amount=value=>Number(value??0).toLocaleString('en-IN');
const fmtTime=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'});
const when=n=>n?esc(fmtTime.format(n*1000)):'Not recorded';
const countryNames=new Intl.DisplayNames(['en'],{type:'region',fallback:'none'});
const countryLabel=c=>c&&/^[A-Z]{2}$/.test(c)?esc(countryNames.of(c)??c):'Unavailable';
async function activityPage(db,method){
 const now=expires(), day=dayFor(now), cutoff=now-keepSeconds, firstDay=day-29;
 const results=await db.batch([
  db.prepare('DELETE FROM owner_signins WHERE at<?1').bind(cutoff),
  db.prepare('DELETE FROM owner_visits WHERE day<?1').bind(firstDay),
  db.prepare('SELECT COUNT(*) AS signins, COUNT(DISTINCT username) AS unique_signins FROM owner_signins WHERE at>=?1').bind(cutoff),
  db.prepare('SELECT COALESCE(SUM(views),0) AS total, COUNT(DISTINCT username) AS users, COALESCE(SUM(CASE WHEN day=?1 THEN views ELSE 0 END),0) AS today FROM owner_visits WHERE day>=?2').bind(day,firstDay),
  db.prepare('SELECT username,at,country FROM owner_signins WHERE at>=?1 ORDER BY at DESC,id DESC LIMIT 50').bind(cutoff),
  db.prepare('SELECT username,SUM(views) AS views,MAX(last_at) AS last_at FROM owner_visits WHERE day>=?1 GROUP BY username ORDER BY last_at DESC LIMIT 100').bind(firstDay)
 ]);
 const [,,signinStats,viewStats,log,visitors]=results;
 const totals=viewStats.results[0], signins=signinStats.results[0];
 const logRows=log.results.map(r=>'<tr><td>'+esc(r.username)+'</td><td>'+when(r.at)+'</td><td>'+countryLabel(r.country)+'</td></tr>').join('')||'<tr><td colspan="3">No sign-ins recorded yet.</td></tr>';
 const visitRows=visitors.results.map(r=>'<tr><td>'+esc(r.username)+'</td><td>'+when(r.last_at)+'</td><td>'+amount(r.views)+'</td></tr>').join('')||'<tr><td colspan="3">No dashboard visits recorded yet.</td></tr>';
 const card=(title,number)=>'<div class="card"><span>'+title+'</span><strong>'+amount(number)+'</strong></div>';
 const body='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Owner activity | Daily Scan</title><style>'+
 ':root{color-scheme:dark;font:16px/1.5 system-ui;color:#e9f1f9;background:#0a1019}*{box-sizing:border-box}body{margin:0;padding:clamp(16px,4vw,42px)}main{max-width:1060px;margin:auto}header{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}a{color:#a8d8ff}h1{margin:.55rem 0 0;font-size:clamp(1.8rem,5vw,2.5rem);line-height:1.12}h2{margin:0 0 .45rem;font-size:1.1rem}p,span{color:#b8c8d9}p{margin:.45rem 0 1rem}.eyebrow{font-size:.76rem;font-weight:800;letter-spacing:.1em;color:#8ee9cc}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,155px),1fr));gap:.65rem;margin:1.25rem 0}.card,section{padding:1rem;background:#111d2b;border:1px solid #35475a;border-radius:14px}.card span{font-size:.83rem}.card strong{display:block;font-size:1.65rem;color:#8ee9cc}section+section{margin-top:.75rem}table{width:100%;border-collapse:collapse;font-size:.88rem}td,th{padding:.55rem .35rem;text-align:left;border-bottom:1px solid #35475a;overflow-wrap:anywhere}td:first-child{font-weight:700}th{color:#b8c8d9}footer{margin-top:.75rem;color:#b8c8d9;font-size:.8rem}</style><body><main>'+
 '<header><span class="eyebrow">DAILY SCAN · OWNER ONLY</span><a href="/owner?data=upstox-scan">Upstox scanner</a><a href="/owner?data=upstox">Upstox feed check</a><a href="/">Back to dashboard</a></header><h1>Site activity</h1><p>Last 30 days · times shown in IST</p>'+
 '<div class="cards">'+card('Dashboard views today',totals.today)+card('Dashboard views',totals.total)+card('Accounts that visited',totals.users)+card('Successful sign-ins',signins.signins)+card('Accounts that signed in',signins.unique_signins)+'</div>'+
 '<section><h2>Recent successful sign-ins</h2><p>Up to 50 entries. Country is approximate and may reflect a VPN.</p><table><thead><tr><th scope="col">Username</th><th scope="col">Signed in (IST)</th><th scope="col">Country</th></tr></thead><tbody>'+logRows+'</tbody></table></section>'+
 '<section><h2>Dashboard visits by account</h2><p>Up to 100 accounts, ordered by last visit. Reloads count as views; background updates do not.</p><table><thead><tr><th scope="col">Username</th><th scope="col">Last visit (IST)</th><th scope="col">Views</th></tr></thead><tbody>'+visitRows+'</tbody></table></section><footer>Tracking starts when the panel is enabled. No raw IP addresses, GPS locations or passwords are stored in these activity records.</footer></main></body></html>';
 return reply(method==='HEAD'?null:body,200,'text/html; charset=utf-8',{'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",'Referrer-Policy':'no-referrer'});
}

// Distinct global bucket. A single SQL update serializes uncached research reads.
const researchBucket='upstox-owner-research-feed-v1';
const researchReserve="INSERT INTO auth_limits (bucket, slot, hits) VALUES (?1, ?3, 1) ON CONFLICT(bucket) DO UPDATE SET slot=excluded.slot, hits=1 WHERE auth_limits.slot<=?2 RETURNING hits";
const researchCooldown="INSERT INTO auth_limits (bucket, slot, hits) VALUES (?1, ?2, 1) ON CONFLICT(bucket) DO UPDATE SET slot=MAX(auth_limits.slot,excluded.slot)";
function researchDeps(env,fetch,now){
 const cacheKey=id=>'owner-upstox/research/inputs-v1/'+encodeURIComponent(id);
 return {owner:true,now,fetch,
  async cacheGet(id){return env.PRIVATE.get(cacheKey(id),'json');},
  async cachePut(id,data,ttl){await env.PRIVATE.put(cacheKey(id),JSON.stringify(data),{expirationTtl:ttl});},
  async reserve(stamp){
   const at=Math.floor(stamp/1000);
   const r=await env.ACCESS_DB.prepare(researchReserve).bind(researchBucket,at,at+60).first();
   return r?.hits===1;
  },
  async cooldown(stamp,ms){await env.ACCESS_DB.prepare(researchCooldown).bind(researchBucket,Math.ceil((stamp+ms)/1000)).run();},
  async resolveContract(key){
   const stamp=now();
   const catalog=await env.PRIVATE.get('owner-upstox/research/bod-futures-v1.json','json');
   if(catalog?.session!==dateKey(stamp)||!Array.isArray(catalog.rows))return null;
   return resolveNseFuture(catalog.rows,key,stamp);
  }};
}

export function createApp({limit=limiter,newsFetch=fetch,upstoxFetch=(url,opts)=>fetch(url,opts),researchNow=Date.now}={}){return {async fetch(req,env,ctx){
 try{
 const u=new URL(req.url),p=u.pathname;
 if(env.ENABLE_ACCESS!=='yes'||u.origin!==env.SITE_ORIGIN||u.protocol!=='https:'||!cfg(env)||!env.ACCESS_DB?.prepare)return reply('Access is not configured.',503);
 if(['/_publish/upstox/read','/_publish/upstox/result','/_publish/upstox/state'].includes(p))return await ownerScanJob(req,env,p);
 if(p.startsWith('/_publish/'))return await transfer(req,env,p);
 const accounts=env.ENABLE_PIN_ACCOUNTS==='yes';
 const activity=accounts&&analyticsEnabled(env);
 const mode=accounts?'accounts':env.ACCESS_KEY.length===7;
 const key=await signing(env);
 if(p==='/_owner/pin')return accounts?await ownerIssue(req,env,key):reply('Not found.',404);
 if(p==='/owner'&&u.searchParams.get('data')==='upstox-research-input'){
  if(env.ENABLE_OWNER_RESEARCH_INPUTS!=='yes'||!activity||!env.PRIVATE?.get||!env.PRIVATE?.put)return reply('Not found.',404);
  if(req.method!=='POST')return reply('Method not allowed.',405);
  if(req.headers.get('Origin')!==u.origin)return reply('Forbidden.',403);
  if(u.searchParams.size!==3||req.body||Number(req.headers.get('Content-Length')||0)!==0)return reply('Invalid query.',400);
  const signedIn=await validateAccount(req,env,key,u.origin);
  if(!signedIn)return reply('Sign in to Daily Scan at the dashboard first.',401);
  if(signedIn.username!==env.ACTIVITY_OWNER_USERNAME)return reply('Not found.',404);
  return await researchInput(req,u,env,researchDeps(env,upstoxFetch,researchNow));
 }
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
   return gate('Too many attempts. Wait a minute and try again.',429,{'Retry-After':'60'},mode,activity);
  if(accounts){
   const token=await accountSignIn(req,env,key,u.origin,limit);
   if(token&&activity)await recordActivity(ctx,Promise.resolve().then(()=>env.ACCESS_DB.prepare('INSERT INTO owner_signins(username,at,country) VALUES(?1,?2,?3)').bind(token.split('.')[1],expires(),locationCode(req)).run()));
   return token?redir(token,accountPeriod):gate('Sign-in failed. Check your username and password.',403,{},mode,activity);
  }
  const values=(await boundedForm(req))?.getAll('key');const value=values?.length===1&&guard.test(values[0])?values[0]:null;
  if(!value||!await matchKey(value,env.ACCESS_KEY))return gate('That code didn’t match. Try again.',403,{},mode);
  const body=(expires()+lifetime)+'.'+b64(crypto.getRandomValues(new Uint8Array(16)));
  const mac=b64(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode('session|'+u.origin+'|'+body))));
  return redir(body+'.'+mac,lifetime);
 }
 if(req.method!=='GET'&&req.method!=='HEAD')return reply('Method not allowed.',405);
 const pdf=safeAsset.test(p);
 const ownerPath=p==='/owner';
 if(!Object.hasOwn(files,p)&&!pdf&&!ownerPath)return reply('Not found.',404);
 const signedIn=await (accounts?validateAccount(req,env,key,u.origin):validate(req,key,u.origin));
 if(!signedIn){
  if(ownerPath)return reply('Sign in to Daily Scan at the dashboard first.',401);
  if(p==='/'||p==='/index.html')return req.method==='HEAD'?reply(null,200,'text/html; charset=utf-8'):gate('',200,{},mode,activity);
  return reply('Access key required.',401);
 }
 const landing=p==='/'||p==='/index.html';
 if(ownerPath){
  if(!activity||signedIn.username!==env.ACTIVITY_OWNER_USERNAME)return reply('Not found.',404);
  if(['upstox-scan','upstox-data','upstox-directory','upstox-report'].includes(u.searchParams.get('data')))return await ownerDashboard(req,env,u);
  if(u.searchParams.get('data')==='upstox'){
   if(req.method==='GET'&&!await limit(env.ACCESS_DB,key,'owner-upstox',signedIn.username,12))
    return reply('Too many feed checks. Try in one minute.',429);
   return await upstoxPage(req,env,u,upstoxFetch);
  }
  return await activityPage(env.ACCESS_DB,req.method);
 }
 const news=p==='/market-impact.json'?await currentMarketNews(newsFetch):null;
 const v=news??await env.PRIVATE.get(p==='/'?'index.html':p.slice(1),'arrayBuffer');
 if(!v)return reply('Not found.',404);
 if(activity&&landing&&req.method==='GET'){
  const now=expires(),today=dayFor(now);
  await recordActivity(ctx,Promise.resolve().then(()=>env.ACCESS_DB.prepare('INSERT INTO owner_visits (day,username,views,last_at) VALUES(?1,?2,1,?3) ON CONFLICT(day,username) DO UPDATE SET views=views+1,last_at=MAX(last_at,excluded.last_at)').bind(today,signedIn.username,now).run()));
 }
 const headers=pdf?{'Content-Disposition':'inline; filename="'+p.split('/').at(-1)+'"'}:{};
 if(accounts&&req.method==='GET'&&(p==='/'||p==='/index.html')&&signedIn.remaining<=lifetime){
  headers['Set-Cookie']=cookie(await createAccountToken(key,u.origin,signedIn.username,signedIn.version),accountPeriod);
 }
 return reply(req.method==='HEAD'?null:v,200,pdf?'application/pdf':files[p],headers);
 }catch{return reply('Access temporarily unavailable.',503);}
}};}
export default createApp();

const upstoxAllow = new Map([
 ['NIFTY50',['Nifty 50','NSE_INDEX|Nifty 50']],
 ['RELIANCE',['Reliance Industries','NSE_EQ|INE002A01018']],
 ['INFY',['Infosys','NSE_EQ|INE009A01021']],
 ['TCS',['Tata Consultancy Services','NSE_EQ|INE467B01029']]
]);
const indiaDate = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'});
const dateKey = stamp => ['year','month','day'].map(k=>indiaDate.formatToParts(new Date(stamp)).find(p=>p.type===k).value).join('-');
const indiaBar = new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'});
const fmtPrice = new Intl.NumberFormat('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
function upstoxBars(payload,now,mode) {
 if(payload?.status!=='success'||!Array.isArray(payload.data?.candles))throw Error('INVALID');
 const parsed=new Map(), conflicts=new Set();
 for(const row of payload.data.candles){
  if(!Array.isArray(row)||row.length<6||typeof row[0]!=='string'||!/[+-]\d\d:\d\d$|Z$/.test(row[0]))continue;
  const [op,hi,lo,cl,volume]=row.slice(1,6);
  const stamp=Date.parse(row[0]);
  if(![stamp,op,hi,lo,cl,volume].every(Number.isFinite)||lo<=0||volume<0||hi<Math.max(op,cl,lo)||lo>Math.min(op,cl))continue;
  if(mode==='intraday'&&(dateKey(stamp)!==dateKey(now)||stamp+300000>now))continue;
  if(mode==='daily'&&dateKey(stamp)>=dateKey(now))continue;
  const item=[op,hi,lo,cl,volume];
  if(parsed.has(stamp)&&JSON.stringify(item)!==JSON.stringify(parsed.get(stamp)))conflicts.add(stamp);
  parsed.set(stamp,item);
 }
 return [...parsed.entries()].filter(([stamp])=>!conflicts.has(stamp)).sort((a,b)=>b[0]-a[0]);
}
async function upstoxPage(req,env,u,request) {
 const csp={'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",'Referrer-Policy':'no-referrer'};
 if(req.method==='HEAD')return reply(null,200,'text/html; charset=utf-8',csp);
 const symbol=u.searchParams.get('stock')||'RELIANCE';
 const mode=u.searchParams.get('bars')||'daily';
 if(!upstoxAllow.has(symbol)||!['daily','intraday'].includes(mode))return reply('Unknown instrument or timeframe.',400);
 const secret=env.UPSTOX_ANALYTICS_TOKEN;
 const now=Date.now(), [name,instrument]=upstoxAllow.get(symbol);
 let status=200,message='',bars=[];
 if(typeof secret!=='string'||secret.trim()!==secret||secret.length<20||secret.length>4096){
  status=503; message='The Upstox Analytics Token is not configured.';
 }else{
  const key=encodeURIComponent(instrument);
  const api='https://api.upstox.com/v3/historical-candle';
  const path=mode==='intraday'?'/intraday/'+key+'/minutes/5':
   '/'+key+'/days/1/'+dateKey(now-86400000)+'/'+dateKey(now-20*86400000);
  let step='request';
  try{
   const controller=new AbortController();
   const timer=setTimeout(()=>controller.abort(),12000);
   let result;
   try {result=await request(api+path,{method:'GET',headers:{Accept:'application/json',Authorization:'Bearer '+secret,'Cache-Control':'no-store',Pragma:'no-cache'},
    redirect:'manual',cf:{cacheTtl:0,cacheEverything:false},signal:controller.signal});}
   finally{clearTimeout(timer);}
   step='response';
   if(result.status===401||result.status===403){
    status=503;message='Upstox rejected the credential. Check that it is an active Analytics Token.';
   }else if(result.status===429){
    status=503;message='Upstox rate limit reached. Try again in a minute.';
   }else if(!result.ok){
    status=503;message='Upstox returned HTTP '+result.status+'.';
   }else{
    bars=upstoxBars(await result.json(),now,mode);
    message=bars.length?'Connection verified. Most recent completed bar shown first.':
     mode==='intraday'?'Connection verified. No completed 5-minute candle for today yet.':'Connection verified. No recent completed daily candles returned.';
   }
  }catch{status=503;message=step==='request'?'Cloudflare could not reach the Upstox API.':'Upstox returned a response the feed could not read.';}
 }
 const option=(value,label,active)=>'<option value="'+esc(value)+'"'+(active?' selected':'')+'>'+esc(label)+'</option>';
 const opts=[...upstoxAllow].map(([s,[label]])=>option(s,label,s===symbol)).join('');
 const choose='<form method="get" action="/owner"><input type="hidden" name="data" value="upstox"><label>Instrument <select name="stock">'+opts+
  '</select></label><label> candles <select name="bars">'+option('daily','Completed daily',mode==='daily')+
  option('intraday','5-minute',mode==='intraday')+'</select></label><button>Check feed</button></form>';
 const rows=bars.slice(0,6).map(([stamp,[o,h,l,c,v]])=>'<tr><td>'+esc(mode==='intraday'?indiaBar.format(stamp):dateKey(stamp))+'</td>'+
  [o,h,l,c,v].map((n)=>'<td>'+fmtPrice.format(n)+'</td>').join('')+'</tr>').join('');
 const html='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Upstox pilot | Daily Scan</title><style>'+
  ':root{color-scheme:dark;font:16px/1.5 system-ui;background:#0a1019;color:#e9f1f9}body{padding:1.2rem;margin:auto;max-width:56rem}a{color:#addaff}header{display:flex;justify-content:space-between;gap:.5rem;flex-wrap:wrap}main{margin-top:1rem;padding:1rem;border:1px solid #35475a;border-radius:12px;background:#111d2b}h1{line-height:1.2;margin:0 0 .6rem}form{display:flex;gap:.65rem;align-items:center;flex-wrap:wrap}select,button{font:inherit;padding:.35rem;border-radius:.35rem}p{color:#b8c8d9}.tab{overflow:auto}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #35475a;text-align:right;padding:.5rem;white-space:nowrap}th:first-child,td:first-child{text-align:left}.state{color:#8ee9cc}.wait{color:#ffd393}</style><body>'+
  '<header><span>DAILY SCAN · OWNER ONLY</span><a href="/owner">Owner panel</a><a href="/">Dashboard</a></header><main><h1>Upstox market data</h1>'+
  '<p>Read-only feed pilot. This view does not replace the shared scanner or generate BUY signals.</p>'+choose+
  '<p class="'+(status===200?'state':'wait')+'" role="status">'+esc(name)+' · '+esc(message)+'</p>'+
  (rows?'<div class="tab"><table><thead><tr><th>Bar (IST)</th><th>Open</th><th>High</th><th>Low</th><th>Close</th><th>Volume</th></tr></thead><tbody>'+rows+'</tbody></table></div>':'')+
  '<p>Checked '+esc(indiaBar.format(now))+' IST. Upstox data is for your personal use only.</p></main></body></html>';
 return reply(html,status,'text/html; charset=utf-8',csp);
}


const ownerScanKeys={intraday:'owner-upstox/intraday.json',delivery:'owner-upstox/delivery.json'};
const candlePath=/^\/v3\/historical-candle\/(?:intraday\/)?NSE_(?:EQ%7C[A-Z0-9]{12}|INDEX%7C(?:Nifty%20(?:50|Bank|IT|Auto|Pharma|FMCG|Metal|Realty|Energy)|India%20VIX))\/(?:minutes\/5|days\/1)(?:\/20\d\d-\d\d-\d\d\/20\d\d-\d\d-\d\d)?$/i;
async function ownerScanJob(req,env,p) {
 if(req.method!=='POST'||!env.PRIVATE?.put||!/^[A-Za-z0-9_-]{43}$/.test(env.PUBLISH_TOKEN??''))return reply('Not found.',404);
 const got=req.headers.get('Authorization')??'';
 if(!/^Bearer [A-Za-z0-9_-]{43}$/.test(got))return reply('Forbidden.',403);
 const h=await crypto.subtle.importKey('raw',enc.encode(env.PUBLISH_TOKEN),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const scoped=await macFor(h,'daily-scan:owner-upstox-job:v1');
 if(!await matchKey(got.slice(7),scoped))return reply('Forbidden.',403);
 const len=req.headers.get('Content-Length')||'';
 const upper=p.endsWith('/result')?1500000:512;
 if(!/^\d{1,7}$/.test(len)||+len<1||+len>upper||!req.body)return reply('Invalid size.',413);
 const reader=req.body.getReader(),chunks=[];
 let total=0;
 try{for(;;){const part=await reader.read();if(part.done)break;total+=part.value.length;if(total>+len){await reader.cancel();return reply('Invalid size.',413);}chunks.push(part.value);}}
 finally{reader.releaseLock();}
 if(total!==+len)return reply('Invalid size.',400);
 const all=new Uint8Array(total);let pos=0; for(const chunk of chunks){all.set(chunk,pos);pos+=chunk.length;}
 let json;
 try{json=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(all));}catch{return reply('Invalid JSON.',400);}
 if(p.endsWith('/state')){
  if(!json||!Object.hasOwn(ownerScanKeys,json.mode))return reply('Invalid scan mode.',400);
  const prior=await env.PRIVATE.get(ownerScanKeys[json.mode],'json')||{};
  return reply(JSON.stringify({dashboard_history:ownerArray(prior.dashboard_history),
   outcomes:ownerArray(prior.outcomes), outcome_sessions:prior.outcome_sessions||{},events:ownerArray(prior.events),
   healthy_scan_session:prior.healthy_scan_session??null,
   opening_liquidity_symbols:ownerArray(prior.opening_liquidity_symbols),opening_liquidity_session:prior.opening_liquidity_session??null,
   indices:prior.indices||{},report_files:ownerArray(prior.report_files)}),200,'application/json');
 }
 if(p.endsWith('/read')){
  if(json?.resource==='news'){
   const keys=json.keys;
   if(!Array.isArray(keys)||!keys.length||keys.length>10||keys.some(x=>typeof x!=='string'||!/^NSE_EQ\|[A-Z0-9]{12}$/.test(x)))return reply('Invalid news keys.',400);
   const token=env.UPSTOX_ANALYTICS_TOKEN;
   if(typeof token!=='string'||token.length<20||token.trim()!==token)return reply('Feed not configured.',503);
   const news=new URL('https://api.upstox.com/v2/news');
   news.searchParams.set('category','instrument_keys');
   news.searchParams.set('instrument_keys',[...new Set(keys)].join(','));
   news.searchParams.set('page_size','20');
   try{
    const resp=await fetch(news,{headers:{Accept:'application/json',Authorization:'Bearer '+token,'Cache-Control':'no-store'},redirect:'manual',cf:{cacheTtl:0,cacheEverything:false}});
    return resp.ok?reply(resp.body,200,'application/json'):reply('Stock news unavailable.',502);
   }catch{return reply('Stock news unavailable.',502);}
  }
  if(!json||typeof json.path!=='string'||!candlePath.test(json.path))return reply('Invalid candle path.',400);
  const [,tail]=json.path.split('/historical-candle/');
  if(tail.startsWith('intraday/')!==!/\d{4}-\d{2}-\d{2}$/.test(tail))return reply('Invalid date range.',400);
  if(tail.startsWith('intraday/')&&!tail.endsWith('/minutes/5'))return reply('Invalid interval.',400);
  const match=tail.match(/(20\d\d-\d\d-\d\d)\/(20\d\d-\d\d-\d\d)$/);
  if(match){
   const end=Date.parse(match[1]),start=Date.parse(match[2]);
   if(!Number.isFinite(end)||!Number.isFinite(start)||end<start||end>Date.now()||
      end-start>(tail.includes('/minutes/')?30:750)*86400000)return reply('Invalid date range.',400);
  }
  const token=env.UPSTOX_ANALYTICS_TOKEN;
  if(typeof token!=='string'||token.length<20||token.trim()!==token)return reply('Feed not configured.',503);
  let response;
  try{response=await fetch('https://api.upstox.com'+json.path,{headers:{Accept:'application/json',Authorization:'Bearer '+token,'Cache-Control':'no-store',Pragma:'no-cache'},redirect:'manual',cf:{cacheTtl:0,cacheEverything:false}});}
  catch{return reply('Upstox unreachable.',502);}
  if(response.status===401||response.status===403)return reply('Upstox rejected the Analytics Token.',401);
  if(response.status===429)return reply('Upstox rate limit.',429);
  if(!response.ok||!response.headers.get('Content-Type')?.includes('json'))return reply('Feed unavailable.',502);
  return reply(response.body,200,'application/json');
 }
 if(json?.kind==='research')return await storeOwnerResearch(env,json);
 if(!json||!Object.hasOwn(ownerScanKeys,json.mode)||json.data_source!=='Upstox V3 OHLCV'||
   !['WAIT','BUY','WATCH','DO NOT BUY'].includes(json.status)||!Number.isFinite(Date.parse(json.time_ist))||
   !Array.isArray(json.signals)||!Array.isArray(json.lookup))return reply('Invalid scan result.',400);
 const previous=await env.PRIVATE.get(ownerScanKeys[json.mode],'json');
 if(previous&&Date.parse(previous.time_ist)>Date.parse(json.time_ist))return reply('Newer result exists.',409);
 json.dashboard_history=nextOwnerHistory(json,previous);
 json.healthy_scan_session=json.status!=='WAIT'&&json.candle_end?String(json.session??json.time_ist).slice(0,10):previous?.healthy_scan_session??null;
 const archive=new Set(ownerArray(previous?.report_files).filter(n=>dashboardOwnerPdf.test(n)));
 if(json.private_pdf){
  const expected='upstox_'+json.mode+'_'+String(json.session??json.time_ist).slice(0,10)+'.pdf';
  const {name,base64}=json.private_pdf;
  if(name!==expected||!dashboardOwnerPdf.test(name)||typeof base64!=='string'||base64.length>300000||
   !/^[A-Za-z0-9+/]+={0,2}$/.test(base64))return reply('Invalid private PDF.',400);
  let binary;try{binary=atob(base64);}catch{return reply('Invalid private PDF.',400);}
  if(!binary.startsWith('%PDF-'))return reply('Invalid private PDF.',400);
  await env.PRIVATE.put('owner-upstox/reports/'+name,Uint8Array.from(binary,c=>c.charCodeAt(0)));
  archive.add(name);delete json.private_pdf;
 }
 json.report_files=[...archive].sort().reverse().slice(0,100);
 for(const field of ['outcomes','outcome_sessions','entry_hit_rate','performance','events','indices','opening_liquidity_symbols','opening_liquidity_session'])
  if(!Object.hasOwn(json,field)&&previous?.[field]!==undefined)json[field]=previous[field];
 await env.PRIVATE.put(ownerScanKeys[json.mode],enc.encode(JSON.stringify(json)));
 return reply(null,204);
}
async function ownerUpstoxScanPage(req,env,u){
 const mode=u.searchParams.get('mode')==='delivery'?'delivery':'intraday';
 const sec={'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",'Referrer-Policy':'no-referrer'};
 if(req.method==='HEAD')return reply(null,200,'text/html; charset=utf-8',sec);
 const snap=await env.PRIVATE.get(ownerScanKeys[mode],'json');
 const elapsed=snap?(Date.now()-Date.parse(snap.time_ist))/60000:Infinity;
 const today=indiaDate.format(new Date());
 const sameDay=snap&&indiaDate.format(new Date(snap.time_ist))===today;
 const fresh=snap&&(mode==='intraday'?sameDay&&elapsed<8:elapsed<24*60);
 const status=fresh?snap.status:'WAIT';
 const reason=!snap?'No private scan has run yet.':!fresh?'Showing last logged scan, not a new signal.':snap.metrics?.reason||'Private Upstox scan completed.';
 const rows=(snap?.signals||[]).slice(0,20).map(r=>'<tr>'+[r.sym,r.score,r.enter,r.stop,r.t1,r.t2].map(x=>'<td>'+esc(x??'—')+'</td>').join('')+'</tr>').join('');
 const lookup=mode==='delivery'&&Array.isArray(snap?.lookup)?snap.lookup.slice(0,500).map(r=>'<tr>'+[r.symbol,r.name,r.status,r.score??'—'].map(x=>'<td>'+esc(x)+'</td>').join('')+'</tr>').join(''):'';
 const checked=snap?'Checked '+esc(indiaBar.format(new Date(snap.time_ist)))+' IST. '+(snap.session?'Session '+esc(snap.session)+'. ':'')+esc(snap.metrics?.received??'—')+' evaluated.':'';
 return reply('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Upstox scanner | Daily Scan</title>'+
 '<style>:root{color-scheme:dark;background:#0e141d;color:#ebf3fb;font:16px/1.5 system-ui}body{margin:1.25rem auto;padding:0 1rem;max-width:68rem}a{color:#9bcfff}nav{display:flex;gap:1rem;flex-wrap:wrap}main{background:#17212f;border:1px solid #374b60;border-radius:.7rem;margin-top:1rem;padding:1rem}b{color:#ffd98b}details{margin-top:1rem}table{width:100%;border-collapse:collapse}td,th{padding:.4rem;border-bottom:1px solid #38485a;text-align:left}.scroll{overflow:auto}</style>'+
 '<nav><a href="/owner?data=upstox-scan&amp;mode=intraday">Intraday</a><a href="/owner?data=upstox-scan&amp;mode=delivery">Delivery</a><a href="/owner?data=upstox">Feed check</a><a href="/owner">Owner panel</a></nav>'+
 '<main><h1>Upstox '+(mode==='intraday'?'Intraday':'Delivery')+'</h1><b>'+esc(status)+'</b><p>'+esc(reason)+'</p><p>'+checked+'</p>'+
 (rows?'<div class="scroll"><table><tr><th>Symbol</th><th>Score</th><th>Entry</th><th>Stop</th><th>T1</th><th>T2</th></tr>'+rows+'</table></div>':'')+
 (lookup?'<details><summary>Delivery coverage and scores</summary><div class="scroll"><table><tr><th>Symbol</th><th>Name</th><th>State</th><th>Score</th></tr>'+lookup+'</table></div></details>':'')+
 '<p>Owner only. Research signals, no orders. No Retired feed fallback.</p></main></html>',200,'text/html; charset=utf-8',sec);
}


const ownerDashboardHolidays={"2026-01-26":"Republic Day","2026-03-03":"Holi","2026-03-26":"Ram Navami","2026-03-31":"Mahavir Jayanti","2026-04-03":"Good Friday","2026-04-14":"Ambedkar Jayanti","2026-05-01":"Maharashtra Day","2026-05-28":"Bakri Id","2026-06-26":"Muharram","2026-09-14":"Ganesh Chaturthi","2026-10-02":"Gandhi Jayanti","2026-10-20":"Dussehra","2026-11-10":"Diwali Balipratipada","2026-11-24":"Guru Nanak Jayanti","2026-12-25":"Christmas"};
const dashboardOwnerPdf=/^upstox_(?:(?:backtest_)?(?:intraday|delivery)_20\d\d-\d\d-\d\d|learning_latest)\.pdf$/;
function ownerDashboardTemplate(html) {
 const change=(before,after)=>{
  if(!html.includes(before))throw Error('Dashboard template changed');
  html=html.replaceAll(before,after);
 };
 if(html.includes('raw.githubusercontent.com')||html.includes('cm0077.github.io')||html.includes("credentials:'omit'"))
  throw Error('Public template is not allowed');
 change('<title>NSE PRO SCREENER</title>','<title>NSE PRO SCREENER | Upstox</title>');
 change('<h1>NSE PRO SCREENER</h1>','<h1>NSE PRO SCREENER</h1><span class="badge neutral">Upstox · Owner only</span>');
 change("?mode=", "?data=upstox-scan&mode=");
 change("const endpoints=['snapshot.json'];","const endpoints=['/owner?data=upstox-data'];");
 change("fetch('delivery-directory.json'","fetch('/owner?data=upstox-directory'");
 change(" const base=location.origin+'/reports/';"," const base=location.origin+'/owner?data=upstox-report&name=';");
 change("'Latest Retired feed candle'","'Latest Upstox candle'");
 change("'Shared NSE index feed · '","'Upstox NSE index feed · '");
 change("'nse-","'owner-upstox-");
 change("(lastBar===expected&&m.reason?String(m.reason):'Waiting for verified '+expected+' daily close.')",
        "(m.reason?String(m.reason):'Waiting for verified '+expected+' daily close.')");
 change("  const last=sessionOf(obj(currentModel().snapshot));","  const ownerDaily=obj(currentModel().snapshot),last=ownerDaily.status!=='WAIT'&&ownerDaily.candle_end?dateKey(ownerDaily.candle_end):null;");
 return html;
}
const ownerArray=(x)=>Array.isArray(x)?x:[];
function nextOwnerHistory(snap,previous) {
 const old=ownerArray(previous?.dashboard_history);
 const entries=new Map(old.map(r=>[r.session+'/'+r.symbol,r]));
 if(snap.status==='BUY'){
  const day=String(snap.session||snap.time_ist).slice(0,10);
  for(const row of ownerArray(snap.signals).slice(0,500)){
   const symbol=row.sym||row.symbol;
   if(row.side!=='BUY'||typeof symbol!=='string'||!Number.isFinite(Number(row.enter??row.entry)))continue;
   const record={symbol,time_ist:row.time_ist||snap.time_ist,session:day,side:'BUY',
    entry:row.enter??row.entry,stop:row.stop,target1:row.t1??row.target1,target2:row.t2??row.target2,
    score:row.score,setup:row.setup,groww_url:row.groww_url};
   if(!entries.has(day+'/'+symbol))entries.set(day+'/'+symbol,record);
  }
 }
 return [...entries.values()].sort((a,b)=>String(b.time_ist).localeCompare(String(a.time_ist))).slice(0,1000);
}
const ownerFresh=(snap)=>snap?.data_source==='Upstox V3 OHLCV'?snap:{};
function ownerModeModel(snapshot, today, mode) {
 const s=ownerFresh(snapshot),h=ownerArray(s.dashboard_history),
  rows=h.filter(r=>r.session===(mode==='delivery'?s.session:today)),when=s.time_ist??null;
 const pdf=ownerArray(s.report_files).filter(n=>dashboardOwnerPdf.test(n));
 const e=when?[{id:'upstox-'+mode+'-'+when,time_ist:when,type:s.status==='WAIT'?'DATA_WARNING':s.status==='BUY'?'BUY':'DO_NOT_BUY',title:'Upstox '+mode,message:s.metrics?.reason||'Owner scan published.'}]:[];
 const snapshotSafe={...s};
 delete snapshotSafe.dashboard_history;
 delete snapshotSafe.indices;
 delete snapshotSafe.holidays;
 delete snapshotSafe.calendar_years;
 delete snapshotSafe.report_files;
 delete snapshotSafe.outcomes;
 delete snapshotSafe.outcome_sessions;
 delete snapshotSafe.entry_hit_rate;
 delete snapshotSafe.performance;
 delete snapshotSafe.backtest;
 return {snapshot:snapshotSafe,rows,history:h,history_total:h.length,outcome_date:s.outcome_date??s.session,events:[...e,...ownerArray(s.events)].slice(0,100),
  system:{status:s.status||'WAIT',heartbeat_ist:when,time_ist:when,last_successful_scan_ist:s.status!=='WAIT'&&s.candle_end?when:null},
  entry_hit_rate:s.entry_hit_rate||{},report_files:pdf,outcomes:ownerArray(s.outcomes),performance:s.performance||{},backtest:s.backtest||{}};
}
async function ownerDashboard(req,env,u) {
 const path=u.searchParams.get('data');
 if(path==='upstox-scan'){
  const shared=await env.PRIVATE.get('index.html');
  if(typeof shared!=='string')return reply('Dashboard template is not ready.',503);
  let page=ownerDashboardTemplate(shared);
  if(env.ENABLE_OWNER_RESEARCH_INPUTS==='yes')page=page.replace('</head>','<meta name="owner-research-inputs" content="enabled"></head>');
  return reply(req.method==='HEAD'?null:page,200,'text/html; charset=utf-8',{'Content-Security-Policy':
    "default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://cdn.jsdelivr.net; worker-src blob: 'self' https://cdn.jsdelivr.net; frame-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});
 }
 if(path==='upstox-report'){
  const name=u.searchParams.get('name')||'';
  if(!dashboardOwnerPdf.test(name))return reply('Not found.',404);
  const pdf=await env.PRIVATE.get('owner-upstox/reports/'+name,'arrayBuffer');
  return pdf?reply(req.method==='HEAD'?null:pdf,200,'application/pdf',{'Content-Disposition':'inline; filename="'+name+'"'}):reply('Not found.',404);
 }
 if(path==='upstox-directory'){
  // The official constituent directory has company names only. Never return shared scores or quotes.
  const doc=await env.PRIVATE.get('delivery-directory.json','json');
  if(!doc||!Array.isArray(doc.members))return reply('Not found.',404);
  const members=doc.members.filter(x=>typeof x?.symbol==='string'&&typeof x?.name==='string')
   .map(x=>({symbol:x.symbol,name:x.name,series:typeof x.series==='string'?x.series:'EQ'})).slice(0,500);
  return reply(req.method==='HEAD'?null:JSON.stringify({version:1,index:'Nifty 500',members}),200,'application/json');
 }
 const [a,b]=await Promise.all([env.PRIVATE.get(ownerScanKeys.intraday,'json'),env.PRIVATE.get(ownerScanKeys.delivery,'json')]);
 const ia=ownerFresh(a),ib=ownerFresh(b),today=dateKey(Date.now());
 const selected=[ia,ib].sort((x,y)=>String(y.time_ist??'').localeCompare(String(x.time_ist??'')));
 const hol=selected.find(x=>x.holidays&&Object.keys(x.holidays).length)?.holidays||ownerDashboardHolidays;
 const years=selected.find(x=>Array.isArray(x.calendar_years)&&x.calendar_years.length)?.calendar_years||['2026'];
 const [historicalI,historicalD,learning]=await Promise.all(['backtest_intraday','backtest_delivery','learning'].map(scope=>env.PRIVATE.get('owner-upstox/research/'+scope+'.json','json')));
 const model={...ownerModeModel(ia,today,'intraday'),market_data_source:'Upstox',now:new Date().toISOString(),day:today,
  indices:selected.find(x=>x.indices&&Object.keys(x.indices).length)?.indices||{},holidays:hol,calendar_years:years,
  delivery:ownerModeModel(ib,today,'delivery')};
 for(const [m,r] of [[model,historicalI],[model.delivery,historicalD]]){
  if(r?.backtest)m.backtest=r.backtest;
  const names=new Set([...m.report_files,...ownerArray(r?.files),...ownerArray(learning?.files)].filter(x=>dashboardOwnerPdf.test(x)));
  m.report_files=[...names].sort().reverse();
 }
 return reply(req.method==='HEAD'?null:JSON.stringify(model),200,'application/json');
}

async function storeOwnerResearch(env,row) {
 const scope=row.scope;
 if(!['learning','backtest_intraday','backtest_delivery'].includes(scope)||!/^20\d{2}-\d{2}-\d{2}$/.test(row.asof??''))
  return reply('Invalid research metadata.',400);
 const name=row.private_pdf?.name??'', data=row.private_pdf?.base64??'';
 const basename=scope==='learning'?'upstox_learning_latest.pdf':'upstox_'+scope+'_'+row.backtest?.session+'.pdf';
 if(name!==basename||!dashboardOwnerPdf.test(name)||typeof data!=='string'||data.length>300000||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))
  return reply('Invalid research PDF.',400);
 let binary;
 try {binary=atob(data);}catch{return reply('Invalid research PDF.',400);}
 if(!binary.startsWith('%PDF-'))return reply('Invalid research PDF.',400);
 const key='owner-upstox/research/'+scope+'.json';
 const prior=await env.PRIVATE.get(key,'json');
 if(prior?.asof>row.asof)return reply('Newer research exists.',409);
 await env.PRIVATE.put('owner-upstox/reports/'+name,Uint8Array.from(binary,c=>c.charCodeAt(0)));
 const files=[...new Set([name,...ownerArray(prior?.files).filter(n=>dashboardOwnerPdf.test(n))])].sort().reverse().slice(0,30);
 await env.PRIVATE.put(key,enc.encode(JSON.stringify({asof:row.asof,files,backtest:row.backtest||null,evidence:row.evidence||null})));
 return reply(null,204);
}
