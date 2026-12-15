#!/usr/bin/env bash
# Publish all scanner outputs privately. Do not fall back to committing public results.
set -euo pipefail
: "${DAILY_SCAN_PRIVATE_ORIGIN:?Missing private dashboard origin}"
: "${DAILY_SCAN_PUBLISH_TOKEN:?Missing private scanner publisher credential}"
phase="${1:-intraday}"
if [[ "$phase" != "intraday-opening" ]]; then python market_overview.py >/tmp/daily-scan-market.log 2>&1; fi
export_dir=$(mktemp -d)
trap 'rm -rf "$export_dir"' EXIT
python dashboard.py --export --output "$export_dir" >/tmp/daily-scan-export.log 2>&1
args=(publish --export "$export_dir")
case "$phase" in report|delivery|close) args+=(--include-reports);; esac
python share-key/publish_private.py "${args[@]}"
echo "Private dashboard publication completed ($phase)."
