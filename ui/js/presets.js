/* ── presets ────────────────────────────────────────────────────────────────
   A preset is a named snapshot of EVERY wired control: the 3 macros, the 6
   modal knobs, master, the LFO rate and all 21 modulation-strip depths (18
   per-note + 3 LFO) — plus the loaded instrument id, so a recall re-selects the
   instrument before restoring the knobs. Values use the same paths the UI already
   posts with param.set, so a recall is a batch of real parameter changes —
   nothing here is a UI-only label.

   Storage is localStorage under PRESET_STORAGE_KEY, which lives in the WebView2
   user-data folder and therefore survives app restarts. The §5.4 preset files
   and the plugin state round-trip come with the plugin work; this module already
   defines the snapshot shape they will use: { v, params: { <path>: value } }.

   Recall posts ONE `preset.recall` envelope with the whole parameter map; the
   DSP validates all entries and applies them in one graph rebuild at the next
   audio block, so the swap is sample-boundary and click-free (spec §1.3).
   ─────────────────────────────────────────────────────────────────────────── */

export const PRESET_STORAGE_KEY = 'mbira.presets.v1';
export const PRESET_SCHEMA = 1;
import { INSTRUMENTS } from './instruments.js';
import { send } from './bridge.js';
const KNOWN_INSTRUMENTS = new Set(INSTRUMENTS.map((i) => i.id));
function knownInstrument(id){
  return typeof id === 'string' && KNOWN_INSTRUMENTS.has(id) ? id : undefined;
}

// ── preset file format (§5.4, portable, versioned) ──────────────────────────
// A single-preset file: { v:1, name, params:{<path>:value}, instrument?:<id> }
// A bank file:          { v:1, type:'bank', presets:[{name,params,instrument?}], last }
// `instrument` is an optional known instrument id (see ui/js/instruments.js);
// when a preset is recalled the host switches to it before restoring params.
// parsePresetFile returns { kind:'preset', name, params, instrument? } or
// { kind:'bank', presets:[{name,params,instrument?}], last }. Unknown v → throws
// (so a future format bump can be rejected cleanly instead of loading garbage).
export const PRESET_FILE_SCHEMA = 1;

function normalizeParams(input) {
  if (!input || typeof input !== 'object') throw new Error('preset has no params object');
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  if (Object.keys(out).length === 0) throw new Error('preset has no valid numeric params');
  return out;
}

export function serializePreset({ name = 'Preset', params = {}, instrument = undefined } = {}) {
  const out = { v: PRESET_FILE_SCHEMA, name, params };
  const inst = knownInstrument(instrument);
  if (inst) out.instrument = inst;
  return JSON.stringify(out);
}

export function serializeBank({ presets = [], last = '' } = {}) {
  const norm = presets.map((p) => {
    const o = { name: (p && typeof p.name === 'string' && p.name) || 'Preset', params: p && p.params };
    const inst = knownInstrument(p && p.instrument);
    if (inst) o.instrument = inst;
    return o;
  });
  return JSON.stringify({ v: PRESET_FILE_SCHEMA, type: 'bank', presets: norm, last });
}

export function parsePresetFile(text) {
  let obj;
  try { obj = JSON.parse(text); }
  catch { throw new Error('preset file is not valid JSON'); }
  if (!obj || typeof obj !== 'object') throw new Error('preset file is not an object');
  if (obj.v !== PRESET_FILE_SCHEMA) throw new Error(`unsupported preset version v=${obj.v}`);
  if (obj.type === 'bank') {
    if (!Array.isArray(obj.presets)) throw new Error('bank has no presets array');
    const presets = obj.presets.map((p) => ({
      name: (p && typeof p.name === 'string' && p.name) || 'Preset',
      params: normalizeParams(p && p.params),
      instrument: knownInstrument(p && p.instrument),
    }));
    return { kind: 'bank', presets, last: typeof obj.last === 'string' ? obj.last : '' };
  }
  return {
    kind: 'preset',
    name: typeof obj.name === 'string' && obj.name ? obj.name : 'Imported Preset',
    params: normalizeParams(obj.params),
    instrument: knownInstrument(obj.instrument),
  };
}

function readStore(){
  try {
    const raw = localStorage.getItem(PRESET_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && parsed.v === PRESET_SCHEMA && Array.isArray(parsed.presets)){
      const presets = parsed.presets.filter((p) =>
        p && typeof p.name === 'string' && p.name.length > 0 && p.params && typeof p.params === 'object')
        .map((p) => ({ name: p.name, params: p.params, instrument: knownInstrument(p.instrument) }));
      return { v: PRESET_SCHEMA, presets, last: typeof parsed.last === 'string' ? parsed.last : '' };
    }
  } catch (_) { /* corrupt or blocked storage: start clean */ }
  return { v: PRESET_SCHEMA, presets: [], last: '' };
}

