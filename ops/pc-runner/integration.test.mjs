import assert from 'node:assert/strict';
import test from 'node:test';
import {createHmac} from 'node:crypto';
import {Coordinator, fallback} from './coordinator.mjs';
import gateway from './pages-gateway/production/_worker.js';
import {coordinatorRequest,createApp} from '../../share-key/private-worker.mjs';
import {hybridDispatch} from '../opening-backup/worker.mjs';

const origin='https://scan-k7m4q9.pages.dev', day='2026-12-21';
const time=t=>Date.parse(day+'T'+t+':00+05:30');
const report=mode=>'upstox_'+mode+'_'+day+'.pdf';
function snapshot(mode='intraday',pdf=false){
  const result={mode,session:day,time_ist:day+'T09:20:10+05:30',data_source:'Upstox V3 OHLCV',
    status:'WAIT',signals:[],lookup:[],events:[{type:'mock'}]};
  if(pdf)result.private_pdf={name:report(mode),base64:btoa('%PDF-1.4\n%%EOF')};
  return result;
}

function setup(at='09:20'){
  let now=time(at);
  const data=new Map(),store=new Map(),dispatched=[];
  const portal={
    ENABLE_ACCESS:'yes',HYBRID_ONLY:'yes',ACCESS_SESSION_SECRET:'s'.repeat(43),PUBLISH_TOKEN:'t'.repeat(43),
    UPSTOX_ANALYTICS_TOKEN:'x'.repeat(32),SITE_ORIGIN:'https://daily-scan-private-portal.christojohnmathew01.workers.dev',
    ACCESS_DB:{prepare(){throw Error('Unexpected authentication read')}},
    PRIVATE:{get:async(k,t)=>t==='json' && data.has(k)?JSON.parse(new TextDecoder().decode(data.get(k))):data.get(k),
             put:async(k,v)=>data.set(k,v)},
  };
  const repo={private:true,id:1495913792,full_name:'CM0077/daily-scan',default_branch:'professional-upgrade'};
  async function github(url,opts){
    assert.equal(opts.redirect,'manual');
    const base='https://api.github.com/repos/CM0077/daily-scan';
    if(url===base)return Response.json(repo);
    assert.equal(url,base+'/actions/workflows/hybrid-cloud.yml/dispatches');
    assert.equal(opts.method,'POST');
    dispatched.push(JSON.parse(opts.body));
    return new Response(null,{status:204});
  }
  const env={
    PC_KEY:'p'.repeat(43),CLOUD_KEY:'c'.repeat(43),HYBRID_ACTIVE:'yes',BRIDGE_ORIGIN:origin,
    VERIFIED_HOLIDAYS:'{"2026-12-25":"holiday"}',
    BACKEND:{fetch:req=>coordinatorRequest(req,portal)},
    DISPATCH:{fetch:req=>hybridDispatch(req,{NSE_GITHUB_TOKEN:'test'},github,()=>new Date(now))}
  };
  const coordinator=new Coordinator({storage:{
    get:async k=>structuredClone(store.get(k)),put:async(k,v)=>store.set(k,structuredClone(v))
  }},env,()=>now);
  env.COORDINATOR={idFromName:n=>n,get:()=>coordinator};
  portal.HYBRID_COORDINATOR=coordinator;
  const app=createApp();
  const post=(url,token,body)=>{
    const text=JSON.stringify(body);
    return gateway.fetch(new Request(origin+url,{method:'POST',body:text,headers:{
      'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(text)),Authorization:'Bearer '+token
    }}),{BACKEND:{fetch:req=>app.fetch(req,portal)}});
  };
  const direct=(route,body)=>post('/_publish/upstox/'+route,
    createHmac('sha256',portal.PUBLISH_TOKEN).update('daily-scan:owner-upstox-job:v1').digest('base64url'),body);
  const call=(actor,op,fields={})=>post('/coordinate',env[actor.toUpperCase()+'_KEY'],{actor,op,...fields});
  const claim=async(actor,mode='intraday')=>{
    const r=await call(actor,'claim',{mode});
    assert.equal(r.status,200);const {id}=await r.json();
    return {bridge:(path,payload)=>call(actor,'bridge',{mode,id,path,payload}),
            release:()=>call(actor,'release',{mode,id})};
  };
  return {portal,env,repo,call,claim,direct,data,store,dispatched,at:t=>now=time(t),advance:ms=>now+=ms,tick:()=>fallback(env,now)};
}

