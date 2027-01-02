// The state of the editor and every way it changes. All state is the
// design document (model.js) plus what the UI remembers (selection, open
// panel, preferences); every edit goes through commit( ), which records
// undo, saves to localStorage and tells the listeners. The panels render
// on 'change' and 'select' (app.js wires them), so this module knows no
// panel.
import { findNode, normalizeDesign, walk } from '../model.js';
import { STARTERS } from '../starters.js';
import { toBase64Url, fromBase64Url, deflate, inflate } from '../handoff.js';
import { PLAYGROUND_ROOT, TOOLS } from '../family.js';
import { $, displayType, toastError, setStatus } from './dom.js';
import { withStoredRelease } from './release.js';

const listeners = { change: [], select: [], panel: [] };
// on('change', fn(opts)) after every edit, on('select', fn(opts)) after
// every change of selection, on('panel', fn( )) when another tab of the
// drawer opens
export function on(event, fn) {
  listeners[event].push(fn);
}
function emit(event, arg) {
  for (const fn of listeners[event]) fn(arg || {});
}
// a re-render without an edit: what the panels show of the design changed
// (a control the runtime described), the design did not
export function emitChange() {
  state.rev += 1;
  emit('change', {});
}

const STORE_KEY = 'abap2ui5-designer:design';

const PREFS_KEY = 'abap2ui5-designer:prefs';


export const state = {
  design: null,
  selected: 'root',
  // the other selected controls, when Ctrl or Shift extends the selection
  // - `selected` is the one the properties show
  also: [],
  undo: [],
  redo: [],
  panel: 'insert',
  view: 'split',
  code: 'abap',
  mode: 'design',
  collapsed: new Set(),
  inspector: { filter: '', onlySet: false },
  previewReady: false,
  // which document is open: another number for every design that replaces
  // one (replaceDesign), the old number again when Undo brings the old
  // design back - the canvas is loaded anew for another document
  doc: 0,
  rev: 0, // bumped on every change of the design - a cheap cache key
  prefs: { device: '100%', theme: 'auto', ui5: '', view: 'split' },
};

const TRUSTED_UI5_HOSTS = ['localhost', '127.0.0.1', '[::1]', 'sdk.openui5.org', 'ui5.sap.com', 'openui5.hana.ondemand.com', 'sapui5.hana.ondemand.com'];

// a ?ui5= a link may set: a version, local, a path on this server, or a
// URL on this host, localhost or one of SAP's UI5 CDNs. A URL is judged
// by where the browser resolves it: `//host/…` and `/\host/…` look like
// paths but name another host, so they are refused outright
export function isLinkableUi5(v) {
  if (/^local(?::[\w.-]+)?$/.test(v)) return true;
  if (/^[\\/]{2}/.test(v)) return false;
  try {
    const url = new URL(v, location.href);
    if (url.origin === location.origin) return true;
    return /^https?:$/.test(url.protocol) && (url.hostname === location.hostname || TRUSTED_UI5_HOSTS.includes(url.hostname));
  } catch { return false; }
}

// a ?playground= a link may set: where Export -> Open in sends the whole
// class, in the share fragment - so only the playground's own origin (the
// one the four tools share), this server and localhost, for a deployment
// under test. The same spirit as isLinkableUi5( )
const FAMILY_ORIGINS = [PLAYGROUND_ROOT, ...TOOLS.map((t) => t.href)].flatMap((href) => {
  try { return [new URL(href).origin]; } catch { return []; }
});
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
export function isLinkablePlayground(v) {
  if (typeof v !== 'string' || !v || /^[\\/]{2}/.test(v) || /\s/.test(v)) return false;
  try {
    const url = new URL(v, location.href);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return false;
    return url.origin === location.origin || FAMILY_ORIGINS.includes(url.origin) || LOCAL_HOSTS.includes(url.hostname);
  } catch { return false; }
}

