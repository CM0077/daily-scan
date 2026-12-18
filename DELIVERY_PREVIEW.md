# Daytime Delivery preview (staged, not enabled)
 
On verified regular NSE sessions in Asia/Kolkata the logical checks are 09:30,
09:35, 09:45, 10:05, 10:45 and 12:05. The next doubled time is outside the
planned daytime window. A delayed invocation may start within its logical
five-minute slot, but it must use candles closed by the logical cutoff. Never
catch up a missed or already-recorded slot.
 
Keep the regular 16:10 confirmed Delivery run and 16:42 backup unchanged.
An intraday partial bar is assembled only from exact contiguous closed
five-minute Upstox candles since 09:15. Its volume is actual session volume so
far, not an extrapolation to the close. Coverage failure produces an explicit
unavailable preview. A preview is not a fresh confirmed BUY, logged exit, or
label for learning.
 
## Release gates
 
- Feed the scorer from the authenticated Upstox bridge only. Cache completed
  daily history and measure provider request usage and contention alongside
  the existing Intraday runner before enabling any fetch schedule.
- Use a distinct private storage key with session/slot idempotency and
  monotonic publication. Do not route through the confirmed Delivery
  publisher. Never update confirmed snapshots, signal history, hit rates,
  paper results, or PDFs with this payload.
- In the owner Delivery view only, render a separate titled provisional card
  with its observed slot and availability. Confirm stale data and rollovers
  are clearly labeled. Verify against the active portal, not the repository
  HTML alone. Then verify protected access and the confirmed closing report
  before enabling the scheduler.
 
This draft is the offline scoring and schedule core only. No new provider
calls, timers, routes, storage writes, or production UI are included.
