# MBIRA UI — the WebView2 Play page

Vanilla HTML/CSS/JS (no build step, no CDN, no framework). Served inside the
native host's WebView2 control via a virtual-host mapping from this folder
(`mbira.local` -> `ui/`), so ES modules and the CSP load without a server. It
also opens as a plain page in a browser with the built-in mock host.

This is the shipped Play page, not a scaffold: every visible control is wired
to the DSP through the allowlisted `{v,type,id,payload}` bridge. The FX rack,
mode/blend dials and sample-layer controls were removed or disabled (P2a)
because no DSP sits behind them; the blend dial stays disabled pending the
collaborator recordings (see `docs/design-augmented-engine.md`).

## File tree

```
ui/
├─ index.html              # shell, top bar, Play page, CSP, bridge bootstrap
├─ _test.html              # standalone layout probe page
├─ css/
│  ├─ tokens.css           # design tokens -> CSS custom properties (swap point)
│  └─ app.css              # layout + component states (incl. compact reflow)
├─ js/
│  ├─ bridge.js            # {v,type,id,payload} envelope + allowlist + host transport
│  ├─ layout.js            # tine geometry from the loaded instrument JSON
│  ├─ keyboard.js          # pointer/touch/QWERTY input, per-tine visual state
│  ├─ controls.js          # faders, knobs, mod strips, meters, {get,set} registry
│  ├─ presets.js           # named snapshots in localStorage mbira.presets.v1
│  ├─ instruments.js       # selector id -> instrument JSON source of truth
│  ├─ visualizer.js        # Scope / Spectrum / Spectrogram from real host audio
│  └─ main.js              # wiring, telemetry, mock host for offline review
└─ README.md
```

## What the Play page has

- **Schematic keyboard** built from the selected instrument's JSON coordinates
  (24-key dzaVadzimu / 15-key nyunga-nyunga) — not a placeholder grid. Note
  labels are still PROVISIONAL (real tunings, amendment 4.9, are open).
- **Top bar**: instrument selector, master fader (post-limiter), preset name +
  Save / Rename / Delete, Export/Import `.mbirapreset`, Panic, a `voices.max`
  range control (8..64) and a status line showing voices/cap and MIDI status.
- **Three macros** (Resonance / Buzz / Brightness) and **six modal knobs**
  (Geometry / Material / Decay / Strike Pos / Strike Noise / Noise Tone), all
  0..1, with live value readouts.
- **Mod strips** beside each physical knob: Velocity / Key / Random, plus a
  free-running LFO strip on the continuously-morphable targets. Drag up/down,
  double-click to reset, arrow keys for fine adjust. These are real
  `mod.<target>.<source>` params — there is no mod-matrix UI (locked identity).
- **Presets**: a named snapshot of every wired control (33 values at HEAD), stored in
  `localStorage['mbira.presets.v1']` inside the WebView2 user-data folder, so
  they and the last-used preset survive restarts. "Acoustic Default" is the
  shipped snapshot. Recall is block-atomic in the DSP (`__mbira.recall`).
  Rename targets the selected preset using the name box (duplicate names are
  rejected); Delete needs two clicks on the same preset, and deleting the
  active one falls back to Acoustic Default. `tests/ui/preset-management.mjs`
  covers both across a simulated reload.
- **Visualizer**: Scope / Spectrum / Spectrogram tabs drawing real audio from a
  4096-sample lock-free ring in the host, copied into 30 Hz telemetry frames;
  the UI computes its own 1024-point Hann FFT (46.9 Hz bins at 48 kHz).
- **Compact layout**: the whole page fits the default 741x528 native window
  (and a range of sizes down to ~700x500) without scrolling; controls stay
  visible, only chrome shrinks.

## WebView2 integration notes

- Host object is `window.chrome.webview` — `postMessage(obj)` out,
  `addEventListener('message', ...)` in. Keep payloads flat and primitive.
- Serve from a virtual-host mapping (`SetVirtualHostNameToFolderMapping`), not
  `file://`: real origin, module scripts without CORS friction, CSP works.
- `ui.ready` handshake is mandatory. Telemetry is pushed at <= 30 Hz and
  coalesced into one frame; stale frames are dropped, not queued.
- DPI: px-based layout; test at 100/125/150/200% scaling. Resize uses a grid
  with `minmax(0,1fr)` and a `ResizeObserver` on the canvases.
- Focus: Tab reaches every control; tines are `<button>`s with `aria-pressed`,
  knobs/strips are `role="slider"` with `aria-valuenow`/`aria-valuetext` and
  arrow/Home/End keys.
- Offline mock: `window.__MBIRA_MOCK__` is the dev host for browser review.
  It is inert when the real bridge is present.

## Testing

The UI ships from disk at runtime (no build step), so syntax errors are caught
by the JS-syntax gate that runs **first** in `npm test` (`tests/js-syntax.mjs`,
`node --check` over every `ui/js/*.js`). From the repo root:

```bash
npm install     # required before npm test on a fresh clone
npm test
```

## Open questions

- **Real tunings (4.9).** Until these land, note labels and the tine scale are
  provisional; `layout.js` is isolated so it can be updated from the JSON.
- **MIDI status semantics** — what "ok" means with zero devices vs a device
  present but no notes received. The status dot currently only has ok/warn.
- Voice-pool display is RESOLVED: the status bar shows the real pool cap (64)
  from the instrument envelope; decision in `todo.md` (checkpoint 8af955a).