function writeStore(store){
  try { localStorage.setItem(PRESET_STORAGE_KEY, JSON.stringify(store)); return true; }
  catch (_) { return false; }
}

const round3 = (v) => Math.round(v * 1000) / 1000;

export function mountPresets({ select, nameInput, saveButton, renameButton, deleteButton, exportButton, importButton, importInput, controls, onStatus, getInstrumentId, onRecallInstrument }){
  const store = readStore();
  const paths = [...controls.keys()].sort();

  const snapshot = () => {
    const params = {};
    for (const path of paths){
      const c = controls.get(path);
      const v = c ? c.get() : undefined;
      if (typeof v === 'number' && Number.isFinite(v)) params[path] = round3(v);
    }
    const inst = getInstrumentId ? knownInstrument(getInstrumentId()) : undefined;
    return { params, instrument: inst };
  };

  // Captured at mount time, before the user touches a control: the shipped sound
  // doubles as the factory preset ("Acoustic Default").
  const shipped = snapshot();

  const applyParams = (params) => {
    // Block-atomic recall (§5.4): ONE preset.recall message applies every value
    // on the next audio block (no per-param ramp), then the controls repaint
    // silently (no per-control param.set, which would undo the atomic swap).
    const batch = {};
    for (const path of paths){
      const v = params[path];
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      batch[path] = v;
    }
    if (Object.keys(batch).length) send('preset.recall', { params: batch });
    let applied = 0;
    for (const path of paths){
      const v = params[path];
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      const c = controls.get(path);
      if (!c) continue;
      c.set(v, true); // silent repaint only
      applied++;
    }
    return applied;
  };

  const label = (name) => (name === '__factory' ? 'Acoustic Default' : name);

  const rebuild = (selected) => {
    if (!select) return;
    select.innerHTML = '';
    select.add(new Option('Acoustic Default', '__factory'));
    for (const p of store.presets) select.add(new Option(p.name, p.name));
    select.disabled = false;
    const want = selected || '__factory';
    select.value = [...select.options].some((o) => o.value === want) ? want : '__factory';
  };

  const recall = (name) => {
    if (!name) return 0;
    const preset = name === '__factory'
      ? shipped
      : (store.presets.find((p) => p.name === name) || {});
    const params = preset.params;
    if (!params) return 0;
    // Switch instrument first so the rebuilt voice pool inherits the saved
    // params (a later instrument.select would wipe the restored values).
    const inst = preset.instrument;
    if (inst && onRecallInstrument && inst !== (getInstrumentId ? getInstrumentId() : undefined)) {
      onRecallInstrument(inst);
    }
    const applied = applyParams(params);
    store.last = name;
    writeStore(store);
    if (nameInput) nameInput.value = name === '__factory' ? '' : name;
    if (onStatus) onStatus(`${label(name)} · ${applied} params${inst ? ` · ${inst}` : ''}`);
    return applied;
  };

  const save = () => {
    const typed = (nameInput && nameInput.value ? nameInput.value : '').trim().slice(0, 40);
    const name = typed || `Preset ${store.presets.length + 1}`;
    const { params, instrument } = snapshot();
    const existing = store.presets.find((p) => p.name === name);
    if (existing) { existing.params = params; existing.instrument = instrument; }
    else store.presets.push({ name, params, instrument });
    store.last = name; // a saved preset becomes the active one after a restart
    const ok = writeStore(store);
    rebuild(name);
    if (nameInput) nameInput.value = name;
    if (onStatus) onStatus(ok ? `saved ${name} · ${Object.keys(params).length} params${instrument ? ` · ${instrument}` : ''}` : `could not save ${name}`);
    return ok;
  };

  // Rename the SELECTED stored preset. The new name comes from the existing
  // top-bar name box (no WebView2 window.prompt, which is unreliable in an
  // embedded browser); Save stays the way to create/overwrite a patch.
  const rename = () => {
    const current = select && select.value !== '__factory' ? select.value : (store.last !== '__factory' ? store.last : '');
    const preset = store.presets.find((p) => p.name === current);
    if (!preset) { if (onStatus) onStatus('select a saved preset to rename'); return false; }
    const typed = (nameInput && nameInput.value ? nameInput.value : '').trim().slice(0, 40);
    if (!typed || typed === current) { if (onStatus) onStatus('type a new name in the box, then Rename'); return false; }
    if (store.presets.some((p) => p !== preset && p.name === typed)) {
      if (onStatus) onStatus(`name ${typed} is already in use`);
      return false;
    }
    preset.name = typed;
    if (store.last === current) store.last = typed;
    const ok = writeStore(store);
    rebuild(typed);
    if (nameInput) nameInput.value = typed;
    if (onStatus) onStatus(ok ? `renamed ${current} → ${typed}` : `could not save rename`);
    return ok;
  };

  // Delete needs two clicks on the SAME selected preset (no window.confirm in
  // WebView2). The arm expires after 5 s. Deleting the active preset restores
  // Acoustic Default so the controls and sound agree with the new selection.
  let armed = null, armTimer = 0;
  const disarm = () => {
    armed = null;
    clearTimeout(armTimer);
    if (deleteButton) { deleteButton.textContent = 'Delete'; deleteButton.classList.remove('is-armed'); }
  };
  const remove = () => {
    const current = select && select.value !== '__factory' ? select.value : (store.last !== '__factory' ? store.last : '');
    if (!current || !store.presets.some((p) => p.name === current)) {
      disarm();
      if (onStatus) onStatus('select a saved preset to delete');
      return false;
    }
    if (armed !== current) {
      disarm();
      armed = current;
      if (deleteButton) { deleteButton.textContent = 'Confirm?'; deleteButton.classList.add('is-armed'); }
      if (onStatus) onStatus(`click Delete again to remove ${current}`);
      armTimer = setTimeout(disarm, 5000);
      return false;
    }
    store.presets = store.presets.filter((p) => p.name !== current);
    if (store.last === current) store.last = '__factory';
    const ok = writeStore(store);
    disarm();
    rebuild('__factory');
    if (nameInput) nameInput.value = '';
    recall('__factory'); // shipped snapshot: one block-atomic swap, resets store.last
    if (onStatus) onStatus(ok ? `deleted ${current} · using Acoustic Default` : `deleted ${current} in memory; could not save`);
    return ok;
  };

  select?.addEventListener('change', () => { disarm(); recall(select.value); });
  saveButton?.addEventListener('click', save);
  renameButton?.addEventListener('click', rename);
  deleteButton?.addEventListener('click', remove);
  nameInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter'){ e.preventDefault(); save(); }
  });

  // ── §5.4: portable preset files on disk (versioned round-trip) ──
  const download = (filename, text) => {
    try {
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch (_) { if (onStatus) onStatus('export failed'); }
  };

  exportButton?.addEventListener('click', () => {
    const { params, instrument } = snapshot();
    const base = (nameInput && nameInput.value ? nameInput.value : 'preset')
      .trim().replace(/[^\w.-]+/g, '_') || 'preset';
    download(`${base}.mbirapreset`, serializePreset({ name: (nameInput && nameInput.value) || 'Preset', params, instrument }));
    if (onStatus) onStatus(`exported ${Object.keys(params).length} params${instrument ? ` · ${instrument}` : ''}`);
  });

  importButton?.addEventListener('click', () => importInput?.click());

  importInput?.addEventListener('change', async () => {
    const f = importInput.files && importInput.files[0];
    if (!f) return;
    try {
      const r = parsePresetFile(await f.text());
      if (r.kind === 'bank') {
        for (const p of r.presets) {
          const ex = store.presets.find((q) => q.name === p.name);
          if (ex) { ex.params = p.params; ex.instrument = p.instrument; }
          else store.presets.push({ name: p.name, params: p.params, instrument: p.instrument });
        }
        if (r.last) store.last = r.last;
      } else {
        const ex = store.presets.find((q) => q.name === r.name);
        if (ex) { ex.params = r.params; ex.instrument = r.instrument; }
        else store.presets.push({ name: r.name, params: r.params, instrument: r.instrument });
      }
      writeStore(store);
      rebuild(store.last && store.presets.some((p) => p.name === store.last) ? store.last : '__factory');
      if (store.last) recall(store.last);
      if (onStatus) onStatus(`imported ${r.kind === 'bank' ? r.presets.length + ' presets' : r.name}`);
    } catch (e) {
      if (onStatus) onStatus(`import failed: ${e.message}`);
    } finally {
      importInput.value = '';
    }
  });

  // Restore the preset used last session, so the knobs and strips come back as
  // they were left. The engine boots at the shipped defaults, so this recall is
  // what makes the sound match the UI after a restart.
  const restored = store.last && store.presets.some((p) => p.name === store.last) ? store.last : '';
  rebuild(restored || '__factory');
  if (restored) recall(restored);
  else if (select) select.value = '__factory';

  return { recall, save, rename, remove, snapshot, shipped, store };
}
