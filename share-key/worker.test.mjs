import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from './worker.mjs';
const origin='https://gate.example.test';
const archive={'index.html':'PRIVATE DASHBOARD','snapshot.json':'PRIVATE JSON','reports/snapshot.pdf':'PDF','market-impact.json':'NEWS'};
function fixture({allow=true}={}){
 const hits=[], reads=[];
 const app=createApp({limit:async(_db,_key,scope,value,max)=>{hits.push([scope,value,max]);return allow;}});
 const env={ENABLE_ACCESS:'yes',ACCESS_KEY:'A1b2Cd',ACCESS_SESSION_SECRET:Buffer.alloc(32,47).toString('base64url'),SITE_ORIGIN:origin,ACCESS_DB:{prepare(){throw Error('mocked');}},PRIVATE:{get:async(p)=>{reads.push(p);return Object.hasOwn(archive,p)?new TextEncoder().encode(archive[p]).buffer:null;}}};
 const hit=(p,o={})=>{
  const {post,headers={},method='GET',cookie}=o;
  return app.fetch(new Request(p.startsWith('https:')?p:origin+p,{method:post!==undefined?'POST':method,headers:{...(post===undefined?{}:{Origin:origin}),...(cookie?{Cookie:cookie}:{}),'CF-Connecting-IP':'203.0.113.1',...headers},body:post!==undefined?(typeof post==='string'?post:new URLSearchParams(post)):undefined}),env);
 };
 const enter=async(key='A1b2Cd')=>{const r=await hit('/access',{post:{key}});assert.equal(r.status,303);return r.headers.get('Set-Cookie');};
 return {env,hit,enter,hits,reads};
}
test('unauthenticated dashboard, JSON, news and PDFs cannot read storage',async()=>{
 const f=fixture();
 assert.match(await (await f.hit('/')).text(),/Sign in to Daily Scan/);
 assert.doesNotMatch(await (await f.hit('/')).text(),/A1b2Cd|PRIVATE DASHBOARD/);
 for(const p of ['/snapshot.json','/reports/snapshot.pdf','/market-impact.json','/delivery-directory.json','/favicon.svg'])assert.equal((await f.hit(p)).status,401);
 assert.deepEqual(f.reads,[]);
});
test('configuration is fail-closed and checks exact hostname',async()=>{
 const f=fixture();assert.equal((await f.hit('https://alias.example.test/')).status,503);
 delete f.env.ACCESS_DB;assert.equal((await f.hit('/')).status,503);
});
test('key submission keeps strict origin, length, and rate checks',async()=>{
 const f=fixture();assert.equal((await f.hit('/access',{post:{key:'A1b2Cd'},headers:{Origin:'https://other.example.test'}})).status,403);assert.equal(f.hits.length,0);
 for(const k of ['A1b2CD','a','A1b2CdE','12345!'])assert.equal((await f.hit('/access',{post:{key:k}})).status,403);
 assert.deepEqual(f.hits.slice(0,2).map(x=>x[2]),[5,60]);
 const limited=fixture({allow:false});const r=await limited.hit('/access',{post:{key:'A1b2Cd'}});assert.equal(r.status,429);assert.equal(r.headers.has('Set-Cookie'),false);
 const oversized=await f.hit('/access',{post:'key='+('a'.repeat(500)),headers:{'Content-Type':'application/x-www-form-urlencoded'}});assert.equal(oversized.status,403);
});
test('valid code unlocks private assets, PDFs are inline, and logout clears cookie',async()=>{
 const f=fixture(),s=await f.enter();
 assert.match(s,/^__Host-screener_access=/);assert.match(s,/HttpOnly; Secure; SameSite=Strict/);
 const cookie=s.split(';')[0];assert.equal(await (await f.hit('/',{cookie})).text(),'PRIVATE DASHBOARD');
 const pdf=await f.hit('/reports/snapshot.pdf',{cookie});assert.equal(await pdf.text(),'PDF'); assert.match(pdf.headers.get('Content-Disposition'),/^inline/);assert.match(pdf.headers.get('Cache-Control'),/no-store/);
 assert.equal((await f.hit('/some-other-file',{cookie})).status,404);
 assert.match((await f.hit('/logout',{post:{},cookie})).headers.get('Set-Cookie'),/Max-Age=0/);
});
test('tampered, duplicate and rotated-key cookies do not work',async()=>{
 const f=fixture(), s=(await f.enter()).split(';')[0], pos=s.indexOf('=')+12;
 assert.equal((await f.hit('/snapshot.json',{cookie:s.slice(0,pos)+(s[pos]==='A'?'B':'A')+s.slice(pos+1)})).status,401);
 assert.equal((await f.hit('/snapshot.json',{cookie:s+'; '+s})).status,401);
 f.env.ACCESS_KEY='C8d3P9';assert.equal((await f.hit('/snapshot.json',{cookie:s})).status,401);
});
test('seven-digit PIN uses its last digit and rotates active sessions',async()=>{
 const f=fixture(); f.env.ACCESS_KEY='1000001';
 const gate=await (await f.hit('/')).text();
 assert.match(gate,/inputmode="numeric"/);
 assert.match(gate,/Enter your seven-digit PIN/);
 assert.doesNotMatch(gate,/1000001/);
 assert.equal((await f.hit('/access',{post:{key:'1000002'}})).status,403);
 const cookie=(await f.enter('1000001')).split(';')[0];
 assert.equal((await f.hit('/snapshot.json',{cookie})).status,200);
 f.env.ACCESS_KEY='1000002';
 assert.equal((await f.hit('/snapshot.json',{cookie})).status,401);
 assert.equal((await f.hit('/reports/snapshot.pdf')).status,401);
});

