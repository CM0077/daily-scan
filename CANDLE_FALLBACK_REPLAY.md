# Intraday candle fallback: offline validation

This is a comparison tool, not a live Yahoo connection. It runs the existing
Daily Scan intraday checks once with Upstox-formatted inputs and once with
missing rows filled from an authorized second source. It sends no requests,
prints no stock signals, and does not touch the dashboard, jobs or schedules.

Prepare two private CSVs in this exact layout (column order may differ):

```csv
instrument_key,timestamp,open,high,low,close,volume
NSE_EQ|EXAMPLE,2026-12-22T09:15:00+05:30,100,101,99,100.5,1200
```

Use unadjusted NSE prices in INR, volume in shares for equities, and
five-minute bar **opening** timestamps with an explicit offset. Match keys
using the verified instrument mapping, not ticker text alone, and include
Nifty 50 rows under `NSE_INDEX|Nifty 50`. Never re-label delayed data as live.
Do not commit source exports or portfolio files.

```sh
python candle_fallback_replay.py --upstox primary.csv --alternate alternate.csv \
  --instruments roster.json --as-of 2026-12-22T09:35:00+05:30
```

`roster.json` maps scanner symbols to verified Upstox instrument keys, in scan
priority order. Use inputs from the same decision time and include enough
prior sessions for the existing relative-volume test (at least ten complete
comparisons; the scanner reads up to 29 calendar days). A future or unfinished
bar is excluded. A valid primary row wins at a shared timestamp; conflicting
duplicate primary rows do not silently get replaced.

Compare `scanner_coverage` and the two statuses. `EVALUATED` means the scanner
got past its WAIT checks, not that the data is approved for a live feed.
`alternate_bars_read` counts eligible fallback rows requested in the replay,
including historical inputs and benchmark data, not bars in a live report.

Before connecting anything live, verify permission for automated access and
for use in the scanner, confirm actual data delays and instrument coverage over
the full roster, and compare both feeds over overlapping sessions. This patch
does not authorize or automate Yahoo data collection.
