import calendarSources from "../../calendar_sources.json" with {type:"json"};
function dayBlock(day) {
  const dates=calendarSources[day.slice(0,4)]?.weekdays;
  if(!dates?.length || !dates.every(d=>localHolidays[d])) return "unverified_calendar";
  return Object.hasOwn(localHolidays,day) ? "market_holiday" : null;
}
// Daily Scan cron fallback. No public HTTP handler.
import localHolidays from "../../exchange_holidays.json" with { type: "json" };
const REPO_ID = 1495913792;
const REPO_NAMES = new Set(["CM0077/nse-screener", "CM0077/daily-scan"]);
const REF = "professional-upgrade";
const WORKFLOW = "/workflows/screener.yml";
const CRON = "42 3 * * MON-FRI"; // 09:12 IST; primary remains 09:05.
const UPSTOX_WORKFLOW = "/workflows/upstox-owner.yml";
const UPSTOX_PRIMARY_TITLE = "Upstox owner scanner (intraday)";
const UPSTOX_BACKUP_TITLE = "Upstox owner scanner (intraday backup)";
const UPSTOX_NOT_OPENING = new Set([
  "Upstox owner scanner (delivery)",
  "Upstox owner scanner (close)",
  "Upstox owner scanner (intraday manual)",
]);
const offset = 330 * 60 * 1000;
const failed = new Set(["failure", "startup_failure", "timed_out", "cancelled", "action_required", "stale"]);

function session(date) {
  const local = new Date(+date + offset);
  return {
    day: local.toISOString().slice(0, 10),
    week: local.getUTCDay(),
    minute: local.getUTCHours() * 60 + local.getUTCMinutes(),
  };
}

async function request(fetcher, url, label, init = {}) {
  // Never follow a redirect while sending a credential.
  const res = await fetcher(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(7500) });
  if (!res.ok) throw new Error(label + " returned HTTP " + res.status);
  return res;
}

// Only recover failures that unambiguously stopped before private execution.
// A missing or reordered job, cancellation, or ambiguous outcome is not proof.
function failedBeforeScan(jobs) {
  if (jobs.length !== 1) return false;
  const [job] = jobs;
  if (job.name !== "Scan privately with Upstox only" || job.status !== "completed" ||
      job.conclusion !== "failure" || !Array.isArray(job.steps)) return false;
  const publish = job.steps.filter(step => step.name === "Run and publish to the owner-only view");
  if (publish.length !== 1 || publish[0].status !== "completed" || publish[0].conclusion !== "skipped")
    return false;
  const preflight = new Set(["Run actions/checkout@v4", "Run actions/setup-python@v5",
    "Install scanner requirements", "Require dated stock coverage evidence", "Validate rules without live credentials"]);
  return job.steps.slice(0, job.steps.indexOf(publish[0])).some(step =>
    preflight.has(step.name) && step.status === "completed" && step.conclusion === "failure");
}

