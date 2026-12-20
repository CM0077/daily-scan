import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Script} from 'node:vm';
import {ownerDashboard} from './probe.mjs';
const template=readFileSync(process.argv[2]||'private.fixture.html','utf8');
const url=new URL('https://example.test/owner?data=upstox-scan&mode=delivery&replay=2026-12-18#dashboard');
global.HTMLRewriter=class{
 on(k,v){if(k==='body') this.body=v;return this;}
 async transform(r){let html=await r.text();this.body.element({append:(text,options)=>{
   assert(options.html);html=html.replace('</body>',()=>text+'</body>');
 }});return html}
};
const html=await ownerDashboard(new Request(url),{PRIVATE:{get:async k=>{assert.equal(k,'index.html');return template}}},url);
const scripts=Array.from(html.matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/gi),m=>m[1]);
assert(scripts.length>=2);
for(const js of scripts)new Script(js);
const worker=readFileSync('candidate.mjs','utf8');
assert.ok(!/\b(?:currentMarketNews|newsFetch|ownerUpstoxScanPage)\b/.test(worker));
assert.ok(worker.includes('/_publish/market-impact.json'));
assert.ok(!/\b(?:ownerMetrics|ownerInputs|dsRight)\b/.test(html));
assert.ok(html.includes('function ownerQuoteContext(s)'));
assert.equal(scripts.filter(js=>js.includes('Search replay stocks')).length,1);
assert.match(html,/id="modeDelivery"/);
assert.match(html,/dataset.mode=mode/);
assert.match(html,/<main>/);
assert.match(html,/class="marketstatus"/);
assert.match(html,/body:has\(main.dsArchiveMode\) header .marketstatus/);
assert.match(html,/id="clock"/);
assert.match(html,/id="session"/);
console.log('PASS owner dashboard template, replay insertion and '+scripts.length+' scripts parsed');
(await import('node:fs')).writeFileSync('rendered.html',html);
