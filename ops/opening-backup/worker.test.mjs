import test from "node:test";
import assert from "node:assert/strict";
import { decide, decideOwner, openingChecks } from "./worker.mjs";

const time = Date.parse("2026-12-16T09:12:00+05:30");
const event = { cron: "42 3 * * MON-FRI", scheduledTime: time };
const env = { NSE_GITHUB_TOKEN: "not-a-real-token" };
const run = (extra = {}) => ({
  id: 12, head_branch: "professional-upgrade", event: "schedule",
  created_at: "2026-12-16T03:35:00Z", status: "in_progress", ...extra,
});

function fixtures({ runs = [], holidays = {"2026-12-25":"Christmas"}, post = 204,
  total = runs.length, jobs = [], jobsTotal = jobs.length, repoName = "CM0077/daily-scan", repoId = 1495913792 } = {}) {
  const calls = [];
  return {
    calls,
    async fetcher(url, opts) {
      calls.push([url, opts]);
      if (url === "https://api.github.com/repositories/1495913792") return Response.json({ id: repoId, full_name: repoName });
      if (url.includes("/contents/exchange_holidays.json?ref=")) return Response.json(holidays);
      if (url.includes("/jobs?")) return Response.json({total_count:jobsTotal, jobs});
      if (url.includes("/runs?")) return Response.json({total_count:total, workflow_runs:runs});
      if (url.endsWith("/dispatches")) return post === 200
        ? Response.json({ workflow_run_id: 42 }) : new Response(null, { status: post });
      throw Error("unexpected URL");
    }
  };
}
const check = (f, when = time, config = env) => decide(event, config, f.fetcher, () => new Date(when));
const posts = f => f.calls.filter(([, o]) => o.method === "POST");

test("dispatches once with the intended branch if there is no run", async () => {
  const f = fixtures({ post: 200 });
  assert.deepEqual(await check(f), { result: "backup_dispatched", day: "2026-12-16", run_id: 42 });
  const [[url, options]] = posts(f);
  assert.match(url, /CM0077\/daily-scan\/actions\/workflows\/screener\.yml\/dispatches$/);
  assert.deepEqual(JSON.parse(options.body), {ref:"professional-upgrade",inputs:{delivery_only:false}});
  assert.equal(f.calls[0][1].headers.Authorization, "Bearer not-a-real-token");
  assert.equal(f.calls[1][0],"https://api.github.com/repos/CM0077/daily-scan/contents/exchange_holidays.json?ref=professional-upgrade");
  assert.equal(f.calls[1][1].redirect, "manual");
  assert.equal(f.calls[1][1].headers.Accept, "application/vnd.github.raw+json");
  assert.equal(f.calls[1][1].headers.Authorization, f.calls[0][1].headers.Authorization);
});
test("does not start a second workflow while scheduled or manual run is active", async () => {
  for (const event of ["schedule", "workflow_dispatch"]) {
    const f = fixtures({ runs:[run({event,status:"queued"})] });
    assert.equal((await check(f)).result, "run_already_active");
    assert.equal(posts(f).length, 0);
  }
});
test("ignores Delivery-only pushes and unsuccessful attempts", async () => {
  const f = fixtures({ runs:[run({event:"push"}),run({status:"completed",conclusion:"failure"})] });
  assert.equal((await check(f)).result,"backup_dispatched");
  assert.equal(posts(f).length,1);
});
test("completed successful opening suppresses backup, but a completed Delivery-only manual run does not", async () => {
  for (const hit of [true,false]) {
    const f=fixtures({runs:[run({event:"workflow_dispatch", status:"completed",conclusion:"success"})], jobs:[{name:"screener",conclusion:hit?"success":"skipped"}]});
    assert.equal((await check(f)).result,hit?"opening_scan_already_ran":"backup_dispatched");
  }
});
test("fails closed on holiday, unknown calendar year and incomplete run list", async () => {
  for (const [holidays,status] of [[{"2026-12-16":"Fixture holiday"},"market_holiday"],[{},"unverified_calendar"]]) {
    const f=fixtures({holidays});
    assert.equal((await check(f)).result,status);
    assert.equal(posts(f).length,0);
  }
  const f=fixtures({total:51});
  await assert.rejects(()=>check(f),/complete run list/);
  assert.equal(posts(f).length,0);
});
test("late or stale triggers make no calls", async () => {
  for (const delay of [8, 24*60]) {
    const f=fixtures();
    assert.equal((await check(f,time+delay*60000)).result,"outside_opening_window");
    assert.equal(f.calls.length,0);
  }
});
test("missing secret does not dispatch, and ambiguous POST failure is never retried", async () => {
  const a=fixtures();
  await assert.rejects(()=>check(a,time,{}),/Missing NSE_GITHUB_TOKEN/);
  assert.equal(posts(a).length,0);
  const b=fixtures({post:503});
  await assert.rejects(()=>check(b),/Dispatch workflow returned HTTP 503/);
  assert.equal(posts(b).length,1);
});

