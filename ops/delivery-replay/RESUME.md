# On-demand Delivery charts

On 20 December 2026 IST, Cloudflare confirmed cc8755bb as active on daily-scan-private-portal. This replaces 330340a1. The only new data access is through the signed-in owner lookup, using the existing read-only Upstox connection and the owner feed check limit. No scheduler, new secrets, write route, public feed, order access or changes to the engine. The temporary replay writer remains retired.

The selected Delivery session defines the end of all three charts. Existing saved data is preferred. The archived daily history is filtered by symbol and date and checked for overlapping price conflicts. Missing ranges can be loaded for one selected EQ stock from Upstox. Day charts use completed five-minute candle ends. The other two charts use daily closes or the published weekly series for the year. No filling across missing intraday intervals. The Friday replay 1D control requests only that day's data when selected. Missing data or unmapped securities can still have gaps. Requests are deduplicated within the open page.

The signed-in check used the 17 December MEDANTA lookup and the 18 December replay. Verified the normal view had 75 intraday samples, 22 monthly samples and 248 annual samples. The independent replay day had 75 samples. The normal session dates returned after leaving replay. No stock scans or report regeneration were run.

To reproduce the offline checks in a private temporary copy, use the original base Worker export and template described below. Pass the path to this branch's directory_index.csv to python build.py. Run node --check candidate.mjs, node testworker.mjs, node testui.mjs, node testpage.mjs private.fixture.html, node testlinks.mjs and node testcharts.mjs. Never include generated live Worker bundles or user records in Git.

# Direct Groww stock links

Cloudflare confirmed version 330340a1 of daily-scan-private-portal as active on 20 December IST. The private dashboard now links stock names and tickers directly to Groww in new tabs. View opens details in Daily Scan. Green means BUY, yellow covers WATCH, WAIT and stocks without a current decision, and red covers DO NOT BUY, a rejection or a recorded exit. Historical colours refer to the selected record. The stock directory is unchanged. Unknown symbols without a verified destination remain plain text.

The final signed-in UI check compared both names on 500 replay rows against the stock directory. All 1,000 anchors matched, with 500 distinct direct destinations. The CHOICEIN link opened the Choice International page. The recorded exit and WAIT cases matched between the live lookup options and details. The View control changed the chart without navigating. Tested history and paper tables in both modes. No PDF edits or live market data updates.

Use the offline checks below, followed by node testlinks.mjs after testpage.mjs. Use a private temporary folder. Generated fixtures and the complete Worker export do not belong in this repository. The notes below describe the original replay release.

# Private Delivery replay for 18 December 2026

On 20 December IST, Cloudflare confirmed read-only version 4bd0cb4a of daily-scan-private-portal as active. The patch adds an owner-only date query and an optional historical view. Version 9a4324e9 was used temporarily to validate and write the archive. The final version removes both the temporary writer and its status check. Live scan keys, research reports, schedules and the engine are unchanged.

Use the [owner dashboard](https://scan-k7m4q9.pages.dev/owner?data=upstox-scan&mode=delivery&replay=2026-12-18#dashboard). The historical view uses Upstox daily data ending on Friday. The membership and tick sizes reflect the recovery dates and cannot guarantee the exact conditions of the missed live scan.

The only approved extra history retrieval is [run 50553854327](https://github.com/CM0077/daily-scan/actions/runs/50553854327). Do not rerun it or use it to populate production statistics, notifications, training or live results.

## Offline checks

In a temporary private folder use the pre-change Worker 4d0c3e36 export as base.mjs and copy this directory there. Run python build.py, node --check candidate.mjs, node testworker.mjs and node testui.mjs in order. The generated files are for local checking only. Run node testpage.mjs with the path of the private index.html template. The test fixture used dashboard.html transformed by the protected_html rules in share-key/prepare.py at revision 4a2f48a4367453be069703cf1c3c978b6c31bcdb. This is a local compatibility test. Never replace the active private template or worker with a repository copy.

## Verified result

The job succeeded on 20 December IST. The 70 BUY and WATCH rows matched the PDF. The private readback confirmed 500 constituents, 496 closing prices, 252 dated sessions to 18 December and the original historical PDF. The job compared the Delivery state before and after publication and found it unchanged. The one-time workflow was retired at 8d0f0201a25258a6f87e88355f457419cb471a61 and its branch tree again matches the starting revision. No market data or Worker exports are committed here.

The signed-in dashboard was checked for the overview, a 500-member lookup roster, a company search, charts including the one-year range, the 64-entry watchlist, and historical research. The four-page PDF in Reports matched the original file byte for byte. After the read-only deployment, the direct link displayed 18 December in the header and the chart ended on that date. Returning to live Delivery showed 17 December, the prior actual session. Intraday hid the replay. Reopening Delivery and selecting Explore replay restored Friday. No scan was scheduled or started for the live system.
