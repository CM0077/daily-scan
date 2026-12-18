const ORIGIN='https://scan-k7m4q9.pages.dev';
const INTERNAL='https://daily-scan-private-portal.christojohnmathew01.workers.dev';
const PREVIEW_PROBE=true;
const readPaths=new Set(['/','/index.html','/owner','/snapshot.json','/delivery-directory.json','/market-impact.json','/favicon.svg']);
const postPaths=new Set(['/access','/logout','/_owner/pin','/_publish/upstox/read','/_publish/upstox/result','/_publish/upstox/state','/coordinate']);
const pdf=/^\/reports\/[A-Za-z0-9][A-Za-z0-9_.-]{0,120}\.pdf$/;
const response=(body,status)=>new Response(body,{status,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow'}});
export default {async fetch(req,env){
  try{
    const u=new URL(req.url);
    if(u.origin!==ORIGIN){
      // Preview contains no private site access; send a fixed, credential-free route probe only.
      if(!PREVIEW_PROBE || u.protocol!=='https:' || !u.hostname.endsWith('.scan-k7m4q9.pages.dev') || u.pathname!=='/__hybrid-preview' || u.search || req.method!=='GET')return response('Not found.',404);
      if(!env.BACKEND?.fetch)return response('Preview BACKEND binding unavailable.',503);
      const check=await env.BACKEND.fetch(new Request(INTERNAL+'/coordinate',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}));
      return response(check.status===403?'PASS: coordinator route rejects missing credentials.':'FAIL: portal returned '+check.status,check.status===403?200:502);
    }
    const p=u.pathname;
    const permitted=(req.method==='GET'||req.method==='HEAD')&&(readPaths.has(p)||pdf.test(p)) || req.method==='POST'&&postPaths.has(p) || req.method==='PUT'&&p==='/_publish/market-impact.json';
    if(!permitted || (p==='/coordinate'&&u.search))return response('Not found.',404);
    if(!env.BACKEND?.fetch)return response('Service unavailable.',503);
    const headers=new Headers(req.headers);
    const incomingOrigin=headers.get('Origin');
    if(incomingOrigin && incomingOrigin!==ORIGIN)return response('Forbidden.',403);
    if(incomingOrigin===ORIGIN)headers.set('Origin',INTERNAL);
    headers.delete('Host');
    const target=new URL(u.pathname+u.search,INTERNAL);
    const forwarded=new Request(target,{method:req.method,headers,body:['GET','HEAD'].includes(req.method)?undefined:req.body,redirect:'manual',duplex:'half'});
    const upstream=await env.BACKEND.fetch(forwarded);
    const location=upstream.headers.get('Location');
    if(location){
      const resolved=new URL(location,INTERNAL);
      if(resolved.origin===INTERNAL&&/^(https?:)?\/\//i.test(location)){
        const h=new Headers(upstream.headers);h.set('Location',ORIGIN+resolved.pathname+resolved.search+resolved.hash);
        return new Response(upstream.body,{status:upstream.status,statusText:upstream.statusText,headers:h});
      }
    }
    return upstream;
  }catch{return response('Service unavailable.',503);}
}};


