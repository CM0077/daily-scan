#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p pages-output
cp worker.mjs pages-output/_worker.js
printf '%s\n' '{"version":1,"include":["/*"],"exclude":[]}' > pages-output/_routes.json
