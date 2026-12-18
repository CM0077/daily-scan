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
