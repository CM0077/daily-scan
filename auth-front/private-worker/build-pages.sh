#!/usr/bin/env sh
set -eu
script_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
cd "$script_dir"
mkdir -p pages-output
# Never copy live research artifacts into the public Pages asset directory.
cp worker.mjs pages-output/_worker.js
printf '%s\n' '{"version":1,"include":["/*"],"exclude":[]}' > pages-output/_routes.json
