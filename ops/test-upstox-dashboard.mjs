import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const src=readFileSync(new URL('../dashboard.html',import.meta.url),'utf8');
function section(start,stop) {
 const a=src.indexOf(start),b=src.indexOf(stop,a);
 assert(a>=0&&b>a,start);
 return src.slice(a,b);
}
const logic=new Function('model','location','session','failed','mode','Date',
 section('const list=x=>','const plain=')+section('const norm=x=>','function decisionBadge')+
 section('const dateKey=value','const cal =')+section('function ownerView(){','function ownerHealth(){')+
 section('const scans=','const ranked=')+
 section('const verifiedGrowwSlugs','function buyNameExpires')+
 'return {scan:scans(model[mode]),slot:ownerSlot(session()),link:growwDestination("CHOICEIN")};');
const day='2026-12-16',time=h=>day+'T'+h+':00+05:30';
const daily={mode:'delivery',status:'BUY',data_source:'Upstox V3 OHLCV',session:day,
 time_ist:time('16:30'),candle_end:time('15:30'),signals:[{sym:'TEST',side:'BUY'}]};
const sample={start:'2026-08-01',end:'2026-11-17',groups:{LONG:{checked:80}}};
const intra={...daily,mode:'intraday',metrics:{phase:'EARLY',received:60},time_ist:time('09:21'),candle_end:time('09:20')};
function run(snapshot,{at='17:00',today=day,owner=true,failed=false,slots={}}={}){
 const now=Date.parse(today+'T'+at+':00+05:30');
 class Clock extends Date {static now(){return now}}
 const model={market_data_source:owner?'Upstox':'shared',calendar_years:['2026'],[snapshot.mode]:{snapshot},
             events:[{type:'OWNER_AUDIT',days:{[day]:slots}}]};
 const location=owner?{pathname:'/owner',search:'?data=upstox-scan'}:{pathname:'/',search:''};
 const m=Number(at.slice(0,2))*60+Number(at.slice(-2));
 return logic(model,location,()=>({day:today,m,entries:m>=560&&m<=870,open:m>=555&&m<930}),failed,snapshot.mode,Clock);
}
test('owner Delivery signals survive both historical sample formats',()=>{
 for(const extra of [{replay:sample},{replay:{error:'Incomplete historical inputs'}},{historical_sample:sample}]){
  assert.equal(run({...daily,...extra}).scan.decision,'BUY');
 }
 assert.match(src,/available=!row\.directoryOnly&&c\.live&&!historicalScan\(c\.snap\)/);
});
test('actual and malformed replays remain unavailable',()=>{
 for(const replay of [true,'true',{},[sample],{...sample,simulated:true}]){
  assert.equal(run({...daily,replay}).scan.decision,'WAIT');
 }
});
test('stale, future, incomplete or unverified daily data cannot be current',()=>{
 for(const extra of [{session:'2026-12-15'},{time_ist:time('15:00')},{time_ist:time('18:00')},
     {candle_end:time('15:25')},{signals:[]},{status:'WAIT'},{data_source:'unknown'}]){
  assert.equal(run({...daily,replay:sample,...extra}).scan.live,false);
 }
 assert.equal(run(daily,{failed:true}).scan.live,false);
});
test('owner compatibility never changes the shared replay gate',()=>{
 assert.equal(run({...daily,replay:sample},{owner:false}).scan.live,false);
 assert.equal(run({...daily,replay:false},{owner:false}).scan.live,true);
});
test('fresh opening appears and expires on the next candle',()=>{
 assert.equal(run(intra,{at:'09:22'}).scan.live,true);
 assert.equal(run(intra,{at:'09:25'}).scan.live,false);
 assert.equal(run({...intra,replay:true},{at:'09:22'}).scan.live,false);
 assert.equal(run({...intra,metrics:{phase:'EARLY',received:0}},{at:'09:22'}).scan.live,false);
});
test('regular intraday cannot show a stale BUY while the next scan is loading',()=>{
 const r={...intra,candle_end:time('10:00'),time_ist:time('10:01'),metrics:{phase:'OPENING_RANGE',received:270}};
 assert.equal(run(r,{at:'10:03'}).scan.live,true);
 assert.equal(run(r,{at:'10:05'}).scan.live,false);
 assert.equal(run(r,{at:'10:00'}).scan.live,false);
});
test('receipt status is distinct from fresh price data',()=>{
 assert.equal(run(intra,{at:'09:22'}).slot.due,null);
 for(const status of [undefined,'WAIT','late','publish error','ok']){
  assert.equal(run(intra,{at:'09:23',slots:{560:status}}).slot.missing,status!=='ok');
 }
 assert.equal(run(intra,{at:'14:33'}).slot.due,870);
 assert.equal(run(intra,{at:'14:35'}).slot.due,null);
});
test('CHOICEIN owner destination is the stock page',()=>{
 assert.equal(run(daily).link.url,'https://groww.in/stocks/choice-international-ltd');
});

test('owner keeps the previous Delivery close for history only until the next close',()=>{
 for(const status of ['BUY','WATCH','DO NOT BUY']){
  const snapshot={...daily,status,metrics:{reason:'Old scan commentary'}};
  for(const at of ['00:00','07:59','08:00','15:29']){
   const {scan}=run(snapshot,{today:'2026-12-17',at});
   assert.equal(scan.ready,true);
   assert.equal(scan.live,false);
   assert.equal(scan.decision,'WAIT');
   assert.match(scan.reason,/2026-12-16/);
   assert.equal(scan.snap,snapshot);
  }
  const {scan}=run(snapshot,{today:'2026-12-17',at:'15:30'});
  assert.equal(scan.ready,false);
  assert.equal(scan.live,false);
  assert.equal(scan.decision,'WAIT');
  assert.match(scan.reason,/2026-12-17/);
  assert.doesNotMatch(scan.reason,/Old scan commentary/);
 }
});
test('Delivery keeps current decisions and the shared latest-close behavior',()=>{
 assert.equal(run({...daily,status:'WATCH'}).scan.decision,'WATCH');
 assert.equal(run(daily,{at:'23:59'}).scan.live,true);
 assert.equal(run(daily,{today:'2026-12-17',at:'09:30',owner:false}).scan.live,true);
 assert.equal(run(daily,{today:'2026-12-17',at:'09:30',failed:true}).scan.ready,false);
});
