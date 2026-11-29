// todo L35 — MIDI-empty status semantics, no physical MIDI device required.
// Checks the status-label mapping AND that the on-screen/QWERTY note path still
// posts note.on while the status is a warning. Wired into `npm test`.

import assert from 'node:assert/strict';

const outbound = [];
const winHandlers = new Map();

function makeEl(tag = 'span') {
  const children = [];
  let inner = '';
  const el = {
    tagName: tag.toUpperCase(),
    children,
    className: '',
    dataset: {},
    style: { setProperty() {} },
    classList: {
      _set: new Set(),
      add(...c) { c.forEach((x) => this._set.add(x)); },
      remove(...c) { c.forEach((x) => this._set.delete(x)); },
      contains(c) { return this._set.has(c); },
    },
    handlers: new Map(),
    appendChild(c) { children.push(c); return c; },
    append(...nodes) { children.push(...nodes); el._paintText(); },
    _paintText() {
      el.textContent = children.map((c) => (typeof c.text === 'string' ? c.text : c.textContent || '')).join('');
    },
    setAttribute(k, v) { el[k] = v; },
    getAttribute(k) { return el[k]; },
    remove() {},
    addEventListener(type, fn) {
      if (!el.handlers.has(type)) el.handlers.set(type, []);
      el.handlers.get(type).push(fn);
    },
    dispatch(type, ev) { for (const fn of el.handlers.get(type) || []) fn(ev); },
    getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 }; },
    setPointerCapture() {},
    releasePointerCapture() {},
    closest(sel) { return sel === '.tine' && String(el.className).includes('tine') ? el : null; },
  };
  Object.defineProperty(el, 'innerHTML', {
    get() { return inner; },
    set(v) { inner = v; if (v === '') { children.length = 0; el.textContent = ''; } },
  });
  return el;
}

globalThis.window = {
  __MBIRA_MOCK__: { receive: (m) => outbound.push(m) },
  addEventListener(type, fn) {
    if (!winHandlers.has(type)) winHandlers.set(type, []);
    winHandlers.get(type).push(fn);
  },
};
globalThis.document = {
  createElement: (tag) => makeEl(tag),
  createTextNode: (text) => ({ text, textContent: text }),
};

const { midiStatus, paintMidiStatus } = await import('../../ui/js/status.js');

// 1. no device = warning, with an explicit "keys still work" hint
const none = midiStatus('unverified');
assert.equal(none.state, 'warn');
assert.equal(none.label, 'MIDI: no device');
assert.match(none.hint, /Mouse and QWERTY keys still play/);
assert.equal(midiStatus('ok').state, 'ok');
assert.equal(midiStatus('ok').label, 'MIDI: ready');

const el = makeEl('span');
assert.deepEqual(paintMidiStatus(el, 'unverified'), none);
assert.equal(el.dataset.midi, 'warn');
assert.equal(el.title, none.hint);
assert.equal(el.textContent, 'MIDI: no device');
assert.equal(el.children[0].className, 'dot dot--warn');
paintMidiStatus(el, 'ok');
assert.equal(el.dataset.midi, 'ok');
assert.equal(el.textContent, 'MIDI: ready');

// 2. keyboard and mouse still emit notes with zero MIDI ports
const { mountKeyboard } = await import('../../ui/js/keyboard.js');
const root = makeEl('div');
const board = makeEl('div');
mountKeyboard(root, board);

for (const fn of winHandlers.get('keydown') || []) fn({ key: 'a', repeat: false, preventDefault() {} });
const keyOn = outbound.filter((m) => m.type === 'note.on');
assert.ok(keyOn.length >= 1, 'QWERTY key must send note.on with no MIDI device');
assert.ok(Number.isInteger(keyOn[0].payload.note), 'note.on carries a MIDI note number');
for (const fn of winHandlers.get('keyup') || []) fn({ key: 'a' });
assert.ok(outbound.some((m) => m.type === 'note.off'), 'keyup sends note.off');

const tine = root.children.find((c) => String(c.className).includes('tine'));
assert.ok(tine, 'on-screen tines were built');
root.dispatch('pointerdown', { target: tine, pointerId: 7, clientY: 50, preventDefault() {} });
assert.ok(outbound.filter((m) => m.type === 'note.on').length >= 2, 'mouse tine must send note.on with no MIDI device');
root.dispatch('pointerup', { pointerId: 7 });

console.log(`midi-status OK — no-device label ${none.label} (${none.state}), QWERTY+pointer note.on sent without MIDI (${outbound.filter((m) => m.type === 'note.on').length} notes)`);
