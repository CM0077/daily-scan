import test from "node:test";
import assert from "node:assert/strict";
import { decideOwner, openingChecks, decideReportBackup } from "./worker.mjs";

const time = Date.parse("2026-12-16T09:12:00+05:30");
const event = { cron: "42 3 * * MON-FRI", scheduledTime: time };
const env = { SCAN_REPOSITORY_ID: "123456", SCAN_REPOSITORY: "example/daily-scan", SCAN_PREVIOUS_REPOSITORY: "example/legacy-project", NSE_GITHUB_TOKEN: "not-a-real-token" };
const run = (extra = {}) => ({
  id: 12, head_branch: "professional-upgrade", event: "schedule",
  created_at: "2026-12-16T03:35:00Z", status: "in_progress", ...extra,
});

function fixtures({ runs = [], holidays = {"2026-12-25":"Christmas"}, post = 204,
  total = runs.length, jobs = [], jobsTotal = jobs.length, repoName = "example/daily-scan", repoId = 123456 } = {}) {
  const calls = [];
  return {
    calls,
    async fetcher(url, opts) {
      calls.push([url, opts]);
      if (url === "https://api.github.com/repositories/123456") return Response.json({ id: repoId, full_name: repoName });
      if (url.endsWith("/contents/calendar_dates.json?ref=professional-upgrade")) return Response.json(holidays);
      if (url.includes("/jobs?")) return Response.json({total_count:jobsTotal, jobs});
      if (url.includes("/runs?")) return Response.json({total_count:total, workflow_runs:runs});
      if (url.endsWith("/dispatches")) return post === 200
        ? Response.json({ workflow_run_id: 42 }) : new Response(null, { status: post });
      throw Error("unexpected URL");
    }
  };
}
const check = (f, when = time, config = env) => decideOwner(event, config, f.fetcher, () => new Date(when));
const posts = f => f.calls.filter(([, o]) => o.method === "POST");

const ownerTime = time;
const ownerEvent = event;
const owner = (extra = {}) => run({display_title:"Upstox owner scanner (intraday)", ...extra});
const ownerCheck = (f, when = ownerTime, ev = ownerEvent) => decideOwner(ev, env, f.fetcher, () => new Date(when));

