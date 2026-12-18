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

## Release check: request contention

Do not enable independent one-request-per-symbol candle scans. For example, in a rolling 09:30–10:00 IST window there are three Delivery checks and two existing Intraday scans. A cold design with 500 equities plus Nifty for each Delivery check and 270 equities for each Intraday scan models at least 2,043 calls before histories or retries if each pass finishes promptly. The same slot-count model can exceed 2,300 in another rolling 30-minute window. These figures are estimates, not measured live usage. Upstox documents 2,000 standard requests per 30 minutes and 500 per minute.

Evaluate batched, authenticated Upstox full quotes against retained five-minute-candle fixtures before adopting them. Bulk quotes support up to 500 instruments per request. They are snapshots, so record their real provider capture timestamps and fail closed on stale or outside-slot data; do not present them as exact closed five-minute candles. Reuse cached completed daily history, and measure combined demand under the existing scanner with throttling and a reserved Intraday budget before enabling any new production timer. Do not alter the confirmed Delivery publisher.

References: [Upstox rate limits](https://upstox.com/developer/api-documentation/rate-limiting/) and [Full Market Quotes V3](https://upstox.com/developer/api-documentation/get-full-market-quote-v3/).
