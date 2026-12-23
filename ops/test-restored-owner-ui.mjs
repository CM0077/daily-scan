import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const src=readFileSync(new URL('../dashboard.html',import.meta.url),'utf8');
function section(start,stop){
 const a=src.indexOf(start),b=src.indexOf(stop,a);
 assert(a>=0&&b>a,start);
 return src.slice(a,b);
}
const counts=new Function(section('function ownerCounts(slots){','function drawOwnerReliability(v){')+
 'return {ownerCounts,ownerReadiness};');
const list=x=>Array.isArray(x)?x:[];
const obj=x=>x&&typeof x==='object'&&!Array.isArray(x)?x:{};
const getReadiness=new Function('model','ownerSlot','list','obj',
 section('function ownerCounts(slots){','function drawOwnerReliability(v){')+'return {ownerCounts,ownerReadiness};');
const day='2026-12-22',previous='2026-12-21';
const all=Object.fromEntries(Array.from({length:63},(_,i)=>[560+5*i,'ok']));
test('reliability checks exactly 63 expected slots, not arbitrary receipts',()=>{
 const {ownerCounts}=counts();
 assert.deepEqual(ownerCounts({...all,560:'WAIT',565:'late',999:'ok'}),{ok:61,late:1,wait:1,missing:0});
 assert.deepEqual(ownerCounts({560:'ok'}),{ok:1,late:0,wait:0,missing:62});
});
test('reliability requires scans plus both PDF receipts, not merely a green job',()=>{
 const a={days:{[day]:all,[previous]:all}};
 const model={calendar_years:['2026'],holidays:{},report_files:['upstox_intraday_'+day+'.pdf','upstox_intraday_'+previous+'.pdf'],
  delivery:{report_files:['upstox_delivery_'+previous+'.pdf']}};
 const {ownerReadiness}=getReadiness(model,()=>({a}),list,obj);
 const x=ownerReadiness({day,m:1000});
 assert.equal(x.pending.day,day);
 assert.equal(x.pending.verified,false);
 assert.equal(x.rows[0].day,previous);
 assert.equal(x.streak,1);
 model.delivery.report_files.push('upstox_delivery_'+day+'.pdf');
 assert.equal(ownerReadiness({day,m:1000}).streak,2);
});
const notifications=new Function('currentModel','scans','events','timestamp','list',
 section('function notificationEvents(strategy){','const seen=new Set')+'return notificationEvents;');
