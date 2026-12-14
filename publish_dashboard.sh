#!/usr/bin/env bash
# One writer per repo session. Runtime files are distinct from strategy code.
set -euo pipefail
phase="${1:-intraday}"
python market_overview.py
python dashboard.py --export
mkdir -p docs
cp site/index.html site/snapshot.json docs/
git config user.name 'screener-bot'
git config user.email 'screener-bot@users.noreply.github.com'
git add -f docs/index.html docs/snapshot.json
for file in market_snapshot.json events.json system_status.json alert_delivery.json signals_log.csv session_shortlist.json delivery_snapshot.json delivery_signal_history.csv delivery_events.json delivery_alert_delivery.json delivery_status.json delivery_outcomes.json delivery_performance.json; do
  if [[ -f "$file" ]]; then git add -f "$file"; fi
done
if [[ -d backups ]]; then git add -f backups; fi
if [[ -d reports ]]; then git add -f reports; fi
if ! git diff --cached --quiet; then
  git commit -m "Publish $phase screener snapshot [skip ci]"
  git pull --rebase origin professional-upgrade
  git push origin HEAD:professional-upgrade
fi
