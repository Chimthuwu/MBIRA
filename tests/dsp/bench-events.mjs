// Benchmark: renderAll-per-event cost (audit §3 row 7.5). NOT a gate — a
// measurement harness. Reports per-event wall time for note-on bursts of
// 1 / 8 / 64 on the REAL native render path (mbira-poc render -> elem::Runtime
// + QuickJS on build/dsp-bundle.js), plus the live-mode dropout implication.
//
// Method: the render path is deterministic and its per-block audio work is the
// same for a fixed duration regardless of event count, so render the SAME
// duration with 0 / 1 / 8 / 64 events and take the wall-time DELTA. The event
// dispatch (dispatchEvent -> eng.noteOn -> renderAll) is what varies, so
// per-event ≈ (wall(N) - wall(0)) / N. Startup + bundle load + audio loop are
// common to every run and cancel out. Each N is run several times and the
// MINIMUM wall time is taken (least-noise estimate on a shared machine).
//
// Usage: node tests/dsp/bench-events.mjs
// Requires: npm run build:dsp  and  a built build-native/mbira-poc(.exe)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const exe = process.env.MBIRA_POC || join(root, 'build-native', `mbira-poc${process.platform === 'win32' ? '.exe' : ''}`);
const DZ = join(root, 'src', 'instruments', 'mbira-dzavadzimu.json');
const outDir = join(tmpdir(), 'mbira-bench-events');
mkdirSync(outDir, { recursive: true });
if (!existsSync(exe)) { console.error(`FAIL: native renderer not found at ${exe}`); process.exit(1); }

const DURATION = 2.0;
const BLOCK = 256;
const RUNS = 5;
const BURSTS = [0, 1, 8, 64];

// N distinct note-ons spread across the render so each fires its own renderAll.
function eventsFor(n) {
  const ev = [];
  for (let i = 0; i < n; i++) {
    ev.push({ t: 0.10 + (n > 1 ? (i / (n - 1)) * 1.4 : 0), type: 'on', note: 48 + (i % 40), vel: 110 });
  }
  return { events: ev };
}

function wallMs(n) {
  const evPath = join(outDir, `bench-${n}.json`);
  writeFileSync(evPath, JSON.stringify(eventsFor(n)));
  const wav = join(outDir, `bench-${n}.wav`);
  let best = Infinity;
  for (let r = 0; r < RUNS; r++) {
    const t0 = process.hrtime.bigint();
    execFileSync(exe, ['render', wav, evPath, '--duration', String(DURATION), '--block', String(BLOCK)], {
      cwd: root, env: { ...process.env, MBIRA_INSTRUMENT: DZ }, stdio: ['ignore', 'ignore', 'ignore'],
    });
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    if (ms < best) best = ms;
  }
  return best;
}

console.log(`renderAll-per-event benchmark — ${DURATION}s @ block ${BLOCK}, min of ${RUNS} runs`);
const base = wallMs(0);
console.log(`  N=0   wall=${base.toFixed(1)} ms  (baseline: startup + audio loop)`);
const results = {};
for (const n of BURSTS) {
  if (n === 0) continue;
  const w = wallMs(n);
  const per = (w - base) / n;
  results[n] = { wall: w, per };
  console.log(`  N=${String(n).padEnd(2)}  wall=${w.toFixed(1)} ms  delta=${(w - base).toFixed(1)} ms  per-event≈${per.toFixed(2)} ms`);
}

// Live-mode implication: a burst of B events within one 256-sample block budget
// (5.33 ms @ 48k) drops out if B * per-event > block period. Report the headroom.
const blockPeriodMs = (BLOCK / 48000) * 1000;
const per64 = results[64]?.per ?? 0;
const budget64 = blockPeriodMs / Math.max(per64, 1e-6);
console.log(`\nblock period @ 48k/${BLOCK} = ${blockPeriodMs.toFixed(2)} ms; at ~${per64.toFixed(2)} ms/event that is ~${budget64.toFixed(1)} events per block before a dropout`);
console.log(JSON.stringify({ mode: 'bench-events', duration_s: DURATION, block: BLOCK, runs: RUNS, baseline_ms: +base.toFixed(2), results }));
