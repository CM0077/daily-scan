import test from "node:test";
import assert from "node:assert/strict";
import { decide } from "./worker.mjs";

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
      if (url.endsWith("exchange_holidays.json")) return Response.json(holidays);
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
  assert.match(f.calls[1][0], /CM0077\/daily-scan\/.*exchange_holidays\.json$/);
  assert.equal(f.calls[1][1].headers, undefined);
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

const ownerTime = Date.parse("2026-12-16T09:17:00+05:30");
const ownerEvent = { cron: "47 3 * * MON-FRI", scheduledTime: ownerTime };
const owner = (extra = {}) => run({display_title:"Upstox owner scanner (intraday)", ...extra});
const ownerCheck = (f, when = ownerTime, ev = ownerEvent) => decide(ev, env, f.fetcher, () => new Date(when));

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
  const weekend=Date.parse("2026-12-19T09:17:00+05:30");
  for (const [when,ev] of [
    [ownerTime-60000, ownerEvent],
    [ownerTime+3*60000, ownerEvent],
    [ownerTime+24*60*60000,ownerEvent],
    [ownerTime,{...ownerEvent,scheduledTime:time}],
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
    if(url.endsWith("exchange_holidays.json")) late=true;
    return f.fetcher(url,opts);
  };
  let late=false;
  const result=await decide(ownerEvent,env,fetcher,()=>new Date(ownerTime+(late?3*60000:0)));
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
