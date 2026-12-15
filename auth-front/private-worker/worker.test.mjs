import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from './worker.mjs';
const origin='https://screener.example.test';
const nowFiles={'index.html':'DASHBOARD','signin.html':'SIGN IN','snapshot.json':'SECRETDATA','delivery-directory.json':'DIRECTORY','market-impact.json':'MARKET NEWS','reports/review.pdf':'PDF'};
const encoder=new TextEncoder();
const okUser={email:'trader@gmail.com',verifiedEmail:true,userId:'ExampleUserOne'};
function fixture({forbid=false}={}){
 const hit=[];
 const privateReads=[];
 const outbound=async(url,opts)=>{
   hit.push([url,opts]);
   if(url.includes('siteverify'))return Response.json({success:!forbid,hostname:'screener.example.test',action:'email_code'});
   if(url.includes('/oauth/authorize?'))return Response.json({url:'https://accounts.google.com/o/oauth2/v2/auth'});
   if(url.endsWith('/sso/exchange'))return Response.json({sessionJwt:'google-only',user:okUser});
   if(url.endsWith('/otp/signup-in/email')||url.endsWith('/otp/signin/email'))return new Response(null,{status:204});
   if(url.endsWith('/otp/verify/email')){
    const {code,loginId}=JSON.parse(opts.body);
    if(code==='111111')return Response.json({error:'bad code'},{status:401});
    return Response.json({sessionJwt:'verified',user:{...okUser,email:loginId,userId:code==='222222'?'DifferentValidSubject':okUser.userId,test:code==='333333'}});
   }
   throw Error('Unexpected URL '+url);
 };
 const env={SITE_ORIGIN:origin,ENABLE_AUTH:'yes',SESSION_KEY:Buffer.alloc(32,5).toString('base64url'),DESCOPE_PROJECT_ID:'DescopeTestingOnly',
 DESCOPE_AUTH_MANAGEMENT_KEY:'staging-test-secret',TURNSTILE_SECRET:'mock',TURNSTILE_SITE_KEY:'mock-public',
 OTP_IP:{limit:async()=>({success:true})},OTP_MAIL:{limit:async()=>({success:true})},
 PRIVATE:{get:async k=>{privateReads.push(k);return Object.hasOwn(nowFiles,k)?encoder.encode(nowFiles[k]).buffer:null}}};
 const app=createApp({outbound});
 const jar=new Map();
 const request=async(path,{post,headers={},method,withCookies=true}={})=>{
   if(withCookies)headers.Cookie??=[...jar].map(a=>a.join('=')).join('; ');
   if(post!==undefined)headers.Origin??=origin;
   const url=path.startsWith('https:')?path:origin+path;
   const r=await app.fetch(new Request(url,{method:method??(post?'POST':'GET'),headers,body:post?new URLSearchParams(post):undefined}),env);
   if(withCookies)for(const s of r.headers.getSetCookie()){const [n,v]=s.split(';')[0].split('=');if(v)jar.set(n,v);else jar.delete(n);}
   return r;
 };
 async function codeStart(email='trader@gmail.com'){
  return request('/auth/otp/start',{post:{email,'cf-turnstile-response':'valid'}});
 }
 async function verify(code='123456'){
  return request('/auth/otp/verify',{post:{code}});
 }
 async function googleStart(){
  const g=await request('/auth/google');
  const next=hit.find(([u])=>u.includes('oauth/authorize?'))[0];
  return [g,new URL(new URL(next).searchParams.get('redirectUrl')).pathname];
 }
 return {env,hit,privateReads,jar,request,codeStart,verify,googleStart};
}
test('unsigned visitors only get the sign-in screen',async()=>{
 const f=fixture();assert.equal(await (await f.request('/')).text(),'SIGN IN');
 for(const path of ['/snapshot.json','/delivery-directory.json','/market-impact.json','/reports/review.pdf'])assert.equal((await f.request(path)).status,401,path);
 assert.deepEqual(f.privateReads,['signin.html']);
});
test('unconfigured, missing bindings and alternate host fail closed',async()=>{
 const f=fixture();assert.equal((await f.request('https://other.example.test/')).status,503);
 f.env.ENABLE_AUTH='no';assert.equal((await f.request('/')).status,503);
 f.env.ENABLE_AUTH='yes';delete f.env.OTP_MAIL;assert.equal((await f.request('/')).status,503);
});
test('fake or provider-only cookie does not serve a PDF',async()=>{
 const f=fixture();
 assert.equal((await f.request('/reports/review.pdf',{headers:{Cookie:'__Host-nse-session=a.b; DS=valid'}})).status,401);
});
test('paths are narrowly allowed; get/head, not public previews',async()=>{
 const f=fixture();assert.equal((await f.request('/reports/review.pdf',{method:'HEAD'})).status,401);
 for(const p of ['/auth-front/index.html','/signin.html','/backups/data.json','/reports/review.csv','/reports/%2Freview.pdf'])assert.equal((await f.request(p)).status,404);
});
test('code requires same origin and a permitted email',async()=>{
 const f=fixture();assert.equal((await f.request('/auth/otp/start',{headers:{Origin:'https://other.test'},post:{email:'trader@gmail.com'}})).status,403);
 assert.equal((await f.codeStart('x@gmail.com.other.test')).status,400);
 assert.equal(f.hit.length,0);
});
test('bot check must succeed before sending an email',async()=>{
 const f=fixture({forbid:true});assert.equal((await f.codeStart()).status,400);
 assert.equal(f.hit.some(([u])=>u.includes('/otp/signup-in')),false);
});
test('rate limiter runs before upstream code send',async()=>{
 const f=fixture();f.env.OTP_IP.limit=async()=>({success:false});
 assert.equal((await f.codeStart()).status,429);assert.equal(f.hit.length,0);
});
test('a fresh correct OTP alone grants access, served inline and private',async()=>{
 const f=fixture();assert.equal((await f.verify()).status,400);
 assert.equal((await f.codeStart()).status,303);assert.equal((await f.verify('111111')).status,403);
 assert.equal((await f.request('/snapshot.json')).status,401);
 const v=await f.verify();assert.equal(v.status,303);
 assert.match(v.headers.getSetCookie()[0],/HttpOnly; Secure; SameSite=Lax/);
 assert.equal(await (await f.request('/')).text(),'DASHBOARD');
 assert.equal(await (await f.request('/snapshot.json')).text(),'SECRETDATA');
 const pdf=await f.request('/reports/review.pdf');assert.equal(await pdf.text(),'PDF');
 assert.match(pdf.headers.get('Content-Disposition'),/^inline/);
 assert.match(pdf.headers.get('Cache-Control'),/no-store/);
 const logout=await f.request('/auth/logout',{post:{}});assert.equal(logout.status,303);
 assert.equal((await f.request('/reports/review.pdf')).status,401);
});
test('Google callback requires its initiating browser challenge',async()=>{
 const f=fixture();const [g,path]=await f.googleStart();assert.equal(g.status,303);
 assert.equal((await f.request(path+'?code=ok',{withCookies:false})).status,403);
 assert.equal((await f.request(path+'wrong?code=ok')).status,403);
 assert.equal(f.hit.some(([u])=>u.endsWith('/sso/exchange')),false);
});
test('Google only cannot read anything, and its OTP must match the same user',async()=>{
 const f=fixture();const [,path]=await f.googleStart();
 assert.equal((await f.request(path+'?code=mock')).status,303);
 assert.equal(f.jar.has('__Host-nse-session'),false);
 assert.equal((await f.request('/reports/review.pdf')).status,401);
 assert.equal((await f.codeStart('someone-else@gmail.com')).status,303);
 assert.equal(f.hit.some(([u])=>u.includes('/otp/signup-in/email')),false);
 const start=f.hit.find(([u])=>u.includes('/otp/signin/email'))[1];
 assert.equal(JSON.parse(start.body).loginId,'trader@gmail.com');
 assert.equal((await f.verify('222222')).status,403);
 assert.equal((await f.verify('333333')).status,403);
 assert.equal((await f.request('/snapshot.json')).status,401);
 assert.equal((await f.verify()).status,303);
 assert.equal((await f.request('/snapshot.json')).status,200);
});
test('altered, cross-purpose, duplicate cookies fail',async()=>{
 const f=fixture();await f.codeStart();const proof=f.jar.get('__Host-nse-otp');await f.verify();const s=f.jar.get('__Host-nse-session');
 for(const v of ['__Host-nse-session='+proof,'__Host-nse-session=x'+s,'__Host-nse-session='+s+'; __Host-nse-session='+s]){
  assert.equal((await f.request('/snapshot.json',{headers:{Cookie:v}})).status,401);
 }
});

