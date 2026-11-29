# MBIRA collaborator recording brief

Thank you for helping us record the mbira. These recordings are intended to help build and evaluate a playable virtual instrument. This brief describes a small, consistent set; please contact us before spending time on an item that is unclear or not practical with your setup.

## What to record

Please record the instrument in its normal playing condition, with its usual buzzers/rattles fitted and sounding. We need clean, individual tine strikes for both instruments if available:

- Mbira dzaVadzimu: every playable key in the instrument you are recording.
- Nyunga-nyunga: every playable key in the instrument you are recording, if available.

For each key, record one clean keeper at each of these three strengths:

| Layer | Approximate MIDI-velocity range | Playing direction |
|---|---:|---|
| Soft | 1–42 | The gentlest clear strike that still speaks reliably |
| Medium | 43–84 | Your normal, comfortable playing strength |
| Hard | 85–127 | A strong musical strike, without hitting so hard that the instrument or recording clips |

The ranges are guides, not a request to change your playing technique. If possible, make two or three attempts at each strength and deliver the cleanest one; keep the alternatives only if they differ in a useful, natural way. Do not add artificial effects or remove the instrument's natural buzz. If a particular key has a distinctive separate buzz/rattle that is not apparent in its ordinary strikes, include one additional buzz-forward example for that key and label it as a reference take. The current engine design consumes the three strike layers; separate buzz-forward examples are reference material, not a promised extra engine layer.

Please also provide one short body-resonance take for each instrument recorded, for example a gentle, repeatable excitation that lets the body/gourd ring clearly without a musical phrase. Keep the complete decay. The design uses one shared body layer per instrument, not a separate sample for every key or register.

## Recording setup

- Use a quiet room with fans, phones and other avoidable noise turned off. Let the instrument settle on a stable support; avoid loose jewelry, handling noise and clothing brushing the microphone.
- Keep the instrument, microphone, room and microphone position consistent across all keys and strengths. As a starting point, place a microphone about 15–25 cm from the tine field, aimed between the tines and body without obstructing the hands. A different practical position is fine; please note it in the manifest and do not move it between takes.
- Record dry and unprocessed: no reverb, delay, EQ, compression, gating, denoising, normalization or noise reduction. Leave the natural attack and full decay intact.
- Leave roughly 100 ms of clean room tone before each strike and at least 2 seconds after it, or longer when the tine is still clearly ringing. Do not trim the tail to a fixed short length.
- Check for clipping, missed/unclear strikes, rattles caused by the setup, and background speech. Aim for peaks around -12 to -6 dBFS; never let a sample reach 0 dBFS. Please keep the original takes if a cleanup edit is needed so we can compare them.

## Audio format and delivery

Please deliver uncompressed mono PCM WAV masters at 48 kHz, 24-bit. Keep one strike per file. Do not convert the masters to MP3/AAC or normalize them. If your recorder cannot make that format, please send the original files and include their actual sample rate, bit depth and channel count rather than converting them yourself.

Use these file names (three-digit MIDI note number):

```text
<delivery>/dza/n060-soft.wav
<delivery>/dza/n060-medium.wav
<delivery>/dza/n060-hard.wav
<delivery>/nyunga/n060-soft.wav
<delivery>/body/dza-body.wav
<delivery>/body/nyunga-body.wav
<delivery>/references/dza/n060-buzz.wav
```

Use `dza` for Mbira dzaVadzimu and `nyunga` for nyunga-nyunga. Omit folders for instruments not recorded. Buzz-forward reference files are optional and should only be included where that key has a distinct buzz. Do not include the sample-layer velocity in the filename as an undocumented convention; use exactly `soft`, `medium` or `hard`.

Include a `manifest.csv` with one row per file and these columns:

```text
file,instrument_id,midi_note,layer,velocity_min,velocity_max,sample_rate_hz,bit_depth,channels,duration_seconds,microphone_and_position,notes
```

For body and reference takes, use `body` or `buzz-reference` in `layer` and leave the MIDI note and velocity fields blank when they do not apply. Include the instrument's written/local name and any tuning or setup notes in `notes`. A short text file describing the instrument, tuning, microphone, room, and date is also helpful.

Send the original WAV masters and manifest together as one folder or ZIP. Please do not rename a recording after it has been entered in the manifest. The design document currently targets about 4 MB for embedded sample data; the full, uncompressed source set will likely exceed that target. We will preserve the masters and measure any derived build assets separately rather than asking you to reduce recording quality or silently trimming the takes.

## Permission and use

File delivery alone is not treated as permission to publish or redistribute the recordings. Before any recording is edited, embedded in a build, or distributed, we need written confirmation from the rights-holder that MBIRA may edit and reproduce the specific recordings, include them in the standalone application and VST3 plugin, and distribute them with those products. Please also state any attribution text, limits, or conditions you require. Until that permission is documented, recordings remain evaluation material only and must not be shipped.

No particular licensing choice is assumed by this brief; rights and attribution should be agreed directly with the recording rights-holder before release.
