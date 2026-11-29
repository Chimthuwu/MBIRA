# MBIRA — Verified licences (Milestone 1 set)

Each entry read from the actual licence file in the pinned source (see
`deps/manifest.json` for pins/checksums). Nothing here is guessed.

| Component | Version / pin | Licence | Source file |
|---|---|---|---|
| Elementary (native runtime + JS renderer) | commit 60e7234 (core 4.0.1 / renderers 4.0.3) | MIT (Copyright (c) 2023 Nick Thompson) | thirdparty/elementary/LICENSE.md → LICENSES/Elementary-LICENSE.md |
| choc (JS context wrapper, JSON, files) | elementary cli submodule @ 60e7234 | ISC (resolved 2026-11-29 — see below) | thirdparty/elementary/cli/choc/LICENSE.md → LICENSES/choc-LICENSE.md |
| QuickJS (embedded via choc) | vendored in choc | MIT-style (Bellard/Gordon) | LICENSES/QuickJS-LICENSE.txt (extracted from choc_javascript_QuickJS.h) |
| RtAudio | 6.0.1 | MIT-style, (c) 2001-2023 Gary P. Scavone | LICENSES/RtAudio-LICENSE |
| RtMidi | 6.0.0 | MIT-style, (c) 2003-2023 Gary P. Scavone | LICENSES/RtMidi-LICENSE |
| WinLibs GCC 16.2.0 (build tool only) | r3 ucrt | GPL-3.0-with-GCC-runtime-exception; build output unaffected | toolchain, not distributed |
| esbuild (dev dependency, bundler) | 0.25.12 | MIT (npm) | package.json devDependency |
| @elemaudio/core, offline-renderer (npm, dev/test) | 4.0.1 / 4.0.3 | MIT (npm) | package.json |

## Pending verification (M2+ / before distribution)

- **VST3 SDK** — dual licence GPLv3 / proprietary Steinberg agreement. A closed
  or free-but-not-GPL MBIRA distribution REQUIRES signing Steinberg's VST3
  licence. Decision needed with the human before release. (Spike uses the SDK
  for evaluation; that is fine, distribution is the question.)
- **WebView2 Runtime** — Microsoft's runtime terms; free to redistribute via
  the Evergreen bootstrapper but check the current agreement before shipping.
- **Fonts (Cormorant Garamond, Inter)** — M3 UI; both are OFL, but verify at
  bundle time.
- **JUCE** (only if the VST3 fallback triggers) — dual GPL/commercial.

## Commercial-distribution questions for the human

1. Is MBIRA intended to be sold/closed-source? If yes → Steinberg VST3
   proprietary licence sign-up is mandatory, and the Elementary MIT licence
   permits it (attribution required).
2. Bundled WebView2 distribution vs relying on the OS-installed Evergreen
   runtime — preference?

## Resolved notes (2026-11-29)

### choc — ISC, not BSD

The audit flagged a possible ISC-vs-BSD discrepancy. Checked against the actual
vendored upstream at the pinned commit (`thirdparty/elementary/cli/choc`,
elementary @ 60e7234): `LICENSE.md` opens "it's released under the permissive
ISC license" and carries the standard ISC permission/warranty text with a link
to the ISC licence; `README.md` says "It's all permissively ISC licensed". Our
copy (`LICENSES/choc-LICENSE.md`) is byte-for-byte that file. **Resolution: choc
is ISC.** The confusion is understandable because ISC's terms are essentially
the BSD-2-clause text with the copyright-holder clause folded in; either
attribution string satisfies the licence, but ISC is the correct name to use.
No action needed beyond keeping the licence file with any distribution.

### WebView2 redistribution for the standalone

`mbira-poc live` hosts the UI through WebView2 via plain COM and relies on the
**Evergreen runtime** already present on the machine (it does not ship a copy
of the runtime). Two shipping options if MBIRA is ever distributed:

- **Evergreen bootstrapper / runtime install** — small installer that fetches
  and keeps the runtime current; Microsoft permits redistribution of the
  bootstrapper under the WebView2 Runtime terms, which should be reviewed at
  shipping time. This is the default assumption for MBIRA.
- **Fixed-version runtime** — bundle a pinned `WebView2Loader` + runtime
  folder for offline/reproducible builds; larger, needs security updates
  managed by us, and subject to the same redistribution agreement. Note that
  `WebView2Loader.dll.lib` / `WebView2.h` are regenerated from
  `deps/manifest.json` (`deps/extract/` is gitignored); those are build-time
  headers/libs, not redistributed runtime bits.

One further caveat from choc's own licence file: choc's `choc::webview::WebView`
class embeds some Microsoft redistributable code on Windows. MBIRA's native
host does **not** use that class (it uses its own plain-COM WebView2 host in
`src/native/webview_ui.h`), so that caveat does not add a redistribution
obligation here. Final call on runtime bundling remains a human decision.

