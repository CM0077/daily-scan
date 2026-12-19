import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
const html=readFileSync('rendered.html','utf8');
const extract=(a,b)=>{const start=html.indexOf(a),end=html.indexOf(b,start+1);assert(start>=0&&end>start,a);return html.slice(start,end)};
let now=200;
class E {
 constructor(tag){this.tag=tag;this.dataset={};this.children=[];this.attrs={}}
 setAttribute(k,v){this.attrs[k]=v}
 append(...xs){this.children.push(...xs)}
 closest(){return null}
}
const doc={createElement:tag=>new E(tag),querySelectorAll:()=>[]};
const sandbox={Date:{now:()=>now},document:doc,ownerView:()=>true,historicalScan:()=>false,mode:'delivery',buyNameExpires:()=>330,list:x=>x||[]};
const code=[extract('const el=(tag,','const list='),extract('const norm=x=>','function decisionBadge'),extract('const verifiedGrowwSlugs','function buyNameExpires'),extract('const dsStockState','function growwLink('),extract('function clearOwnerSignalTone()', 'function drawFrontBuys()')].join('\n');
const {name,cell,opt,reset,setup,dir}=runInNewContext(code+';({name:dsStockName,cell:dsStockCell,opt:dsLookupOption,reset:clearOwnerSignalTone,setup:dsIndexStocks,dir:verifiedGrowwSlugs})',sandbox);
assert(dir.size>=500);
for(const [symbol,slug] of dir){
 const item=name({symbol},'BUY',310);assert.equal(item.tag,'a');assert.equal(item.href,'https://groww.in/stocks/'+slug);
 assert.match(item.href,/^https:\/\/groww\.in\/stocks\/[a-z0-9-]+$/);assert.equal(item.target,'_blank');assert.equal(item.rel,'noopener noreferrer');
 assert.equal(item.dataset.signalTone,'buy');
}
const row={symbol:'MEDANTA',name:'Global Health Ltd.',status:'BUY'};
assert.equal(name(row,'BUY',0).dataset.signalTone,'wait');
assert.equal(name(row,'BUY',0,row.name,true).dataset.signalTone,'buy');
for(const key of ['DO NOT BUY','DO_NOT_BUY','SELL','EXIT','REJECTED'])assert.equal(name(row,key).dataset.signalTone,'sell');
for(const key of ['WATCH','WAIT',null])assert.equal(name(row,key).dataset.signalTone,'wait');
assert.equal(name({symbol:'UNKNOWN',groww_url:'https://groww.in/search?q=unknown'}).tag,'span');
assert.equal(name({symbol:'UNKNOWN',groww_url:'https://example.org/stocks/aaa'}).tag,'span');
assert.equal(cell('Sector','MEDANTA'),'MEDANTA');
setup({snap:{lookup:[row]},live:true});
const hot=cell('Symbol','MEDANTA');
assert.equal(hot.dataset.signalTone,'buy');
const option=opt(row,{live:true,snap:{}},new E('button'));
assert.deepEqual(Array.from(option.children,e=>e.tag),['a','button']);
assert.equal(option.children[0].href,'https://groww.in/stocks/global-health-ltd');
assert.equal(option.children[1].textContent,'View');
assert.equal(option.children[0].attrs['aria-label'],'Global Health Ltd. · MEDANTA on Groww (opens in a new tab)');
const exits=new Map([['MEDANTA',{buyDay:'2026-12-16'}]]);
assert.equal(opt(row,{live:false,snap:{}},new E('button'),exits).children[0].dataset.signalTone,'sell');
assert.equal(opt(row,{live:true,evaluated:'2026-12-18',snap:{}},new E('button'),exits).children[0].dataset.signalTone,'buy');
assert.equal(opt({...row,status:'DO NOT BUY'},{live:true,snap:{}},new E('button')).children[0].dataset.signalTone,'sell');
assert(html.includes('const {status,until,exit}=dsLookupState(row,c,dsExits);'));
assert(html.includes('const dsExits='));
doc.querySelectorAll=()=>[hot];now=331;reset();assert.equal(hot.dataset.signalTone,'wait');
for(const text of ['dsStockCell(headers[i],raw)','dsEventLabel(e),el','return dsLookupOption(r,c,option,dsExits)','dsStockName(r,r.side,buyUntil,r.symbol,recorded)','heading.append(dsStockName(row','title.replaceChildren(dsStockName(r','title.append(dsStockName(r','dsIndexStocks(c);overviewDay','dsStockName(exit,','tickerLine.append(dsStockName(row','stock names open groww'])assert(html.toLowerCase().includes(text.toLowerCase()),text);
assert(!html.includes('groww.in/search?'));
console.log('PASS direct mappings',dir.size,'colours, expiry, display labels, safe targets, original controls, search disabled');