test('authenticated gateway, portal, coordinator, feed read and snapshot receipt',async t=>{
  const h=setup();
  assert.equal((await h.call('pc','status').then(r=>r.json())).ready,true);
  await h.call('pc','preference',{preference:'AUTO'});
  const pc=await h.claim('pc');
  const reader=t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.equal(String(url),'https://api.upstox.com/v3/historical-candle/intraday/NSE_INDEX%7CNifty%2050/minutes/5');
    assert.equal(opts.redirect,'manual');
    return Response.json({data:{candles:[]}});
  });
  const read=await pc.bridge('read',{path:'/v3/historical-candle/intraday/NSE_INDEX%7CNifty%2050/minutes/5'});
  assert.equal(read.status,200);
  assert.equal(reader.mock.callCount(),1);
  assert.deepEqual((await read.json()).data.candles,[]);
  assert.equal((await pc.bridge('result',snapshot())).status,204);
  const state=await pc.bridge('state',{mode:'intraday'});
  assert.deepEqual((await state.json()).events,[{type:'mock'}]);
  assert.equal((await h.direct('result',snapshot())).status,409);
  assert.equal((await h.direct('state',{mode:'intraday'})).status,200);
  assert.equal((await pc.bridge('result',{...snapshot(),kind:'research'})).status,400);
  assert.equal((await pc.bridge('result',snapshot('intraday',true))).status,400);
  assert.equal((await pc.bridge('result',{...snapshot(),session:'2026-12-18'})).status,400);
});

test('no double publish on network loss, backup dispatch, late PC reconnect and clean handback',async()=>{
  const h=setup('08:49');
  await h.call('pc','preference',{preference:'AUTO'});
  const first=await h.claim('pc');
  h.at('09:11');await h.tick();assert.equal(h.dispatched.length,0);
  h.at('09:12');await h.tick();await h.tick();
  assert.deepEqual(h.dispatched,[{ref:'professional-upgrade',inputs:{mode:'intraday',day}}]);
  const cloud=await h.claim('cloud');
  h.at('09:13');await h.tick();
  assert.equal((await first.bridge('result',snapshot())).status,409);
  assert.equal((await h.call('pc','claim',{mode:'intraday'})).status,409);
  assert.equal(h.dispatched.length,1);
  assert.equal((await cloud.bridge('result',snapshot())).status,204);
  assert.equal((await cloud.release()).status,200);
  const pc=await h.claim('pc');
  assert.equal((await cloud.bridge('result',snapshot())).status,409);
  assert.deepEqual((await (await pc.bridge('state',{mode:'intraday'})).json()).events,[{type:'mock'}]);
});

test('both reports need a stored, dated PDF receipt before suppressing retries',async()=>{
  const h=setup('15:34');
  await h.call('pc','preference',{preference:'AUTO'});
  for(const [mode,strategy,at] of [['close','intraday','15:34'],['delivery','delivery','16:10']]){
    h.at(at);
    const pc=await h.claim('pc',mode);
    assert.equal((await pc.bridge('result',snapshot(strategy,true))).status,204);
    const key='done:'+day+':'+mode;
    assert.equal(h.store.has(key),false);
    const response=await pc.bridge('state',{mode:strategy});
    assert.deepEqual((await response.json()).report_files,[report(strategy)]);
    assert.ok(h.data.has('owner-upstox/reports/'+report(strategy)));
    assert.equal(h.store.get(key),true);
    await pc.release();
    assert.equal((await h.call('pc','claim',{mode})).status,409);
  }
  h.at('16:22');await h.tick();
  assert.equal(h.dispatched.length,0);
});