// a UI5 of your own for the canvas, as typed: the folder that holds
// resources/ - an http(s) URL or a path on this server (preview.html
// checks the same shape, and the hosts above, in its own script)
export const isUi5Url = (v) => /^(https?:\/\/|\.{0,2}\/)[^"'<>\s]*$/.test(v);

// The preferences as the editor can use them: what an older editor or a
// hand wrote and no panel can read is dropped for the default - one broken
// entry must not keep the editor from starting, at every start
const PREF_SHAPES = {
  device: (v) => /^\d+(?:px|%)$/.test(v),
  theme: (v) => /^(?:auto|sap_\w+)$/.test(v),
  ui5: (v) => typeof v === 'string',
  view: (v) => ['split', 'canvas', 'code'].includes(v),
  zoom: (v) => v > 0 && v <= 1,
  drawerW: (v) => Number.isFinite(v) && v > 0,
  inspectorW: (v) => Number.isFinite(v) && v > 0,
  recentTypes: (v) => Array.isArray(v) && v.every((t) => typeof t === 'string'),
};
export function readPrefs(json) {
  let stored = null;
  try { stored = JSON.parse(json || '{}'); } catch { /* defaults */ }
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
  return Object.fromEntries(Object.entries(stored).filter(([k, v]) => !Object.hasOwn(PREF_SHAPES, k) || PREF_SHAPES[k](v)));
}

export function loadPrefs() {
  try { Object.assign(state.prefs, readPrefs(localStorage.getItem(PREFS_KEY))); } catch { /* defaults */ }
  // The canvas theme follows the editor's appearance ('auto') since there
  // is a choice: Horizon was the default before, and prefs are written
  // whole on any change (a width, the zoom), so a stored 'sap_horizon' is
  // nearly always that default rather than a choice - it becomes 'auto'
  // once. Any other stored theme was picked and stays.
  if (!state.prefs.themeAuto) {
    if (state.prefs.theme === 'sap_horizon') state.prefs.theme = 'auto';
    state.prefs.themeAuto = 1;
  }
  // ?ui5=<version|local> overrides the stored version, for links and tests
  // - but a UI5 on a host of its own only when the user typed it into
  // the UI5 field: its scripts run on this origin, a link is anybody's
  // It holds for this visit (state.linkUi5, canvasUi5( )) and is never
  // written to the preferences: a link somebody sent must not change the
  // UI5 of every later visit.
  const q = new URLSearchParams(location.search).get('ui5');
  delete state.linkUi5;
  if (q !== null && isLinkableUi5(q)) state.linkUi5 = q;
  else if (q !== null) state.refusedUi5 = q;
  // ?playground=<base url> sets where Export -> Open in goes - for this
  // visit only, and only to a host of the family (isLinkablePlayground( )):
  // a link is anybody's, and a remembered one would send every class after
  // it there. Editors before this one remembered it in the preferences:
  // forgotten, there too.
  if ('playground' in state.prefs) { delete state.prefs.playground; savePrefs(); }
  const pg = new URLSearchParams(location.search).get('playground');
  if (pg !== null && isLinkablePlayground(pg)) state.playground = new URL(pg, location.href).href;
  else if (pg !== null) state.refusedPlayground = pg;
  state.view = state.prefs.view || 'split';
}

// the UI5 the canvas runs on: the link's for this visit, else the one
// chosen in the UI5 field ('' is the latest from the CDN)
export function canvasUi5() {
  return (typeof state.linkUi5 === 'string' ? state.linkUi5 : state.prefs.ui5) || '';
}

export function savePrefs() {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(state.prefs)); } catch { /* private mode */ }
}

// the text this tab last read from the store or wrote into it: another one
// there is another tab's design
let stored = null;

export function loadDesign() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    stored = raw;
    if (raw) {
      return normalizeDesign(JSON.parse(raw));
    }
  } catch { /* start fresh */ }
  return freshDesign();
}

// what the editor starts with when the browser holds no design it can use
export function freshDesign() {
  const d = withStoredRelease(STARTERS.find((s) => s.id === 'form').make());
  untouched.add(JSON.stringify(d));
  return d;
}

// A design in a link: #d=<base64 of the deflated JSON> - a few kilobytes
// for a page, well inside what a browser takes in a URL
export async function designToLink(d) {
  return `${location.origin}${location.pathname}#d=${toBase64Url(await deflate(JSON.stringify(d)))}`;
}

