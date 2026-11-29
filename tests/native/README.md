# tests/native — historical bisection spikes (not a test suite)

Everything in this directory is a **scratch bundle source** used during the
M0/M1 "silent native host" investigation. None of these files are wired into
`npm test`, and none are part of the shipped engine (`src/dsp/index.js`). They
are kept for provenance/forensics only — do not treat them as runnable tests or
as current DSP examples. They are not run by the gate; adding them to it would
change nothing about the shipped sound.

The investigation they belong to ended with the threading fix (commit
`501af74`): the old bridge evaluated JS graph mutations on a service thread
concurrently with `runtime->process()` on the audio thread, which silently
dropped voices. The current host drains host events and evaluates them **on the
audio thread** before rendering. The real regression coverage is
`tests/dsp/*.mjs` (rendered through the native `mbira-poc render` path).

## Files

| File | What it was for |
|---|---|
| `sine.js` | Smallest possible native render: two sines (440/441 Hz) at 0.3 gain, logs render stats. Sanity check that the native host renders *anything*. |
| `propset.js` | Bisection of the SET_PROPERTY path: starts silent (amp const 0) and re-renders with amp 1 via `trigger()`, to see whether a re-render-driven const change reaches native audio. |
| `tine.js` | Variant-selectable minimal single-voice tine harness (`osc` / `env` / `edge` / `full` chosen by `globalThis.__VARIANT` prepended in the bundle). Isolates which Elementary node path (`el.cycle`, `el.env`, `gate - z(gate)` + `el.smooth`) produced a decaying pluck. |
| `tine-osc.js` | `tine.js` with `__VARIANT='osc'` pinned — bare oscillator control case. |
| `tine-env.js` | `tine.js` with `__VARIANT='env'` pinned — tests the `el.env` path. |
| `tine-edge.js` | `tine.js` with `__VARIANT='edge'` pinned — gate-minus-delayed-gate impulse into a smooth decay. |
| `tine-full.js` | `tine.js` with `__VARIANT='full'` pinned — keyed gate, z-edge decay + release envelope, flipped by `trigger()`. |
| `tine-edge2.js` | Separate "Variant A" full-tine bisection with a mutable gate (`0 -> 1` via `trigger()`), testing a live gate flip rather than the pinned variants. |

## Why they stay

They document *how* the silent-host root cause was isolated and are a quick
reference if a future Elementary/runtime upgrade changes re-render or envelope
behaviour. If they are ever removed, do it deliberately with the reason in the
commit message; `npm test` does not reference them, so removal is otherwise
inert.
