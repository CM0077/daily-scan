#!/usr/bin/env bash
# One writer per repo session. Runtime files are distinct from strategy code.
set -euo pipefail
phase="${1:-intraday}"
if [[ "$phase" != "intraday-opening" ]]; then python market_overview.py; fi
export_dir=$(mktemp -d)
trap 'rm -rf "$export_dir"' EXIT
python dashboard.py --export --output "$export_dir"
mkdir -p docs
cp "$export_dir/index.html" "$export_dir/snapshot.json" docs/
git config user.name 'screener-bot'
git config user.email 'screener-bot@users.noreply.github.com'
git add -f docs/index.html docs/snapshot.json
for file in nse_equity_universe.csv indices.json market_snapshot.json events.json system_status.json alert_delivery.json signals_log.csv session_shortlist.json delivery_snapshot.json delivery_signal_history.csv delivery_events.json delivery_alert_delivery.json delivery_status.json delivery_outcomes.json delivery_performance.json; do
  if [[ -f "$file" ]]; then git add -f "$file"; fi
done
if [[ -d backups ]]; then git add -f backups; fi
if [[ -d reports ]]; then git add -f reports; fi
if ! git diff --cached --quiet; then
  git commit -m "Publish $phase screener snapshot [skip ci]"
  git push origin HEAD:professional-upgrade
fi
