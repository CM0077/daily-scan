import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';
import {applySignalColours,signalColourCode} from './apply-signal-colours.mjs';
const list=x=>Array.isArray(x)?x:[];
const obj=x=>x&&typeof x==='object'?x:{};
const dateKey=x=>String(x??'').slice(0,10);
const timestamp=x=>Date.parse(x);
const isNum=x=>x!==null&&x!==''&&Number.isFinite(Number(x));
const el=(tag,text)=>({tag,text,dataset:{},children:[],append(...nodes){this.children.push(...nodes)}});
const {ownerExitIndex,ownerFrontSignal}=new Function('list','obj','dateKey','timestamp','isNum','el','growwLink',
 signalColourCode+';return {ownerExitIndex,ownerFrontSignal}')(
 list,obj,dateKey,timestamp,isNum,el,r=>el('a',r.symbol));
const day='2026-12-17',next='2026-12-18', stamp=day+'T09:20:15.962+05:30';
const buy={side:'BUY',symbol:'TEST',session:day,time_ist:stamp,entry:100};
const stop={sym:'TEST',result:'Stop hit',time:'09:20:15',entry:100};
const deliveryStop={...stop,time:stamp,session:day,stop_date:next,status:'resolved'};
const d=(o=stop)=>({rows:[buy],outcome_date:day,outcomes:[o]});
test('matching previous BUY with a verified Intraday stop is red',()=>{
 const {bySymbol}=ownerExitIndex(d(),'intraday',day);
 assert.deepEqual(bySymbol.get('TEST'),{symbol:'TEST',buyDay:day,exitDay:day});
 assert.equal(ownerFrontSignal(buy,{kind:'logged'},0,'intraday',[...bySymbol.values()]).dataset.signalTone,'sell');
});
test('targets, no trade and ambiguous stops do not become SELL',()=>{
 for(const result of ['Target 1 hit','Target 2 hit','Unmeasured','Stop and target touched in same candle; order unknown','DO_NOT_BUY']){
  assert.equal(ownerExitIndex(d({...stop,result}),'intraday',day).bySymbol.size,0);
 }
});
test('no red without a BUY match, date, timestamp and exact entry',()=>{
 for(const altered of [{...stop,entry:101},{...stop,time:'09:25:15'},{...stop,sym:'UNKNOWN'}]){
  assert.equal(ownerExitIndex(d(altered),'intraday',day).bySymbol.size,0);
 }
 assert.equal(ownerExitIndex({...d(),rows:[{...buy,side:'WATCH'}]},'intraday',day).bySymbol.size,0);
 assert.equal(ownerExitIndex({...d(),outcome_date:next},'intraday',next).bySymbol.size,0);
});
test('valid dated archive survives a missing latest outcome',()=>{
 assert.equal(ownerExitIndex({history:[buy],outcome_sessions:{[day]:[stop]}},'intraday',next).bySymbol.size,1);
});
test('Delivery exit requires a resolved stop on a later verified session',()=>{
 for(const alter of [{stop_date:day},{stop_date:null},{status:'pending'},{time:next+'T09:19:00+05:30'},{result:'Target 2 hit'}]){
  assert.equal(ownerExitIndex(d({...deliveryStop,...alter}),'delivery',next).bySymbol.size,0);
 }
 assert.equal(ownerExitIndex(d(deliveryStop),'delivery',day).bySymbol.size,0);
 assert.equal(ownerExitIndex(d(deliveryStop),'delivery',next).bySymbol.size,1);
});
test('new BUY is not overridden by a stop on an older entry',()=>{
 const newer={...buy,time_ist:next+'T16:32:15+05:30',session:next};
 const data={...d(deliveryStop),history:[buy,newer]};
 const x=ownerExitIndex(data,'delivery',next);
 assert.equal(x.byBuy.size,1); assert.equal(x.bySymbol.size,0);
});
test('only a current unexpired BUY turns green; a logged or expired BUY waits',()=>{
 assert.equal(ownerFrontSignal(buy,{kind:'current'},Date.now()+10000,'intraday',[]).dataset.signalTone,'buy');
 assert.equal(ownerFrontSignal(buy,{kind:'current'},Date.now()-1,'intraday',[]).dataset.signalTone,'wait');
 assert.equal(ownerFrontSignal(buy,{kind:'logged'},0,'intraday',[]).dataset.signalTone,'wait');
});
test('optional owner HTML compiles after substitutions; duplicate patch is rejected',()=>{
 if(!process.argv[2]&&!process.env.OWNER_HTML)return;
 const html=applySignalColours(readFileSync(process.env.OWNER_HTML||process.argv[2],'utf8'));
 const scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
 assert.ok(scripts.length);
 for(const [,code] of scripts)new vm.Script(code);
 assert.throws(()=>applySignalColours(html),/Already applied/);
});