test("resolves the pre-rename name but never dispatches to a different repository", async () => {
  const old = fixtures({repoName:"CM0077/nse-screener"});
  assert.equal((await check(old)).result,"backup_dispatched");
  assert.match(posts(old)[0][0], /CM0077\/nse-screener\//);
  for (const f of [fixtures({repoName:"other/daily-scan"}),fixtures({repoId:1})]) {
    await assert.rejects(()=>check(f),/Unexpected scanner repository identity/);
    assert.equal(f.calls.length,1);
  }
});

const ownerTime = time;
const ownerEvent = event;
const owner = (extra = {}) => run({run_attempt:1,display_title:"Upstox owner scanner (intraday)", ...extra});
const ownerCheck = (f, when = ownerTime, ev = ownerEvent) => decideOwner(ev, env, f.fetcher, () => new Date(when));

const failedPreflight = () => ({
  name: "Scan privately with Upstox only", status: "completed", conclusion: "failure",
  steps: [
    {name: "Validate rules without live credentials", status: "completed", conclusion: "failure"},
    {name: "Run and publish to the owner-only view", status: "completed", conclusion: "skipped"}
  ]
});
const failedBackup = (extra = {}) => owner({
  display_title: "Upstox owner scanner (intraday backup)", created_at: "2026-12-16T03:32:06Z",
  status: "completed", conclusion: "failure", event: "workflow_dispatch", ...extra
});

test("owner opening fallback targets only Upstox Intraday with watch input", async () => {
  const f = fixtures({runs:[
    owner({display_title:"Upstox owner scanner (delivery)",event:"workflow_dispatch"}),
    owner({display_title:"Upstox owner scanner (close)",event:"workflow_dispatch"}),
    owner({display_title:"Upstox owner scanner (intraday manual)",event:"workflow_dispatch"}),
    owner({status:"completed",conclusion:"failure"}),
  ],jobs:[failedPreflight()]});
  assert.equal((await ownerCheck(f)).result,"backup_dispatched");
  assert.equal(posts(f).length,1);
  const [[url, opts]]=posts(f);
  assert.match(url,/\/actions\/workflows\/upstox-owner\.yml\/dispatches$/);
  assert.deepEqual(JSON.parse(opts.body),{ref:"professional-upgrade",inputs:{mode:"intraday",opening_backup:true}});
  assert.equal(f.calls.some(([url])=>url.includes("/workflows/screener.yml")),false);
});

test("active owner primary or opening backup suppresses another dispatch", async () => {
  for(const r of [
    owner({status:"queued"}),
    owner({display_title:"Upstox owner scanner (intraday backup)",event:"workflow_dispatch",status:"in_progress"}),
  ]){
    const f=fixtures({runs:[r]});
    assert.equal((await ownerCheck(f)).result,"run_already_active");
    assert.equal(posts(f).length,0);
  }
});

test("completed successful primary, or previous failed backup, prevents another owner start", async () => {
  const success=fixtures({runs:[owner({status:"completed",conclusion:"success"})],
    jobs:[{name:"Scan privately with Upstox only",conclusion:"success"}]});
  assert.equal((await ownerCheck(success)).result,"opening_scan_already_ran");
  const attempted=fixtures({runs:[failedBackup({created_at:"2026-12-16T03:42:12Z"})],jobs:[failedPreflight()]});
  assert.equal((await ownerCheck(attempted)).result,"backup_already_attempted");
  assert.equal(posts(success).length+posts(attempted).length,0);
});

test("ambiguous owner mode, job result, or run list fails closed", async () => {
  for (const title of [undefined,"Wrong name","Upstox owner scanner (unrecognized)"]) {
    const f=fixtures({runs:[owner({display_title:title})]});
    assert.equal((await ownerCheck(f)).result,"unverified_upstox_run_mode");
    assert.equal(posts(f).length,0);
  }
  const missingJob=fixtures({runs:[owner({status:"completed",conclusion:"success"})],jobs:[]});
  assert.equal((await ownerCheck(missingJob)).result,"unverified_upstox_opening_job");
  assert.equal(posts(missingJob).length,0);
  const f=fixtures({total:51});
  await assert.rejects(()=>ownerCheck(f),/complete run list/);
  assert.equal(posts(f).length,0);
});

test("owner fallback never calls out for early, late, mismatched, or weekend cron", async () => {
  const weekend=Date.parse("2026-12-19T09:12:00+05:30");
  for (const [when,ev] of [
    [ownerTime-60000, ownerEvent],
    [ownerTime+8*60000, ownerEvent],
    [ownerTime+24*60*60000,ownerEvent],
    [ownerTime,{...ownerEvent,scheduledTime:time+5*60000}],
    [weekend,{...ownerEvent,scheduledTime:weekend}],
  ]) {
    const f=fixtures();
    assert.equal((await ownerCheck(f,when,ev)).result,"outside_opening_window");
    assert.equal(f.calls.length,0);
  }
});

test("an owner request that runs past 09:20 stops before lookup or dispatch",async()=>{
  const f=fixtures();
  const fetcher=async (url,opts)=>{
    if(url.includes("/contents/exchange_holidays.json?ref=")) late=true;
    return f.fetcher(url,opts);
  };
  let late=false;
  const result=await decideOwner(ownerEvent,env,fetcher,()=>new Date(ownerTime+(late?8*60000:0)));
  assert.equal(result.result,"outside_opening_window");
  assert.equal(f.calls.length,2);
  assert.equal(posts(f).length,0);
});

test("owner holiday and ambiguous POST do not retry",async()=>{
 const holiday=fixtures({holidays:{"2026-12-16":"Fixture holiday"}});
 assert.equal((await ownerCheck(holiday)).result,"market_holiday");
 assert.equal(posts(holiday).length,0);
 const f=fixtures({post:503});
 await assert.rejects(()=>ownerCheck(f),/Dispatch workflow returned HTTP 503/);
 assert.equal(posts(f).length,1);
});

test("one 09:12 trigger checks both workflows in parallel and applies both independent decisions",async()=>{
 const f=fixtures();
 const requested=[];
 let release;
 const gate=new Promise(resolve=>{release=resolve});
 const fetcher=async(url,opts)=>{
   if(url.includes("/runs?")){
     requested.push(url);
     if(requested.length===2)release();
     await gate;
   }
   return f.fetcher(url,opts);
 };
 const result=await openingChecks(event,env,fetcher,()=>new Date(time));
 assert.deepEqual(result.map(({scanner,result})=>[scanner,result]),[["yahoo","backup_dispatched"],["upstox","backup_dispatched"]]);
 assert.equal(posts(f).length,2);
 assert.match(requested[0],/screener\.yml/);
 assert.match(requested[1],/upstox-owner\.yml/);
});

test("either workflow lookup failure or partial list leaves the other independent",async()=>{
 for(const broken of ["yahoo","upstox"]){
   const f=fixtures();
   const bad=broken==="yahoo"?"screener.yml":"upstox-owner.yml";
   const good=broken==="yahoo"?"upstox-owner.yml":"screener.yml";
   const fetcher=(url,opts)=>{
     if(url.includes("/workflows/"+bad+"/runs?"))
       return broken==="yahoo"?Response.json({total_count:51,workflow_runs:[]}):new Response(null,{status:503});
     return f.fetcher(url,opts);
   };
   const result=await openingChecks(event,env,fetcher,()=>new Date(time));
   assert.equal(result.find(x=>x.scanner===broken).result,"check_failed");
   assert.equal(result.find(x=>x.scanner!==broken).result,"backup_dispatched");
   assert.equal(posts(f).length,1);
   assert(posts(f)[0][0].includes("/workflows/"+good+"/dispatches"));
 }
});

test("retired 09:17 trigger is ignored on both paths even if still installed in the dashboard",async()=>{
 const f=fixtures();
 const result=await openingChecks({cron:"47 3 * * MON-FRI",scheduledTime:time+5*60000},env,f.fetcher,()=>new Date(time+5*60000));
 assert.deepEqual(result.map(x=>x.result),["unexpected_trigger","unexpected_trigger"]);
 assert.equal(f.calls.length,0);
});

import worker from "./worker.mjs";
test("after-close backups dispatch only dated owner checks, never shared workflows", async () => {
  const RealDate=Date, prev=globalThis.fetch;
  try {
    for (const [clock,mode] of [["15:42","close"],["16:18","delivery"],["15:30",null]]) {
      const start=RealDate.parse("2026-12-16T"+clock+":00+05:30");
      globalThis.Date=class extends RealDate { constructor(...args){ super(...(args.length?args:[start])); } };
      const f=fixtures();
      globalThis.fetch=f.fetcher;
      await worker.scheduled({cron:"12,48 10 * * MON-FRI",scheduledTime:start},env,null,f.fetcher);
      assert.equal(f.calls.length,mode?1:0);
      if (mode) {
        assert.equal(f.calls[0][0],"https://api.github.com/repos/CM0077/daily-scan/actions/workflows/upstox-owner.yml/dispatches");
        assert.deepEqual(JSON.parse(f.calls[0][1].body).inputs,{mode,report_backup:"2026-12-16"});
      }
    }
  } finally { globalThis.Date=RealDate;globalThis.fetch=prev; }
});

test("a private calendar permission gap uses the packaged year for both scans",async()=>{
  for(const status of [403,404]){
    for(const [day,expected] of [["2026-12-23","backup_dispatched"],["2026-12-25","market_holiday"],["2027-01-05","backup_dispatched"],["2027-01-26","market_holiday"],["2028-01-05","unverified_calendar"]]){
      const t=Date.parse(day+"T09:12:00+05:30");
      const f=fixtures();
      const fetcher=(url,opts)=>url.includes("/contents/")?new Response(null,{status}):f.fetcher(url,opts);
      const rows=await openingChecks({...event,scheduledTime:t},env,fetcher,()=>new Date(t));
      assert.deepEqual(rows.map(x=>x.result),[expected,expected]);
      assert.equal(posts(f).length,expected==="backup_dispatched"?2:0);
    }
  }
});
test("auth errors, outages and redirects never trigger a backup",async()=>{
 for(const status of [401,500,302]){
   const f=fixtures();
   const fetcher=(url,opts)=>url.includes("/contents/")?new Response(null,{status}):f.fetcher(url,opts);
   const rows=await openingChecks(event,env,fetcher,()=>new Date(time));
   assert.deepEqual(rows.map(x=>x.result),["check_failed","check_failed"]);
   assert.equal(posts(f).length,0);
 }
});

test('early opening check skips active owners and dispatches only for an absent owner', async()=>{
 const t=Date.parse("2027-01-05T09:02:00+05:30");
 const evt={scheduledTime:t,cron:"32 3 * * MON-FRI"};
 const primary=run({created_at:"2027-01-05T03:22:00Z",display_title:"Upstox owner scanner (intraday)"});
 for(const runs of [[],[primary],[{...primary,status:"queued"}]]) {
  const f=fixtures({runs});
  await decideOwner(evt,env,f.fetcher,()=>new Date(t));
  assert.equal(posts(f).length,runs.length?0:1);
  assert.equal((await decide(evt,env,f.fetcher,()=>new Date(t))).result,"unexpected_trigger");
  assert.equal((await decideOwner(evt,env,f.fetcher,()=>new Date(t+9*60000))).result,"outside_opening_window");
 }
});
test('report backups cannot run on an unverified date or regular session closure',async()=>{
 const RealDate=Date;
 try {
  for(const day of ["2027-01-26","2027-10-29","2028-01-05"]) {
   const start=RealDate.parse(day+"T15:42:00+05:30");
   globalThis.Date=class extends RealDate {constructor(...args){super(...(args.length?args:[start]));}};
   const f=fixtures();
   await worker.scheduled({cron:"12,48 10 * * MON-FRI",scheduledTime:start},env,null,f.fetcher);
   assert.equal(f.calls.length,0);
  }
 }finally{globalThis.Date=RealDate}
});

test("09:12 can recover a confirmed preflight failure from 09:02 once", async () => {
  const f = fixtures({runs:[failedBackup()], jobs:[failedPreflight()]});
  const result = await ownerCheck(f);
  assert.equal(result.result, "backup_dispatched");
  assert.equal(result.recovered_preflight, true);
  assert.equal(posts(f).length, 1);
  assert.deepEqual(JSON.parse(posts(f)[0][1].body).inputs, {mode:"intraday",opening_backup:true});
  for (const runs of [
    [failedBackup(), owner({id:13})], [owner({id:13,status:"queued"}),failedBackup()],
    [failedBackup(), failedBackup({id:13})], [failedBackup({run_attempt:2})],
    [failedBackup({created_at:"2026-12-16T03:42:02Z"})], [failedBackup({conclusion:"cancelled"})]
  ]) {
    const blocked = fixtures({runs, jobs:[failedPreflight()]});
    await ownerCheck(blocked);
    assert.equal(posts(blocked).length,0);
  }
});

test("no retry if private execution ran, status is uncertain or job evidence is missing", async () => {
  for (const steps of [[], [failedPreflight().steps[0]],
    [{name:"unknown",status:"completed",conclusion:"failure"},failedPreflight().steps[1]],
    ...["success","failure","cancelled",null].map(conclusion =>
       [failedPreflight().steps[0], {...failedPreflight().steps[1],conclusion}])]) {
    for (const run of [failedBackup(),owner({status:"completed",conclusion:"failure"})]) {
      const f = fixtures({runs:[run],jobs:[{...failedPreflight(),steps}]});
      assert.equal((await ownerCheck(f)).result,"unverified_upstox_failure");
      assert.equal(posts(f).length,0);
    }
  }
  const f = fixtures({runs:[failedBackup()], jobs:[failedPreflight()], jobsTotal:2});
  await assert.rejects(()=>ownerCheck(f), /complete job list/);
  assert.equal(posts(f).length,0);
});

test("a failed backup cannot replace itself before 09:12 or after the opening window", async () => {
  const start = time - 10*60000;
  const f = fixtures({runs:[failedBackup()],jobs:[failedPreflight()]});
  await ownerCheck(f,start+2*60000,{cron:"32 3 * * MON-FRI",scheduledTime:start});
  let expired=false;
  const fetcher=(url,opts)=>{
    if(url.includes("/jobs?")) expired=true;
    return f.fetcher(url,opts);
  };
  const result=await decideOwner(event,env,fetcher,()=>new Date(expired ? time+8*60000 : time));
  assert.equal(result.result,"outside_opening_window");
  assert.equal(posts(f).length,0);
});