test('service upload is private and cannot be authorized by the browser PIN',async()=>{
 const f=fixture(), writes=[], data='{"ready":true}';
 const token=Buffer.alloc(32,31).toString('base64url');
 f.env.PUBLISH_TOKEN=token;f.env.PRIVATE.put=async (k,v)=>writes.push([k,new TextDecoder().decode(v)]);
 const a=createApp();
 const upload=(p,value=data,auth=token)=>a.fetch(new Request(origin+p,{method:'PUT',headers:{Authorization:'Bearer '+auth,'Content-Length':String(Buffer.byteLength(value))},body:value}),f.env);
 assert.equal((await upload('/_publish/snapshot.json',data,'1234567')).status,403);
 assert.equal((await upload('/_publish/not-allowed.json')).status,404);
 assert.equal((await upload('/_publish/reports/fixture.pdf','not a pdf')).status,400);
 assert.equal(writes.length,0);
 assert.equal((await upload('/_publish/snapshot.json')).status,204);
 assert.equal((await upload('/_publish/runtime/state.json')).status,204);
 assert.deepEqual(writes,[['snapshot.json',data],['runtime/state.json',data]]);
 assert.equal((await f.hit('/snapshot.json')).status,401);
 assert.equal((await f.hit('/runtime/state.json')).status,404);
});

test('owner issues a random single-use PIN only for an existing username',async()=>{
 const {DatabaseSync}=await import('node:sqlite');
 const {readFileSync}=await import('node:fs');
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
 db.exec("INSERT INTO access_users (username) VALUES ('viewer_one')");
 const f=fixture();
 const owner=Buffer.alloc(32,99).toString('base64url');
 const env={...f.env,ACCESS_KEY:undefined,ENABLE_PIN_ACCOUNTS:'yes',OWNER_TOKEN:owner,ACCESS_DB:{
  prepare(sql){return {bind(...params){return {first:async()=>db.prepare(sql.replace(/\?\d+/g,'?')).get(...params)??null,run:async()=>db.prepare(sql.replace(/\?\d+/g,'?')).run(...params)};}};}
 }};
 const app=createApp({limit:async()=>true});
 const req=(p,opts={})=>app.fetch(new Request(origin+p,opts),env);
 const issue=(username,auth=owner)=>req('/_owner/pin',{method:'POST',headers:{Authorization:'Bearer '+auth},body:new URLSearchParams({username})});
 const enter=(username,key)=>req('/access',{method:'POST',headers:{Origin:origin,'CF-Connecting-IP':'203.0.113.5'},body:new URLSearchParams({username,key})});
 assert.match(await (await req('/')).text(),/name="username"/);
 assert.equal((await issue('viewer_one','invalid')).status,403);
 assert.equal((await issue('no_such_user')).status,404);
 const r=await issue('viewer_one');
 assert.equal(r.status,200);
 assert.match(r.headers.get('Cache-Control'),/no-store/);
 const {pin}=await r.json();assert.match(pin,/^\d{4}$/);
 const row=db.prepare('SELECT pin_digest FROM access_users').get();
 assert.notEqual(row.pin_digest,pin);
 assert.equal((await enter('viewer_one','1000001')).status,403);
 const login=await enter('viewer_one',pin); assert.equal(login.status,303);
 assert.match(login.headers.get('Set-Cookie'),/Max-Age=2592000/);
 const cookie=login.headers.get('Set-Cookie').split(';')[0];
 assert.equal((await enter('viewer_one',pin)).status,403);
 assert.equal((await req('/snapshot.json',{headers:{Cookie:cookie}})).status,200);
 assert.equal((await req('/logout',{method:'POST',headers:{Origin:'https://other.example.test',Cookie:cookie}})).status,403);
 const loggedOut=await req('/logout',{method:'POST',headers:{Origin:origin,Cookie:cookie}});
 assert.equal(loggedOut.status,303);
 assert.match(loggedOut.headers.get('Set-Cookie'),/Max-Age=0/);
 assert.equal((await req('/snapshot.json',{headers:{Cookie:cookie}})).status,401);
 assert.equal((await issue('viewer_one')).status,200);
 const next=await (await issue('viewer_one')).json(), wrong=next.pin==='0000'?'0001':'0000';
 for(let i=0;i<5;i++)assert.equal((await enter('viewer_one',wrong)).status,403);
 assert.equal((await enter('viewer_one',next.pin)).status,403);
 const fresh=await (await issue('viewer_one')).json();
 db.exec("UPDATE access_users SET pin_expires=0");
 assert.equal((await enter('viewer_one',fresh.pin)).status,403);
});

