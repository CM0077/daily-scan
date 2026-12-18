// Cloudflare Cron-only fallback for the Project Workspace. No public HTTP handler.
function target(env) {
  const id = Number(env.SCAN_REPOSITORY_ID ?? 1495913792);
  const name = env.SCAN_REPOSITORY || "CM0077/daily-scan";
  const previous = env.SCAN_PREVIOUS_REPOSITORY || "";
  const valid = value => /^[a-zA-Z0-9-]+\/[a-zA-Z0-9_-]+$/.test(value);
  if (!Number.isSafeInteger(id) || id <= 0 || !valid(name) || (previous && !valid(previous)))
    throw new Error("Scanner repository is not configured");
  return {id,name,names:new Set(previous ? [name,previous] : [name])};
}
const REF = "professional-upgrade";
const CRON = "42 3 * * MON-FRI"; // 09:12 IST; primary at 08:49.
const UPSTOX_WORKFLOW = "/workflows/upstox-owner.yml";
const UPSTOX_PRIMARY_TITLE = "Upstox owner scanner (intraday)";
const UPSTOX_BACKUP_TITLE = "Upstox owner scanner (intraday backup)";
const UPSTOX_NOT_OPENING = new Set([
  "Upstox owner scanner (delivery)",
  "Upstox owner scanner (close)",
  "Upstox owner scanner (intraday manual)",
]);
const verifiedCalendar = Object.freeze({"2026-01-26":"Republic Day","2026-03-03":"Holi","2026-03-26":"Ram Navami","2026-03-31":"Mahavir Jayanti","2026-04-03":"Good Friday","2026-04-14":"Ambedkar Jayanti","2026-05-01":"Maharashtra Day","2026-05-28":"Bakri Id","2026-06-26":"Muharram","2026-09-14":"Ganesh Chaturthi","2026-10-02":"Gandhi Jayanti","2026-10-20":"Dussehra","2026-11-10":"Diwali Balipratipada","2026-11-24":"Guru Nanak Jayanti","2026-12-25":"Christmas"});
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

async function verifiedRoute(day, env, fetcher, inWindow) {
  if (!env.NSE_GITHUB_TOKEN) throw new Error("Missing NSE_GITHUB_TOKEN Worker secret");
  const {id, names} = target(env);
  const headers = { "User-Agent": "workspace-backup/1.0", Accept: "application/vnd.github+json", Authorization: "Bearer " + env.NSE_GITHUB_TOKEN };
  const options = { headers, cache: "no-store" };
  const repo = await (await request(fetcher, "https://api.github.com/repositories/" + id, "Resolve scanner repository", options)).json();
  if (repo.id !== id || !names.has(repo.full_name)) throw new Error("Unexpected scanner repository identity");
  if (!inWindow()) return { result: "outside_window", day };
  const root = "https://api.github.com/repos/" + repo.full_name;
  let holidays;
  // The scoped dispatcher can lack Contents read; retain an approved calendar for that case.
  try {
    holidays = await (await request(fetcher, root + "/contents/calendar_dates.json?ref=" + REF, "NSE calendar", { headers: {...headers, Accept:"application/vnd.github.raw+json"}, cache: "no-store" })).json();
  } catch (error) {
    if (!["NSE calendar returned HTTP 403","NSE calendar returned HTTP 404"].includes(error?.message)) throw error;
    holidays = verifiedCalendar;
  }
  if (!holidays || typeof holidays !== "object" || Array.isArray(holidays) ||
      !Object.keys(holidays).some(k => k.startsWith(day.slice(0, 4) + "-"))) return { result: "unverified_calendar", day };
  if (Object.hasOwn(holidays, day)) return { result: "market_holiday", day };
  return { API: root + "/actions", headers, options };
}

