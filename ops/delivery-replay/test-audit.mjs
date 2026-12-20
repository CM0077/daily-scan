import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {ownerModeModel} from './probe.mjs';
const html=readFileSync('rendered.html','utf8');
function part(a,b){
 const i=html.indexOf(a),j=html.indexOf(b,i+1);
 assert(i>=0&&j>i,a);
 return html.slice(i,j);
}
const fri='2026-12-18',mon='2026-12-21',thu='2026-12-17';
const at=(d,t)=>d+'T'+t+'+05:30';
const feed={data_source:'Upstox V3 OHLCV',signals:[{sym:'TEST',side:'BUY'}],status:'BUY'};
const row={session:thu,sym:'TEST',time:'10:00:03',entry:25,result:'Stop hit',p330:{price:23}};
const logged={symbol:'TEST',session:thu,time_ist:at(thu,'10:00:03.019'),entry:25,side:'BUY'};
const state=ownerModeModel({...feed,mode:'intraday',outcome_sessions:{[thu]:[row]},dashboard_history:[logged]},mon,'intraday');
const days={[mon]:{},[fri]:{}};
const model={market_data_source:'Upstox',calendar_years:['2026'],holidays:{},events:[{type:'OWNER_AUDIT',days}]};
let now,failed=false;
class FakeDate extends Date{
 constructor(...args){super(...(args.length?args:[now]))}
 static now(){return now}
}
const setTime=(date,time)=>{now=Date.parse(at(date,time))};
const lib=part('const list=x=>','const plain=')+part('function dsClosed(v)','const sections=')+
 part('const dateKey=value','function clock()')+part('function ownerView(){','function drawOwnerReliability(')+
 part('const scans=','const ranked=')+part('function ownerExitIndex','function ownerSignalName');
