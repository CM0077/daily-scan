import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {ownerDisplayContext as apply} from './portal-display-context.mjs';

const original=readFileSync(new URL('../dashboard.html',import.meta.url),'utf8');
const patched=apply(original);
const section=(text,from,to)=>{
  const a=text.indexOf(from),b=text.indexOf(to,a);
  assert.ok(a>=0&&b>a,from);
  return text.slice(a,b);
};
const day='2026-12-18', stamp=t=>day+'T'+t+':00+05:30';
const slots=[560,565,575,595,635,715];
const snap={mode:'intraday',data_source:'Upstox V3 OHLCV',status:'DO NOT BUY',
  time_ist:stamp('11:56'),candle_end:stamp('11:55'),metrics:{received:270,watch_count:1},watches:[{symbol:'EXAMPLE'}]};
const utils=section(original,'const list=x=>','function headlineAge(');
const watchLogic=section(patched,'const stamp=timestamp(s.candle_end), published=',"set('watchRows'");
function watch({s=snap,ready=false,delivery=false,failed=false,receipt='ok',now=stamp('14:15')}={}){
  const run=new Function('s','c','failed','Date','receipt','delivery','plan',utils+`
    const m=s.metrics, isDelivery=()=>delivery,ownerView=()=>true,historicalScan=x=>!!x.replay;
    const ownerSessionPlan=()=>plan,ownerSlot=()=>({slots:{715:receipt,560:'ok'}});
    let intro='';
    const plain=(id,text)=>{intro=text};
    const norm=x=>String(x).replaceAll(' ','_');
    ${watchLogic}
    return [watch.length,intro,c.ready];`);
  class Clock extends Date {static now(){return Date.parse(now)}}
  return run(s,{ready,local:{day},evaluated:'2026-12-17'},failed,Clock,receipt,delivery,slots);
}
test('a past WATCH is dated, inactive and backed by a confirmed scheduled candle',()=>{
  const [n,label,ready]=watch();
  assert.equal(n,1);
  assert.match(label,/Recorded WATCH.*11:55.*Historical prices/);
  assert.equal(ready,false);
  assert.deepEqual(watch({ready:true}),[1,'',true]);
  for(const receipt of [null,'late','WAIT','missing'])assert.equal(watch({receipt})[0],0);
  for(const patch of [{replay:true},{mode:'delivery'},{status:'WAIT'},{data_source:'other'},
    {candle_end:stamp('11:50')},{time_ist:stamp('15:01')},{time_ist:stamp('10:35')},
    {metrics:{received:0,watch_count:1}},{metrics:{received:270,watch_count:2}},
    {candle_end:'2026-12-17T11:55:00+05:30'}]){
     assert.equal(watch({s:{...snap,...patch}})[0],0);
  }
  assert.equal(watch({failed:true})[0],0);
  assert.equal(watch({now:stamp('11:59')})[0],0);
  assert.equal(watch({delivery:true})[0],0);
  assert.match(watch({delivery:true,ready:true})[1],/Previous session/);
});
test('the receipt line follows the selected view and the previous trend is not presented as current',()=>{
  const update=new Function('line','note','isDelivery',section(patched,'line.hidden=isDelivery()', 'line.style.color='));
  const line={};
  for(const active of [false,true,false]){
    update(line,'6/6',()=>active);
    assert.equal(line.hidden,active);
  }
  assert.match(patched,/plain\('ownerTrend',c.live&&\(!isDelivery\(\)\|\|sessionOf\(s\)===overviewDate\(c.local\)\)/);
  assert.ok(patched.includes('modeButtons();showRoute();render();drawRefresh()'));
});
test('market cards show the quote timestamp and mark the exact five-minute boundary',()=>{
  const input=`const available=dateKey(q.time)===day&&isNum(q.price);
  const context=available?(day!==actualDay?' · Previous day':q.delayed?' · Delayed':''):'';
  line.append(b(delta===null?'WAIT':delta===0?'NEUTRAL':tone.toUpperCase(),delta===null?'wait':tone),context);`;
  const run=new Function('q','day','Date','failed',utils+`
    const actualDay=day,dateKey=t=>t.slice(0,10),delta=1,tone='good',b=x=>x;
    let output;
    const line={append:(...v)=>{output=v}};
    ${apply(input)}
    return [available,...output];`);
  class Clock extends Date {static now(){return Date.parse(stamp('12:00'))}}
  const quote=(time,delayed=false,failed=false)=>run({price:123,time,delayed},day,Clock,failed);
  assert.deepEqual(quote(stamp('11:55')),[true,'SNAPSHOT',' · 11:55 IST']);
  assert.equal(quote(stamp('11:56'))[1],'GOOD');
  assert.equal(quote(stamp('11:56'),true)[1],'SNAPSHOT');
  assert.equal(quote(stamp('11:56'),false,true)[1],'SNAPSHOT');
  assert.equal(quote(stamp('12:05'))[0],false);
  assert.equal(quote(day+'Tbad')[0],false);
});
test('only presentation is changed and altered template fragments are skipped',()=>{
  assert.equal(section(patched,'const scans=','const ranked='),section(original,'const scans=','const ranked='));
  assert.equal(apply('unrelated'), 'unrelated');
  assert.equal(apply(patched),patched);
  for(const [,js] of patched.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi))new vm.Script(js);
});

