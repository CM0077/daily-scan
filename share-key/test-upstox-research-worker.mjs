import assert from 'node:assert/strict';
import test from 'node:test';
import {createApp} from './upstox-owner-worker.mjs';
const origin='https://portal.example', instrument='NSE_EQ|INE002A01018';
const enc=new TextEncoder(), config={ENABLE_ACCESS:'yes',ENABLE_PIN_ACCOUNTS:'yes',ACCESS_SESSION_SECRET:'a'.repeat(43),SITE_ORIGIN:origin,ACTIVITY_OWNER_USERNAME:'owner',ENABLE_OWNER_RESEARCH_INPUTS:'yes',UPSTOX_ANALYTICS_TOKEN:'fixture'};
const signKey=await crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',Buffer.concat([Buffer.from(config.ACCESS_SESSION_SECRET,'base64url'),Buffer.from('daily-scan-account-sessions')])),{name:'HMAC',hash:'SHA-256'},false,['sign']);
async function cookie(who){
 const body=[who,'v'.repeat(22),Math.floor(Date.now()/1000)+600,'n'.repeat(22)].join('.');
 const mac=Buffer.from(await crypto.subtle.sign('HMAC',signKey,enc.encode('account-session|'+origin+'|'+body))).toString('base64url');
 return '__Host-screener_access=A.'+body+'.'+mac;
}
test('owner-only proxy, persistent budget and private cache do not affect scanner routes',async()=>{
 let now=Date.parse('2026-12-16T11:00:00+05:30'), upstream=0, occupied=0;
 const db={prepare(sql){return {args:[],bind(...a){this.args=a;return this;},async first(){
  if(sql.startsWith('INSERT INTO auth_limits')){const [bucket,at,next]=this.args;assert.match(bucket,/research-feed/);if(occupied>at)return null;occupied=next;return {hits:1};}
  return {username:'owner',session_version:'v'.repeat(22)};
 },async run(){if(sql.startsWith('INSERT INTO auth_limits'))occupied=Math.max(occupied,this.args[1]);}};}};
 const saved=new Map(),env={...config,ACCESS_DB:db,PRIVATE:{get:async k=>saved.get(k),put:async(k,v)=>saved.set(k,JSON.parse(v))}};
 const app=createApp({researchNow:()=>now,upstoxFetch:async url=>{
  upstream++;assert.equal(new URL(url).hostname,'api.upstox.com');
  return Response.json({status:'success',data:[{name:'P/E',company_value:'21.50',sector_value:'17.0'}]});
 }});
 const send=async({who='owner',toggle='yes',requestOrigin=origin,key=instrument,extra='',method='POST'}={})=>{
  const headers={Origin:requestOrigin};if(who)headers.Cookie=await cookie(who);
  return app.fetch(new Request(origin+'/owner?data=upstox-research-input&kind=ratios&key='+encodeURIComponent(key)+extra,{method,headers}),{...env,ENABLE_OWNER_RESEARCH_INPUTS:toggle});
 };
 assert.equal((await send({toggle:'no'})).status,404);
 assert.equal((await send({method:'GET'})).status,405);
 assert.equal((await send({requestOrigin:'https://wrong.example'})).status,403);
 assert.equal((await send({who:''})).status,401);
 assert.equal((await send({who:'viewer'})).status,404);
 assert.equal((await send({extra:'&aux=1'})).status,400);
 assert.equal(upstream,0);
 const response=await send();assert.equal(response.status,200);
 assert.equal((await response.json()).data.ratios[0].company,'21.50');
 assert.equal((await send()).status,200);
 assert.equal(upstream,1);
 assert.equal((await send({key:'NSE_EQ|INE009A01021'})).status,429);
 now+=60000;
 assert.equal((await send({key:'NSE_EQ|INE009A01021'})).status,200);
 assert.equal(upstream,2);
 assert.equal((await app.fetch(new Request(origin+'/snapshot.json'),env)).status,401);
});