test('backup retries missing close after Delivery, respects 17:00 and private repository identity',async()=>{
  const h=setup('16:12');
  h.store.set('done:'+day+':delivery',true);
  await h.tick();
  assert.equal(h.dispatched[0].inputs.mode,'close');
  h.at('16:19');h.repo.private=false;
  await assert.rejects(h.tick,/Backup dispatch failed/);
  h.at('17:00');await h.tick();
  assert.equal(h.dispatched.length,1);
});

test('pending cutover, wrong service and disabled coordinator stay inert',async()=>{
  const h=setup();
  h.portal.HYBRID_ONLY='no';
  assert.deepEqual(await (await h.call('cloud','probe')).json(),{connected:true,exclusive:false});
  assert.equal((await h.call('cloud','claim',{mode:'intraday'})).status,503);
  assert.equal((await h.direct('result',snapshot())).status,204);
  h.portal.HYBRID_ONLY='yes';
  h.env.DISPATCH=null;
  assert.equal((await h.call('cloud','claim',{mode:'intraday'})).status,503);
  h.env.HYBRID_ACTIVE='no';
  await h.tick();assert.equal(h.dispatched.length,0);
  assert.equal((await h.call('pc','claim',{mode:'intraday'})).status,409);
  assert.equal((await h.call('pc','status').then(r=>r.json())).ready,false);
});

const candle={path:'/v3/historical-candle/intraday/NSE_INDEX%7CNifty%2050/minutes/5'};
const busy=(retry='')=>new Response('sensitive upstream body',{status:429,
  headers:{'Retry-After':retry,'X-Private':'never forward','Content-Type':'text/html'}});
const fresh=()=>Response.json({status:'success',data:{candles:[]}});

test('a provider pause survives handoff without blocking receipts or extending on local checks',async t=>{
  const h=setup();
  await h.call('pc','preference',{preference:'AUTO'});
  const pc=await h.claim('pc');
  const reader=t.mock.method(globalThis,'fetch',async()=>busy('1200'));
  const blocked=await pc.bridge('read',candle);
  assert.equal(blocked.status,429);
  assert.equal(blocked.headers.get('Retry-After'),'1200');
  assert.equal(blocked.headers.get('X-Private'),null);
  assert.doesNotMatch(await blocked.text(),/sensitive/);
  const wait={...snapshot(),metrics:{reason:'Upstox rate limit HTTP 429'}};
  assert.equal((await pc.bridge('result',wait)).status,204);
  const stored=JSON.parse(new TextDecoder().decode(h.data.get('owner-upstox/intraday.json')));
  assert.equal(stored.status,'WAIT');
  assert.match(stored.metrics.reason,/09:40:00 IST/);
  assert.equal((await pc.bridge('state',{mode:'intraday'})).status,200);
  await pc.release();
  h.at('09:25');
  const cloud=await h.claim('cloud');
  const held=await cloud.bridge('read',candle);
  assert.equal(held.status,429);
  assert.equal(held.headers.get('Retry-After'),'900');
  assert.equal(reader.mock.callCount(),1);
  assert.equal((await pc.bridge('read',candle)).status,409);
  await cloud.release();
  h.at('09:40');
  reader.mock.mockImplementation(async()=>fresh());
  const resumed=await h.claim('cloud');
  assert.equal((await resumed.bridge('read',candle)).status,200);
  assert.equal(reader.mock.callCount(),2);
  reader.mock.mockImplementation(async()=>busy('invalid'));
  assert.equal((await resumed.bridge('read',candle)).headers.get('Retry-After'),'240');
});

