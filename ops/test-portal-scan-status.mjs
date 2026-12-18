// Production portal b2c823b1, replacing only the last formatter from 489f040b.
// Keep this private regression fixture separate from the standalone Pages build.
// The live Worker already provides applyCadenceDashboard and the per-day plan.
// The test uses an isolated schedule fixture and the real dashboard decision code.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = readFileSync(new URL('../dashboard.html', import.meta.url), 'utf8');
const fragment = (start, stop) => {
  const i = source.indexOf(start), j = source.indexOf(stop, i);
  assert.ok(i >= 0 && j > i, start);
  return source.slice(i, j);
};

// The production safeOwnerCadence function is reproduced below with no bindings.
const applyCadenceDashboard = page => page;
function safeOwnerCadence(page){
  try{
    const html=applyCadenceDashboard(page);
    const edits=[
      ["if(ix<0)return {show:false,label:second<markers.at(-1)+300?", "if(ix<0)return {show:false,finished:second>=markers.at(-1)+300,label:second<markers.at(-1)+300?"],
      ["s.textContent=v.label;", "s.textContent=ownerCadenceCycle(v).finished?'Market open · Scans ended':v.label;"],
      ["m.reason:'Waiting for a verified scan of the latest completed candle.'", "m.reason:ownerCadenceCycle(local).finished?'No more Intraday scans scheduled today. No current entry signal.':'Waiting for a verified scan of the latest completed candle.'"]
    ];
    if(!html.includes("function ownerCadenceCycle(v){")||edits.some(([key])=>html.split(key).length!==2))return html;
    return edits.reduce((s,[key,value])=>s.replace(key,()=>value),html);
  }catch{return page}
}

const template = `
function ownerCadenceCycle(v){
  if(!v.open)return {show:false,label:'Paused'};
  const markers=v.plan.map(m=>60*m+8),second=v.m*60+v.p.second;
  const ix=markers.findIndex(t=>t>second);
  if(ix<0)return {show:false,label:second<markers.at(-1)+300?'Final':'Finished'};
  return {show:true,label:'Next'};
}
function banner(v){const s={};${fragment('s.textContent=v.label;', 's.className=')}return s.textContent;}
${fragment('const scans=', 'const ranked=')}
`;
const evaluate = new Function('v','model','failed','Date',`
  const list=a=>Array.isArray(a)?a:[],obj=a=>a||{},dateKey=x=>String(x??'').slice(0,10);
  const mode='intraday',timestamp=Date.parse,age=()=>0,ownerView=()=>true,ownerSlot=()=>({missing:false});
  const historicalScan=()=>false,session=()=>v,norm=x=>x.replaceAll(' ','_');
  ${safeOwnerCadence(template)}
  return {header:banner(v), ...scans(model)};
`);

test('the portal ends the banner with the last scheduled candle and preserves WAIT', () => {
  for(const plan of [[560,565,575,595,635,715],Array.from({length:63},(_,i)=>560+5*i)]){
    const last=plan.at(-1),day='2026-12-18',zero=Date.parse(day+'T00:00:00+05:30');
    const bar=zero+last*60000;
    const snapshot={mode:'intraday',status:'BUY',data_source:'Upstox V3 OHLCV',
      candle_end:new Date(bar).toISOString(),time_ist:new Date(bar+12000).toISOString(),
      metrics:{received:270,phase:'OPENING_RANGE'},signals:[{sym:'EXAMPLE',side:'BUY'}]};
    function view(m,second,failed=false){
      const open=m>=555&&m<930;
      const v={day,plan,m,p:{second},entries:open&&m>=560&&m<=870,open,label:open?'Scanning':'Closed'};
      class Clock extends Date {static now(){return zero+(m*60+second)*1000;}}
      return evaluate(v,{snapshot},failed,Clock);
    }
    assert.equal(view(last,25).decision,'BUY');
    assert.equal(view(last+5,0).decision,'WAIT');
    assert.equal(view(last+5,7).header,'Scanning');
    const end=view(last+5,8);
    assert.equal(end.header,'Market open · Scans ended');
    assert.equal(end.decision,'WAIT');
    if(plan.length===6)assert.match(end.reason,/No more Intraday scans/);
    assert.match(view(last+6,0,true).reason,/Refresh failed/);
    assert.equal(view(930,0).header,'Closed');
    snapshot.status='WAIT';
    snapshot.metrics.reason='Incomplete candles';
    if(plan.length===6)assert.equal(view(last+6,0).reason,'Incomplete candles');
  }
});
test('changed templates remain intact and repeated transforms are harmless', () => {
  const changed=template.replace('s.textContent=v.label;', 's.textContent="New";');
  assert.equal(safeOwnerCadence(changed),changed);
  const patched=safeOwnerCadence(template);
  assert.notEqual(patched,template);
  assert.equal(safeOwnerCadence(patched),patched);
  assert.equal(safeOwnerCadence(source),source);
});
