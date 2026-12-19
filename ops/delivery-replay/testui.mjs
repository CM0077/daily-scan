import {readFileSync} from 'node:fs';import {runInNewContext} from 'node:vm';import assert from 'node:assert/strict';
class Element{
 constructor(tag){this.tag=tag;this.children=[];this.value='';this.dataset={};this.attrs={};this.classList={toggle:(k,v)=>this.state=v}}
 setAttribute(k,v){this.attrs[k]=v} append(...a){this.children.push(...a)} prepend(...a){this.children.unshift(...a)} replaceChildren(...a){this.children=[...a]} all(){return [this,...this.children.flatMap(c=>c.all())]}
}
const main=new Element('main'),loc=new URL('https://example.test/owner?data=upstox-scan&mode=delivery&replay=2026-12-18#dashboard');
const doc={documentElement:{dataset:{mode:'delivery'}},body:{},querySelector:()=>main,createElement:t=>new Element(t),getElementById:()=>null,createElementNS:(s,t)=>new Element(t)};
const handlers={}; const ctx={document:doc,window:{addEventListener:(k,f)=>handlers[k]=f},MutationObserver:class{observe(){}},location:loc,URL,AbortSignal,fetch:async()=>({ok:true,json:async()=>JSON.parse(readFileSync('fake.json'))}),history:{pushState:(a,b,c)=>{loc.href=c.href}}};
ctx.el=(tag,text,cls)=>Object.assign(new Element(tag),{textContent:text,className:cls});
ctx.norm=s=>String(s||'').trim().toUpperCase().replaceAll(' ','_');
ctx.growwDestination=()=>({direct:true,url:'https://groww.in/stocks/fixture-test'});
runInNewContext(readFileSync('stock-names.js','utf8'),ctx);
runInNewContext(readFileSync('charts.js','utf8'),ctx);
runInNewContext(readFileSync('markup.html','utf8').split('<script>')[1].split('</script>')[0],ctx);
const pause=()=>new Promise(r=>setImmediate(r)),rows=()=>main.all().filter(e=>e.className==='dsRow'),get=t=>main.all().find(e=>e.textContent===t);
await pause();assert.equal(rows().length,6);assert(main.state);assert(get('Hypothetical levels · INR'));assert(main.all().some(e=>e.tag==='svg'));
for(const r of rows()){
 assert.equal(r.all().filter(e=>e.tag==='a').length,2);
 assert(r.all().filter(e=>e.tag==='a').every(e=>e.dataset.signalTone==='buy'&&e.target==='_blank'));
 assert.equal(r.all().filter(e=>e.tag==='button'&&e.textContent==='View').length,1);
 assert(!r.all().some(e=>e.tag==='button'&&e.children.length));
}
get('64 WATCH').onclick();assert.equal(rows()[0].all().find(e=>e.tag==='a').dataset.signalTone,'wait');
get('405 rejected').onclick();assert.equal(rows()[0].all().find(e=>e.tag==='a').dataset.signalTone,'sell');
for(const key of ['watchlist','stocks','backtesting']){loc.hash=key;handlers.hashchange();await pause();assert.equal(rows().length,12);if(key==='stocks'){let inp=main.all().find(e=>e.tag==='input');inp.value='ABC499';inp.oninput();assert.equal(rows().length,1);assert(get('No chart available for this period.'))}}
get('Return to live Delivery').onclick();assert(!main.state);doc.documentElement.dataset.mode='intraday';handlers.popstate();assert(main.children[0].hidden); console.log('PASS replay navigation, chart, full search, watchlist, research, isolation')