test('the signed-in news route follows the existing public editorial feed, with a private cached copy as fallback',async()=>{
 const f=fixture();
 let count=0, broken=false;
 const app=createApp({newsFetch:async (url,opts)=>{
   count++;
   assert.equal(url,'https://raw.githubusercontent.com/CM0077/daily-scan/refs/heads/market-impact-feed/docs/market-impact.json');
   assert.equal(opts.redirect,'error');assert.equal(opts.headers,undefined);
   return broken?new Response(null,{status:503}):Response.json({version:1,checked_at:'2026-12-16T01:30:00+05:30',items:[]});
 }});
 const hit=cookie=>app.fetch(new Request(origin+'/market-impact.json',{headers:cookie?{Cookie:cookie}:{}}),f.env);
 assert.equal((await hit()).status,401);assert.equal(count,0);
 const cookie=(await f.enter()).split(';')[0];
 assert.equal((await (await hit(cookie)).json()).version,1);
 broken=true;
 assert.equal(await (await hit(cookie)).text(),'NEWS');
});

test('owner creates unique reusable passwords; logout, disable and replacement are distinct',async()=>{
 const {DatabaseSync}=await import('node:sqlite');
 const {readFileSync}=await import('node:fs');
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
 db.exec("INSERT INTO access_users (username) VALUES ('first_viewer'),('second_viewer')");
 const f=fixture(),owner=Buffer.alloc(32,65).toString('base64url'),rate=[];
 const env={...f.env,ENABLE_PIN_ACCOUNTS:'yes',ACCESS_KEY:undefined,OWNER_TOKEN:owner,ACCESS_DB:{prepare(sql){
  const stmt=()=>db.prepare(sql.replace(/\?\d+/g,'?'));
  return {bind(...v){return {first:async()=>stmt().get(...v)??null,run:async()=>stmt().run(...v)};}};
 }}};
 const app=createApp({limit:async(_d,_k,scope,value,max)=>{rate.push([scope,value,max]);return true;}});
 const hit=(p,opt={})=>app.fetch(new Request(origin+p,opt),env);
 const issue=(username,kind='password',auth=owner)=>hit('/_owner/pin',{method:'POST',headers:{Authorization:'Bearer '+auth},body:new URLSearchParams(kind?{username,kind}:{username})});
 const enter=(username,key)=>hit('/access',{method:'POST',headers:{Origin:origin,'CF-Connecting-IP':'203.0.113.6'},body:new URLSearchParams({username,key})});
 const dashboard=c=>hit('/snapshot.json',{headers:{Cookie:c}});
 assert.equal((await issue('first_viewer','password','bad')).status,403);
 assert.equal((await issue('unknown_viewer')).status,404);
 const pin=await (await issue('first_viewer','')).json();
 assert.match(pin.pin,/^[0-9]{4}$/);
 const a=await (await issue('first_viewer')).json(), b=await (await issue('second_viewer')).json();
 assert.match(a.password,/^[A-Za-z0-9_-]{22}$/);
 assert.notEqual(a.password,b.password);
 assert.equal(Object.hasOwn(a,'expires_at'),false);
 assert.equal(db.prepare("SELECT pin_digest FROM access_users WHERE username='first_viewer'").get().pin_digest,null);
 assert.notEqual(db.prepare("SELECT password_tag FROM access_users WHERE username='first_viewer'").get().password_tag,a.password);
 assert.equal((await issue('first_viewer','')).status,404);
 assert.equal((await enter('second_viewer',a.password)).status,403);
 assert.equal((await enter('first_viewer',pin.pin)).status,403);
 assert.equal((await enter('first_viewer',b.password)).status,403);
 const s=await enter('first_viewer',a.password);
 assert.equal(s.status,303);
 assert.match(s.headers.get('Set-Cookie'),/Max-Age=2592000/);
 const c=s.headers.get('Set-Cookie').split(';')[0];
 assert.equal((await dashboard(c)).status,200);
 assert.equal((await hit('/logout',{method:'POST',headers:{Origin:origin,Cookie:c}})).status,303);
 assert.equal((await dashboard(c)).status,401);
 const r=await enter('first_viewer',a.password);
 assert.equal(r.status,303);
 const c2=r.headers.get('Set-Cookie').split(';')[0];
 const newA=await (await issue('first_viewer')).json();
 assert.notEqual(a.password,newA.password);
 assert.equal((await enter('first_viewer',a.password)).status,403);
 assert.equal((await dashboard(c2)).status,401);
 assert.equal((await enter('first_viewer',newA.password)).status,303);
 db.exec("UPDATE access_users SET disabled=1 WHERE username='first_viewer'");
 assert.equal((await enter('first_viewer',newA.password)).status,403);
 assert.equal((await issue('first_viewer')).status,404);
 assert.ok(rate.some(r=>r[0]==='username'&&r[1]==='first_viewer'&&r[2]===5));
});
