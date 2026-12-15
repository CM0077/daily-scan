// Cloudflare Cron-only fallback for the NSE PRO Screener. No public HTTP handler.
const REPO_ID = 1495913792;
const REPO_NAMES = new Set(["CM0077/nse-screener", "CM0077/daily-scan"]);
const REF = "professional-upgrade";
const WORKFLOW = "/workflows/screener.yml";
const CRON = "42 3 * * MON-FRI"; // 09:12 IST; primary remains 09:05.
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

export async function decide(event, env, fetcher = fetch, clock = () => new Date()) {
  if (![CRON, "42 3 * * 2-6"].includes(event.cron?.trim().toUpperCase())) return { result: "unexpected_trigger" };
  const scheduled = session(new Date(event.scheduledTime));
  const current = session(clock());
  const goodWindow = () => {
    const now = session(clock());
    return now.day === scheduled.day && now.minute >= 552 && now.minute < 560;
  };
  if (scheduled.week === 0 || scheduled.week === 6 || !goodWindow()) return { result: "outside_opening_window", day: current.day };

  const day = scheduled.day;
  if (!env.NSE_GITHUB_TOKEN) throw new Error("Missing NSE_GITHUB_TOKEN Worker secret");
  const headers = { "User-Agent": "nse-opening-backup/1.0", Accept: "application/vnd.github+json", Authorization: "Bearer " + env.NSE_GITHUB_TOKEN };
  const repo = await (await request(fetcher, "https://api.github.com/repositories/" + REPO_ID, "Resolve scanner repository", { headers, cache: "no-store" })).json();
  if (repo.id !== REPO_ID || !REPO_NAMES.has(repo.full_name)) throw new Error("Unexpected scanner repository identity");
  const API = "https://api.github.com/repos/" + repo.full_name + "/actions";
  const HOLIDAYS = "https://raw.githubusercontent.com/" + repo.full_name + "/refs/heads/" + REF + "/exchange_holidays.json";
  const holidays = await (await request(fetcher, HOLIDAYS, "NSE calendar", { cache: "no-store" })).json();
  if (!holidays || typeof holidays !== "object" || Array.isArray(holidays) ||
      !Object.keys(holidays).some(k => k.startsWith(day.slice(0, 4) + "-"))) return { result: "unverified_calendar", day };
  if (Object.hasOwn(holidays, day)) return { result: "market_holiday", day };
  const since = new Date(day + "T08:45:00+05:30").toISOString();
  const query = new URLSearchParams({ branch: REF, created: ">=" + since, per_page: "50" });
  const options = { headers, cache: "no-store" };
  const listing = await (await request(fetcher, API + WORKFLOW + "/runs?" + query, "List workflow runs", options)).json();
  if (!Array.isArray(listing.workflow_runs) || !Number.isInteger(listing.total_count) ||
      listing.total_count !== listing.workflow_runs.length) throw new Error("Cannot verify the complete run list");

  for (const run of listing.workflow_runs) {
    if (run.head_branch !== REF || !["schedule", "workflow_dispatch"].includes(run.event) ||
        session(new Date(run.created_at)).day !== day) continue;
    if (run.status !== "completed") return { result: "run_already_active", day, run_id: run.id };
    if (failed.has(run.conclusion)) continue;
    if (run.conclusion !== "success") return { result: "run_already_exists", day, run_id: run.id };
    if (!Number.isSafeInteger(run.id)) throw new Error("Invalid workflow run ID");
    const jobs = await (await request(fetcher, API + "/runs/" + run.id + "/jobs?per_page=50", "List workflow jobs", options)).json();
    if (!Array.isArray(jobs.jobs) || !Number.isInteger(jobs.total_count) ||
        jobs.total_count !== jobs.jobs.length) throw new Error("Cannot verify the complete job list");
    if (jobs.jobs.some(j => j.name === "screener" && j.conclusion === "success"))
      return { result: "opening_scan_already_ran", day, run_id: run.id };
  }
  if (!goodWindow()) return { result: "outside_opening_window", day };
  // No retry after POST: an ambiguous network failure could mean GitHub already accepted it.
  const dispatched = await request(fetcher, API + WORKFLOW + "/dispatches", "Dispatch workflow", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ ref: REF, inputs: { delivery_only: false } }),
  });
  const info = dispatched.status === 200 ? (await dispatched.json()) : {};
  return { result: "backup_dispatched", day, ...(Number.isSafeInteger(info.workflow_run_id) ? { run_id: info.workflow_run_id } : {}) };
}

export default {
  async scheduled(event, env) {
    console.log(JSON.stringify(await decide(event, env)));
  }
};
