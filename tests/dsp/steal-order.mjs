// Steal-ORDER suite — M2 3.4 (rest): the voice-stealing PRECEDENCE.
//
// voices.mjs already proves the overflow path is safe (80>64 voices, no clip)
// and the sustain pedal holds a chord. It explicitly does NOT assert the steal
// ORDER (released -> pedal-sustained -> newest active, src/dsp/index.js
// stealIfNeeded). This file does, through the REAL native renderer
// (mbira-poc render -> build/dsp-bundle.js) with the synthetic 80-key
// instrument, so a regression in the order fails the gate.
//
// Why this design: the ONLY audibly-distinguishing steal is one that takes a
// voice that would otherwise be RINGING. With a full pool of held voices and
// nothing released/sustained, the "newest active" fallback is the note you just
// struck, so a fresh note self-steals to silence. The precedence is therefore
// observable as: strike into a FULL pool that also holds released/sustained
// voices and check the fresh note rings (released victim) and a sustained probe
// survives (released victim preferred over sustained).
//
// Usage: node tests/dsp/steal-order.mjs
// Requires: npm run build:dsp  and  a built build-native/mbira-poc(.exe)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const exe = process.env.MBIRA_POC || join(root, 'build-native', `mbira-poc${process.platform === 'win32' ? '.exe' : ''}`);
const bundle = join(root, 'build', 'dsp-bundle.js');
const DZ = join(root, 'src', 'instruments', 'mbira-dzavadzimu.json');
const outDir = join(tmpdir(), 'mbira-steal-order');
mkdirSync(outDir, { recursive: true });

if (!existsSync(exe)) { console.error(`FAIL: native renderer not found at ${exe}`); process.exit(1); }
if (!existsSync(bundle)) { console.error('FAIL: build/dsp-bundle.js missing. Run `npm run build:dsp` first.'); process.exit(1); }

