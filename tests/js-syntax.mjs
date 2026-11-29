// JS syntax gate — the UI ships straight from disk (no bundler), so a typo in
// ui/js/*.js only surfaces at runtime in the WebView2 host. `node --check`
// parses each module without executing it, catching syntax errors in the gate.
//
// Covers every file under ui/js/ plus the DSP entry point src/dsp/index.js
// (the bundle is built from it, but a parse error there should fail fast and
// clearly rather than deep inside esbuild).
//
// Usage: node tests/js-syntax.mjs   (wired first in `npm test`)
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const files = [
  ...readdirSync('ui/js').filter((f) => f.endsWith('.js')).sort().map((f) => join('ui/js', f)),
  'src/dsp/index.js',
];

let failed = 0;
for (const f of files) {
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (e) {
    failed++;
    console.error(`FAIL: syntax error in ${f}`);
    const msg = (e.stderr || '').toString().trim();
    if (msg) console.error(msg);
  }
}

if (failed) {
  console.error(`js-syntax FAIL — ${failed}/${files.length} file(s) do not parse`);
  process.exit(1);
}
console.log(`js-syntax OK (${files.length} files parse: ${files.join(', ')})`);
