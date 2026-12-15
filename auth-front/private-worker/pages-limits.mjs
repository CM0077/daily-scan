
const UPDATE_LIMIT = 'INSERT INTO auth_limits (bucket, slot, hits) VALUES (?1, ?2, 1) ON CONFLICT(bucket) DO UPDATE SET slot=excluded.slot, hits=CASE WHEN auth_limits.slot=excluded.slot THEN auth_limits.hits+1 ELSE 1 END WHERE auth_limits.slot<>excluded.slot OR auth_limits.hits<?3 RETURNING hits';
function pagesLimit(db,sessionKey,scope,max){
 return {async limit({key}){
  const semKey=await crypto.subtle.importKey('raw',from64(sessionKey),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const mins=Math.floor(Date.now()/60000);
  const digest=await crypto.subtle.sign('HMAC',semKey,enc.encode(scope+'|'+String(key)));
  const result=await db.prepare(UPDATE_LIMIT).bind(to64(new Uint8Array(digest)),mins,max).first();
  return {success:!!result&&Number.isSafeInteger(result.hits)&&result.hits<=max};
 }};
}
const pagesApp=createApp();
export default {fetch(req,env){
 if(!env.OTP_DB||!/^[A-Za-z0-9_-]{43}$/.test(env.SESSION_KEY??''))return pagesApp.fetch(req,env);
 return pagesApp.fetch(req,{...env,OTP_IP:pagesLimit(env.OTP_DB,env.SESSION_KEY,'ip',6),OTP_MAIL:pagesLimit(env.OTP_DB,env.SESSION_KEY,'mail',2)});
}};
