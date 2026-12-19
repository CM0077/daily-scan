"""Rebuild the isolated dashboard patch against the private Worker export only."""
import hashlib
import json
from pathlib import Path
u=Path('markup.html').read_text()
s=Path('base.mjs').read_text()
if hashlib.sha256(s.encode()).hexdigest()!='5edc90f0f74ea05a83b4bc051d35ede9a487f7814bfdbe6137996bb5f70ea936': raise ValueError('Base Worker version mismatch')
client=Path('stock-names.js').read_text()
edits=[('safeOwnerCadence(safeOwnerSignalColours(patchOwnerIntradayCards(page)))','addStockLinks(safeOwnerCadence(safeOwnerSignalColours(patchOwnerIntradayCards(page))))'),('element.append(ownerDeliveryLookupMarkup,{html:true});','element.append(ownerDeliveryLookupMarkup+deliveryArchiveMarkup,{html:true});'),
 ("const path=u.searchParams.get('data');\n\n if(path==='upstox-scan'){","const path=u.searchParams.get('data');\n if(path==='upstox-data'&&u.searchParams.has('replay'))return readFriday(req,env,u);\n\n if(path==='upstox-scan'){"),
]
for a,b in edits:
 if s.count(a)!=1: raise ValueError("Expected one edit site")
 s=s.replace(a,b)
s+='\n'+Path('store.mjs').read_text()+'\nconst deliveryArchiveMarkup='+json.dumps(u,ensure_ascii=False)+';\n'
s+='\nconst stockNameClient='+json.dumps(client,ensure_ascii=False)+';\n'+Path('stock-patch.mjs').read_text()
Path('candidate.mjs').write_text(s)
Path('probe.mjs').write_text(s.replace("import { WorkerEntrypoint } from 'cloudflare:workers';","class WorkerEntrypoint {}")+"\nexport {storeOwnerResearch, ownerDashboard, ownerScanJob,deliveryArchiveKey,deliveryArchiveMarkup};")
print('Verified three exact edit sites, append only',len(s))
