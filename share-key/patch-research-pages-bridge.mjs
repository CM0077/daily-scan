// Apply only to a verified copy of the existing Pages proxy.
export function stageOwnerResearchBridge(source){
 const replaceOnce=(anchor,text)=>{
  if(source.split(anchor).length!==2)throw Error('Pages proxy does not match expected version');
  source=source.replace(anchor,text);
 };
 replaceOnce(" const admin = ownerJob||service.test(p)||p==='/_owner/pin';",` const admin = ownerJob||service.test(p)||p==='/_owner/pin';
 const research=p==='/owner'&&u.searchParams.get('data')==='upstox-research-input';`);
 replaceOnce(" }else if(accountRoutes.has(p)){",` }else if(research){
  if(req.method!=='POST'||req.headers.get('Origin')!==FRONT)return no(403,'Forbidden.');
  if(req.body||Number(req.headers.get('Content-Length')||0)!==0)return no(400,'Invalid research request.');
 }else if(accountRoutes.has(p)){`);
 replaceOnce(" const target=new URL(p,TRUSTED_SERVICE_ORIGIN);",` const target=new URL(p,TRUSTED_SERVICE_ORIGIN);
 if(research){
  const params=u.searchParams,kind=params.get('kind'),key=params.get('key');
  if(params.size!==3||!['data','kind','key'].every(k=>params.getAll(k).length===1)||
     !/^(?:ratios|margin|depth|options|basis)$/.test(kind??'')||
     !/^(?:NSE_EQ\\|INE[A-Z0-9]{9}|NSE_INDEX\\|Nifty (?:50|Bank))$/.test(key??''))return no(400,'Invalid research query.');
  h.set('Origin',TRUSTED_SERVICE_ORIGIN);
  for(const k of ['data','kind','key'])target.searchParams.set(k,params.get(k));
 }`);
 return source;
}
