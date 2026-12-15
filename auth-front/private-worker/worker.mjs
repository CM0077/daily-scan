const DESCOPE = 'https://api.aps1.descope.com';
const COOKIE = Object.freeze({ session:'__Host-nse-session', google:'__Host-nse-google', pending:'__Host-nse-pending', otp:'__Host-nse-otp' });
const SIZE = 4096, TTL = Object.freeze({session: 8*3600, challenge: 600});
const secureHeaders = {
 'Cache-Control':'private, no-store, max-age=0',
 'Referrer-Policy':'no-referrer', 'X-Content-Type-Options':'nosniff',
 'X-Robots-Tag':'noindex, nofollow', 'X-Frame-Options':'SAMEORIGIN',
 'Permissions-Policy':'camera=(), microphone=(), geolocation=()'
};
const enc=new TextEncoder(), dec=new TextDecoder();
const to64=a=>btoa(String.fromCharCode(...a)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const from64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const identifier=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{8,150}$/.test(v);
const gmail=v=>{
 const m=typeof v==='string'?v.trim().toLowerCase():'';
 return m.length<=254&&/^[a-z0-9][a-z0-9.+_-]*@gmail\.com$/.test(m)?m:null;
};
const cookie=(name,v,age)=>name+'='+v+'; Path=/; Max-Age='+age+'; HttpOnly; Secure; SameSite=Lax';
const clear=name=>cookie(name,'',0);
const clock=()=>Math.floor(Date.now()/1000);
const random=()=>to64(crypto.getRandomValues(new Uint8Array(24)));
const keyFor=env=>crypto.subtle.importKey('raw',from64(env.SESSION_KEY),'AES-GCM',false,['encrypt','decrypt']);
async function seal(key,origin,type,data,age){
 const iv=crypto.getRandomValues(new Uint8Array(12));const aad=enc.encode(origin+'|'+type);
 const token=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},key,enc.encode(JSON.stringify({...data,exp:clock()+age})));
 return to64(iv)+'.'+to64(new Uint8Array(token));
}
async function unseal(req,key,origin,type){
 try{
  const parts=(req.headers.get('Cookie')??'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(type+'='));
  if(parts.length!==1||parts[0].length>1400)return null;
  const [a,b,extra]=parts[0].slice(type.length+1).split('.');
  if(extra!==undefined||!a||!b||from64(a).byteLength!==12)return null;
  const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:from64(a),additionalData:enc.encode(origin+'|'+type)},key,from64(b));
  const p=JSON.parse(dec.decode(raw));return Number.isSafeInteger(p.exp)&&p.exp>clock()?p:null;
 }catch{return null;}
}
const esc=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
function reply(body,status=200,type='text/plain; charset=utf-8',cookies=[],extra={}){
 const h=new Headers({...secureHeaders,'Content-Type':type,...extra});
 for(const val of cookies)h.append('Set-Cookie',val);
 return new Response(body,{status,headers:h});
}
const redirect=(to,cookies=[])=>reply(null,303,'text/plain; charset=utf-8',cookies,{Location:to});
const missing=()=>reply('Not found.',404);
function errorPage(message,status=400){
 return reply('<!doctype html><meta name="viewport" content="width=device-width"><title>Screener sign-in</title><main><h1>'+esc(message)+'</h1><a href="/auth/email">Try email sign-in again</a></main>',status,'text/html; charset=utf-8',[],{'Content-Security-Policy':"default-src 'none'; base-uri 'none'; frame-ancestors 'none'"});
}
function authForm(email,proof,siteKey){
 const form=proof?'<label for="code">Six-digit code</label><input id="code" name="code" pattern="[0-9]{6}" maxlength="6" inputmode="numeric" autocomplete="one-time-code" required><button>Verify code</button><p><a href="/auth/email">Request a new code</a></p>':
 (email?'<p>Send a code to '+esc(email)+'.</p>':'<label for="email">Gmail address</label><input id="email" name="email" type="email" maxlength="254" autocomplete="email" required>')+
 '<div class="cf-turnstile" data-sitekey="'+esc(siteKey)+'" data-action="email_code"></div><button>Send email code</button>';
 return reply('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Email verification | NSE PRO Screener</title>'+
 '<style>body{margin:auto;max-width:30rem;padding:2rem 1rem;background:#0e141f;color:#f2f5fa;font:16px/1.5 system-ui}main{padding:1.4rem;border:1px solid #2c394d;border-radius:12px;background:#151e2c}form{display:grid;gap:.65rem}input,button{padding:.7rem;border-radius:7px;font:inherit}a{color:#a5c8ff}button{cursor:pointer}</style>'+
 (proof?'':'<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>')+'</head><body><main><h1>'+(proof?'Check your Gmail':'Verify your email')+'</h1>'+
 (proof?'<p>Enter the code sent to '+esc(email)+'.</p>':'')+'<form method="post" action="/auth/otp/'+(proof?'verify':'start')+'">'+form+'</form></main></body></html>',200,'text/html; charset=utf-8',[],{'Referrer-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; script-src https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"});
}
async function smallForm(req){
 if(!(req.headers.get('Content-Type')??'').toLowerCase().startsWith('application/x-www-form-urlencoded')||Number(req.headers.get('Content-Length')||0)>SIZE||!req.body)return null;
 const rd=req.body.getReader();let n=0,parts=[];
 try{for(;;){const x=await rd.read();if(x.done)break;n+=x.value.byteLength;if(n>SIZE){await rd.cancel();return null;}parts.push(x.value);}}finally{rd.releaseLock();}
 const all=new Uint8Array(n);let off=0;for(const p of parts){all.set(p,off);off+=p.byteLength;}return new URLSearchParams(dec.decode(all));
}
export function createApp({outbound=(url, init)=>globalThis.fetch(url, init)}={}){
 async function descope(env,path,body){
  try{
   const otp=path.startsWith('/v1/auth/otp/');
  const emailSend=path==='/v1/auth/otp/signup-in/email'||path==='/v1/auth/otp/signin/email';
   if(otp&&!env.DESCOPE_AUTH_MANAGEMENT_KEY)return {ok:false,status:503};
   const bearer=env.DESCOPE_PROJECT_ID+(otp?':'+env.DESCOPE_AUTH_MANAGEMENT_KEY:'');
   const r=await outbound(DESCOPE+path,{method:'POST',redirect:'manual',headers:{Authorization:'Bearer '+bearer,'x-descope-project-id':env.DESCOPE_PROJECT_ID,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(9000)});
   if(!r.ok){
    let body;try{body=await r.json();}catch{}
    const providerCode=typeof body?.errorCode==='string'&&/^E[0-9]{6}$/.test(body.errorCode)?body.errorCode:undefined;
    return {ok:false,status:r.status,providerCode};
   }
   if(emailSend){if(r.body){try{await r.body.cancel();}catch{}}return {ok:true};}
   return {ok:true,data:await r.json()};
  }catch(e){
   const kind=['TypeError','AbortError','TimeoutError','SyntaxError'].includes(e?.name)?e.name:'Error';
   console.warn('NSE auth provider request failed:',kind);
   return {ok:false,status:502};
  }
 }
 // Auth provider is explicit: never retry a send with another provider.
 async function managedEmail(env,path,body){
  const project=env.STYTCH_PROJECT_ID, secret=env.STYTCH_SECRET;
  const match=typeof project==='string'&&/^project-(test|live)-[a-f0-9-]{36}$/i.exec(project);
  if(!match||typeof secret!=='string'||!/^secret-[A-Za-z0-9_-]{16,180}$/.test(secret))return {ok:false,status:503};
  // Never allow test credentials to issue sessions on a production host.
  if(match[1]==='test'&&env.SITE_ORIGIN!=='https://nse-screener-login-pilot.pages.dev')return {ok:false,status:503};
  const host=match[1]==='test'?'https://test.stytch.com':'https://api.stytch.com';
  try{
   const response=await outbound(host+path,{method:'POST',redirect:'manual',
    headers:{Authorization:'Basic '+btoa(project+':'+secret),'Content-Type':'application/json'},
    body:JSON.stringify(body),signal:AbortSignal.timeout(9000)});
   if(!response.ok)return {ok:false,status:response.status};
   return {ok:true,data:await response.json()};
  }catch{return {ok:false,status:502};}
 }
 async function captcha(req,env,token,hostname){
  if(!token||token.length>2048)return false;
  try{
   const remoteip=req.headers.get('CF-Connecting-IP');
   const q=await outbound('https://challenges.cloudflare.com/turnstile/v0/siteverify',{
    method:'POST',redirect:'manual',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({secret:env.TURNSTILE_SECRET,response:token,...(remoteip?{remoteip}:{})}),
    signal:AbortSignal.timeout(8500)
   });
   if(!q.ok){console.warn('NSE verification service HTTP status:',q.status);return null;}
   const d=await q.json();
   if(d['error-codes']?.some(c=>['internal-error','invalid-input-secret','missing-input-secret'].includes(c))){
    console.warn('NSE verification service rejected its configuration or is unavailable');return null;
   }
   return d.success===true&&d.hostname===hostname&&d.action==='email_code';
  }catch(e){
   const kind=['TypeError','AbortError','TimeoutError','SyntaxError'].includes(e?.name)?e.name:'Error';
   console.warn('NSE verification service request failed:',kind);
   return null;
  }
 }
 async function run(req,env,trace){
  const u=new URL(req.url);
  if(env.ENABLE_AUTH!=='yes'||u.origin!==env.SITE_ORIGIN||u.protocol!=='https:'||!identifier(env.DESCOPE_PROJECT_ID)||
    !/^[A-Za-z0-9_-]{43}$/.test(env.SESSION_KEY??'')||!env.TURNSTILE_SECRET||!env.TURNSTILE_SITE_KEY||
    !env.PRIVATE?.get||!env.OTP_IP?.limit||!env.OTP_MAIL?.limit)return reply('Protected site is not configured.',503);
  const p=u.pathname,m=req.method,o=u.origin,key=await keyFor(env);
  const provider=env.EMAIL_OTP_PROVIDER??'descope';
  if(provider!=='descope'&&provider!=='stytch')return reply('Email verification is not configured.',503);
  if(m==='POST'){
   if(req.headers.get('Origin')!==o)return errorPage('Open the sign-in page again before submitting.',403);
   if(p==='/auth/logout')return redirect('/',Object.values(COOKIE).map(clear));
   if(p!=='/auth/otp/start'&&p!=='/auth/otp/verify')return missing();
   trace.step='otp-form';
   const f=await smallForm(req);if(!f)return reply('Invalid request.',400);
   const ip=req.headers.get('CF-Connecting-IP')||'unknown';
   trace.step='otp-ip-limit';
   if(!(await env.OTP_IP.limit({key:ip+'|'+p})).success)return errorPage('Too many attempts. Please wait and try again.',429);
   const pending=await unseal(req,key,o,COOKIE.pending);
   if(p==='/auth/otp/start'){
    const email=gmail(pending?.email??f.get('email'));if(!email)return errorPage('Enter a Gmail address.');
    trace.step='otp-human-check';
    const human=await captcha(req,env,f.get('cf-turnstile-response'),u.hostname);
    if(human===null)return errorPage('The verification service is temporarily unavailable. No email was sent.',503);
    if(!human)return errorPage('Please complete the verification check.');
    trace.step='otp-mail-limit';
    if(!(await env.OTP_MAIL.limit({key:email})).success)return errorPage('Too many code requests. Please wait and try again.',429);
    trace.step='otp-send';
    const start=provider==='stytch'
     ?await managedEmail(env,'/v1/otps/email/login_or_create',{email,expiration_minutes:5,create_user_as_pending:true})
     :await descope(env,pending?'/v1/auth/otp/signin/email':'/v1/auth/otp/signup-in/email',{loginId:email});
    if(!start.ok)return errorPage('Code could not be sent. Please try again later. Support reference: '+(start.providerCode??('EMAIL-'+String(start.status))),start.status===429?429:502);
    trace.step='otp-proof';
    const stytchProof=provider==='stytch'?{method:start.data?.email_id,providerUser:start.data?.user_id}:{};
    if(provider==='stytch'&&(!identifier(stytchProof.method)||!identifier(stytchProof.providerUser)))return errorPage('Code request could not be confirmed.',502);
    const proof=await seal(key,o,COOKIE.otp,{email,googleSub:pending?.sub??null,provider,...stytchProof},300);
    return redirect('/auth/email?step=verify',[cookie(COOKIE.otp,proof,300)]);
   }
   const proof=await unseal(req,key,o,COOKIE.otp), code=f.get('code');
   if(!proof||!gmail(proof.email)||!code||!/^\d{6}$/.test(code))return errorPage('Request a fresh code or enter all six digits.');
   if((proof.provider??'descope')!==provider||(proof.googleSub??null)!==(pending?.sub??null)||(pending&&proof.email!==pending.email))return errorPage('Start sign-in again.');
   if(provider==='stytch'){
    if(!identifier(proof.method)||!identifier(proof.providerUser))return errorPage('Request a fresh code.');
    trace.step='otp-verify';
    const verified=await managedEmail(env,'/v1/otps/authenticate',{method_id:proof.method,code});
    const u=verified.data?.user;
    const exact=verified.ok&&verified.data.user_id===proof.providerUser&&u?.user_id===proof.providerUser&&
     Array.isArray(u.emails)&&u.emails.some(e=>e.email_id===proof.method&&e.verified===true&&gmail(e.email)===proof.email);
    if(!exact)return errorPage(verified.status>=500?'Email verification is temporarily unavailable.':'Code missing, invalid or expired. Try again.',verified.status>=500?502:verified.status===429?429:403);
    const session=await seal(key,o,COOKIE.session,{sub:pending?.sub??proof.providerUser,verifiedBy:'email-otp'},TTL.session);
    return redirect('/',[cookie(COOKIE.session,session,TTL.session),clear(COOKIE.otp),clear(COOKIE.pending),clear(COOKIE.google)]);
   }
   trace.step='otp-verify';
   const verify=await descope(env,'/v1/auth/otp/verify/email',{loginId:proof.email,code});
   const user=verify.data?.user;
   if(!verify.ok||typeof verify.data?.sessionJwt!=='string'||user?.verifiedEmail!==true||user.test===true||gmail(user.email)!==proof.email||
     !identifier(user.userId)||(proof.googleSub&&proof.googleSub!==user.userId))return verify.status>=500?errorPage('Email verification is temporarily unavailable. Please try again.',502):errorPage('Code missing, invalid or expired. Try again.',verify.status===429?429:403);
   const session=await seal(key,o,COOKIE.session,{sub:user.userId,verifiedBy:'email-otp'},TTL.session);
   return redirect('/',[cookie(COOKIE.session,session,TTL.session),clear(COOKIE.otp),clear(COOKIE.pending),clear(COOKIE.google)]);
  }
  if(m!=='GET'&&m!=='HEAD')return reply('Method not allowed.',405,'text/plain; charset=utf-8',[],{Allow:'GET, HEAD, POST'});
  if(m==='GET'&&p==='/auth/google'){
   const flow=random();const q=new URLSearchParams({provider:'google',redirectUrl:o+'/auth/google/callback/'+flow});
   const start=await descope(env,'/v1/auth/oauth/authorize?'+q,{});
   if(!start.ok)return errorPage('Google sign-in is temporarily unavailable.',503);
   let next;try{next=new URL(start.data.url);}catch{return errorPage('Google sign-in is temporarily unavailable.',503);}
   if(next.username||next.password||!['https://accounts.google.com',DESCOPE,'https://api.descope.com'].includes(next.origin))return errorPage('Google sign-in is temporarily unavailable.',503);
   return redirect(next.href,[cookie(COOKIE.google,await seal(key,o,COOKIE.google,{flow},TTL.challenge),TTL.challenge),clear(COOKIE.pending),clear(COOKIE.otp),clear(COOKIE.session)]);
  }
  if(m==='GET'&&p.startsWith('/auth/google/callback/')){
   const proof=await unseal(req,key,o,COOKIE.google), authCode=u.searchParams.get('code');
   if(!proof||p!=='/auth/google/callback/'+proof.flow||!authCode||authCode.length>2048)return errorPage('Start Google sign-in again.',403);
   const ex=await descope(env,'/v1/auth/sso/exchange',{code:authCode}),user=ex.data?.user;
   if(!ex.ok||typeof ex.data?.sessionJwt!=='string'||user?.verifiedEmail!==true||user.test===true||!gmail(user.email)||!identifier(user.userId))return errorPage('Google sign-in did not return a verified Gmail account.',403);
   const pending=await seal(key,o,COOKIE.pending,{email:gmail(user.email),sub:user.userId},TTL.challenge);
   return redirect('/auth/email',[clear(COOKIE.google),cookie(COOKIE.pending,pending,TTL.challenge)]);
  }
  if(m==='GET'&&p==='/auth/email'){
   const pending=await unseal(req,key,o,COOKIE.pending),challenge=await unseal(req,key,o,COOKIE.otp);
   const verify=u.searchParams.get('step')==='verify'&&!!challenge;
   return authForm(verify?challenge.email:pending?.email,verify,env.TURNSTILE_SITE_KEY);
  }
  const session=await unseal(req,key,o,COOKIE.session);
  const verified=session?.verifiedBy==='email-otp'&&identifier(session.sub);
  if(!verified&&(p==='/'||p==='/index.html')){
   const land=await env.PRIVATE.get('signin.html','arrayBuffer');return land?reply(m==='HEAD'?null:land,200,'text/html; charset=utf-8'):reply('Sign-in page not available.',503);
  }
  const files={'/snapshot.json':'application/json; charset=utf-8','/market-impact.json':'application/json; charset=utf-8','/delivery-directory.json':'application/json; charset=utf-8','/favicon.svg':'image/svg+xml','/':'text/html; charset=utf-8','/index.html':'text/html; charset=utf-8'};
  const isPdf=/^\/reports\/[A-Za-z0-9][A-Za-z0-9_.-]{0,120}\.pdf$/.test(p);
  if(!Object.hasOwn(files,p)&&!isPdf)return missing();
  if(!verified)return reply('Sign in required.',401);
  const name=p==='/'?'index.html':p.slice(1), resource=await env.PRIVATE.get(name,'arrayBuffer');
  return resource?reply(m==='HEAD'?null:resource,200,isPdf?'application/pdf':files[p],[],isPdf?{'Content-Disposition':'inline; filename="'+p.split('/').pop()+'"'}:p==='/'||p==='/index.html'?{'Referrer-Policy':'same-origin'}:{}):missing();
 }
 return {async fetch(req,env){
  const trace={step:'site'};
  try{return await run(req,env,trace);}catch(e){
   const kind=['TypeError','AbortError','TimeoutError','SyntaxError','OperationError'].includes(e?.name)?e.name:'Error';
   console.warn('NSE pilot request failed:',trace.step,kind);
   if(trace.step.startsWith('otp-'))return errorPage('Email verification is temporarily unavailable. Support reference: '+trace.step+'.',503);
   return reply('Protected site temporarily unavailable.',503);
  }
 }};
}
export default createApp();
