#!/usr/bin/env sh
set -eu
script_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
cd "$script_dir"
mkdir -p pages-output
# No dashboard, PDFs, stock data or credentials in static asset output.
grep -q '^export default createApp();$' worker.mjs
sed '/^export default createApp();$/d' worker.mjs > pages-output/_worker.js
cat pages-limits.mjs >> pages-output/_worker.js
printf '%s\n' '{"version":1,"include":["/*"],"exclude":[]}' > pages-output/_routes.json