const ctx={Date:FakeDate,model,location:new URL('https://example.test/owner?data=upstox-scan'),URLSearchParams,norm:x=>x,failed};
const u=runInNewContext(lib+';({scans,session,ownerExitIndex,ownerReadiness})',ctx);
const daily=d=>({...feed,mode:'delivery',session:d,time_ist:at(d,'16:12:00'),candle_end:at(d,'15:30:00')});
const scan=s=>u.scans({snapshot:s},s.mode);
setTime(fri,'16:15:00');
assert.equal(scan(daily(fri)).decision,'BUY');
for(const [d,t] of [['2026-12-19','11:30:00'],['2026-12-20','16:20:00'],[mon,'09:25:30']]){
 setTime(d,t);
 const c=scan(daily(fri));
 assert.equal(c.ready,true);assert.equal(c.live,false,'A prior Delivery session is not live');assert.equal(c.decision,'WAIT');
}
setTime(mon,'16:30:00');
assert.equal(scan(daily(fri)).ready,false);
assert.equal(scan(daily(mon)).live,true);
for(const change of [{replay:true},{hypothetical:true},{signals:[]},{data_source:'other'},{time_ist:at(mon,'16:55:00')}]){
 assert.equal(scan({...daily(mon),...change}).live,false);
}
const intra=(date,clock)=>({...feed,mode:'intraday',session:date,time_ist:at(date,clock+':11'),candle_end:at(date,clock+':00'),metrics:{received:10,phase:clock<'09:35'?'EARLY':'OPENING_RANGE'}});
const first=intra(mon,'09:20');
setTime(mon,'09:20:30');
assert.equal(scan(first).live,true);
for(const mark of ['WAIT','late']){
 days[mon]['560']=mark;assert.equal(scan(first).live,false);
}
delete days[mon]['560'];
setTime(mon,'09:23:00');assert.equal(scan(first).live,false);
days[mon]['560']='ok'; assert.equal(scan(first).live,true);
ctx.failed=true;assert.equal(scan(first).live,false);ctx.failed=false;
setTime(mon,'09:25:00');assert.equal(scan(first).live,false);
setTime(mon,'14:30:30');assert.equal(scan(intra(mon,'14:30')).live,true);
setTime(mon,'14:31:00');assert.equal(scan(intra(mon,'14:30')).live,false);
setTime(fri,'09:30:30');assert.equal(scan(intra(fri,'09:30')).live,false);
setTime(mon,'17:00:00');
assert.equal(u.ownerExitIndex(state,'intraday',mon).bySymbol.get('TEST')?.exitDay,thu);
const exits=u.ownerExitIndex(state,'intraday',mon).byBuy;
const history=runInNewContext('({dsHistoryView,dsConfirmedExit})',ctx);
assert.equal(history.dsHistoryView(state,false,thu,'STOP','TEST',exits).length,1);
assert.equal(history.dsHistoryView(state,false,mon,'STOP','TEST',exits).length,0);
assert.equal(history.dsConfirmedExit(logged,false,exits)?.exitDay,thu);
assert.equal(history.dsConfirmedExit({...logged,entry:30},false,exits),null);
for(const entry of [{entry:24},{time_ist:at(thu,'10:00:04')},{symbol:'OTHER'},{side:'SELL'}]){
 assert.equal(u.ownerExitIndex({...state,history:[{...logged,...entry}]},'intraday',mon).byBuy.size,0);
}
assert.equal(u.ownerExitIndex({...state,history:[logged,{...logged,time_ist:at(mon,'11:00:00'),session:mon}]},'intraday',mon).bySymbol.size,0);
assert.equal(ownerModeModel({...daily(mon),status:'WATCH'},mon,'delivery').events[0].type,'WATCH');
assert.equal(ownerModeModel({...daily(mon),status:'WATCH'},mon,'delivery').events[0].summaryOnly,true);
assert.equal(u.ownerExitIndex({...state,checkpoints:{},outcomes:[row],outcome_date:thu},'intraday',mon).byBuy.size,0);
const helper=runInNewContext(';({dsReceiptWarning,dsHistorySlice,dsLoggedPoint})',ctx);
assert.equal(helper.dsLoggedPoint(state,logged).p330.price,23);
assert.equal(helper.dsLoggedPoint(state,{...logged,entry:90}),null);
delete days[mon]['560'];
assert.match(helper.dsReceiptWarning(u.session()),/2026-12-21.*0\/63.*Intraday and Delivery/);
setTime(mon,'16:59:59');assert(!helper.dsReceiptWarning(u.session()).includes(mon));
setTime(mon,'17:00:00');
model.report_files=['upstox_intraday_'+mon+'.pdf'];model.delivery={report_files:['upstox_delivery_'+mon+'.pdf']};
assert.match(helper.dsReceiptWarning(u.session()),/0\/63/);
for(let i=560;i<=870;i+=5)days[mon][i]='ok';
assert.equal(helper.dsReceiptWarning(u.session()),'');
const records=Array.from({length:1000},(_,i)=>i);
assert.deepEqual(Array.from({length:20},(_,i)=>helper.dsHistorySlice(records,i).rows).flat(),records);
assert.equal(helper.dsHistorySlice([1],9).page,0);
assert.equal(helper.dsHistorySlice([],0).rows.length,0);
assert(html.includes("id=\"historyPager\"")&&html.includes('dsSessionExpired'));
let calls=0,code=502;
const fetch=async path=>{
 calls++;
 if(code!==200)return new Response(null,{status:code});
 if(path.includes('replay='))return Response.json({session:fri,hypothetical:true,source:'Upstox V3',engine:'0f5b8eec',dates:[fri],rows:Array(500).fill({})});
 const q=Object.fromEntries(new URL(path,'https://example.test').searchParams);
 return Response.json({...q,bars:['09:20:00','09:25:00'].map(time=>({time:at(q.session,time),price:50}))});
};
const charts=runInNewContext(readFileSync('charts.js','utf8')+';({dsQuoteChart,dsReadSaved,dsRetryCharts})',{fetch,URLSearchParams,AbortSignal,Date:FakeDate,dateKey:s=>s.slice(0,10)});
const chart=s=>charts.dsQuoteChart(s,mon,'day');
assert.equal((await chart('A')).length,0);
await chart('A');assert.equal(calls,1);
code=200;assert.equal((await chart('B')).length,2);
charts.dsRetryCharts();assert.equal((await chart('A')).length,2);
await chart('B');assert.equal(calls,3);
code=429;await chart('C');charts.dsRetryCharts();await chart('D');assert.equal(calls,4);
now+=61000;code=200;charts.dsRetryCharts();assert.equal((await chart('C')).length,2);
code=502;await assert.rejects(charts.dsReadSaved());
code=200;assert.equal((await charts.dsReadSaved()).rows.length,500);
console.log('PASS previous sessions, entry windows, stale receipts, exact exits, history paging, missing reports, chart recovery and request limits');