async function decideFor(event, env, fetcher, clock, upstox) {
  const cron = event.cron?.trim().toUpperCase();
  const early = upstox && ["32 3 * * MON-FRI","32 3 * * 2-6"].includes(cron);
  const start = early ? 542 : 552;
  if (!early && ![CRON, "42 3 * * 2-6"].includes(cron)) return { result: "unexpected_trigger" };
  const workflow = upstox ? UPSTOX_WORKFLOW : WORKFLOW;
  const scheduled = session(new Date(event.scheduledTime));
  const current = session(clock());
  const goodWindow = () => {
    const now = session(clock());
    return now.day === scheduled.day && now.minute >= start && now.minute < (early ? 550 : 560);
  };
  if (scheduled.week === 0 || scheduled.week === 6 || (upstox && scheduled.minute !== start) || !goodWindow()) return { result: "outside_opening_window", day: current.day };

  const day = scheduled.day;
  if (dayBlock(day)) return {result: dayBlock(day), day};
  if (!env.NSE_GITHUB_TOKEN) throw new Error("Missing NSE_GITHUB_TOKEN Worker secret");
  const headers = { "User-Agent": "nse-opening-backup/1.0", Accept: "application/vnd.github+json", Authorization: "Bearer " + env.NSE_GITHUB_TOKEN };
  const repo = await (await request(fetcher, "https://api.github.com/repositories/" + REPO_ID, "Resolve scanner repository", { headers, cache: "no-store" })).json();
  if (repo.id !== REPO_ID || !REPO_NAMES.has(repo.full_name)) throw new Error("Unexpected scanner repository identity");
  const API = "https://api.github.com/repos/" + repo.full_name + "/actions";
  const HOLIDAYS = "https://api.github.com/repos/" + repo.full_name + "/contents/exchange_holidays.json?ref=" + REF;
  if (upstox && !goodWindow()) return { result: "outside_opening_window", day };
  // A private repo requires the Contents API. The dispatch token may only
  // have Actions access. The scanner also checks the calendar on checkout.
  let holidays;
  try {
    const res = await request(fetcher, HOLIDAYS, "NSE calendar", {
      headers: { ...headers, Accept: "application/vnd.github.raw+json" }, cache: "no-store",
    });
    holidays = await res.json();
  } catch (err) {
    if (!["NSE calendar returned HTTP 403", "NSE calendar returned HTTP 404"].includes(err.message)) throw err;
    holidays = localHolidays;
  }
  // A stale remote calendar may omit the new year. Never reopen a local closure.
  if (holidays && typeof holidays==="object" && !Array.isArray(holidays) &&
      Object.keys(holidays).some(k=>/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(k))) {
    holidays={...localHolidays,...holidays};
  }
  if (!holidays || typeof holidays !== "object" || Array.isArray(holidays) ||
      !Object.keys(holidays).some(k => k.startsWith(day.slice(0, 4) + "-"))) return { result: "unverified_calendar", day };
  if (Object.hasOwn(holidays, day)) return { result: "market_holiday", day };
  const since = new Date(day + "T08:45:00+05:30").toISOString();
  const query = new URLSearchParams({ branch: REF, created: ">=" + since, per_page: "50" });
  const options = { headers, cache: "no-store" };
  if (upstox && !goodWindow()) return { result: "outside_opening_window", day };
  const listing = await (await request(fetcher, API + workflow + "/runs?" + query, "List workflow runs", options)).json();
  if (!Array.isArray(listing.workflow_runs) || !Number.isInteger(listing.total_count) ||
      listing.total_count !== listing.workflow_runs.length) throw new Error("Cannot verify the complete run list");

  let recoveringEarlyBackup = false;
  for (const run of listing.workflow_runs) {
    if (run.head_branch !== REF || !["schedule", "workflow_dispatch"].includes(run.event) ||
        session(new Date(run.created_at)).day !== day) continue;
    if (upstox) {
      if (UPSTOX_NOT_OPENING.has(run.display_title)) continue;
      if (run.display_title !== UPSTOX_PRIMARY_TITLE && run.display_title !== UPSTOX_BACKUP_TITLE)
        return { result: "unverified_upstox_run_mode", day };
      if (!Number.isSafeInteger(run.id)) throw new Error("Invalid workflow run ID");
    }
    if (run.status !== "completed") return { result: "run_already_active", day, run_id: run.id };
    const failure = failed.has(run.conclusion);
    if (failure && !upstox) continue;
    if (failure && run.display_title === UPSTOX_BACKUP_TITLE) {
      const minute = session(new Date(run.created_at)).minute;
      // Only the 09:12 check may replace one failed 09:02 backup, once.
      if (early || recoveringEarlyBackup || run.event !== "workflow_dispatch" || minute < 542 || minute >= 552)
        return { result: "backup_already_attempted", day, run_id: run.id };
      recoveringEarlyBackup = true;
    }
    if (run.conclusion !== "success" && (!failure || run.conclusion !== "failure" || run.run_attempt !== 1))
      return { result: "run_already_exists", day, run_id: run.id };
    if (!Number.isSafeInteger(run.id)) throw new Error("Invalid workflow run ID");
    if (upstox && !goodWindow()) return { result: "outside_opening_window", day };
    const jobs = await (await request(fetcher, API + "/runs/" + run.id + "/jobs?per_page=50", "List workflow jobs", options)).json();
    if (!Array.isArray(jobs.jobs) || !Number.isInteger(jobs.total_count) ||
        jobs.total_count !== jobs.jobs.length) throw new Error("Cannot verify the complete job list");
    if (failure) {
      if (failedBeforeScan(jobs.jobs)) continue;
      return { result: "unverified_upstox_failure", day, run_id: run.id };
    }
    if (upstox && !jobs.jobs.some(j => j.name === "Scan privately with Upstox only" && j.conclusion === "success"))
      return { result: "unverified_upstox_opening_job", day, run_id: run.id };
    if (jobs.jobs.some(j => j.name === (upstox ? "Scan privately with Upstox only" : "screener") && j.conclusion === "success"))
      return { result: "opening_scan_already_ran", day, run_id: run.id };
  }
  if (!goodWindow()) return { result: "outside_opening_window", day };
  // No retry after POST: an ambiguous network failure could mean GitHub already accepted it.
  const dispatched = await request(fetcher, API + workflow + "/dispatches", "Dispatch workflow", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ ref: REF, inputs: upstox ? { mode: "intraday", opening_backup: true } : { delivery_only: false } }),
  });
  const info = dispatched.status === 200 ? (await dispatched.json()) : {};
  return { result: "backup_dispatched", day, ...(recoveringEarlyBackup ? { recovered_preflight: true } : {}), ...(Number.isSafeInteger(info.workflow_run_id) ? { run_id: info.workflow_run_id } : {}) };
}

