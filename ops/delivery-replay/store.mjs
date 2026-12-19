// Immutable owner research archive, independent of current scans and the latest research PDF.
const deliveryArchiveKey='owner-upstox/research/delivery/2026-12-18.json';
async function readFriday(req,env,u){
 if(u.searchParams.get('replay')!=='2026-12-18')return reply('Unknown replay.',404);
 const value=await env.PRIVATE.get(deliveryArchiveKey);
 if(!value)return reply('Replay unavailable.',404);
 return reply(req.method==='HEAD'?null:value,200,'application/json');
}