test('concurrent throttles count once, preserve longest delay, late success cannot clear a newer pause',async t=>{
  const h=setup();
  const cloud=await h.claim('cloud');
  let resolve,start;
  const slow=new Promise(r=>{resolve=r});
  const started=new Promise(r=>{start=r});
  const reader=t.mock.method(globalThis,'fetch',async()=>{start();return slow});
  const pending=cloud.bridge('read',candle);
  await started;
  const hints=['100','360'];
  reader.mock.mockImplementation(async()=>busy(hints.shift()));
  const pair=await Promise.all([cloud.bridge('read',candle),cloud.bridge('read',candle)]);
  assert.deepEqual(pair.map(r=>r.status),[429,429]);
  resolve(fresh());
  assert.equal((await pending).status,200);
  assert.equal((await cloud.bridge('read',candle)).headers.get('Retry-After'),'360');
  assert.equal(reader.mock.callCount(),3);
  await cloud.release();
  h.at('09:30');
  const next=await h.claim('cloud');
  assert.equal((await next.bridge('read',candle)).headers.get('Retry-After'),'480');
});

test('HTTP date hints are normalized and optional reads do not stop candles',async t=>{
  const h=setup();
  const cloud=await h.claim('cloud');
  const until=new Date(Date.now()+750000).toUTCString();
  const reader=t.mock.method(globalThis,'fetch',async()=>busy(until));
  const quote=await cloud.bridge('read',{resource:'quotes',keys:['NSE_EQ|INE002A01018']});
  assert.equal(quote.status,429);
  const first=await cloud.bridge('read',candle);
  assert.equal(first.status,429);
  assert.ok(Math.abs(Number(first.headers.get('Retry-After'))-750)<=2);
  assert.equal(reader.mock.callCount(),2);
});

test('repeated upstream limits reach a full 30 minute pause, without extending it on a local WAIT',async t=>{
  const h=setup();
  const reader=t.mock.method(globalThis,'fetch',async()=>busy());
  for(const [at,seconds] of [['09:20',240],['09:25',480],['09:35',960],['09:55',1800],['10:15',600]]){
    h.at(at);
    const cloud=await h.claim('cloud');
    assert.equal((await cloud.bridge('read',candle)).headers.get('Retry-After'),String(seconds));
    await cloud.release();
  }
  assert.equal(reader.mock.callCount(),4);
  h.at('10:25');
  reader.mock.mockImplementation(async()=>fresh());
  assert.equal((await (await h.claim('cloud')).bridge('read',candle)).status,200);
  assert.equal(reader.mock.callCount(),5);
});

test('shared pause identifies the cause and records actual owner and dated WAIT counts',async t=>{
  const h=setup('09:25');
  const cloud=await h.claim('cloud');
  const reader=t.mock.method(globalThis,'fetch',async()=>busy('900'));
  const first=await cloud.bridge('read',candle);
  assert.equal(first.headers.get('X-Scan-Pause'),'provider');
  const held=await cloud.bridge('read',candle);
  assert.equal(held.headers.get('X-Scan-Pause'),'cooldown');
  assert.equal(reader.mock.callCount(),1);
  const wait={...snapshot(),time_ist:day+'T09:25:08+05:30',metrics:{reason:'Upstox candle pause HTTP 429'},
    events:[{type:'OWNER_AUDIT',days:{[day]:{'560':'WAIT','565':'WAIT','570':'ok'}}}]};
  assert.equal((await cloud.bridge('result',wait)).status,204);
  const read=()=>JSON.parse(new TextDecoder().decode(h.data.get('owner-upstox/intraday.json')));
  assert.match(read().metrics.reason,/09:40:00 IST.*Cloud.*2 WAIT.*0 unconfirmed/);
  assert.equal(read().status,'WAIT');
  assert.deepEqual(read().signals,[]);
  assert.deepEqual(read().events,wait.events);
  await cloud.release();
  h.at('09:45');
  const next=await h.claim('cloud');
  wait.metrics.reason='Upstox rate limit cooldown. Waiting for a later scan.';
  wait.time_ist=day+'T09:45:08+05:30';
  await next.bridge('result',wait);
  assert.match(read().metrics.reason,/Runner cooldown.*Cloud.*2 WAIT.*3 unconfirmed/);
  assert.doesNotMatch(read().metrics.reason,/HTTP 429/);
});