// ---- render + WAV read (mirrors voices.mjs) ---------------------------------
function render(name, events, instrument, duration) {
  const evPath = join(outDir, `${name}.json`);
  writeFileSync(evPath, JSON.stringify({ events }));
  const wav = join(outDir, `${name}.wav`);
  execFileSync(exe, ['render', wav, evPath, '--duration', String(duration)], {
    cwd: root,
    env: { ...process.env, MBIRA_INSTRUMENT: instrument },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  return wav;
}

function readWav(path) {
  const buf = readFileSync(path);
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error(`not a WAV: ${path}`);
  let pos = 12, fmt = null;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    if (id === 'fmt ') fmt = { channels: buf.readUInt16LE(pos + 10), rate: buf.readUInt32LE(pos + 12), bits: buf.readUInt16LE(pos + 22) };
    if (id === 'data') {
      const n = size / (2 * fmt.channels);
      const left = new Float32Array(n), right = new Float32Array(n);
      for (let i = 0; i < n; ++i) {
        const base = pos + 8 + i * 2 * fmt.channels;
        left[i] = buf.readInt16LE(base) / 32768;
        right[i] = buf.readInt16LE(base + 2) / 32768;
      }
      return { left, right, rate: fmt.rate };
    }
    pos += 8 + size + (size & 1);
  }
  throw new Error(`no data chunk: ${path}`);
}

// Goertzel magnitude (per-sample normalised) at frequency f over [from, to).
function goertzel(x, rate, f, from, to) {
  const w = 2 * Math.PI * f / rate, cw = Math.cos(w), sw = Math.sin(w);
  const coeff = 2 * cw;
  let s1 = 0, s2 = 0;
  for (let i = from; i < to; ++i) { const s0 = x[i] + coeff * s1 - s2; s2 = s1; s1 = s0; }
  const re = s1 - s2 * cw, im = s2 * sw;
  return Math.sqrt(re * re + im * im) / Math.max(1, to - from);
}
const dbfs = (v) => 20 * Math.log10(Math.max(v, 1e-9));
const noteHz = (note) => 440 * Math.pow(2, (note - 69) / 12);
// Sum of Goertzel magnitudes at each note's fundamental over a window.
const noteEnergyDb = (w, notes, tFrom, tTo) => {
  const a = Math.floor(tFrom * w.rate), b = Math.floor(tTo * w.rate);
  let s = 0;
  for (const n of notes) s += goertzel(w.left, w.rate, noteHz(n), a, b);
  return dbfs(s);
};

// ---- synthetic 80-key instrument (36..115, distinct audible voices) ---------
const dza = JSON.parse(readFileSync(DZ, 'utf8'));
const tmpl = dza.keys[0];
const keys = [];
for (let i = 0; i < 80; i++) {
  const note = 36 + i;
  keys.push({
    note, name: `k${i}`, frequencyHz: noteHz(note), x: i * 12, y: 200, lengthPx: 120, rank: i % 3,
    modalRatios: tmpl.modalRatios, dampingTaus: tmpl.dampingTaus, amplitude: tmpl.amplitude ?? 1,
  });
}
const synthPath = join(outDir, 'synth80.json');
writeFileSync(synthPath, JSON.stringify({ ...dza, id: 'synth80', name: 'Synth 80', keys }));

const on = (t, note, vel = 110) => ({ t, type: 'on', note, vel });
const off = (t, note) => ({ t, type: 'off', note });

let failed = 0;
const check = (cond, msg) => { if (!cond) { failed++; console.error('FAIL:', msg); } };

// ============================================================================
// Test 1 — released voices are stolen BEFORE the freshly struck note.
// 64 held (36..99) fill the cap; release the oldest 8 (36..43); then strike 8
// new notes (100..107). A correct steal takes the released voices, so the new
// notes RING. If the order regressed to "newest active first", each new note
// would steal itself and the high band would stay silent.
// ============================================================================
const held = [];
for (let i = 0; i < 64; i++) held.push(on(0.30 + i * 0.004, 36 + i));
const releasedOffs = [36, 37, 38, 39, 40, 41, 42, 43].map((n) => off(1.20, n));
const newStrikes = [100, 101, 102, 103, 104, 105, 106, 107].map((n, k) => on(1.80 + k * 0.004, n));
const NEW = [100, 101, 102, 103, 104, 105, 106, 107];

const t1Events = [...held, ...releasedOffs, ...newStrikes];
const t1Ctrl = [...held, ...releasedOffs]; // no new strikes
const w1 = readWav(render('t1-steal', t1Events, synthPath, 3.5));
const w1c = readWav(render('t1-ctrl', t1Ctrl, synthPath, 3.5));

const newDb = noteEnergyDb(w1, NEW, 2.05, 2.85);
const newDbCtrl = noteEnergyDb(w1c, NEW, 2.05, 2.85);
console.log(`t1 released-first: new-note band  steal=${newDb.toFixed(1)} dBFS  no-steal=${newDbCtrl.toFixed(1)} dBFS  (+${(newDb - newDbCtrl).toFixed(1)} dB)`);
check(newDb > -70, `t1 new notes are silent (${newDb.toFixed(1)} dBFS) — released voices were NOT the steal victims`);
check(newDb - newDbCtrl > 20, `t1 new notes only ${(newDb - newDbCtrl).toFixed(1)} dB above the no-strike control (expected a big lift)`);

// ============================================================================
// Test 2 — a released voice is stolen BEFORE a pedal-sustained probe.
// 55 held (36..90) + 8 released (92..99) + 1 sustained probe (91) = 64 active.
// Strike one new note (108): the victim must be the oldest RELEASED voice, so
// the sustained probe keeps ringing. If sustained were stolen first, the probe
// would fall silent. (Control = same without the new strike.)
// ============================================================================
const held55 = [];
for (let i = 0; i < 55; i++) held55.push(on(0.30 + i * 0.004, 36 + i)); // 36..90
const relOn = [92, 93, 94, 95, 96, 97, 98, 99].map((n, k) => on(0.90 + k * 0.004, n));
const relOff = [92, 93, 94, 95, 96, 97, 98, 99].map((n) => off(1.10, n));
const PROBE = 91;
const t2Common = [...held55, ...relOn, ...relOff, { t: 1.30, type: 'sustain', value: 1 }, on(1.40, PROBE), off(1.60, PROBE)];
const w2 = readWav(render('t2-steal', [...t2Common, on(1.80, 108)], synthPath, 3.5));
const w2c = readWav(render('t2-ctrl', t2Common, synthPath, 3.5));

const probeDb = noteEnergyDb(w2, [PROBE], 2.05, 2.85);
const probeDbCtrl = noteEnergyDb(w2c, [PROBE], 2.05, 2.85);
console.log(`t2 sustained probe:  steal=${probeDb.toFixed(1)} dBFS  no-steal=${probeDbCtrl.toFixed(1)} dBFS  (${(probeDb - probeDbCtrl).toFixed(1)} dB)`);
check(probeDbCtrl > -70, `t2 control probe is silent (${probeDbCtrl.toFixed(1)} dBFS) — the pedal-sustained probe did not ring`);
check(Math.abs(probeDb - probeDbCtrl) < 3.0, `t2 probe dropped ${(probeDbCtrl - probeDb).toFixed(1)} dB after the new strike — a sustained voice was stolen before a released one`);

if (failed) { console.error(`steal-order FAIL — ${failed} assertion(s) failed`); process.exit(1); }
console.log('steal-order OK — released voices are stolen before the new note and before a pedal-sustained voice (order: released -> sustained -> newest)');