test('old and mismatched BUY alerts cannot notify from a saved scan',()=>{
 const event=[{key:'BUY',at:'2026-12-22T10:01:00+05:30',symbol:'TEST',id:'1'},
 {key:'BUY',at:'2026-12-22T10:05:20+05:30',symbol:'TEST',id:'2'},
 {key:'BUY',at:'2026-12-22T10:05:21+05:30',symbol:'WRONG',id:'3'},
 {key:'DATA_WARNING',at:'2026-12-22T10:05:21+05:30',id:'4'}];
 const c={live:true,decision:'BUY',snap:{candle_end:'2026-12-22T10:05:00+05:30',signals:[{side:'BUY',sym:'TEST'}]}};
 const f=notifications(()=>({}),()=>c,()=>event,Date.parse,list);
 assert.deepEqual(f('intraday').map(x=>x.id),['2','4']);
 c.live=false;
 assert.deepEqual(f('intraday').map(x=>x.id),['4']);
});
test('Delivery close date and saved scan paths retained; private reports stay protected by existing build',()=>{
 assert.match(src,/updateOwnerScanHistory\(\);/);
 assert.match(src,/function pauseForSignIn/);
 assert.match(src,/if\(ownerView\(\)\)drawOwnerReliability/);
 assert.match(src,/Cost sensitivity has not been supplied/);
});
function element(tag,text='',cls=''){
 return {tag,text,cls,children:[],append(...xs){this.children.push(...xs)},replaceChildren(...xs){this.children=xs},
  querySelector(s){return this.children.find(c=>c.tag===s)},before(){}};
}
test('owner reliability panel renders expandable 20-session verification',()=>{
 const parent=element('div'),root=new Map([['systemTiles',parent]]);
 parent.before=box=>root.set(box.id,box);
 const a={days:{[day]:all}};
 const m={calendar_years:['2026'],holidays:{},report_files:['upstox_intraday_'+day+'.pdf'],delivery:{report_files:['upstox_delivery_'+day+'.pdf']}};
 const drawer=new Function('model','ownerSlot','list','obj','$','el','empty','tile','table',
 section('function ownerCounts(slots){','function ownerHealth(){')+'return drawOwnerReliability;');
 const draw=drawer(m,()=>({a}),list,obj,id=>root.get(id),element,t=>element('p',t),
 (label,value,note)=>element('tile',label+' '+value+' '+(note||'')),(h,r)=>({tag:'table',headers:h,rows:r}));
 draw({day,m:1010});
 const box=root.get('ownerReliability');
 assert.match(box.children[0].text,/1\/20 consecutive sessions/);
 const details=box.querySelector('details');
 assert.ok(details.children[1].children[0].headers.includes('Delivery PDF'));
 details.open=true;
 draw({day,m:1010});
 assert.equal(box.querySelector('details').open,true);
});
test('cost panel displays actual simulation inputs or explicitly unavailable',()=>{
 const num=x=>x==null?'—':String(x),isNum=x=>x!=null&&Number.isFinite(Number(x));
 const panel=new Function('list','obj','num','isNum','pct','el','empty','tile','table',
 section('function ownerModelLines(p,c){','function ownerTradeCosts(x){')+'return ownerModelLines;');
 const render=panel(list,obj,num,isNum,x=>num(x),element,t=>element('p',t),
 (label,value,note)=>element('tile',label+' '+value+' '+(note||'')),(h,r)=>({tag:'table',headers:h,rows:r}));
 const a=render({}, {snap:{}});
 assert.match(a[2].text,/— settled/);
 assert.ok(a.some(x=>x.text?.includes('Cost sensitivity has not been supplied')));
 const b=render({learning:{costs:{mean:1,doubled:0.5,n:4,days:2,positive:3}}},{snap:{}});
 assert.ok(b.some(x=>x.children?.some(y=>y.text?.includes('Double fees and slippage'))));
});
test('both strategies retain counts and coverage without a saved scan panel',()=>{
 assert.doesNotMatch(src,/Saved Upstox|savedOwnerScan\b|Recorded watchlist/);
 const create=new Function('ownerView','currentModel','obj','list','timestamp','historicalScan','norm','dateKey','timestr','Date','$',
  section('const savedOwnerScans=new Map();','// Legacy Yahoo view:')+
  'return {update:updateOwnerScanHistory,cache:savedOwnerScans};');
 let owner=true;
 const date='2026-12-23',time=date+'T14:30:00+05:30';
 const scan={mode:'intraday',data_source:'Upstox V3 OHLCV',time_ist:time,candle_end:time,status:'DO NOT BUY',
  metrics:{received:270,universe:270,buy_count:0,watch_count:0,rejected_count:270}};
 const delivery={...scan,mode:'delivery',status:'WATCH',metrics:{received:471,universe:480,watch_count:44}};
 const model={intraday:{snapshot:scan},delivery:{snapshot:delivery}};
 const {update,cache}=create(()=>owner,mode=>model[mode],obj,list,Date.parse,()=>false,
  v=>v.replaceAll(' ','_'),v=>v.slice(0,10),v=>v,{now:()=>Date.parse(time)},()=>null);
 update();
 assert.deepEqual(cache.get('intraday').counts,{buy:0,watch:0,rejected:270});
 assert.equal(cache.get('intraday').day,date);
 assert.equal(cache.get('delivery').coverage,'471/480');
 assert.equal(cache.get('delivery').counts.watch,44);
 const saved_scan={...scan,status:'BUY',received:270,universe:270,buys:['ONE'],watch:['TWO']};
 model.intraday={snapshot:{status:'WAIT',events:[{saved_scan}]}};
 cache.clear();
 update();
 assert.deepEqual(cache.get('intraday').counts,{buy:null,watch:1,rejected:268});
 assert.equal(cache.get('intraday').when,time);
 owner=false;
 update();
 assert.equal(cache.size,0);
});
test('Delivery receipt distinguishes a previous close from today and respects WAIT and failures',()=>{
 const render=new Function('ownerView','session','model','obj','ownerSlot','$','isDelivery',
  'scans','currentModel','savedOwnerScans','failed',
  section('function ownerHealth(){','function ownerZone(')+'ownerHealth();');
 const receipt=(evaluated,ready,failed=false)=>{
  const line={style:{}};
  render(()=>true,()=>({day}),{},obj,()=>({}),()=>line,()=>true,
   ()=>({evaluated,ready}),()=>({}),new Map(),failed);
  return line.textContent;
 };
 assert.match(receipt(previous,true),/^Previous Delivery close .*2026-12-21/);
 assert.match(receipt(day,true),/^Delivery close verified .*2026-12-22/);
 assert.match(receipt(previous,false),/^Waiting for a verified Delivery close/);
 assert.match(receipt(day,true,true),/^Delivery refresh failed/);
});
