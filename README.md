# MBIRA

A playable, physically modelled virtual mbira. The sound engine is an
Elementary Audio graph (`src/dsp/index.js`) bundled to a single QuickJS script
and rendered by a small native host (`src/native`), which also hosts a
WebView2 UI (`ui/`) and can be built as a VST3 instrument (`src/vst3`).

This is a proof of concept with an M1 baseline and an in-progress M2. The
sound is PROVISIONAL: modal ratios, tunings and the gourd/buzz models are
documented approximations, not verified mbira acoustics. **Status, open work
and decisions are tracked in [`todo.md`](todo.md)** — that file is the source
of truth; this README is the one-page orientation.

## Repo layout

```
src/dsp/          Elementary Audio sound engine (bundle source)
src/native/       native host: RtAudio/RtMidi render + live, WebView2 UI bridge
src/vst3/         VST3 processor/controller + shared param map + smoke host
src/instruments/  instrument JSONs (mbira-dzavadzimu, nyunga-nyunga) + schema
ui/               WebView2 web UI (vanilla HTML/CSS/JS, no build step)
tests/            DSP/instrument/preset/JS-syntax gates (npm test)
docs/             spec, build/run guide, audits, design notes, test checklists
evidence/         rendered WAVs + manifests (the listening pack)
deps/             pinned toolchain deps + manifest.json (checksums/extract recipe)
thirdparty/       vendored Elementary runtime (pinned submodule)
build*/           generated build dirs (not source)
```

## Quickstart

Requires Windows, CMake ≥ 3.20 + Ninja, Node ≥ 20, and the pinned WinLibs
MinGW-w64 toolchain (see `deps/manifest.json`). See
[`docs/how-to-run.md`](docs/how-to-run.md) for the full guide and controls.

```bash
# 1. Install JS deps, then run the full gate (REQUIRED order):
npm install           # without this the gate fails ERR_MODULE_NOT_FOUND
npm test              # syntax gate -> DSP bundle -> 20-case render gate,
                      # voices/steal/CPU/recall, presets, instruments

# 2. Build the native renderer / standalone host:
export PATH="$PWD/deps/bin/winlibs/mingw64/bin:$PATH"   # git-bash
cmake -B build-native -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build-native       # -> build-native/mbira-poc.exe (Windows/Git Bash)

# 3. Render a WAV offline (no audio device needed):
./build-native/mbira-poc.exe render out.wav tests/events/phrase.json --duration 5

# 4. Play live (needs an audio device; MIDI optional):
./build-native/mbira-poc.exe live --block 256 --rate 48000
```

The VST3 plugin is built from the root `CMakeLists.txt` (`cmake -B build-vst3
-G Ninja -DCMAKE_BUILD_TYPE=Release` with the WinLibs toolchain on PATH); its
bundle is `build-vst3/vst3/MBIRA.vst3`. If the build complains about missing
WebView2 import lib/header, regenerate them from `deps/manifest.json` — the
`deps/extract/` directory is gitignored. Host-side testing is documented in
[`docs/vst3-host-test-checklist.md`](docs/vst3-host-test-checklist.md).

Licences for every vendored component are in [`LICENSES.md`](LICENSES.md).

## What exists today

- 6-partial modal tine engine with shared soundboard, provisional gourd/buzz,
  three macros and post-limiter master.
- Per-parameter modulation strips (Velocity / Key / Random / free-running LFO),
  no mod matrix (locked product identity).
- 24-key dzaVadzimu and 15-key nyunga-nyunga instruments, selectable at runtime.
- Named snapshots (localStorage presets + `.mbirapreset` files), block-atomic
  recall, plugin-state round-trip, `voices.max` voice-pool cap.
- WebView2 Play page with a real audio visualizer (Scope / Spectrum /
  Spectrogram); VST3 plugin with six automatable parameters.

See [`docs/how-to-run.md`](docs/how-to-run.md) for the complete parameter
tables and [`todo.md`](todo.md) for what is still open or human-gated.
