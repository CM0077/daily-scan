import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';

const page=readFileSync(new URL('../dashboard.html',import.meta.url),'utf8');
const source=page.slice(page.indexOf('function drawSuccessRate('),page.indexOf('const impactCategories='));
function setup(){
 const elements={};
 const get=id=>elements[id]??={value:'',dataset:{},replaceChildren(...items){this.options=items}};
 const draw=new Function('$','obj','plain','num','Option',source+'return drawSuccessRate;')(
  get,x=>x??{},(id,text)=>get(id).textContent=text,(n,d=0)=>n.toFixed(d),class Option{});
 return {get,draw};
}
test('Counts accumulate across dates, ignore neutral and unavailable results and survive redraw',()=>{
 const {get,draw}=setup();
 const stats={box_days:{'2026-12-28':[8,10,0,1],'2026-12-29':[4,10,0,0],
  '2026-12-30':[9,10,0,0],'2026-12-31':[10,10,1,2]}};
 draw('entryHit',stats);
 draw('entryHit',stats);
 draw('deliveryHit',{box_days:{'2026-12-31':[1,3,2,8]}});
 assert.equal(get('entryHitValue').textContent,'77.5%');
 assert.equal(get('entryHitDelta').textContent,'+7.5 pp overall');
 assert.match(get('entryHitDay').textContent,/10\/10 \(100.0%\) · 2 neutral · 1 unmeasured/);
 const session=get('entryHitSession');
 session.value='2026-12-29';
 session.onchange();
 assert.equal(get('entryHitValue').textContent,'60.0%');
 assert.equal(get('entryHitDelta').textContent,'-20.0 pp overall');
 assert.equal(get('deliveryHitValue').textContent,'33.3%');
});
test('Unequal sample sizes, empty days, unknown order and incompatible historical metrics',()=>{
 const {get,draw}=setup();
 draw('deliveryHit',{box_days:{'2026-12-28':[1,1,0,0],'2026-12-29':[0,3,0,0],'2026-12-30':[0,0,1,4]}});
 assert.equal(get('deliveryHitValue').textContent,'25.0%');
 assert.match(get('deliveryHitSample').textContent,/1 unmeasured/);
 assert.equal(get('deliveryHitDelta').hidden,true);
 assert.match(get('deliveryHitDay').textContent,/4 neutral · 1 unmeasured/);
 draw('deliveryHit',{threshold_pct:5,horizon:20,rate:99});
 assert.equal(get('deliveryHitValue').textContent,'—');
 assert.equal(get('deliveryHitSession').hidden,true);
 draw('entryHit',{box_days:{'2026-12-30':[0,0,0,4]}});
 assert.equal(get('entryHitValue').textContent,'—');
});
