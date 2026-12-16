import test from 'node:test';
import assert from 'node:assert/strict';
import {plan,normalize,resolveNseFuture,researchInput} from './upstox-research-input.mjs';
const key='NSE_EQ|INE002A01018', futureKey='NSE_FO|50001', now=Date.parse('2026-12-16T11:30:00+05:30'), site='https://reader.example';
const ratio=[{name:'P/E',company_value:'20.15',sector_value:'12.46'}];
const quote={instrument_token:key,timestamp:new Date(now).toISOString(),last_trade_time:String(now),last_price:100,
 depth:{buy:[{quantity:150,price:99}],sell:[{quantity:50,price:101}]}};
const option={underlying_key:key,expiry:'2026-12-29',strike_price:100,call_options:{market_data:{oi:100}},put_options:{market_data:{oi:80}}};
test('fixed provider hosts, and no client-supplied URL or mismatched contract',()=>{
 assert.equal(new URL(plan('ratios',key,null,now).url).pathname,'/v2/fundamentals/INE002A01018/key-ratios');
 assert.equal(new URL(plan('options','NSE_INDEX|Nifty 50',null,now).url).searchParams.get('expiry_date'),'current_week');
 assert.equal(plan('basis',key,{key:futureKey,underlying:'NSE_INDEX|Nifty 50',expiresAt:now+50},now),null);
 assert.equal(plan('depth','https://example.com/',null,now),null);
});
test('quotes must be fresh, matched and non-crossed',()=>{
 assert.equal(normalize('depth',key,{q:quote},now).depth_imbalance_pct,50);
 assert.equal(normalize('depth',key,{q:{...quote,last_trade_time:String(now-91000)}},now),null);
 assert.equal(normalize('depth',key,{q:{...quote,depth:{buy:[{quantity:150,price:102}],sell:quote.depth.sell}}},now),null);
 const contract={key:futureKey,underlying:key,expiresAt:now+600000};
 const f={...quote,instrument_token:futureKey,last_price:101};
 assert.equal(normalize('basis',key,{q:quote,f},now,contract).basis_pct,1);
 assert.equal(normalize('basis',key,{q:quote,f:{...f,last_trade_time:String(now-31000)}},now,contract),null);
});
test('only matching fundamental reporting periods and unique strikes',()=>{
 const item=(category,period,value)=>({category,history:[{period,value}]});
 const statement={type:'consolidated',time_period:'quarterly',units_in:'crore',income_statement:[item('revenue','Sep 2026',100),item('net_profit','Sep 2026',10)]};
 assert.equal(normalize('margin',key,statement,now).margin_pct,10);
 assert.equal(normalize('margin',key,{...statement,income_statement:[item('revenue','Sep 2026',100),item('net_profit','Jun 2026',10)]},now),null);
 assert.equal(normalize('ratios',key,[...ratio,...ratio],now),null);
 assert.equal(normalize('options',key,[option],now).put_call_oi,.8);
 assert.equal(normalize('options',key,[option,option],now),null);
});
test('selects nearest verified future and refuses ambiguous contracts',()=>{
 const x={segment:'NSE_FO',exchange:'NSE',instrument_type:'FUT',underlying_key:key,instrument_key:futureKey,expiry:Date.parse('2026-12-29T00:00:00+05:30')};
 assert.equal(resolveNseFuture([{...x,instrument_type:'CE'},x],key,now).key,futureKey);
 assert.equal(resolveNseFuture([x,{...x,instrument_key:'NSE_FO|50002'}],key,now),null);
});
test('gateway rejects unauthenticated, off-origin, duplicate and over-budget requests before fetching',async()=>{
 const u=new URL('/owner?data=upstox-research-input&kind=ratios&key='+encodeURIComponent(key),site);
 const req=(url=u,method='POST',origin=site)=>new Request(url,{method,headers:{Origin:origin}});
 let calls=0,cooldown=0,reserved=true,limited=false;
 const cache=new Map(),mock={owner:true,now:()=>now,resolveContract:async()=>null,cacheGet:async id=>cache.get(id),cachePut:async(id,v)=>cache.set(id,v),reserve:async()=>reserved,cooldown:async()=>{cooldown++},
 fetch:async(url,opts)=>{calls++; assert.equal(new URL(url).hostname,'api.upstox.com'); assert.equal(opts.redirect,'manual'); return limited?new Response('',{status:429}):Response.json({status:'success',data:ratio,private_raw:'never return'});}};
 const env={UPSTOX_ANALYTICS_TOKEN:'fixture'};
 assert.equal((await researchInput(req(u,'GET'),u,env,mock)).status,405);
 assert.equal((await researchInput(req(u,'POST','https://wrong.example'),u,env,mock)).status,403);
 assert.equal((await researchInput(req(),u,env,{...mock,owner:false})).status,404);
 const duplicate=new URL(u+'&key='+encodeURIComponent(key));
 assert.equal((await researchInput(req(duplicate),duplicate,env,mock)).status,400);
 reserved=false;assert.equal((await researchInput(req(),u,env,mock)).status,429);assert.equal(calls,0);
 reserved=true;limited=true;assert.equal((await researchInput(req(),u,env,mock)).status,429);assert.equal(cooldown,1);
 limited=false; const good=await researchInput(req(),u,env,mock);assert.equal(good.status,200);assert.equal(good.headers.get('cache-control'),'private, no-store');assert.equal('private_raw' in await good.json(),false);
 assert.equal((await researchInput(req(),u,env,mock)).status,200);assert.equal(calls,2);
});