test('Yahoo reference requires two independent provider throttles and clears on recovery',async t=>{
  const h=setup(), read=()=>JSON.parse(new TextDecoder().decode(h.data.get('owner-upstox/intraday.json')));
  const reader=t.mock.method(globalThis,'fetch',async()=>busy());
  await h.call('pc','preference',{preference:'AUTO'});
  const pc=await h.claim('pc');
  const wait={...snapshot(),metrics:{reason:'Upstox candle pause HTTP 429'},
    research_fallback:{source:'client supplied',until:time('14:30')}};
  await pc.bridge('read',candle);
  await pc.bridge('read',candle);
  for(let i=0;i<2;i++){
    assert.equal((await pc.bridge('result',wait)).status,204);
    assert.equal(read().research_fallback,undefined);
  }
  await pc.release();
  h.at('09:25');
  const cloud=await h.claim('cloud');
  wait.time_ist=day+'T09:25:08+05:30';
  assert.equal((await cloud.bridge('read',candle)).status,429);
  assert.equal(reader.mock.callCount(),2);
  for(const reason of ['Upstox rate limit HTTP 429','Upstox rate limit cooldown. Waiting for a later scan.']){
    await cloud.bridge('result',{...wait,metrics:{reason}});
    assert.deepEqual(read().research_fallback,{source:'Yahoo Finance',cause:'upstox_429',until:time('09:33')});
    assert.equal(read().status,'WAIT');
    assert.deepEqual(read().signals,[]);
    assert.deepEqual(read().dashboard_history,[]);
    const state=await (await cloud.bridge('state',{mode:'intraday'})).json();
    assert.equal(state.research_fallback,undefined);
  }
  for(const fields of [{metrics:{reason:'Shared request budget'}},{metrics:{reason:'No candles'}},
    {status:'DO NOT BUY'},{replay:true},{signals:[{side:'BUY'}]}]){
    await cloud.bridge('result',{...wait,...fields});
    assert.equal(read().research_fallback,undefined);
  }
  h.store.set('upstox:budget:until',time('09:26'));
  await cloud.bridge('result',wait);
  assert.equal(read().research_fallback,undefined);
  await cloud.release();
  h.at('09:35');
  reader.mock.mockImplementation(async()=>fresh());
  const recovered=await h.claim('pc');
  assert.equal((await recovered.bridge('read',candle)).status,200);
  await recovered.bridge('result',{...wait,time_ist:day+'T09:35:08+05:30'});
  assert.equal(read().research_fallback,undefined);
  assert.equal(reader.mock.callCount(),3);
});

test('a rolling request budget survives handoff, rejects a parallel excess and leaves state open',async t=>{
  const h=setup();
  await h.call('pc','preference',{preference:'AUTO'});
  const pc=await h.claim('pc');
  const reader=t.mock.method(globalThis,'fetch',async()=>fresh());
  for(let i=0;i<38;i++)assert.equal((await pc.bridge('read',candle)).status,200);
  await pc.release();
  const cloud=await h.claim('cloud');
  const group=await Promise.all([1,2,3].map(()=>cloud.bridge('read',candle)));
  assert.deepEqual(group.map(r=>r.status).sort(),[200,200,429]);
  const excess=group.find(r=>r.status===429);
  assert.equal(excess.headers.get('X-Scan-Pause'),'budget');
  assert.equal(reader.mock.callCount(),40);
  assert.equal((await cloud.bridge('state',{mode:'intraday'})).status,200);
  assert.equal((await cloud.bridge('result',snapshot())).status,204);
  assert.equal(h.store.has('upstox:candles:pause'),false);
  h.advance(2000);
  assert.equal((await cloud.bridge('read',candle)).status,200);
});