test('network failure fails closed without exposing upstream details',async()=>{
 const f=fixture();
 const broken=createApp({outbound:async()=>{throw new TypeError('private upstream detail')}});
 const start=await broken.fetch(new Request(origin+'/auth/google'),f.env);
 assert.equal(start.status,503); assert.equal(start.headers.has('Set-Cookie'),false);
 const body=await start.text();assert.match(body,/Google sign-in is temporarily unavailable/);assert.doesNotMatch(body,/private upstream detail/);
 assert.equal((await broken.fetch(new Request(origin+'/snapshot.json'),f.env)).status,401);
});
test('default transport invokes global fetch with its receiver',async()=>{
 const original=globalThis.fetch; let invoked=false; const f=fixture();
 try{
  globalThis.fetch=function(url){assert.equal(this,globalThis);invoked=true;return Promise.resolve(Response.json({url:'https://accounts.google.com/o/oauth2/v2/auth'}))};
  const app=createApp();
  assert.equal((await app.fetch(new Request(origin+'/auth/google'),f.env)).status,303);assert.equal(invoked,true);
 }finally{globalThis.fetch=original;}
});

test('form responses keep same-origin posts working without disclosing cross-origin referrers',async()=>{
 const f=fixture(); const form=await f.request('/auth/email');
 assert.equal(form.headers.get('Referrer-Policy'),'same-origin');
 assert.equal((await f.request('/auth/otp/start',{headers:{Origin:'null'},post:{email:'trader@gmail.com'}})).status,403);
 assert.equal((await f.codeStart()).status,303);
 const verifyPage=await f.request('/auth/email?step=verify');
 assert.equal(verifyPage.headers.get('Referrer-Policy'),'same-origin');
 await f.verify();
 assert.equal((await f.request('/')).headers.get('Referrer-Policy'),'same-origin');
});
test('OTP credentials stay on email OTP calls and absence blocks sending',async()=>{
 const f=fixture();
 await f.googleStart(); await f.codeStart(); await f.verify();
 assert.equal(f.hit.find(([u])=>u.includes('oauth/authorize?'))[1].headers.Authorization,'Bearer DescopeTestingOnly');
 assert.equal(f.hit.filter(([u])=>u.includes('/otp/')).length,2);
 for(const [,opt] of f.hit.filter(([u])=>u.includes('/otp/'))){
  assert.equal(opt.headers.Authorization,'Bearer DescopeTestingOnly:staging-test-secret');
  assert.equal(opt.redirect,'manual');
 }
 const g=fixture(); delete g.env.DESCOPE_AUTH_MANAGEMENT_KEY;
 assert.equal((await g.codeStart()).status,502);
 assert.equal(g.hit.filter(([u])=>u.includes('/otp/')).length,0);
});