// null when the fragment is no design link at all; a design link that
// does not unpack - cut off on its way, or changed - fails with what to
// tell the user, never with the browser's own "Failed to fetch"
export const DAMAGED_LINK = 'The link is damaged: it was cut off or changed on its way, and holds no design. Ask for the link again.';
// three kilobytes of a link hold a hundred thousand controls. The design of
// a link is stored before it is shown, and rendered at every start: one that
// takes the browser half a minute takes it every time from then on
const MAX_LINKED_CONTROLS = 10_000;
export async function designFromLink(hash) {
  if (!/^#d=/.test(hash || '')) return null;
  const m = /^#d=([A-Za-z0-9_-]+)$/.exec(hash);
  if (!m) throw new Error(DAMAGED_LINK);
  let d;
  try {
    d = normalizeDesign(JSON.parse(await inflate(fromBase64Url(m[1]))));
  } catch {
    throw new Error(DAMAGED_LINK);
  }
  let controls = 0;
  walk(d.root, () => { controls += 1; return true; });
  if (controls > MAX_LINKED_CONTROLS) throw new Error(`The link holds a design of ${controls} controls - more than the editor can show. It is not opened.`);
  return d;
}

// the design as text, kept per revision: a commit needs the text of the
// design before it for undo, and that is the text of the last commit
let snap = { rev: -1, json: '' };
function snapshot() {
  if (snap.rev !== state.rev) snap = { rev: state.rev, json: JSON.stringify(state.design) };
  return snap.json;
}

// the browser store: typing into a field (`later`) writes it once the
// burst is over, and at the latest when the page goes away - every other
// edit at once
let persistTimer = null;
function persist(later) {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(flushPersist, 250);
  if (!later) flushPersist();
}
export function flushPersist() {
  if (persistTimer === null) return;
  clearTimeout(persistTimer);
  persistTimer = null;
  try {
    const there = localStorage.getItem(STORE_KEY);
    if (there && there !== stored && there !== snapshot()) keepTheirs(there);
    storeDesign(snapshot());
    stored = snapshot();
    storeFailed = false;
    setStatus('saved in this browser');
  } catch {
    // quota or private mode: said once, not on every keystroke
    if (!storeFailed) toastError('This browser does not keep the design (its storage is full or off) - save it as a file to keep it.');
    storeFailed = true;
  }
}
let storeFailed = false;

// The open design goes before the ones it replaced: a store that is full
// gives up the oldest of Recent for it - and gets them back when even that
// does not make the room
function storeDesign(json) {
  try { localStorage.setItem(STORE_KEY, json); return; } catch (err) {
    const list = storeFailed ? [] : recentDesigns();
    for (let n = list.length - 1; n >= 0; n--) {
      localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, n)));
      try { localStorage.setItem(STORE_KEY, json); return; } catch { /* one more */ }
    }
    if (list.length) localStorage.setItem(RECENT_KEY, JSON.stringify(list));
    throw err;
  }
}

// The design of another tab this one is about to overwrite goes to Recent:
// that tab may be closed by now, and nobody else has it. Two tabs edited
// in turn leave one entry, not one per edit - of the same design, which its
// first control tells: a third tab's takes nobody's place.
let theirs = null;
function keepTheirs(json) {
  try {
    const d = normalizeDesign(JSON.parse(json));
    const top = (x) => x.root.aggs.content[0] && x.root.aggs.content[0].id;
    theirs = rememberRecent(d, theirs && top(JSON.parse(theirs.json)) === top(d) ? theirs : null);
  } catch { /* not a design */ }
}

// another tab of the editor saved its design over this one's: say so -
// the next edit here overwrites it in turn (and keeps it under Recent)
const otherTab = [];
export function onOtherTab(fn) { otherTab.push(fn); }
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== STORE_KEY || !e.newValue || e.newValue === snapshot()) return;
    for (const fn of otherTab) fn(e.newValue);
  });
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushPersist);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPersist(); });
}

// Try is for using the view as its user would: nothing changes the design
// there. Decided here, at the four places the design is written - commit( ),
// replaceDesign( ), undo( ) and redo( ) - so every route into them, the
// inspector, the outline, the palette, the Data tab, the File menu, the keys,
// is refused the same way and with the same line in the status. The panels
// are made inert in Try as well (app.js), so nobody types into a field that
// then refuses; this is the net under that. What the app in the canvas
// changes - a value typed into a bound field - is the app's model, lives in
// the canvas and never reaches the design.
export const TRY_HINT = 'Try uses the view - switch to Edit to change the design';
export function tryMode() {
  return state.mode === 'interact';
}
export function changesDesign() {
  if (!tryMode()) return true;
  setStatus(TRY_HINT);
  return false;
}