test('minimum rolling windows include optional reads and do not reset at clock boundaries',async t=>{
  const h=setup();
  const reader=t.mock.method(globalThis,'fetch',async()=>fresh());
  for(const [limit,span] of [[450,60],[1950,1800]]){
    const cloud=await h.claim('cloud');
    const now=time('09:20')/1000;
    const counts=Array.from({length:Math.ceil(limit/30)},(_,i)=>[now-span+1+i,30]);
    h.store.set('upstox:reads',counts);
    const held=await cloud.bridge('read',{resource:'quotes',keys:['NSE_EQ|INE002A01018']});
    assert.equal(held.status,429);
    assert.equal(held.headers.get('X-Scan-Pause'),'budget');
    assert.equal((await cloud.bridge('read',candle)).status,429);
    assert.equal(reader.mock.callCount(),0);
    await cloud.release();
  }
  h.advance(11000);
  assert.equal((await (await h.claim('cloud')).bridge('read',candle)).status,200);
});

test('Delivery is not dispatched into a known candle pause and remains due after expiry',async()=>{
  const h=setup('16:12');
  h.store.set('done:'+day+':close',true);
  h.store.set('upstox:candles:pause',{until:time('16:18'),failures:2});
  await h.tick();
  assert.equal(h.dispatched.length,0);
  assert.equal(h.store.has('done:'+day+':delivery'),false);
  h.at('16:22');
  await h.tick();
  assert.equal(h.dispatched[0].inputs.mode,'delivery');
});

test('a boundary arriving just before expiry waits once and revalidates without an early read',async t=>{
  const h=setup();
  const cloud=await h.claim('cloud');
  const reader=t.mock.method(globalThis,'fetch',async()=>fresh());
  const key='upstox:candles:pause';
  h.store.set(key,{until:time('09:20')+750,failures:4});
  const timer=t.mock.method(globalThis,'setTimeout',(done,ms)=>{
    assert.equal(reader.mock.callCount(),0);
    assert.ok(ms>=750&&ms<=1000);
    h.advance(ms);done();
  });
  assert.equal((await cloud.bridge('read',candle)).status,200);
  assert.equal(timer.mock.callCount(),1);
  assert.equal(reader.mock.callCount(),1);
  h.store.set(key,{until:time('09:20')+1700,failures:4});
  timer.mock.mockImplementation((done,ms)=>{h.store.delete('control');h.advance(ms);done()});
  assert.equal((await cloud.bridge('read',candle)).status,409);
  assert.equal(reader.mock.callCount(),1);
});

test('an all-WAIT close remains unverified and does not delay Delivery or suppress later checks',async()=>{
  const h=setup('16:02');
  const close=await h.claim('cloud','close');
  const wait={...snapshot(),time_ist:day+'T16:02:00+05:30',
    metrics:{reason:'No completed Intraday scan is available for a closing report.'}};
  assert.equal((await close.bridge('result',wait)).status,204);
  await close.release();
  h.at('16:07');await h.tick();
  assert.equal(h.dispatched.length,0);
  assert.equal(h.store.has('done:'+day+':close'),false);
  assert.equal(h.data.has('owner-upstox/reports/'+report('intraday')),false);
  h.at('16:12');await h.tick();
  assert.equal(h.dispatched[0].inputs.mode,'delivery');
  h.store.set('done:'+day+':delivery',true);
  h.at('16:17');await h.tick();
  assert.equal(h.dispatched[1].inputs.mode,'close');
});

test('the 14:30 receipt is counted, including on a full day of WAITs',async()=>{
  const h=setup('14:30');
  const cloud=await h.claim('cloud');
  const slots=Object.fromEntries(Array.from({length:63},(_,i)=>[560+5*i,'WAIT']));
  const wait={...snapshot(),time_ist:day+'T14:30:08+05:30',metrics:{reason:'Upstox rate limit cooldown.'},
    events:[{type:'OWNER_AUDIT',days:{[day]:slots}}]};
  assert.equal((await cloud.bridge('result',wait)).status,204);
  const result=JSON.parse(new TextDecoder().decode(h.data.get('owner-upstox/intraday.json')));
  assert.match(result.metrics.reason,/63 WAIT.*0 unconfirmed/);
});
