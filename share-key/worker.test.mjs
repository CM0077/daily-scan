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
