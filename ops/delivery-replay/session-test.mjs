import worker from "./probe.mjs";
import assert from "node:assert/strict";
const site='https://example.test', app='/owner?data=upstox-scan', nav={'sec-fetch-mode':'navigate',Accept:'text/html'};
let reads=0;
const env={ENABLE_ACCESS:'yes',SITE_ORIGIN:site,ENABLE_PIN_ACCOUNTS:'yes',ACTIVITY_OWNER_USERNAME:'example',ACCESS_SESSION_SECRET:'a'.repeat(43),PRIVATE:{get(){reads++}},ACCESS_DB:{prepare(){reads++}}};
const get=(path,headers=nav,method='GET')=>worker.fetch(new Request(site+path,{headers,method}),env,{});
for(const h of [nav,{Accept:'text/html'},{...nav,Cookie:'__Host-screener_access=expired'}]){
 const r=await get(app+'&mode=delivery',h);
 assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/');assert.equal(r.headers.get('set-cookie'),null);
}
const login=await get('/');assert.equal(login.status,200);assert.match(await login.text(),/password/i);
for(const route of ['upstox-data','upstox-report','upstox-directory','delivery-chart','upstox'])assert.equal((await get('/owner?data='+route)).status,401);
for(const h of [{},{Accept:'application/json'},{...nav,'Sec-Fetch-Mode':'cors'}])assert.equal((await get(app,h)).status,401);
assert.equal((await get(app,nav,'HEAD')).status,401);assert.equal(reads,0);
console.log('Signed-out navigation, sign-in page, protected APIs, HEAD and no private reads passed')

for(const [key,form] of [['ABC123',/six-character access key/i],['1234567',/seven-digit PIN/i]]){
 const config={...env,ENABLE_PIN_ACCOUNTS:'no',ACCESS_KEY:key};
 const anon=await worker.fetch(new Request(site+'/'),config,{});
 assert.equal(anon.status,200);assert.match(await anon.text(),form);
 assert.equal((await worker.fetch(new Request(site+'/owner?data=upstox-report'),config,{})).status,401);
}
assert.equal(reads,0);
console.log('PASS account, legacy key and PIN display modes. No protected file read.');
