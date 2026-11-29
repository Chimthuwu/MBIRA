/* MIDI status semantics (todo L35)
   The native host posts midi:'ok' when an RtMidi input port opened and
   midi:'unverified' when none did. Zero devices is a WARNING, not a failure:
   the on-screen tines (mouse) and the QWERTY map always send note.on/note.off
   through the same bridge, with or without a controller attached.
   Kept here as a pure mapping so tests can check the wording without a device
   or a browser, and so main.js has one place to update the status element. */
export function midiStatus(value) {
  const ok = value === 'ok';
  return {
    state: ok ? 'ok' : 'warn',
    label: ok ? 'MIDI: ready' : 'MIDI: no device',
    hint: ok
      ? 'MIDI input connected. The on-screen tines and QWERTY keys also play.'
      : 'No MIDI input device detected. Mouse and QWERTY keys still play the mbira.',
  };
}

export function paintMidiStatus(el, value) {
  if (!el) return null;
  const s = midiStatus(value);
  el.innerHTML = '';
  const dot = document.createElement('i');
  dot.className = `dot dot--${s.state}`;
  el.append(dot, document.createTextNode(s.label));
  el.dataset.midi = s.state;
  el.title = s.hint;
  return s;
}
