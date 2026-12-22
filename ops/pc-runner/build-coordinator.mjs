// Build with the same NSE symbol/ISIN directory used by the dashboard.
import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const directory = fileURLToPath(new URL('../../directory_index.csv', import.meta.url));
const index = execFileSync('python', ['-c', `
import csv, json, re, sys
with open(sys.argv[1], encoding='utf-8-sig', newline='') as source:
    rows = csv.reader(source)
    mapping = {}
    for row in rows:
        if len(row) >= 7 and row[2].strip() == 'EQ' and re.fullmatch('[A-Z0-9]{12}', row[6]):
            symbol = row[0].strip()
            if symbol in mapping and mapping[symbol] != row[6]:
                raise ValueError('Ambiguous NSE equity')
            mapping[symbol] = row[6]
    if len(mapping) < 270:
        raise ValueError('Incomplete directory')
    print(json.dumps(mapping))
`, directory], {encoding:'utf8'});

await build({
  entryPoints:[fileURLToPath(new URL('./coordinator.mjs',import.meta.url))],
  bundle:true, format:'esm', outfile:process.argv[2] || 'dist/coordinator.js',
  define:{NSE_EQUITIES:index.trim()}, minifySyntax:true, minifyWhitespace:true
});