// an undo step: the design and what was selected in it
const step = () => ({ json: snapshot(), selected: state.selected, also: [...state.also], doc: state.doc });

// the extra selection keeps only controls that are still there
function pruneSelection() {
  if (!findNode(state.design.root, state.selected)) state.selected = 'root';
  state.also = state.also.filter((id) => id !== state.selected && id !== 'root' && findNode(state.design.root, id));
}

// Every change: snapshot for undo, apply, then re-render. `fn` may return
// the id to select next. Typing into one field merges into one undo step
// (`mergeKey`) and keeps the focus where it is (`keepFocus`).
export function commit(fn, opts = {}) {
  if (!changesDesign()) return;
  const before = snapshot();
  const selectedBefore = { selected: state.selected, also: [...state.also] };
  let next;
  try {
    next = fn(state.design);
  } catch (err) {
    // an edit that fails half way leaves nothing behind: the design is
    // the one before it, and the panels never saw the half
    state.design = JSON.parse(before);
    toastError(err.message);
    return;
  }
  const after = JSON.stringify(state.design);
  if (after === before && !opts.force) {
    if (typeof next === 'string') select(next);
    return;
  }
  if (!opts.mergeKey || state.lastMergeKey !== opts.mergeKey) {
    state.undo.push({ json: before, ...selectedBefore, doc: state.doc });
    if (state.undo.length > 200) state.undo.shift();
  }
  state.lastMergeKey = opts.mergeKey || null;
  dropRedo();
  if (typeof next === 'string') { state.selected = next; state.also = []; }
  state.rev += 1;
  snap = { rev: state.rev, json: after };
  pruneSelection();
  persist(!!opts.mergeKey);
  emit('change', opts);
}

function restore(entry) {
  state.design = JSON.parse(entry.json);
  state.doc = entry.doc;
  state.lastMergeKey = null;
  // the controls that were selected when the step was taken
  if (entry.selected) state.selected = entry.selected;
  state.also = [...(entry.also || [])];
  state.rev += 1;
  snap = { rev: state.rev, json: entry.json };
  pruneSelection();
  persist();
  emit('change', {});
  emit('select', {});
}

export function undo() {
  if (!changesDesign()) return;
  if (!state.undo.length) return;
  state.redo.push(step());
  restore(state.undo.pop());
}

export function redo() {
  if (!changesDesign()) return;
  if (!state.redo.length) return;
  state.undo.push(step());
  restore(state.redo.pop());
}

// The designs that were replaced - by New, Open, Import or a shared link -
// so one can go back to them: the last eight, newest first
const RECENT_KEY = 'abap2ui5-designer:recent';
// a list of kept designs, without the entries that are none
function storedList(key) {
  try {
    const list = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(list) ? list.filter((r) => r && typeof r.json === 'string' && typeof r.className === 'string') : [];
  } catch { return []; }
}
export function recentDesigns() {
  return storedList(RECENT_KEY);
}
// templates as they came: one nobody touched is a click away under New, and
// looking through them must not push the user's designs out of Recent
const untouched = new Set();
// the entry made; `instead`: an entry it takes the place of
function rememberRecent(d, instead) {
  if (!d || !d.root) return null;
  const json = JSON.stringify(d);
  if (untouched.has(json)) return null;
  const entry = { className: d.className, description: d.description || '', at: Date.now(), json };
  const list = recentDesigns().filter((r) => r.json !== json && !(instead && r.at === instead.at && r.json === instead.json));
  list.unshift(entry);
  // a store that is full takes fewer: the newest goes before the oldest
  for (let n = Math.min(list.length, 8); n > 0; n--) {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, n))); return entry; } catch { /* quota */ }
  }
  return null;
}

// An edit ends what Redo could bring back. A whole design among it - Undo
// went back past the one that had been opened - is no step but the work on
// that design: its last state goes to Recent
function dropRedo() {
  const seen = new Set([state.doc]);
  for (const r of state.redo) {
    if (seen.has(r.doc)) continue;
    seen.add(r.doc);
    rememberRecent(JSON.parse(r.json));
  }
  state.redo = [];
}