export async function decideOwner(event, env, fetcher = fetch, clock = () => new Date()) {
  const cron = event.cron?.trim().toUpperCase();
  if (![CRON, "42 3 * * 2-6"].includes(cron)) return { result: "unexpected_trigger" };
  const workflow = UPSTOX_WORKFLOW;
  const scheduled = session(new Date(event.scheduledTime));
  const current = session(clock());
  const goodWindow = () => {
    const now = session(clock());
    return now.day === scheduled.day && now.minute >= 552 && now.minute < 560;
  };
  if (scheduled.week === 0 || scheduled.week === 6 || (scheduled.minute !== 552) || !goodWindow()) return { result: "outside_opening_window", day: current.day };

  const day = scheduled.day;
  const gate = await verifiedRoute(day, env, fetcher, goodWindow);
  if (gate.result) return gate.result === "outside_window" ? { result: "outside_opening_window", day } : gate;
  const { API, headers, options } = gate;
  const since = new Date(day + "T08:45:00+05:30").toISOString();
  const query = new URLSearchParams({ branch: REF, created: ">=" + since, per_page: "50" });
  if (!goodWindow()) return { result: "outside_opening_window", day };
  const listing = await (await request(fetcher, API + workflow + "/runs?" + query, "List workflow runs", options)).json();
  if (!Array.isArray(listing.workflow_runs) || !Number.isInteger(listing.total_count) ||
      listing.total_count !== listing.workflow_runs.length) throw new Error("Cannot verify the complete run list");

  for (const run of listing.workflow_runs) {
    if (run.head_branch !== REF || !["schedule", "workflow_dispatch"].includes(run.event) ||
        session(new Date(run.created_at)).day !== day) continue;
    {
      if (UPSTOX_NOT_OPENING.has(run.display_title)) continue;
      if (run.display_title !== UPSTOX_PRIMARY_TITLE && run.display_title !== UPSTOX_BACKUP_TITLE)
        return { result: "unverified_upstox_run_mode", day };
      if (!Number.isSafeInteger(run.id)) throw new Error("Invalid workflow run ID");
      // A repeated invocation never tries a second backup even if the first
      // became visible and then failed. A known failed primary may be replaced.
      if (run.display_title === UPSTOX_BACKUP_TITLE && run.status === "completed" && failed.has(run.conclusion))
        return { result: "backup_already_attempted", day, run_id: run.id };
    }
    if (run.status !== "completed") return { result: "run_already_active", day, run_id: run.id };
    if (failed.has(run.conclusion)) continue;
    if (run.conclusion !== "success") return { result: "run_already_exists", day, run_id: run.id };
    if (!Number.isSafeInteger(run.id)) throw new Error("Invalid workflow run ID");
    if (!goodWindow()) return { result: "outside_opening_window", day };
    const jobs = await (await request(fetcher, API + "/runs/" + run.id + "/jobs?per_page=50", "List workflow jobs", options)).json();
    if (!Array.isArray(jobs.jobs) || !Number.isInteger(jobs.total_count) ||
        jobs.total_count !== jobs.jobs.length) throw new Error("Cannot verify the complete job list");
    if (!jobs.jobs.some(j => j.name === "Scan privately with Upstox only"))
      return { result: "unverified_upstox_opening_job", day, run_id: run.id };
    if (jobs.jobs.some(j => j.name === "Scan privately with Upstox only" && j.conclusion === "success"))
      return { result: "opening_scan_already_ran", day, run_id: run.id };
  }
  if (!goodWindow()) return { result: "outside_opening_window", day };
  // No retry after POST: an ambiguous network failure could mean GitHub already accepted it.
  const dispatched = await request(fetcher, API + workflow + "/dispatches", "Dispatch workflow", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ ref: REF, inputs: { mode: "intraday", opening_backup: true } }),
  });
  const info = dispatched.status === 200 ? (await dispatched.json()) : {};
  return { result: "backup_dispatched", day, ...(Number.isSafeInteger(info.workflow_run_id) ? { run_id: info.workflow_run_id } : {}) };
}

export async function openingChecks(event, env, fetcher = fetch, clock = () => new Date()) {
  const results = await Promise.allSettled([
    decideOwner(event, env, fetcher, clock),
  ]);
  return results.map(r => {
    const scanner = "upstox";
    if (r.status === "fulfilled") return { scanner, ...r.value };
    const reason = r.reason?.message ?? "";
    // Log only known internal status messages. A rejected fetch may contain
    // sensitive details and an ambiguous POST must not trigger a retry.
    const safe = /^(?:(?:Resolve scanner repository|NSE calendar|List workflow runs|List workflow jobs|Dispatch workflow) returned HTTP \d{3}|Cannot verify the complete (?:run|job) list|Unexpected scanner repository identity|Invalid workflow run ID|Missing NSE_GITHUB_TOKEN Worker secret)$/.test(reason);
    return { scanner, result: "check_failed", reason: safe ? reason : "GitHub or network verification failed" };
  });
}