test('verification service uses JSON, does not follow redirects, and must confirm action and host',async()=>{
 const f=fixture();
 assert.equal((await f.codeStart()).status,303);
 const [url,opt]=f.hit.find(([url])=>url.includes('siteverify'));
 assert.equal(url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');
 assert.equal(opt.redirect,'manual');assert.equal(opt.headers['Content-Type'],'application/json');
 assert.deepEqual(JSON.parse(opt.body),{secret:'mock',response:'valid'});
 for(const bad of [{success:true,hostname:'wrong.example.test',action:'email_code'},{success:true,hostname:'screener.example.test',action:'different'}]){
  const app=createApp({outbound:async(url)=>{assert.match(url,/siteverify/);return Response.json(bad);}});
  const r=await app.fetch(new Request(origin+'/auth/otp/start',{method:'POST',headers:{Origin:origin},body:new URLSearchParams({email:'trader@gmail.com','cf-turnstile-response':'valid'})}),f.env);
  assert.equal(r.status,400);assert.equal(r.headers.has('Set-Cookie'),false);
 }
});
test('verification-service outages fail closed before any email is sent',async()=>{
 const f=fixture();
 for(const fake of [async()=>{throw new TypeError('private diagnostic text')},async()=>new Response(null,{status:302}),async()=>Response.json({success:false,'error-codes':['invalid-input-secret']})]){
  const app=createApp({outbound:async(url)=>{assert.match(url,/siteverify/);return fake();}});
  const r=await app.fetch(new Request(origin+'/auth/otp/start',{method:'POST',headers:{Origin:origin},body:new URLSearchParams({email:'trader@gmail.com','cf-turnstile-response':'valid'})}),f.env);
  assert.equal(r.status,503);assert.equal(r.headers.has('Set-Cookie'),false);
  const msg=await r.text();assert.match(msg,/No email was sent/);assert.doesNotMatch(msg,/private diagnostic text/);
 }
});

test('provider failures show a safe reference without treating failed sends as success',async()=>{
 const f=fixture();
 const app=createApp({outbound:async(url)=>{
  if(url.includes('siteverify'))return Response.json({success:true,hostname:'screener.example.test',action:'email_code'});
  return Response.json({errorCode:'E061001',errorDescription:'personal diagnostic data'}, {status:403});
 }});
 const r=await app.fetch(new Request(origin+'/auth/otp/start',{method:'POST',headers:{Origin:origin},body:new URLSearchParams({email:'trader@gmail.com','cf-turnstile-response':'valid'})}),f.env);
 assert.equal(r.status,502);assert.equal(r.headers.has('Set-Cookie'),false);
 const message=await r.text();assert.match(message,/E061001/);assert.doesNotMatch(message,/personal diagnostic data/);
});

test('managed email binds the code to the exact email method and Google identity',async()=>{
 const f=fixture();
 const site='https://nse-screener-login-pilot.pages.dev', jar=new Map(), calls=[];
 const pid='project-test-12345678-0000-4000-8000-123456789abc';
 const emails=[{email_id:'email-test-1234',email:'trader@gmail.com',verified:true}];
 const env={...f.env,SITE_ORIGIN:site,EMAIL_OTP_PROVIDER:'stytch',STYTCH_PROJECT_ID:pid,STYTCH_SECRET:'secret-test-123456789000000'};
 const app=createApp({outbound:async(url,opt)=>{
  calls.push(url);
  if(url.includes('siteverify'))return Response.json({success:true,hostname:'nse-screener-login-pilot.pages.dev',action:'email_code'});
  if(url.includes('/oauth/authorize?'))return Response.json({url:'https://accounts.google.com/o/oauth2/v2/auth'});
  if(url.endsWith('/sso/exchange'))return Response.json({sessionJwt:'google-only',user:okUser});
  assert.equal(opt.redirect,'manual'); assert.match(opt.headers.Authorization,/^Basic /);
  if(url.endsWith('/login_or_create')){
   assert.equal(JSON.parse(opt.body).email,'trader@gmail.com');
   return Response.json({email_id:'email-test-1234',user_id:'user-test-1234'});
  }
  assert.match(url,/test.stytch.com\/v1\/otps\/authenticate$/);
  assert.equal(JSON.parse(opt.body).method_id,'email-test-1234');
  return Response.json({user_id:'user-test-1234',user:{user_id:'user-test-1234',emails}});
 }});
 async function hit(path,post){
  const headers={Cookie:[...jar].map(a=>a.join('=')).join('; ')};
  if(post)headers.Origin=site;
  const r=await app.fetch(new Request(site+path,{method:post?'POST':'GET',headers,body:post?new URLSearchParams(post):undefined}),env);
  for(const row of r.headers.getSetCookie()){const [k,v]=row.split(';')[0].split('=');v?jar.set(k,v):jar.delete(k);}
  return r;
 }
 assert.equal((await hit('/auth/google')).status,303);
 const googleBack=new URL(new URL(calls.find(u=>u.includes('/oauth/authorize?'))).searchParams.get('redirectUrl'));
 assert.equal((await hit(googleBack.pathname+'?code=provider')).status,303);
 assert.equal((await hit('/snapshot.json')).status,401);
 assert.equal((await hit('/auth/otp/start',{email:'another@gmail.com','cf-turnstile-response':'mock'})).status,303);
 emails[0].email='another@gmail.com';
 assert.equal((await hit('/auth/otp/verify',{code:'123456'})).status,403);
 assert.equal((await hit('/snapshot.json')).status,401);
 emails[0].email='trader@gmail.com'; emails[0].verified=false;
 assert.equal((await hit('/auth/otp/verify',{code:'123456'})).status,403);
 emails[0].verified=true;
 assert.equal((await hit('/auth/otp/verify',{code:'123456'})).status,303);
 assert.equal((await hit('/snapshot.json')).status,200);
 assert.equal(calls.some(x=>x.includes('/v1/auth/otp/')),false);
});
