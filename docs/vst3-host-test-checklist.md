# MBIRA VST3 — host-test checklist (for the human)

Plugin: `build-vst3/vst3/MBIRA.vst3` (bundle layout
`MBIRA.vst3/Contents/x86_64-win/MBIRA.vst3`). Copy the whole `.vst3` bundle
into `C:\Program Files\Common Files\VST3\` (or your custom VST3 folder) and
rescan. DSP = the same `build/dsp-bundle.js` Elementary graph as the standalone.

Target host: Ableton Live on Windows (any DAW with VST3 works). Test at both
44.1 kHz and 48 kHz. Mark each item PASS / FAIL / NOTES and send the table
back. Anything FAIL = the first thing to fix.

Background: automated coverage already passes — Steinberg `validator` 47/47
(includes state save/restore) and an offline smoke host that renders both
instruments deterministically (dzaVadzimu -15.72 dBFS, nyunga-nyunga -6.04
dBFS). This checklist is the human-in-the-loop ear/DAW pass that automation
cannot do.

## Host-facing parameters (v1)

| Param | ID | Range / default | What it does |
|---|---|---|---|
| Instrument | 1001 | discrete 0 = dzaVadzimu, 1 = nyunga-nyunga (default 0) | Switches the embedded instrument / tine field |
| macro.resonance | 1002 | 0..1, default 0.5 | Soundboard + gourd body resonance |
| macro.buzz | 1003 | 0..1, default 0.5 | Rattle / buzz intensity |
| macro.brightness | 1004 | 0..1, default 0.5 | Overtone tilt (live high-shelf) |
| master | 1005 | 0..1, default 1.0 | Post-limiter output fader |
| voices.max | 1006 | int 8..64, default 64 | Voice-pool cap |

All six appear in the host's automatable parameter list.

## 1. Load
- [ ] Live scans and lists the plugin (search "MBIRA"), no scan errors.
- [ ] Plugin loads into a MIDI track without errors or crash.
- [ ] Editor opens (WebView2 Play page: tine keyboard, macros, modal knobs,
      mod strips, visualizer) and closes repeatedly without destabilising Live.

## 2. Audio + default instrument
- [ ] Default instrument is **dzaVadzimu** (24-key). Play a note: plucked tine,
      metallic, decaying.
- [ ] No sound before any MIDI note (silence check).
- [ ] Project at 44.1 kHz: notes sound clean, no glitches/CPU spikes.
- [ ] Project at 48 kHz: same.
- [ ] Fast repeats of the same key retrigger cleanly (no stuck/cut notes).
- [ ] Several overlapping notes sound together (3-4 note chord).

## 3. Instrument switching (Instrument param)
- [ ] "Instrument" appears in Live's automation/modulation parameter list.
- [ ] Setting it to 1 swaps to **nyunga-nyunga** (15-key) — tine field and
      timbre audibly change on the next strike; setting back to 0 restores
      dzaVadzimu.
- [ ] Switching instruments during a sustained note does not crash or leave
      stuck audio.

## 4. Macro / master / voice-cap automation
- [ ] macro.resonance, macro.buzz, macro.brightness each appear in the
      automation list and change the sound when drawn over a sustained note.
- [ ] master changes loudness smoothly (no zipper noise) and cannot clip
      (post-limiter).
- [ ] voices.max (8..64) appears and can be automated; lowering it while
      notes ring does not crash or glitch.
- [ ] Record-arm + touch automation records movements for the above.

## 5. State save / restore (round-trip)
- [ ] Set Instrument = nyunga-nyunga, move macros + master + voices.max to
      non-default values, save the Live set, close and reload: **all** values
      and the instrument are restored and the sound matches.
- [ ] Save a set with a sustained/decaying note playing; reload — no stuck
      audio.
- [ ] Block-atomic recall: with several params changed at once (e.g. loading
      the saved set, or automating a jump), the change lands at a sample
      boundary with no click/zipper (the chunk recall applies params in one
      batch rather than ramping each).
- [ ] A state saved by an older build still loads in this build (forward
      compatibility of the MBST v1 chunk).

## 6. Stress
- [ ] Play a dense phrase (16th notes, chords) for 60 s — any dropouts,
      stuck notes, or rising CPU?
- [ ] Hold ~64 voices (many overlapping sustained notes) — no crash, limiter
      holds, no clipping.
- [ ] Change sample rate while the plugin is loaded (Live preferences) —
      survives without crash?

## Report back
For each item: PASS / FAIL / UNVERIFIED + one line. Note Live version and
Windows audio driver type (ASIO/MME). Anything FAIL = the first thing to fix.
