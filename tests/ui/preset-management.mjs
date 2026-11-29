// todo L47 — preset rename/delete management on the top bar.
// Runs the real ui/js/presets.js against small DOM/localStorage stubs, so the
// persisted store and the two-click confirm can be checked without a browser.
// Wired into `npm test`.

import assert from 'node:assert/strict';
import { send } from '../../ui/js/bridge.js';
import { mountPresets, PRESET_STORAGE_KEY } from '../../ui/js/presets.js';

const db = new Map();
globalThis.localStorage = {
  getItem: (k) => (db.has(k) ? db.get(k) : null),
  setItem: (k, v) => db.set(k, String(v)),
};
const outbound = [];
globalThis.window = { __MBIRA_MOCK__: { receive: (m) => outbound.push(m) } };
globalThis.Option = class {
  constructor(text, value) { this.text = text; this.value = value; }
};

function el() {
  const handlers = new Map();
  return {
    value: '', textContent: '', disabled: false,
    options: [],
    get innerHTML() { return ''; },
    set innerHTML(_v) { this.options = []; },
    add(o) { this.options.push(o); },
    classList: { add() {}, remove() {} },
    addEventListener(t, fn) { if (!handlers.has(t)) handlers.set(t, []); handlers.get(t).push(fn); },
    fire(t, ev = {}) { for (const fn of handlers.get(t) || []) fn(ev); },
    click() { this.fire('click'); },
  };
}

const state = { master: 0.5 };
const controls = new Map([['master', { get: () => state.master, set: (v) => { state.master = v; } }]]);
const ui = {
  select: el(), nameInput: el(), saveButton: el(), renameButton: el(), deleteButton: el(),
  exportButton: el(), importButton: el(), importInput: el(),
  controls, statuses: [], instrumentId: 'mbira-dzavadzimu', getInstrumentId: () => ui.instrumentId,
  onStatus: (s) => ui.statuses.push(s),
  onRecallInstrument: (id) => send('instrument.select', { id }),
};
const mount = () => mountPresets(ui);
const stored = () => JSON.parse(db.get(PRESET_STORAGE_KEY));

let api = mount();
state.master = 0.7;
ui.nameInput.value = 'Warm';
ui.saveButton.click();
assert.equal(stored().presets.length, 1);
assert.equal(ui.select.value, 'Warm');

// rename uses the name box; the change survives a fresh mount ("page reload")
ui.nameInput.value = 'Toasty';
ui.renameButton.click();
assert.equal(stored().presets[0].name, 'Toasty');
assert.equal(stored().last, 'Toasty');
assert.equal(ui.select.value, 'Toasty');
state.master = 0.5;
api = mount();
assert.equal(ui.select.value, 'Toasty', 'last preset restored after reload');
assert.equal(state.master, 0.7, 'renamed preset still recalls its params');

// recall of a saved patch with a different instrument posts a real envelope
// through the allowlisted bridge (regression: main.js used to pass an object
// as the `type` argument, which threw before anything reached the host).
ui.instrumentId = 'nyunga-nyunga';
const before = outbound.length;
api.recall('Toasty');
const inst = outbound.slice(before).find((m) => m.type === 'instrument.select');
assert.ok(inst, 'preset recall must send instrument.select');
assert.equal(inst.payload.id, 'mbira-dzavadzimu');
assert.equal(inst.v, 1);
ui.instrumentId = 'mbira-dzavadzimu';

// a rename to an existing name is rejected (no silent overwrite)
state.master = 0.3;
ui.nameInput.value = 'Other';
ui.saveButton.click();
ui.select.value = 'Other';
ui.select.fire('change');
ui.nameInput.value = 'Toasty';
ui.renameButton.click();
assert.deepEqual(stored().presets.map((p) => p.name).sort(), ['Other', 'Toasty']);
assert.ok(ui.statuses.some((s) => /already in use/.test(s)), 'duplicate rename reported');

// delete is two-click, then falls back to Acoustic Default
ui.select.value = 'Toasty';
ui.select.fire('change');
ui.deleteButton.click();
assert.equal(stored().presets.length, 2, 'first click only arms');
assert.equal(ui.deleteButton.textContent, 'Confirm?');
ui.deleteButton.click();
assert.equal(stored().presets.length, 1, 'second click deletes');
assert.equal(stored().last, '__factory');
assert.equal(ui.select.value, '__factory');
assert.equal(ui.nameInput.value, '');
assert.equal(ui.deleteButton.textContent, 'Delete');
assert.equal(state.master, 0.5, 'active delete restores shipped snapshot');
assert.ok(ui.statuses.some((s) => /using Acoustic Default/.test(s)));

api = mount(); // reload after delete
assert.deepEqual(ui.select.options.map((o) => o.value), ['__factory', 'Other']);
assert.equal(api.store.presets.length, 1);

console.log('preset-management OK — rename/delete survive reload, duplicate rejected, active delete falls back to Acoustic Default');
