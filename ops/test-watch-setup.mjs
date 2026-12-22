import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const src=readFileSync(new URL('../dashboard.html',import.meta.url),'utf8');
function section(start,stop){
 const a=src.indexOf(start),b=src.indexOf(stop,a);
 assert(a>=0&&b>a,start);
 return src.slice(a,b);
}
const model=new Function('obj','list','isNum','num','money',
 section('const checkLabels=','// Watch candidates are read-only.')+
 section('const openWatchSetups=','function buildWatchSetup(')+'return {watchSetupData,watchSetupMetrics,watchSetupChecks};');
const list=x=>Array.isArray(x)?x:[],obj=x=>x&&typeof x==='object'&&!Array.isArray(x)?x:{};
const isNum=x=>x!==''&&x!=null&&Number.isFinite(Number(x)),num=(x,n=0)=>isNum(x)?Number(x).toFixed(n):'—',money=x=>isNum(x)?'₹'+num(x,2):'—';
const logic=model(obj,list,isNum,num,money);
const w={symbol:'TEST',price:100,breakout:104,rsi:55,score:78,rvol:1.8,checklist:{rsi:true,breakout:false}};
const c={snap:{time_ist:'2026-12-22T16:19:00+05:30',lookup:[{symbol:'TEST',score:70,adx:25,checklist:{benchmark:true,rsi:false},enter:999}]}};
test('expand shows this scan’s actual price, level, score and failed checks',()=>{
 const setup=logic.watchSetupData(w,c,true);
 assert.equal(setup.score,78);
 assert.ok(logic.watchSetupMetrics(setup).some(([k,v])=>k==='Distance to level'&&v==='4.00% below'));
 assert.ok(logic.watchSetupMetrics(setup).some(([k,v])=>k==='ADX'&&v==='25.0'));
 assert.ok(logic.watchSetupChecks(setup).some(([k,v])=>k==='Daily RSI in range'&&v==='PASS'));
 assert.ok(logic.watchSetupChecks(setup).some(([k,v])=>k==='20-session resistance breakout'&&v==='FAIL'));
 assert.ok(!logic.watchSetupMetrics(setup).some(([k,v])=>k.toLowerCase().includes('entry')||v==='₹999.00'));
});
test('missing metrics remain absent; Intraday watch score is only relative volume',()=>{
 const setup=logic.watchSetupData({symbol:'X',score:2.4},{snap:{}},false);
 assert.equal(setup.score,null);assert.equal(setup.rvol,2.4);
 assert.deepEqual(logic.watchSetupMetrics(setup).map(x=>x[0]),['Relative volume']);
 assert.ok(logic.watchSetupChecks(setup).every(([,v])=>v==='Not recorded'));
});
class E{
 constructor(tag,text='',cls=''){this.tag=tag;this.text=text;this.cls=cls;this.children=[];this.dataset={};this.attrs={};this.hidden=false;this.classes=new Set();this.classList={add:x=>this.classes.add(x),toggle:(x,v)=>v?this.classes.add(x):this.classes.delete(x)};}
 append(...nodes){this.children.push(...nodes);for(const n of nodes)if(n instanceof E)n.parent=this;}
 replaceChildren(...nodes){this.children=[];this.append(...nodes)}
 setAttribute(k,v){this.attrs[k]=v}
 after(node){const i=this.parent.children.indexOf(this);this.parent.children.splice(i+1,0,node);node.parent=this.parent}
 querySelectorAll(selector){assert.equal(selector,'tbody tr');return this.children[0].children.slice()}
 focus(){}
}
test('row tap and disclosure button expand/collapse; Groww tap does not trigger setup',()=>{
 const screen={};
 const e=(tag,text,cls)=>new E(tag,text,cls);
 const table=(headers,values)=>{const t=e('table'),body=e('tbody');for(const cells of values){const row=e('tr');row.append(...cells.map(v=>{const d=e('td');d.append(v);return d}));body.append(row)}t.append(body);return t};
 const draw=new Function('el','table','set','empty','money','num','isNum','b','watchScore','growwLink','growwDestination','buildWatchSetup','document',
 'const openWatchSetups=new Set();'+section('function drawWatchlist(watches,c,delivery){','function closingChart(')+'return drawWatchlist;')(
 e,table,(id,n)=>screen[id]=n[0],t=>e('p',t),money,num,isNum,t=>e('span',t),r=>String(r.score),
 ()=>e('a'),()=>({direct:true}),(r)=>e('div',r.symbol+' setup'),{});
 draw([w],{ready:true},true);
 let body=screen.watchRows.children[0],row=body.children[0],detail=body.children[1],button=row.children[0].children[0].children[0];
 assert.equal(detail.hidden,true);assert.equal(button.attrs['aria-expanded'],'false');
 row.onclick({target:{closest:()=>null}});
 assert.equal(detail.hidden,false);assert.equal(button.attrs['aria-expanded'],'true');
 assert.equal(detail.children[0].children[0].text,'TEST setup');
 row.onclick({target:{closest:()=>true}});
 assert.equal(detail.hidden,false);
 button.onclick();assert.equal(detail.hidden,true);
 button.onclick();draw([w],{ready:true},true);
 assert.equal(screen.watchRows.children[0].children[1].hidden,false);
 draw([],{ready:false},true);draw([w],{ready:true},true);
 assert.equal(screen.watchRows.children[0].children[1].hidden,true);
});
test('Overview cards have only Signal History, preserving private path and strategy',()=>{
 const url=new Function(section('function strategySectionUrl(','const frontBuyPreview=')+'return strategySectionUrl;')();
 const u=url('delivery','history','https://fixture.test/owner?data=upstox-scan&mode=intraday#dashboard');
 assert.equal(u,'https://fixture.test/owner?data=upstox-scan&mode=delivery#history');
 const f=section("const more=el('a','Signal History →'","card.append(actions);");
 assert.match(f,/strategySectionUrl\(strategy,'history'\)/);
 assert.doesNotMatch(f,/Stock lookup|All BUYs|#live/);
});
