import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export const cadenceHelpers=String.raw`
const ownerExpectedRegular=Object.freeze(Array.from({length:63},(_,i)=>560+i*5));
const ownerExpectedDouble=Object.freeze([560,565,575,595,635,715]);
const ownerCadenceLabel=x=>String(Math.floor(x/60)).padStart(2,'0')+':'+String(x%60).padStart(2,'0');
function ownerSessionPlan(day){
 const audit=list(model.events).find(x=>x.type==='OWNER_AUDIT')||{};
 const fromLedger=obj(audit.scan_plans)[day];
 const snap=obj(model.snapshot);
 const fromSnapshot=dateKey(snap.time_ist)===day?obj(snap.metrics).scheduled_slots:null;
 const plan=fromLedger??fromSnapshot;
 return Array.isArray(plan)&&plan.length===ownerExpectedDouble.length&&
   plan.every((v,i)=>v===ownerExpectedDouble[i])?ownerExpectedDouble:ownerExpectedRegular;
}
function ownerCadenceCycle(v){
 if(!v.open)return {show:false,label:'Intraday scan countdown paused',value:0};
 const slots=ownerSessionPlan(v.day), second=v.m*60+Number(v.p.second);
 const markers=slots.map(m=>m*60+8);
 const ix=markers.findIndex(t=>t>second);
 if(ix<0)return {show:false,label:second<markers.at(-1)+300?
   'Final scheduled scan '+ownerCadenceLabel(slots.at(-1))+' IST':
   'Intraday scans finished for today',value:0};
 const start=ix?markers[ix-1]:555*60;
 const remaining=markers[ix]-second;
 return {show:true,label:'Next scan '+ownerCadenceLabel(slots[ix])+' IST · '+Math.floor(remaining/60)+':'+String(remaining%60).padStart(2,'0'),
  value:Math.max(0,Math.min(1,(second-start)/(markers[ix]-start)))};
}
`;

export function applyCadenceDashboard(html){
 if(html.includes('const ownerExpectedDouble=')) return html;
 const rep=(a,b)=>{
  if(html.split(a).length!==2)throw new Error('Owner cadence anchor changed: '+a.slice(0,120));
  html=html.replace(a,()=>b);
 };
 // Shared pages keep their original cadence. The owner path reads the actual scan ledger.
 rep('function ownerSlot(v){',cadenceHelpers+'\nfunction ownerSlot(v){');
 rep(" if(!v.open||v.m<563||v.m>=875)return null;\n return Math.min(870,Math.floor((v.m-3)/5)*5);",
  " const plan=ownerSessionPlan(v.day);\n if(!v.open||v.m<plan[0]+3||v.m>=plan.at(-1)+5)return null;\n return plan.findLast(slot=>v.m>=slot+3)??null;");
 rep("function ownerCounts(slots){","function ownerCounts(slots,plan=ownerExpectedRegular){");
 rep("for(let minute=560;minute<=870;minute+=5){","for(const minute of plan){");
 rep("const slots=obj(days[day]),count=ownerCounts(slots);","const slots=obj(days[day]),plan=ownerSessionPlan(day),count=ownerCounts(slots,plan),expected=plan.length;");
 rep("const row={day,...count,intraday:i,delivery:d,verified:count.ok===63&&i&&d,",
     "const row={day,...count,expected,intraday:i,delivery:d,verified:count.ok===expected&&i&&d,");
 rep("recorded:count.missing<63||i||d,opening:","recorded:count.missing<expected||i||d,opening:");
 rep("const note=empty('Each session needs all 63 scans on time","const note=empty('Each session needs all scheduled scans on time");
 rep("last.ok+'/63'","last.ok+'/'+last.expected");
 rep("pending.ok+'/63 on time","pending.ok+'/'+pending.expected+' on time");
 rep("v.m<875?'Scans in progress'","v.m<ownerSessionPlan(v.day).at(-1)+5?'Scans in progress'");
 rep("r.ok+'/63'","r.ok+'/'+r.expected");
 rep("const counts=ownerCounts(slots).ok;","const plan=ownerSessionPlan(v.day), counts=ownerCounts(slots,plan).ok;");
 rep("counts+'/63 acknowledged on time'","counts+'/'+plan.length+' acknowledged on time'");
 // Keep the existing time-of-entry freshness check. The next scheduled scan is
 // not an extension of a previous candle or BUY.
 rep("if(delivery)return {show:false,label:'Delivery scans after market close',value:0};",
     "if(delivery)return {show:false,label:'Delivery scans after market close',value:0};\n if(ownerView())return ownerCadenceCycle(local);");
 rep("plain('countdown',v.entries&&v.m===870?", "plain('countdown',ownerView()?ownerCadenceCycle(v).label:v.entries&&v.m===870?");
 return html;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [input,output]=process.argv.slice(2);
 if(!input||!output||input===output)throw new Error('Use separate input and output paths.');
 writeFileSync(output,applyCadenceDashboard(readFileSync(input,'utf8')));
}
