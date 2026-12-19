# Private Delivery replay for 18 December 2026

On 20 December IST, Cloudflare confirmed version 9a4324e9 of daily-scan-private-portal as active. It adds the replay section, an owner-only query, a signed one-time research write and a signed status check scoped to this archive. Live scan keys, schedules and engine are unchanged. The research write expires at midnight IST at the end of 20 December. Reading the saved archive has no expiry.

Use the [owner dashboard](https://scan-k7m4q9.pages.dev/owner?data=upstox-scan&mode=delivery&replay=2026-12-18#dashboard). The historical view uses Upstox daily data ending on Friday. The membership and tick sizes reflect the recovery dates and cannot guarantee the exact conditions of the missed live scan.

The only approved extra history retrieval is [run 50553854327](https://github.com/CM0077/daily-scan/actions/runs/50553854327). Do not rerun it or use it to populate production statistics, notifications, training or live results.

## Offline checks

In a temporary private folder use the pre-change Worker 4d0c3e36 export as base.mjs and copy this directory there. Run python build.py, node --check candidate.mjs, node testworker.mjs and node testui.mjs in order. The generated files are for local checking only. Run node testpage.mjs with the path of the private index.html template. The test fixture used dashboard.html transformed by the protected_html rules in share-key/prepare.py at revision 4a2f48a4367453be069703cf1c3c978b6c31bcdb. This is a local compatibility test. Never replace the active private template or worker with a repository copy.

## Verified result

The job succeeded on 20 December IST. The 70 BUY and WATCH rows matched the PDF. The private readback confirmed 500 constituents, 496 closing prices, 252 dated sessions to 18 December and the original historical PDF. The job compared the Delivery state before and after publication and found it unchanged. The one-time workflow was retired at 8d0f0201a25258a6f87e88355f457419cb471a61 and its branch tree again matches the starting revision. No market data or Worker exports are committed here.
