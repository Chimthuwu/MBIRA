// Audit 7.5 (2026-11-30): measure the cost of the full-graph rebuild that
// renderAll() performs on every noteOn / noteOff / setParam / recall event.
// MEASUREMENT ONLY — this script never changes the DSP or the shipped bundle.
//
// Two complementary measurements:
//   1. Native host wall time: `mbira-poc render` with 1 / 8 / 64 events in one
//      block, minus a 0-event control. This includes JS evaluation, every
//      core.render graph rebuild and the native graph instantiation.
//   2. Bundle-level JS time in Node's vm (native message sink stubbed): isolates
//      the JS side of renderAll() from audio rendering.
//
// Run: node tests/dsp/renderall-bench.mjs   (after `npm run build:dsp`)
// Numbers are recorded in docs/renderall-benchmark.md.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { performance } from 'node:perf_hooks';

const root = process.cwd();
const exe = join(root, 'build-native', 'mbira-poc.exe');
const bundlePath = join(root, 'build', 'dsp-bundle.js');
const outDir = join(root, 'out-test', 'renderall-bench');
const DURATION = 1.0;
const TRIALS = 5;
const RATE = 48000;

if (!existsSync(exe) || !existsSync(bundlePath)) {
  console.error('FAIL: need build-native/mbira-poc.exe and build/dsp-bundle.js (npm run build:dsp)');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const fmt = (n, d = 3) => Number(n).toFixed(d);

// ---- 1. native render wall time ---------------------------------------------
function nativeScenario(name, events, { block = 256 } = {}) {
  const evPath = join(outDir, `${name}.json`);
  const wav = join(outDir, `${name}.wav`);
  writeFileSync(evPath, JSON.stringify({ events }));
  const walls = [];
  let cpu = NaN;
  const args = ['render', wav, evPath, '--duration', String(DURATION), '--block', String(block), '--rate', String(RATE)];
  execFileSync(exe, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); // untimed warm-up
  for (let i = 0; i < TRIALS; ++i) {
    const t0 = performance.now();
    const out = execFileSync(exe, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    walls.push(performance.now() - t0);
    const m = /"audio_loop_cpu_percent":([\d.]+)/.exec(out);
    if (m) cpu = parseFloat(m[1]);
  }
  return { wall: median(walls), cpu, events: events.length };
}

const paramPaths = [
  'macro.resonance', 'macro.buzz', 'macro.brightness', 'master',
  'modal.geometry', 'modal.material', 'modal.decay',
  'exciter.noise', 'exciter.hardness', 'lfo.rate',
];
const paramBurst = (n) => Array.from({ length: n }, (_, i) => ({
  t: 0.20, type: 'param', name: paramPaths[i % paramPaths.length],
  value: 0.25 + 0.5 * ((i % 4) / 3),
}));
const noteBurst = (n) => Array.from({ length: n }, (_, i) => ({
  t: 0.20, type: 'on', note: 60 + (i % 40), vel: 90,
}));
const RECALL32 = {
  master: 0.8, 'macro.resonance': 0.6, 'macro.buzz': 0.4, 'macro.brightness': 0.7,
  'modal.geometry': 0.5, 'modal.material': 0.5, 'modal.decay': 0.5,
  'exciter.noise': 0.1, 'exciter.hardness': 0.5, 'lfo.rate': 2.5,
  'mod.geometry.vel': 0.2, 'mod.geometry.key': -0.1, 'mod.geometry.rnd': 0.3, 'mod.geometry.lfo': 0.4,
  'mod.material.vel': 0.2, 'mod.material.key': -0.1, 'mod.material.rnd': 0.3, 'mod.material.lfo': 0.4,
  'mod.decay.vel': 0.2, 'mod.decay.key': -0.1, 'mod.decay.rnd': 0.3, 'mod.decay.lfo': 0.4,
  'mod.pluck.vel': 0.2, 'mod.pluck.key': -0.1, 'mod.pluck.rnd': 0.3,
  'mod.noise.vel': 0.2, 'mod.noise.key': -0.1, 'mod.noise.rnd': 0.3,
  'mod.hardness.vel': 0.2, 'mod.hardness.key': -0.1, 'mod.hardness.rnd': 0.3,
  'lfo.rate': 2.5,
};
// (lfo.rate repeats above, so Object.keys length is 31; still a 31-value batch.)

console.log('MBIRA renderAll-per-event benchmark — native wall time (median of 5, 1 s renders, 48 kHz)');
const base = nativeScenario('baseline', []);
console.log(`  control 0 events: ${fmt(base.wall, 1)} ms wall, audio loop ${fmt(base.cpu, 2)}%`);

const results = {};
for (const n of [1, 8, 64]) {
  const p = nativeScenario(`param-${n}`, paramBurst(n));
  const o = nativeScenario(`note-${n}`, noteBurst(n));
  results[n] = {
    paramPerEvent: (p.wall - base.wall) / n,
    notePerEvent: (o.wall - base.wall) / n,
    paramWall: p.wall, noteWall: o.wall,
    paramCpu: p.cpu, noteCpu: o.cpu,
  };
  console.log(`  ${String(n).padStart(2)} events: param burst ${fmt(p.wall, 1)} ms, note burst ${fmt(o.wall, 1)} ms ` +
    `(audio loop ${fmt(p.cpu, 2)}% / ${fmt(o.cpu, 2)}%)`);
}
{
  const p8 = results[8], p64 = results[64];
  console.log(`  slope 8→64 events: setParam ${fmt((p64.paramWall - p8.paramWall) / 56, 3)} ms/event, ` +
    `noteOn ${fmt((p64.noteWall - p8.noteWall) / 56, 3)} ms/event end-to-end (includes extra ringing voices)`);
}
const p32 = nativeScenario('param-31', paramBurst(31));
const r31 = nativeScenario('recall-31', [{ t: 0.20, type: 'recall', params: RECALL32 }]);
console.log(`  batching: 31 separate setParam events ${fmt(p32.wall, 1)} ms vs ONE 31-value recall ${fmt(r31.wall, 1)} ms ` +
  `(saving ${fmt(p32.wall - r31.wall, 1)} ms)`);

// Block-size check: does a 64-event burst fit in one 128/256-sample block?
for (const block of [128, 256]) {
  const b = nativeScenario(`baseline-b${block}`, [], { block });
  const burst = nativeScenario(`note64-b${block}`, noteBurst(64), { block });
  const budget = block * 1000 / RATE;
  console.log(`  block ${block}: budget ${fmt(budget, 2)} ms; 64-note burst over control ${fmt(burst.wall - b.wall, 1)} ms ` +
    `(${(burst.wall - b.wall) / budget > 1 ? 'EXCEEDS' : 'fits'} one block; live xruns need a real device)`);
}

// ---- 2. bundle-level JS cost of renderAll() ---------------------------------
function freshMbira() {
  const sink = [];
  const ctx = vm.createContext({
    console: { log: () => {}, warn: () => {}, error: () => {} },
    __postNativeMessage__: (text) => { sink.push(String(text).length); },
  });
  ctx.globalThis = ctx;
  vm.runInContext(readFileSync(bundlePath, 'utf8'), ctx, { filename: 'dsp-bundle.js' });
  sink.length = 0; // drop the startup graph
  return { api: vm.runInContext('globalThis.__mbira', ctx), sink };
}

function jsScenario(label, setup, call, n) {
  const { api, sink } = freshMbira();
  if (setup) setup(api);
  for (let i = 0; i < 10; ++i) call(api, i); // warm up JIT
  const countBefore = sink.length;
  const times = [];
  for (let rep = 0; rep < 5; ++rep) {
    const t0 = performance.now();
    for (let i = 0; i < n; ++i) call(api, i);
    times.push(performance.now() - t0);
  }
  const per = median(times) / n;
  console.log(`  JS ${label}: ${fmt(per, 3)} ms/call (${(sink.length - countBefore) / (10 + 5 * n)} graph messages per call)`);
  return per;
}

console.log('Bundle-level JS graph build (native sink stubbed, fresh context per row):');
const jsIdleSet = jsScenario('setParam, idle voices', null, (m, i) => m.setParam(paramPaths[i % paramPaths.length], 0.4), 64);
const jsNote = jsScenario('noteOn (40 struck voices)', null, (m, i) => m.noteOn(60 + (i % 40), 90), 64);
const strike = (m) => { for (let i = 0; i < 40; ++i) m.noteOn(60 + i, 90); };
const jsHotSet = jsScenario('setParam, 40 voices ringing', strike, (m, i) => m.setParam(paramPaths[i % paramPaths.length], 0.4), 64);
const jsHotRecall = jsScenario('recall(31 values), 40 voices ringing', strike, (m) => m.recall(RECALL32), 20);

console.log(JSON.stringify({
  native: { baselineWallMs: base.wall, ...results, param31WallMs: p32.wall, recall31WallMs: r31.wall },
  js: { setParamIdleMs: jsIdleSet, noteOnMs: jsNote, setParamHotMs: jsHotSet, recallHotMs: jsHotRecall },
  rate: RATE, durationS: DURATION, trials: TRIALS,
}, null, 2));
