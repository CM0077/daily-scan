import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {applyCadenceDashboard,cadenceHelpers} from './apply-cadence-dashboard.mjs';
const date='2026-12-18',previous='2026-12-17';
const days=[560,565,575,595,635,715];
const list=x=>Array.isArray(x)?x:[];
const obj=x=>x&&typeof x==='object'?x:{};
const dateKey=x=>String(x??'').slice(0,10);
const helpers=new Function('model','list','obj','dateKey',cadenceHelpers+';return {ownerSessionPlan,ownerCadenceCycle}'); 
const ledger={events:[{type:'OWNER_AUDIT',scan_plans:{[date]:days}}]};
const run=(m,second,model=ledger,open=true)=>helpers(model,list,obj,dateKey).ownerCadenceCycle({day:date,m,p:{second},open});
test('the next-scan bar follows the real six launch markers',()=>{
 for(const [a,b,label] of [[560,7,'09:20'],[560,8,'09:25'],[565,8,'09:35'],
 [575,8,'09:55'],[595,8,'10:35'],[635,8,'11:55']]){
  const x=run(a,b);assert.ok(x.show);assert.ok(x.label.startsWith('Next scan '+label+' IST'));
 }
});
test('long intervals scale progress and do not create extra scan events',()=>{
 let x=run(675,8);
 assert.ok(x.label.includes('11:55 IST · 40:00'));assert.equal(x.value,.5);
 assert.equal(run(715,8).show,false);assert.equal(run(870,0).label,'Intraday scans finished for today');
});
test('legacy, holidays and older session data stay unaffected',()=>{
 assert.match(run(600,9,{}).label,/10:05/);
 assert.equal(run(675,8,ledger,false).show,false);
 const h=helpers(ledger,list,obj,dateKey);
 assert.equal(h.ownerSessionPlan(previous).length,63);
 assert.equal(h.ownerSessionPlan(date).length,6);
});
test('WAIT payload may still publish schedule; malformed or wrong-date plans are ignored',()=>{
 assert.match(run(675,8,{snapshot:{time_ist:date+'T11:15:08+05:30',metrics:{scheduled_slots:days}}}).label,/11:55/);
 assert.match(run(675,8,{snapshot:{time_ist:previous+'T11:15:08+05:30',metrics:{scheduled_slots:days}}}).label,/11:20/);
 assert.match(run(675,8,{events:[{type:'OWNER_AUDIT',scan_plans:{[date]:[560,565,575,595,635,870]}}]}).label,/11:20/);
});
test('patched dashboard compiles and receipt gate uses actual schedule, not guessed candles',()=>{
 const source=readFileSync(process.env.OWNER_HTML??new URL('../../dashboard.html',import.meta.url),'utf8');
 const patched=applyCadenceDashboard(source);
 for(const [,code] of patched.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi))new vm.Script(code);
 const due=patched.slice(patched.indexOf('function receiptDue('),patched.indexOf('function pastOwnerDeadline('));
 const evaluate=new Function('model','list','obj','dateKey',cadenceHelpers+due+';return {receiptDue}');
 let h=evaluate(ledger,list,obj,dateKey);
 assert.equal(h.receiptDue({day:date,m:670,open:true}),635);
 assert.equal(h.receiptDue({day:date,m:717,open:true}),635);
 assert.equal(h.receiptDue({day:date,m:718,open:true}),715);
 assert.equal(h.receiptDue({day:date,m:720,open:true}),null);
 assert.equal(applyCadenceDashboard(patched),patched);
 assert.match(patched,/last\+300000/);
});