test('a missing Delivery scan stays WAIT and stops promising a refresh at cutoff',()=>{
  const logic=section(patched,'function overviewScan(c,strategy){','function homeBuys(');
  const run=new Function('c','failed','expected',`
   const overviewDate=v=>v.day,expectedDailySession=()=>expected;
   ${logic}
   return overviewScan(c,'delivery');`);
  const expired=m=>({evaluated:'2026-12-17',local:{day,m},ready:true,live:true,decision:'BUY'});
  assert.match(run(expired(1019),false,day).reason,/Waiting/);
  const late=run(expired(1020),false,day);
  assert.match(late.reason,/5 PM cutoff/);
  assert.equal(late.decision,'WAIT');
  assert.equal(late.live,false);
  assert.match(run(expired(1020),true,day).reason,/Refresh failed/);
  assert.doesNotMatch(run(expired(1020),false,null).reason,/cutoff/);
  assert.equal(run({...expired(1060),evaluated:day},false,day).ready,true);
});

test('zero logged BUYs requires the same-day PDF, complete receipts and empty outcomes',()=>{
  const key='return {sample,logged:history.length?';
  const fallback=apply(key+"history.length:null};");
  assert.notEqual(fallback,key+"history.length:null};");
  const run=new Function('d','c','history','slots','failed','sample','plan',`
    const day=c.local.day,after=c.local.m>=930,list=a=>a||[],historicalScan=s=>!!s.replay;
    const ownerSlot=()=>({slots}),ownerSessionPlan=()=>plan;
    ${fallback}`);
  for(const plan of [slots,Array.from({length:63},(_,i)=>560+5*i)]){
    const ok=Object.fromEntries(plan.map(i=>[i,'ok']));
    const d={outcome_date:day,report_files:['upstox_intraday_'+day+'.pdf'],outcomes:[]};
    const c={local:{day,m:1150},snap:{mode:'intraday',status:'WAIT',data_source:'Upstox V3 OHLCV'}};
    const value=(D=d,C=c,S=ok,F=false,A=null)=>run(D,C,[],S,F,A,plan).logged;
    assert.equal(value(),0);
    for(const bad of [{report_files:[]},{outcomes:undefined},{outcomes:[{}]},{outcome_date:'2026-12-17'}])
      assert.equal(value({...d,...bad}),null);
    for(const bad of [{mode:'delivery'},{data_source:'other'},{replay:true},{status:'BUY'}])
      assert.equal(value(d,{...c,snap:{...c.snap,...bad}}),null);
    assert.equal(value(d,c,{...ok,560:'WAIT'}),null);
    assert.equal(value(d,c,ok,true),null);
    assert.equal(value(d,c,ok,false,{}),null);
    assert.equal(value(d,{...c,local:{day,m:890}}),null);
    assert.equal(run(d,c,[{symbol:'TEST'}],ok,false,null,plan).logged,1);
  }
});

test('Intraday lookup searches saved history without promoting it to a current signal',()=>{
  const historical=section(patched,' if(f&&ownerView()&&!failed){',' set(\'stockCards\',');
  const run=new Function('f','d','names','failed','stockLimit',`
   const list=x=>x||[],open=new Set(),cards=[],more={},$=()=>more;
   const ownerView=()=>true,timestamp=Date.parse,timestr=x=>x, money=x=>x,num=x=>x;
   const b=(text,tone)=>({text,tone}),growwLink=r=>r.symbol,tile=b;
   const el=(tag,text)=>({tag,text,dataset:{},nodes:[],append(...rows){this.nodes.push(...rows)}});
   let matched=0;
   ${historical}
   return {cards,more};
  `);
  const row={time_ist:stamp('11:55'),symbol:'FIRST',entry:100,score:90};
  const data={history:[row,{...row,entry:95},{...row,symbol:'FISH'},{symbol:'FIX'}]};
  const {cards}=run('FIRST',data,new Set(),false,20);
  assert.equal(cards.length,1);
  assert.equal(cards[0].open,true);
  assert.equal(cards[0].nodes[0].nodes[0].tone,'neutral');
  assert.match(cards[0].nodes[0].nodes[0].text,/History.*2026-12-18/);
  assert.match(cards[0].nodes[1].text,/No current entry signal/);
  assert.equal(cards[0].nodes[2].nodes[0].tone,100);
  assert.equal(run('FIRST',data,new Set(['FIRST']),false,20).cards.length,0);
  assert.equal(run('F',data,new Set(),true,20).cards.length,0);
  assert.equal(run('',data,new Set(),false,20).cards.length,0);
  assert.equal(run('F',data,new Set(),false,1).more.hidden,false);
  assert.equal(run('F',data,new Set(),false,20).cards.length,2);
  assert.equal(apply(patched),patched);
});
