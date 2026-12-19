import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {dsReadChart,dsChartBars,deliveryArchiveKey} from './probe.mjs';
const session='2026-12-17',symbol='MEDANTA',now=Date.parse('2026-12-20T00:40:00+05:30');
const t=Date.parse(session+'T09:15:00+05:30');
const bars=Array.from({length:75},(_,i)=>[new Date(t+i*300000).toISOString(),101,105,99,102+i/100,100]);
const source=[...bars].reverse().concat([bars[0],[new Date(t-300000).toISOString(),102,105,99,100,1],[session+'T15:30:00+05:30',102,105,99,100,1],['2026-12-18T09:15:00+05:30',102,105,99,100,1]]);
let reads=0;
const env={UPSTOX_ANALYTICS_TOKEN:'demo-value-'.repeat(3),PRIVATE:{get:async key=>key===deliveryArchiveKey?{source:'Upstox V3',hypothetical:true,session:'2026-12-18',rows:[{symbol,series:'EQ'}]}:{session,lookup:[{symbol}],data_source:'Upstox V3 OHLCV'}}};
const get=async (params={},ok=true,stamp=now,auth=true)=>{
 const url=new URL('https://example.test/owner?'+new URLSearchParams({data:'delivery-chart',session,symbol,scope:'delivery',range:'day',...params}));
 return dsReadChart(new Request(url,{headers:auth?{'X-Daily-Chart':'lookup'}:{}}),env,url,async (address,init)=>{
   reads++;assert.equal(init.method,'GET');assert.equal(init.redirect,'manual');
   assert.equal(address,'https://api.upstox.com/v3/historical-candle/NSE_EQ%7CINE474Q01031/minutes/5/2026-12-17/2026-12-17');
   return Response.json({status:'success',data:{candles:source}});
 },async()=>ok,stamp)
};
assert.equal((await get({},true,now,false)).status,403);
assert.equal((await get({symbol:'UNKNOWN'})).status,404);
assert.equal((await get({session:'2026-12-18'})).status,404);
assert.equal((await get({range:'orders'})).status,404);
assert.equal((await get({symbol:'TCS'})).status,404);
assert.equal((await get({},false)).status,429);
assert.equal((await get({},true,t+3600000)).status,400);
assert.equal(reads,0);
const r=await get();assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);
const obj=await r.json();assert.equal(obj.bars.length,75);
assert.equal(obj.bars[0].time,session+'T09:20:00+05:30');assert.equal(obj.bars.at(-1).time,session+'T15:30:00+05:30');
assert.equal(dsChartBars([...source,[bars[0][0],101,105,99,104,99]],session,session,true,now).length,74);
assert.equal(dsChartBars(bars,session,session,true,t+300000).length,1);
const html=readFileSync('rendered.html','utf8');
assert(html.includes('function dsQuoteChart('));assert(html.includes("['1D',1]"));
let called=0;
const ctx={URLSearchParams,AbortSignal,list:v=>Array.isArray(v)?v:[],dateKey:v=>String(v).slice(0,10),timestamp:Date.parse,
 fetch:async path=>{called++;assert(path.startsWith('/owner?data=delivery-chart'));return Response.json(obj)}};
const lib=runInNewContext(readFileSync('charts.js','utf8')+'\n;({dsJoinedHistory,dsStart,dsLocalBars,dsQuoteChart,dsYearOK})',ctx);
assert.equal(lib.dsStart('2024-02-29',12),'2023-02-28');
const archive={dates:['2025-12-15','2025-12-17','2026-11-17',session,'2026-12-18'],rows:[{symbol,series:'EQ',closes:[11000,11200,11500,12000,99800]}]};
let hist=lib.dsJoinedHistory(archive,symbol,session,[{time:session,price:120}]);
assert.equal(hist.at(-1).time,session);assert.equal(hist[0].time,'2025-12-17');assert.equal(hist.at(-1).price,120);assert(lib.dsYearOK(hist,session));
assert.equal(lib.dsJoinedHistory(archive,symbol,session,[{time:session,price:100}]).length,0);
const local=lib.dsLocalBars({},symbol,{charts:{[symbol]:[{time:session+'T09:15:00+05:30',price:200},{time:'2026-12-18T09:15:00+05:30',price:220}]}},session);
assert.equal(local.oneDay.length,1);assert.equal(local.oneDay[0].time,new Date(t+300000).toISOString());
const a=await Promise.all([lib.dsQuoteChart(symbol,session,'day'),lib.dsQuoteChart(symbol,session,'day')]);
assert.equal(called,1);assert.equal(a[0].length,75);
console.log('PASS selected EQ and date limits, IST candle ends, duplicates, gaps, future prices excluded, archive validation and request coalescing');
