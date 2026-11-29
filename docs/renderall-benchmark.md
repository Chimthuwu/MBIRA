# renderAll-per-event cost (audit 7.5) — measurement, no fix

Date: 2026-11-30. Machine: Ryzen 5 3600 (6c/12t), 32 GB, Windows 10, Node 26,
WinLibs GCC 16.2.0 build of `build-native/mbira-poc.exe`, 48 kHz, DSP bundle
from `npm run build:dsp`. This is a **measurement only** — the DSP is unchanged.

## Command

```bash
cd Z:/github/_EXPERIMENTS/MBIRA
npm run build:dsp
node tests/dsp/renderall-bench.mjs
```

`tests/dsp/renderall-bench.mjs` runs each scenario with one untimed warm-up and
reports the median of 5 one-second native renders. Events are scheduled in a
burst at t=0.20 s so all N land in the same audio block, exactly the case where
the whole graph is rebuilt N times back to back. A 0-event render is the
control; the JS half of the script loads the shipped bundle into a fresh Node
`vm` context per row with `__postNativeMessage__` stubbed, isolating graph
construction from audio rendering. Full JSON output is printed after the table.

## Native host wall time (ms, median of 5)

| Burst (events in one block) | wall, setParam | wall, noteOn | audio-loop CPU, setParam / noteOn |
|---|---:|---:|---:|
| 0 (control) | 257.7 | — | 5.20 % |
| 1 | 314.3 | 360.5 | 7.32 % / 6.66 % |
| 8 | 404.9 | 545.9 | 4.66 % / 9.43 % |
| 64 | 2 130.5 | 6 053.4 | 4.72 % / 21.02 % |

Slope from 8 to 64 events: **30.8 ms per setParam**, **98.3 ms per noteOn**
end-to-end (the noteOn figure includes the extra audio work of up to 40 more
ringing voices, so it is an upper bound on rebuild cost). Single-event numbers
are within run-to-run noise of the control; use the 8→64 slope.

Batching check: 31 separate `param` events rebuilt the graph 31 times
(1 001.0 ms); the equivalent single `recall` event with all 31 values rebuilt
once (269.3 ms) — **3.7x faster**, 731.7 ms saved on the same rendered audio.

Block-size check for live mode: a 128-sample block is 2.67 ms and a 256-sample
block is 5.33 ms at 48 kHz. A 64-note burst added 5 610 ms (128) / 5 712 ms
(256) over the control in the offline host, i.e. hundreds of block budgets.
The offline renderer dispatches events outside its timed audio loop, so this
does **not** measure real xruns; a live RtAudio device is required to confirm
dropouts by ear/counter. The relevant fact for real-time use is that even ONE
setParam rebuild (~10-30 ms) is several block budgets.

Bundle-level JS graph construction (native sink stubbed, median of 5):

| Call | ms/call |
|---|---:|
| `setParam`, idle voices | 10.14 |
| `noteOn`, 40 struck voices | 19.02 |
| `setParam`, 40 voices ringing | 19.54 |
| `recall` (31 values), 40 voices ringing | 56.46 |

`recall` costs more per call than a single `setParam` because it rebuilds the
same graph with bare (unsmoothed) consts; it still wins whenever it replaces
more than two separate param events.

## Go / no-go recommendation

- **NO-GO for continuing to send high-rate automation as one graph rebuild per
  event.** A single knob drag or a burst of MIDI notes can overrun a 128/256
  block; the measured per-event cost is 4-12x a 256-sample budget on JS alone.
- **GO for the existing block-atomic batch path**: one `recall` for preset
  restores (already shipped) and, if live automation needs it, a batched
  `SET_PROPERTY`-style incremental update so a knob move mutates keyed consts
  instead of rebuilding the graph. That is the 7.5 follow-up work, deliberately
  not implemented here.
- Steady-state audio cost remains viable: 64 held voices measured 21 % audio
  loop CPU in the 64-note burst render.
