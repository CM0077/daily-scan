import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Coordinator, session, due} from './coordinator.mjs';
function setup(time='09:12:00',active='yes'){
 let now=Date.parse('2026-12-21T'+time+'+05:30'),calls=[],map=new Map();
 const env={PC_KEY:'p'.repeat(43),CLOUD_KEY:'c'.repeat(43),HYBRID_ACTIVE:active,BRIDGE_ORIGIN:'https://fixture.pages.dev',VERIFIED_HOLIDAYS:'{"2026-12-25":"holiday"}',DISPATCH:{fetch:async()=>new Response(null,{status:204})},BACKEND:{fetch:async req=>{if(req.url.endsWith('/_hybrid/ready'))return Response.json({bridge:true,exclusive:true});calls.push(new URL(req.url).pathname);return new Response(null,{status:204})}}};
 const c=new Coordinator({storage:{get:async k=>structuredClone(map.get(k)),put:async(k,v)=>map.set(k,structuredClone(v))}},env,()=>now);
 const call=async(actor,op,more={},opt={})=>{const resp=await c.fetch(new Request('https://fixture.test/coordinate',{method:'POST',headers:{Authorization:'Bearer '+(opt.key||env[actor.toUpperCase()+'_KEY'])},body:JSON.stringify({actor,op,mode:'intraday',...more})}));return {status:resp.status,data:resp.status===204?null:await resp.json()}};
 return {call,calls,advance:ms=>now+=ms};
}
test('default cloud, PC priority and one atomic winner',async()=>{
 const {call}=setup();
 assert.equal((await call('pc','claim')).status,409);
 assert.equal((await call('cloud','preference',{preference:'AUTO'})).status,403);
 await call('pc','preference',{preference:'AUTO'});
 const pair=await Promise.all([call('pc','claim'),call('cloud','claim')]);
 assert.deepEqual(pair.map(x=>x.status).sort(),[200,409]);
});
test('offline lease expiry, fencing and mode change',async()=>{
 const {call,advance,calls}=setup();
 await call('pc','preference',{preference:'AUTO'});
 const pc=(await call('pc','claim')).data;
 advance(60_000);
 assert.equal((await call('pc','renew',{id:pc.id})).status,200);
 advance(91_000);
 const cloud=(await call('cloud','claim')).data;
 assert.notEqual(cloud.id,pc.id);
 assert.equal((await call('pc','bridge',{id:pc.id,path:'result',payload:{mode:'intraday',session:'2026-12-21'}})).status,409);
 assert.equal((await call('cloud','bridge',{id:cloud.id,path:'result',payload:{mode:'intraday',session:'2026-12-21'}})).status,204);
 assert.equal(calls.length,1);
 await call('pc','preference',{preference:'PC'});
 assert.equal((await call('pc','claim')).status,409);
 assert.equal((await call('cloud','release',{id:cloud.id})).status,200);
 assert.equal((await call('cloud','claim')).status,409);
 assert.equal((await call('pc','claim')).status,200);
});
test('opening reserve, cutoff, holidays and foreign paths',async()=>{
 const {call}=setup('08:49:00');
 await call('pc','preference',{preference:'AUTO'});
 assert.equal((await call('cloud','claim')).status,409);
 const pc=(await call('pc','claim')).data;
 assert.equal((await call('pc','bridge',{id:pc.id,path:'orders',payload:{}})).status,400);
 assert.equal((await call('pc','bridge',{id:pc.id,path:'result',payload:{mode:'delivery',session:'2026-12-21'}})).status,400);
 assert.equal((await call('pc','status',{}, {key:'invalid'})).status,403);
 for(const mode of ['intraday','close','delivery']){
 assert.equal(due(mode,session(Date.parse('2026-12-21T17:00:00+05:30'),{})),false);
 assert.equal(due(mode,session(Date.parse('2026-12-25T09:20:00+05:30'),{'2026-12-25':'holiday'})),false);
 }
});
test('fallback only after absence, throttled, PC-only excludes cloud',async()=>{
 const {call,advance}=setup();
 await call('pc','preference',{preference:'AUTO'});
 const pc=(await call('pc','claim')).data;
 assert.equal((await call('cloud','fallback')).data.dispatch,false);
 advance(91000);
 assert.equal((await call('cloud','fallback')).data.dispatch,true);
 assert.equal((await call('cloud','fallback')).data.dispatch,false);
 advance(301000);
 await call('pc','preference',{preference:'PC'});
 assert.equal((await call('cloud','fallback')).data.dispatch,false);
});

test('dormant coordinator cannot claim, dispatch or bridge',async()=>{
 const {call}=setup('09:20:00','no');
 assert.equal((await call('pc','status')).data.enabled,false);
 await call('pc','preference',{preference:'AUTO'});
 assert.equal((await call('pc','claim')).status,409);
 assert.equal((await call('cloud','fallback')).status,409);
 assert.equal((await call('pc','bridge',{path:'read',payload:{}})).status,409);
});