let docs = 0;
// true when the design was replaced - in Try it is not, and whoever asked
// must not say it was. `opts.template`: `d` is a template as it came
export function replaceDesign(d, opts = {}) {
  if (!changesDesign()) return false;
  if (opts.template) untouched.add(JSON.stringify(d));
  rememberRecent(state.design);
  state.undo.push(step());
  dropRedo();
  state.design = d;
  docs += 1;
  state.doc = docs;
  state.selected = d.root.aggs.content && d.root.aggs.content[0] ? d.root.aggs.content[0].id : 'root';
  state.also = [];
  // typing into the new design is a step of its own, never merged into
  // the replacement
  state.lastMergeKey = null;
  state.collapsed.clear();
  state.rev += 1;
  persist();
  emit('change', {});
  return true;
}

// The designs kept in this browser under their class name - a library
// next to the one design that is open
const LIBRARY_KEY = 'abap2ui5-designer:library';
export function libraryDesigns() {
  return storedList(LIBRARY_KEY);
}
function writeLibrary(list) {
  localStorage.setItem(LIBRARY_KEY, JSON.stringify(list));
}
// What became of the draft of that class name: '' when there was none,
// 'updated' when it was an earlier state of the open design, which Undo
// still reaches, 'replaced' when it was another one - every template comes
// with the same class name - which goes to Recent
export function saveToLibrary(d) {
  const list = libraryDesigns();
  const had = list.find((r) => r.className === d.className);
  const json = JSON.stringify(d);
  const own = !had || had.json === json || state.undo.some((u) => u.doc === state.doc && u.json === had.json);
  const rest = list.filter((r) => r.className !== d.className);
  rest.unshift({ className: d.className, description: d.description || '', at: Date.now(), json });
  writeLibrary(rest);
  // typing goes on in a step of its own: Undo comes back to the draft
  state.lastMergeKey = null;
  if (own) return had ? 'updated' : '';
  try { rememberRecent(JSON.parse(had.json)); } catch { /* not a design */ }
  return 'replaced';
}
export function removeFromLibrary(className) {
  writeLibrary(libraryDesigns().filter((r) => r.className !== className));
}

// `opts.extend`: Ctrl or Shift held - the control joins the selection,
// or leaves it when it is in it already
export function select(id, opts = {}) {
  if (!findNode(state.design.root, id)) id = 'root';
  if (opts.extend && id !== 'root' && state.selected !== 'root') {
    const all = selectedIds();
    if (all.includes(id)) {
      const rest = all.filter((x) => x !== id);
      if (rest.length) { state.selected = rest[rest.length - 1]; state.also = rest.slice(0, -1); }
    } else {
      state.also = all;
      state.selected = id;
    }
  } else {
    state.selected = id;
    state.also = [];
  }
  // typing after a change of selection is a new undo step
  state.lastMergeKey = null;
  // a selected node is never hidden in a collapsed branch
  for (const x of selectedIds()) for (const a of ancestors(x)) state.collapsed.delete(a.id);
  emit('select', opts);
}

// several controls at once, the last one shown in the properties
export function selectMany(ids) {
  const ok = ids.filter((id) => id !== 'root' && findNode(state.design.root, id));
  if (!ok.length) { select('root'); return; }
  state.selected = ok[ok.length - 1];
  state.also = ok.slice(0, -1);
  state.lastMergeKey = null;
  for (const x of ok) for (const a of ancestors(x)) state.collapsed.delete(a.id);
  emit('select', {});
}

// every selected control, the one the properties show last
export function selectedIds() {
  return state.selected === 'root' ? [] : [...state.also, state.selected];
}

export function ancestors(id) {
  const out = [];
  let hit = findNode(state.design.root, id);
  while (hit && hit.parent) {
    out.unshift(hit.parent);
    hit = findNode(state.design.root, hit.parent.id);
  }
  return out;
}

export function labelOfSelection() {
  const hit = findNode(state.design.root, state.selected);
  return hit && hit.node.id !== 'root' ? displayType(hit.node.type) : '';
}


export function showPanel(panel) {
  state.panel = panel;
  for (const b of document.querySelectorAll('.rail-btn')) {
    const on = b.dataset.panel === panel;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
    b.setAttribute('aria-controls', `panel-${b.dataset.panel}`);
    b.tabIndex = on ? 0 : -1;
  }
  for (const p of ['insert', 'layers', 'data', 'issues']) $(`#panel-${p}`).classList.toggle('hidden', p !== panel);
  emit('panel');
}
