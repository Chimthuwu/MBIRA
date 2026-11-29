# Compact-layout visualizer re-check (2026-11-30, todo L38)

Earlier shell pass (2026-11-10) verified the compact Play page fits but only
probed 0 bright pixels in Spectrum / Spectrogram. This pass checks that both
tabs actually draw signal at the real compact size.

Method: serve `ui/` over local HTTP, open `index.html` in a browser, emulate
741x528 CSS px at dpr 1 (the real `mbira-poc live` window size), select each
tab via its `.viz-tab` button, take a canvas `getImageData` snapshot, fire
mock-host note-on events (the same 1024-sample telemetry path the native host
uses), wait, take a second snapshot and count pixels whose summed RGB delta
exceeds 24. No source changes; the visualizer code is the shipped one.

Canvas at this size: 327x95 bitmap (CSS 327x95, dpr 1), page fits
(scrollHeight == clientHeight == 528), status bar does not overflow.

| Tab | Changed pixels after strikes | Result |
|---|---:|---|
| Spectrum (8 strikes) | 5 140 | real bars drawn |
| Spectrogram (30 strikes) | 8 718 | real scrolling columns drawn |

Mock strikes are deliberate: no MIDI device or audio hardware is needed, and
the mock supplies the same wave payload shape as the native telemetry frame.
The check proves the drawing path works at compact size; it is not an ear test
of the native audio tap (that remains human-gated).