export async function decideReportBackup(event, env, fetcher = fetch, clock = () => new Date()) {
  const cron = event.cron?.trim().toUpperCase();
  if (!["12,48 10 * * MON-FRI", "12,48 10 * * 2-6"].includes(cron)) return { result: "unexpected_trigger" };
  const at = session(new Date(event.scheduledTime));
  const mode = at.minute === 942 ? "close" : "delivery";
  const inWindow = () => {
    const now = session(clock());
    return at.day === now.day && at.week !== 0 && at.week !== 6 &&
      [942,978].includes(at.minute) && now.minute >= at.minute && now.minute <= at.minute + 10;
  };
  if (!inWindow()) return { result: "outside_report_window", day: at.day };
  const gate = await verifiedRoute(at.day, env, fetcher, inWindow);
  if (gate.result === "outside_window" || !inWindow()) return { result: "outside_report_window", day: at.day };
  if (gate.result) return gate;
  // This dispatch is only a request. The Workflow rechecks the dated receipt before scanning.
  await request(fetcher, gate.API + UPSTOX_WORKFLOW + "/dispatches", "Dispatch workflow", {
    method: "POST",
    headers: { ...gate.headers, "Content-Type": "application/json" },
    body: JSON.stringify({ ref: REF, inputs: { mode, report_backup: at.day } }),
  });
  return { result: "report_check_submitted", mode, day: at.day };
}

export default {
  async scheduled(event, env) {
    const report = await decideReportBackup(event, env);
    if (report.result !== "unexpected_trigger") {
      console.log(JSON.stringify(report));
      return;
    }
    for (const result of await openingChecks(event, env)) {
      const log = result.result === "check_failed" ? console.error : console.log;
      log(JSON.stringify(result));
    }
  }
};

// Internal service only. Never expose a dispatch route on the default Worker.
// Limit both the destination and payload even when called by another Worker.
export async function hybridDispatch(req, env, fetcher=fetch, clock=()=>new Date()) {
  const u = new URL(req.url);
  if (req.method !== 'POST' || u.origin !== 'https://dispatch.invalid' || u.search ||
      !['/ready', '/dispatch'].includes(u.pathname)) return new Response(null,{status:404});
  if (!env.NSE_GITHUB_TOKEN) return new Response(null,{status:503});
  if (u.pathname === '/ready') return new Response(null,{status:204});
  const {day,mode} = await req.json();
  const allowed = () => {
    const at = session(clock());
    return day === at.day && day.startsWith('2026-') && !Object.hasOwn(verifiedCalendar,day) &&
      at.week > 0 && at.week < 6 && at.minute < 1020 &&
      (mode === 'intraday' ? at.minute >= 552 && at.minute < 871 :
        mode === 'close' ? at.minute >= 936 : mode === 'delivery' && at.minute >= 972);
  };
  if (!allowed()) return new Response(null,{status:409});
  const root = 'https://api.github.com/repos/CM0077/daily-scan';
  const headers = {'User-Agent':'DailyScanHybrid/1.0',Accept:'application/vnd.github+json',
    Authorization:'Bearer '+env.NSE_GITHUB_TOKEN};
  const repo = await (await request(fetcher, root, 'Private repository', {headers,cache:'no-store'})).json();
  if (repo.id !== 1495913792 || repo.private !== true || repo.default_branch !== REF ||
      repo.full_name !== 'CM0077/daily-scan') return new Response(null,{status:409});
  if (!allowed()) return new Response(null,{status:409});
  await request(fetcher, root + '/actions/workflows/hybrid-cloud.yml/dispatches', 'Cloud fallback', {
    method:'POST', headers:{...headers,'Content-Type':'application/json'},
    body:JSON.stringify({ref:REF,inputs:{mode,day}}),
  });
  return new Response(null,{status:204});
}