test("owner opening fallback targets only Upstox Intraday with watch input", async () => {
  const f = fixtures({runs:[
    owner({display_title:"Upstox owner scanner (delivery)",event:"workflow_dispatch"}),
    owner({display_title:"Upstox owner scanner (close)",event:"workflow_dispatch"}),
    owner({display_title:"Upstox owner scanner (intraday manual)",event:"workflow_dispatch"}),
    owner({status:"completed",conclusion:"failure"}),
  ]});
  assert.equal((await ownerCheck(f)).result,"backup_dispatched");
  assert.equal(posts(f).length,1);
  const [[url, opts]]=posts(f);
  assert.match(url,/\/actions\/workflows\/upstox-owner\.yml\/dispatches$/);
  assert.deepEqual(JSON.parse(opts.body),{ref:"professional-upgrade",inputs:{mode:"intraday",opening_backup:true}});
  assert.equal(f.calls.some(([url])=>url.includes("/workflows/scheduled-run.yml")),false);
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
  const attempted=fixtures({runs:[owner({display_title:"Upstox owner scanner (intraday backup)",event:"workflow_dispatch",status:"completed",conclusion:"failure"})]});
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
    if(url.endsWith("/contents/calendar_dates.json?ref=professional-upgrade")) late=true;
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

import worker from "./worker.mjs";
test("after-close backups dispatch only dated owner checks, never shared workflows", async () => {
  const RealDate=Date, prev=globalThis.fetch;
  try {
    for (const [clock,mode] of [["15:42","close"],["16:18","delivery"],["15:30",null]]) {
      const start=RealDate.parse("2026-12-16T"+clock+":00+05:30");
      globalThis.Date=class extends RealDate { constructor(...args){ super(...(args.length?args:[start])); } };
      const f=fixtures();
      globalThis.fetch=f.fetcher;
      await worker.scheduled({cron:"12,48 10 * * MON-FRI",scheduledTime:start},env);
      assert.equal(f.calls.length,mode?3:0);
      const submitted=posts(f);
      assert.equal(submitted.length,mode?1:0);
      if (mode) {
        assert.equal(submitted[0][0],"https://api.github.com/repos/example/daily-scan/actions/workflows/upstox-owner.yml/dispatches");
        assert.deepEqual(JSON.parse(submitted[0][1].body).inputs,{mode,report_backup:"2026-12-16"});
      }
    }
  } finally { globalThis.Date=RealDate;globalThis.fetch=prev; }
});

test("a missing scanner target cannot issue a request", async () => {
  const f=fixtures();
  await assert.rejects(()=>check(f,time,{NSE_GITHUB_TOKEN:"synthetic",SCAN_REPOSITORY_ID:-1}),/repository is not configured/);
  assert.equal(f.calls.length,0);
});

test("private calendar permissions fall back to bundled verified year, never an unverified year", async()=> {
 const f=fixtures(); const fetcher=(url,opts)=>url.includes('/contents/calendar_dates.json?')?new Response(null,{status:404}):f.fetcher(url,opts);
 const state=await decideOwner(event,env,fetcher,()=>new Date(time));
 assert.equal(state.result,'backup_dispatched'); assert.equal(posts(f).length,1);
 const future=Date.parse("2027-01-05T09:12:00+05:30");
 const f2=fixtures();
 const checkFuture=await decideOwner({...event,scheduledTime:future},env,(url,opts)=>url.includes('/contents/calendar_dates.json?')?new Response(null,{status:403}):f2.fetcher(url,opts),()=>new Date(future));
 assert.equal(checkFuture.result,'unverified_calendar'); assert.equal(posts(f2).length,0);
});

const reportAt = Date.parse("2026-12-17T15:42:00+05:30");
const reportEvent = at => ({cron:"12,48 10 * * MON-FRI",scheduledTime:at});
const reportCheck = (f,at=reportAt) => decideReportBackup(reportEvent(at),env,f.fetcher,()=>new Date(at));

test("dated close and delivery report fallback retain their existing dispatches",async()=>{
  for(const [mode,at] of [["close",reportAt],["delivery",reportAt+36*60000]]){
    const f=fixtures();
    assert.deepEqual(await reportCheck(f,at),{result:"report_check_submitted",mode,day:"2026-12-17"});
    assert.equal(posts(f).length,1);
    assert.deepEqual(JSON.parse(posts(f)[0][1].body),{ref:"professional-upgrade",inputs:{mode,report_backup:"2026-12-17"}});
  }
});
test("report backup never dispatches on NSE holidays or unknown calendar years",async()=>{
  const christmas=Date.parse("2026-12-25T15:42:00+05:30");
  const f=fixtures();
  assert.deepEqual(await reportCheck(f,christmas),{result:"market_holiday",day:"2026-12-25"});
  assert.equal(posts(f).length,0);
  const deny=fixtures();
  const fetcher=(u,o)=>u.includes("/contents/")?new Response(null,{status:403}):deny.fetcher(u,o);
  assert.equal((await decideReportBackup(reportEvent(christmas),env,fetcher,()=>new Date(christmas))).result,"market_holiday");
  assert.equal(posts(deny).length,0);
  const wrongYear=fixtures({holidays:{"2025-12-25":"Christmas"}});
  assert.equal((await reportCheck(wrongYear)).result,"unverified_calendar");
  assert.equal(posts(wrongYear).length,0);
});
test("report backup refuses mismatched repo ID and a calendar call past its deadline",async()=>{
  const wrong=fixtures({repoId:123457});
  await assert.rejects(()=>reportCheck(wrong),/Unexpected scanner repository identity/);
  assert.equal(posts(wrong).length,0);
  const late=fixtures();let now=reportAt;
  const fetcher=(u,o)=>{if(u.includes("/contents/"))now+=11*60000;return late.fetcher(u,o);};
  assert.equal((await decideReportBackup(reportEvent(reportAt),env,fetcher,()=>new Date(now))).result,"outside_report_window");
  assert.equal(posts(late).length,0);
});
