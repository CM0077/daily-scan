// This handler is called only after the existing owner-session check.
async function dsReadChart(req,env,url,request,allowed,now=Date.now()){
 const q=url.searchParams,symbol=q.get('symbol'),end=q.get('session'),range=q.get('range'),scope=q.get('scope');
 const intraday=range==='day',replay=scope==='replay';
 if(req.method!=='GET'||req.headers.get('X-Daily-Chart')!=='lookup'||
    !['same-origin',null].includes(req.headers.get('Sec-Fetch-Site')))return reply('Private lookup only.',403);
 if(!chartInstruments.has(symbol)||!['delivery','replay'].includes(scope)||!['day','daily'].includes(range)||
    !/^20\d\d-\d\d-\d\d$/.test(end)||replay&&(end!=='2026-12-18'||!intraday))
  return reply('Unsupported chart.',404);
 const close=Date.parse(end+'T15:30:00+05:30');
 if(!Number.isFinite(close)||close>now||dateKey(close)!==end)return reply('No completed session.',400);
 if(!await allowed())return reply('Chart request limit reached.',429);
 const snap=await env.PRIVATE.get(replay?deliveryArchiveKey:ownerScanKeys.delivery,'json');
 const date=String(snap?.session??snap?.candle_end??'').slice(0,10);
 const rows=replay?snap?.rows:snap?.lookup;
 if(date!==end||!Array.isArray(rows)||!rows.some(r=>r?.symbol===symbol&&(!r.series||r.series==='EQ'))||
    (replay?snap?.hypothetical!==true||snap?.source!=='Upstox V3':snap?.data_source!=='Upstox V3 OHLCV'))
  return reply('Session or stock unavailable.',404);
 const token=env.UPSTOX_ANALYTICS_TOKEN;
 if(typeof token!=='string'||token.length<20||token.trim()!==token)return reply('Chart temporarily unavailable.',503);
 const key=encodeURIComponent('NSE_EQ|'+chartInstruments.get(symbol));
 const start=intraday?end:dateKey(close-370*86400000);
 const path=intraday&&end===dateKey(now)?'intraday/'+key+'/minutes/5':key+(intraday?'/minutes/5/':'/days/1/')+end+'/'+start;
 try{
  const resp=await request('https://api.upstox.com/v3/historical-candle/'+path,{
   method:'GET',redirect:'manual',signal:AbortSignal.timeout(10000),
   headers:{Accept:'application/json',Authorization:'Bearer '+token,'Cache-Control':'no-store'},
   cf:{cacheTtl:0,cacheEverything:false}});
  if(!resp.ok||!resp.headers.get('content-type')?.includes('json'))return reply('Chart temporarily unavailable.',resp.status===429?429:502);
  const data=await resp.json();
  if(data?.status!=='success'||!Array.isArray(data?.data?.candles)||data.data.candles.length>600)return reply('Invalid chart response.',502);
  const bars=dsChartBars(data.data.candles,start,end,intraday,now);
  if(bars.length<2)return reply('No verified candles.',404);
  return reply(JSON.stringify({symbol,session:end,scope,range,bars}),200,'application/json');
 }catch{return reply('Chart temporarily unavailable.',502)}
}
function dsChartBars(candles,start,end,intraday,now){
 const byTime=new Map(),bad=new Set(),openAt=Date.parse(end+'T09:15:00+05:30');
 for(const row of candles){
  if(!Array.isArray(row)||row.length<6)continue;
  const [label,o,h,l,c,v]=row;
  if(typeof label!=='string'||!/(Z|[+-]\d\d:\d\d)$/.test(label))continue;
  const stamp=Date.parse(label);
  if(![stamp,o,h,l,c,v].every(Number.isFinite)||l<=0||v<0||h<Math.max(l,o,c)||l>Math.min(o,c))continue;
  const day=new Date(stamp+19800000).toISOString().slice(0,10);
  if(day<start||day>end)continue;
  if(intraday&&(stamp<openAt||stamp>=openAt+75*300000||(stamp-openAt)%300000!==0||stamp+300000>now))continue;
  const time=intraday?new Date(stamp+300000+19800000).toISOString().slice(0,19)+'+05:30':day;
  if(byTime.has(time)&&byTime.get(time)!==c)bad.add(time);
  byTime.set(time,c);
 }
 return [...byTime.keys()].sort().filter(t=>!bad.has(t)).map(time=>({time,price:byTime.get(time)}));
}
