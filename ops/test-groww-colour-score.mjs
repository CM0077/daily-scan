import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const src=readFileSync(new URL('../dashboard.html',import.meta.url),'utf8');
function section(start,stop){
 const a=src.indexOf(start),b=src.indexOf(stop,a);
 assert(a>=0&&b>a,start);
 return src.slice(a,b);
}
const resolver=new Function('ownerView',section('const verifiedGrowwSlugs','function buyNameExpires')+'return growwDestination;');
const expected=[
  [
    "NAM-INDIA",
    "reliance-nippon-life-asset-management-ltd"
  ],
  [
    "PVRINOX",
    "pvr-ltd"
  ],
  [
    "ATHERENERG",
    "ather-energy-ltd"
  ],
  [
    "DATAPATTNS",
    "data-patterns-india-ltd"
  ],
  [
    "LT",
    "larsen-toubro-ltd"
  ],
  [
    "LTTS",
    "lt-technology-services-ltd"
  ],
  [
    "FSL",
    "firstsource-solutions-ltd"
  ],
  [
    "LAURUSLABS",
    "laurus-labs-ltd"
  ],
  [
    "ACUTAAS",
    "ami-organics-ltd"
  ],
  [
    "ENGINERSIN",
    "engineers-india-ltd"
  ],
  [
    "POONAWALLA",
    "magma-fincorp-ltd"
  ],
  [
    "BBOX",
    "agc-networks-ltd"
  ],
  [
    "AUROPHARMA",
    "aurobindo-pharma-ltd"
  ],
  [
    "HONASA",
    "honasa-consumer-ltd"
  ],
  [
    "AEGISLOG",
    "aegis-logistics-ltd"
  ],
  [
    "AZAD",
    "azad-engineering-ltd"
  ],
  [
    "COHANCE",
    "suven-pharmaceuticals-ltd"
  ],
  [
    "SAILIFE",
    "sai-life-sciences-ltd"
  ],
  [
    "DIVISLAB",
    "divis-laboratories-ltd"
  ],
  [
    "MOTILALOFS",
    "motilal-oswal-financial-services-ltd"
  ],
  [
    "APOLLOHOSP",
    "apollo-hospitals-enterprise-ltd"
  ],
  [
    "NYKAA",
    "fsn-ecommerce-ventures-ltd"
  ],
  [
    "EICHERMOT",
    "eicher-motors-ltd"
  ],
  [
    "MAXHEALTH",
    "max-healthcare-institute-ltd"
  ],
  [
    "MINDACORP",
    "minda-corporation-ltd"
  ],
  [
    "NEULANDLAB",
    "neuland-laboratories-ltd"
  ],
  [
    "PPLPHARMA",
    "piramal-pharma-ltd"
  ],
  [
    "INDUSINDBK",
    "indusind-bank-ltd"
  ],
  [
    "KALYANKJIL",
    "kalyan-jewellers-india-ltd"
  ],
  [
    "M&M",
    "mahindra-mahindra-ltd"
  ],
  [
    "URBANCO",
    "urban-company-ltd"
  ],
  [
    "MEESHO",
    "meesho-ltd"
  ],
  [
    "MTARTECH",
    "mtar-technologies-ltd"
  ],
  [
    "PTCIL",
    "ptc-industries-ltd"
  ],
  [
    "TECHM",
    "tech-mahindra-ltd"
  ],
  [
    "CEMPRO",
    "itd-cementation-india-ltd"
  ],
  [
    "JYOTICNC",
    "jyoti-cnc-automation-ltd"
  ],
  [
    "SYRMA",
    "syrma-sgs-technology-ltd"
  ],
  [
    "ZYDUSLIFE",
    "cadila-healthcare-ltd"
  ],
  [
    "PERSISTENT",
    "persistent-systems-ltd"
  ],
  [
    "COFORGE",
    "niit-technologies-ltd"
  ],
  [
    "BHEL",
    "bharat-heavy-electricals-ltd"
  ],
  [
    "STARHEALTH",
    "star-health-and-allied-insurance-company-ltd"
  ],
  [
    "CYIENT",
    "cyient-ltd"
  ],
  [
    "BSE",
    "bse-ltd"
  ],
  [
    "MARICO",
    "marico-ltd"
  ],
  [
    "MEDANTA",
    "global-health-ltd"
  ],
  [
    "BELRISE",
    "belrise-industries-ltd"
  ]
];
test('all newly verified Groww stock routes use direct, exact stock URLs',()=>{
 const link=resolver(()=>true);
 for(const [ticker,slug] of expected)assert.deepEqual(link(ticker),{url:'https://groww.in/stocks/'+slug,direct:true});
 assert.equal(link('CHOICEIN').url,'https://groww.in/stocks/choice-international-ltd');
 assert.equal(link('ASTERDM').direct,true);
});
test('unknown equities are explicitly searches, never guessed direct pages',()=>{
 const link=resolver(()=>true);
 assert.deepEqual(link('UNKNOWN&CO'),{url:'https://groww.in/search?q=UNKNOWN%26CO',direct:false});
 assert.equal(link('UNKNOWN','https://example.test/stocks/foo').direct,false);
});
const scoring=new Function('isNum','num','el',section('function scoreChip(value){','function watchStockLink(')+'return {scoreChip,watchScore};');
test('recorded scores are displayed and absent scores remain unavailable',()=>{
 const r=scoring(x=>x!=null&&x!==''&&Number.isFinite(Number(x)),x=>Number(x).toFixed(1),(tag,text,cls)=>({tag,text,cls}));
 assert.equal(r.scoreChip(78).text,'78.0');
 assert.equal(r.scoreChip(0).text,'0.0');
 assert.equal(r.scoreChip(null),'—');
 assert.equal(r.watchScore({score:75},true).text,'75.0');
 assert.equal(r.watchScore({score:3.2},false),'—','Intraday watch score is actually relative volume in the live schema');
});
test('stock styling remains distinct; live BUY expiry is not bypassed',()=>{
 assert.match(src,/\.current-buy-name,\.current-buy-name:visited\{color:var\(--green\)/);
 assert.match(src,/\.current-watch-name,\.current-watch-name:visited\{color:var\(--yellow\)/);
 assert.match(src,/if\(until>Date\.now\(\)\)/);
 assert.match(src,/clearExpiredBuyMarks/);
 assert.match(src,/v.kind==='current'\?greenUntil:0/);
 assert.match(src,/savedStockLine\('Recorded BUY signals',saved.buys,true\)/);
 assert.match(src,/\['Stock','Status','Last completed price'.*'Relative volume','Score'\]/);
});

test('saved stock links use neutral historical presentation; score only when recorded',()=>{
 const render=new Function('el','document','growwLink','isNum','scoreChip',section('function savedStockLine(','function drawSavedOwnerScan(){')+'return savedStockLine;');
 const fn=render((tag,text)=>({tag,text,children:[],append(...x){this.children.push(...x)}}),{createTextNode:x=>x},(r,compact,until=0)=>({symbol:r.symbol,until}),x=>x!=null&&Number.isFinite(Number(x)),v=>({score:v}));
 const row=fn('Recorded BUY signals',[{symbol:'BELRISE'},{symbol:'NAM-INDIA',score:74}],true);
 assert.deepEqual(row.children.filter(x=>x?.symbol),[{symbol:'BELRISE',until:0},{symbol:'NAM-INDIA',until:0}]);
 assert.deepEqual(row.children.filter(x=>x?.score),[{score:74}]);
});