// Keep the original Yahoo decision contract for callers and regression tests.
export function decide(event, env, fetcher = fetch, clock = () => new Date()) {
  return decideFor(event, env, fetcher, clock, false);
}

export function decideOwner(event, env, fetcher = fetch, clock = () => new Date()) {
  return decideFor(event, env, fetcher, clock, true);
}

export async function openingChecks(event, env, fetcher = fetch, clock = () => new Date()) {
  const results = await Promise.allSettled([
    decide(event, env, fetcher, clock),
    decideOwner(event, env, fetcher, clock),
  ]);
  return results.map((r, i) => {
    const scanner = i === 0 ? "yahoo" : "upstox";
    if (r.status === "fulfilled") return { scanner, ...r.value };
    const reason = r.reason?.message ?? "";
    // Log only known internal status messages. A rejected fetch may contain
    // sensitive details and an ambiguous POST must not trigger a retry.
    const safe = /^(?:(?:Resolve scanner repository|NSE calendar|List workflow runs|List workflow jobs|Dispatch workflow) returned HTTP \d{3}|Cannot verify the complete (?:run|job) list|Unexpected scanner repository identity|Invalid workflow run ID|Missing NSE_GITHUB_TOKEN Worker secret)$/.test(reason);
    return { scanner, result: "check_failed", reason: safe ? reason : "GitHub or network verification failed" };
  });
}

export default {
  async scheduled(event, env, ctx, transport = fetch) {
    const cron = event.cron?.trim().toUpperCase();
    if (["12,48 10 * * MON-FRI", "12,48 10 * * 2-6"].includes(cron)) {
      const at = session(new Date(event.scheduledTime));
      const now = session(new Date());
      if (at.day !== now.day || at.week === 0 || at.week === 6 ||
          ![942,978].includes(at.minute) || now.minute < at.minute || now.minute > at.minute + 10) return;
      if(dayBlock(at.day)) return;
      const mode = at.minute === 942 ? "close" : "delivery";
      if (!env.NSE_GITHUB_TOKEN) throw new Error("Missing owner backup credential");
      const url = "https://api.github.com/repos/CM0077/daily-scan/actions/workflows/upstox-owner.yml/dispatches";
      await request(transport, url, "Dispatch workflow", {
        method: "POST",
        headers: { "User-Agent": "upstox-report-backup", "Content-Type": "application/json",
          Authorization: "Bearer " + env.NSE_GITHUB_TOKEN },
        body: JSON.stringify({ ref: REF, inputs: { mode, report_backup: at.day } })
      });
      console.log("Owner report check submitted", mode);
      return;
    }
    if (["32 3 * * MON-FRI","32 3 * * 2-6"].includes(cron)) {
      const result = await decideOwner(event,env,transport);
      console.log(JSON.stringify({scanner:"upstox",...result}));
      return;
    }
    for (const result of await openingChecks(event, env, transport)) {
      const log = result.result === "check_failed" ? console.error : console.log;
      log(JSON.stringify(result));
    }
  }
};
