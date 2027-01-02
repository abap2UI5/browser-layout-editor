// The layout editor UI, after the pattern of the SAP Web IDE layout editor
// and styled after SAP Fiori Horizon. One idea of its own shapes it: the
// class is the product, so the code is never hidden - canvas and class sit
// side by side, a control and its lines in the chain are selected together.
//
// Left: controls, outline, data and problems as tabs. Middle: the canvas (real
// UI5 in a frame) and the class. Right: the properties. All state is the
// design document (model.js) in src/ui/store.js; every edit goes through
// commit( ), which records undo, saves to localStorage and tells this
// module, which renders the panels (src/ui/*.js).
import { validate, checkClassName, normalizeDesign } from './model.js';
import { generateClass, fileName } from './abap.js';
import { generateClassSource, problems } from './clas.js';
import { toXml } from './xml.js';
import { state, on, loadPrefs, savePrefs, canvasUi5, loadDesign, freshDesign, designFromLink, replaceDesign, commit, undo, redo, select, showPanel, labelOfSelection, onOtherTab, tryMode, TRY_HINT } from './ui/store.js';
import { $, toast, toastError, download, press } from './ui/dom.js';
import { renderInsert, renderInsertTarget, onInsertKey } from './ui/insert.js';
import { renderLayers, onLayersKey, clearDropMarks, renderCrumbs } from './ui/layers.js';
import { renderInspector } from './ui/inspector.js';
import { renderData, renderIssues } from './ui/data.js';
import { renderCode, highlightCode, setCode, setView, copyText, codeText } from './ui/code.js';
import { loadPreview, postPreview, sendPreview, renderEventLog, themePreview, onThemeFallback, onUi5Version } from './ui/preview.js';
import { layoutCanvas, wireCanvasLayout } from './ui/device.js';
import { handleDrop, copySelection, pasteSelection, addControlByName, addControl } from './ui/edit.js';
import { openPalette } from './ui/palette.js';
import { newDialog, importDialog, openClassDialog, openClassFromUrl, openClassFromPlayground, recentDialog, shareLink, openFile, saveDesign, saveToBrowser, exportZip, openIn, openInVscode } from './ui/files.js';
import { onKey, helpDialog } from './ui/keys.js';
import { wireAppearance, wireFullscreen } from './ui/appearance.js';
import { fillToolMenu, fillOpenIn } from './ui/tools.js';
import { fillReleaseSelect, releaseOfDesign, designRelease, rememberRelease } from './ui/release.js';
import { followAppearance, canvasTheme, themeInUi5, quartzFor } from './ui/canvas-theme.js';
import { fillUi5List, readUi5, minorOf } from './ui/ui5field.js';
import { wirePhoneTabs, showPane, onPhone } from './ui/phone.js';
import { showFirstSteps, closeFirstSteps } from './ui/first-steps.js';


// every menu closes the others when it opens - and says so to a screen reader
const menus = [];
function wireMenu(button, menu) {
  // On phones the dialog owns dismissal, including Escape and focus return.
  const close = () => {
    if (onPhone()) return;
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  };
  menus.push(close);
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = menu.hidden;
    for (const c of menus) c();
    menu.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  });
  // the button has the focus before the entry runs: a dialog it opens gives
  // the focus back to where it was, and the entry is hidden by then
  menu.addEventListener('click', () => { if (!onPhone()) button.focus(); }, true);
  menu.addEventListener('click', close);
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) close(); });
  // the focus went elsewhere (Tab, a field): the menu does not stay open
  // behind it - nor when the canvas took the click, which no listener here
  // hears (the window's blur in Try, a selection in Edit)
  for (const el of [menu, button]) {
    el.addEventListener('focusout', (e) => { const to = e.relatedTarget; if (to && to !== button && !menu.contains(to)) close(); });
  }
  window.addEventListener('blur', close);
  on('select', close);
  // Escape closes the menu and gives the focus back to its button - also
  // when a click on a disabled entry lost the focus, and is no Escape of
  // the selection then
  document.addEventListener('keydown', (e) => {
    if (onPhone() || e.key !== 'Escape' || menu.hidden || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    e.stopPropagation();
    close();
    button.focus();
  }, true);
  // the arrow keys walk the entries, as in every menu; Down on the button
  // opens it
  const walk = (e) => {
    if (onPhone() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    if (menu.hidden) {
      if (e.key !== 'ArrowDown') return;
      button.click();
    }
    const list = [...menu.querySelectorAll('button:not(:disabled), a[href]')].filter((x) => x.offsetParent);
    if (!list.length) return;
    const i = list.indexOf(document.activeElement);
    const next = { ArrowDown: i + 1, ArrowUp: i < 0 ? list.length - 1 : i - 1, Home: 0, End: list.length - 1 }[e.key];
    e.preventDefault();
    e.stopPropagation();
    list[(next + list.length) % list.length].focus();
  };
  menu.addEventListener('keydown', walk);
  button.addEventListener('keydown', walk);
}


function applyWidths() {
  const ws = $('.workspace');
  for (const [key, prop] of [['drawerW', '--drawer-w'], ['inspectorW', '--inspector-w']]) {
    if (state.prefs[key]) ws.style.setProperty(prop, `${state.prefs[key]}px`); else ws.style.removeProperty(prop);
  }
}

function wireResizer(handle, pane, min, max) {
  if (!handle) return;
  const key = `${pane}W`;
  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const start = e.clientX;
    const from = state.prefs[key] || (pane === 'drawer' ? 280 : 320);
    const move = (ev) => {
      const delta = pane === 'drawer' ? ev.clientX - start : start - ev.clientX;
      state.prefs[key] = Math.round(Math.max(min, Math.min(max, from + delta)));
      applyWidths();
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      savePrefs();
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  });
  handle.addEventListener('dblclick', () => { delete state.prefs[key]; applyWidths(); savePrefs(); });
}


// Every change renders once per frame: a burst of edits (a paste of many
// nodes, typing) is one pass over the panels; the focus is kept only when
// every edit of the burst asked for it
let pendingRender = null;
function scheduleRender(opts = {}) {
  if (pendingRender) { pendingRender.keepFocus = pendingRender.keepFocus && !!opts.keepFocus; return; }
  pendingRender = { keepFocus: !!opts.keepFocus };
  requestAnimationFrame(() => { const o = pendingRender; pendingRender = null; renderAll(o); });
}

function renderAll(opts = {}) {
  const d = state.design;
  const cn = $('#className');
  if (document.activeElement !== cn) cn.value = d.className;
  cn.classList.toggle('invalid', !!checkClassName(d.className));
  if (document.activeElement !== $('#description')) $('#description').value = d.description || '';
  $('#abapRelease').value = releaseOfDesign(d);
  // what is not on screen renders when it comes on screen (renderPanel,
  // setView) - the outline, the data and the class of a large design are
  // the cost of every keystroke otherwise
  if (state.panel === 'layers') renderLayers();
  // keep the input being typed into: re-rendering its panel would drop it
  if (!opts.keepFocus || !$('#inspector').contains(document.activeElement)) renderProperties();
  if (state.panel === 'data' && (!opts.keepFocus || !$('#dataPanel').contains(document.activeElement))) renderData();
  renderIssues();
  renderCrumbs();
  renderInsertTarget();
  // (on a phone the Code pane shows it whatever the view is)
  if (state.view !== 'canvas' || $('#workspace').dataset.pane === 'code') renderCode();
  sendPreview();
  reflectMode();
}

// Try changes no design (changesDesign( ) in src/ui/store.js refuses every
// write), and says so before anybody tries: the panels that edit it are
// inert - visible, unclickable, a line at their top saying why - and the
// fields and the File menu's entries that would replace it are disabled.
// What only reads or leaves the editor - the views, the device, the zoom,
// the theme, Export, Save, the palette's Switch to Edit - stays as it is.
const TRY_DISABLES = ['className', 'description', 'abapRelease', 'btnNew', 'btnOpen', 'btnOpenClass', 'btnImport', 'btnRecent'];
const TRY_INERT = ['inspector', 'panel-insert', 'dataPanel'];
function reflectMode() {
  const trying = tryMode();
  document.body.classList.toggle('is-try', trying);
  for (const id of TRY_INERT) { const el = document.getElementById(id); if (el) el.inert = trying; }
  for (const id of TRY_DISABLES) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.disabled = trying;
    if (trying) el.dataset.tryTitle ??= el.title || '';
    el.title = trying ? TRY_HINT : el.dataset.tryTitle ?? el.title;
    if (!trying) delete el.dataset.tryTitle;
  }
  $('#btnUndo').disabled = trying || !state.undo.length;
  $('#btnRedo').disabled = trying || !state.redo.length;
}


// The properties of another control have other fields: where the focus was in
// one that is gone, it stays in the panel - on the panel itself, so Tab goes
// to its first field and the keys still act on the selection - and is not
// back at the top of the page, a dozen tabs away
function renderProperties() {
  const box = $('#inspector');
  const had = box.contains(document.activeElement);
  renderInspector();
  if (!had || box.contains(document.activeElement)) return;
  box.tabIndex = -1;
  box.focus({ preventScroll: true });
}

// the tab of the drawer that just opened shows the design as it is now
function renderPanel() {
  if (state.panel === 'layers') renderLayers();
  else if (state.panel === 'data') renderData();
  else if (state.panel === 'issues') renderIssues();
}

// the tabs of the drawer: arrow keys go from tab to tab, Home and End to
// the first and the last, as a tablist does
function onRailKey(e) {
  // Ctrl, Alt and Meta with an arrow are the editor's (move, parent)
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tabs = [...document.querySelectorAll('.rail-btn')];
  const i = tabs.indexOf(document.activeElement);
  if (i < 0) return;
  const next = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  const t = tabs[(next + tabs.length) % tabs.length];
  showPanel(t.dataset.panel);
  t.focus();
}

function wire() {
  $('#insertSearch').addEventListener('input', renderInsert);
  $('#panel-insert').addEventListener('keydown', onInsertKey);
  $('#className').addEventListener('input', (e) => {
    const v = e.target.value.toUpperCase().replace(/\s/g, '');
    // the field shows the name the class gets, the caret stays in place
    if (e.target.value !== v) {
      const at = Math.max(0, e.target.selectionStart - (e.target.value.length - v.length));
      e.target.value = v;
      e.target.setSelectionRange(at, at);
    }
    commit((d) => { d.className = v; }, { mergeKey: 'className', keepFocus: true });
  });
  $('#description').addEventListener('input', (e) => commit((d) => { d.description = e.target.value; }, { mergeKey: 'description', keepFocus: true }));
  // the release chosen is remembered for every abap2UI5 tool (RELEASE_KEY)
  fillReleaseSelect($('#abapRelease'));
  $('#abapRelease').addEventListener('change', (e) => {
    rememberRelease(e.target.value);
    const r = designRelease(e.target.value);
    commit((d) => { if (r) d.release = r; else delete d.release; });
  });
  wireMenu($('#btnFile'), $('#fileMenu'));
  wireMenu($('#btnExport'), $('#exportMenu'));
  // the project menu behind the tool's name; the one on
  // screen is not opened again - that would only reload the editor
  fillToolMenu();
  wireMenu($('#btnTools'), $('#toolMenu'));
  $('#btnNew').onclick = newDialog;
  $('#btnOpen').onclick = () => openFile('.json,.xml,.abap');
  $('#btnOpenClass').onclick = openClassDialog;
  fillOpenIn(openIn);
  $('#btnVscode').onclick = openInVscode;
  $('#btnSave').onclick = saveDesign;
  $('#btnSaveBrowser').onclick = saveToBrowser;
  $('#btnImport').onclick = importDialog;
  $('#btnRecent').onclick = recentDialog;
  $('#btnHelp').onclick = helpDialog;
  $('#btnShare').onclick = shareLink;
  $('#btnUndo').onclick = undo;
  wireAppearance();
  wireFullscreen();
  $('#btnRedo').onclick = redo;
  $('#btnCmd').onclick = openPalette;
  $('#btnZip').onclick = exportZip;
  $('#btnCopy').onclick = () => copyText(generateClassSource(state.design), 'ABAP');
  $('#btnCopyXml').onclick = () => copyText(toXml(state.design), 'XML');
  $('#btnCopyCode').onclick = () => { const c = codeText(); copyText(c.text, c.what); };
  $('#btnDownloadAbap').onclick = () => download(fileName(state.design.className, 'clas.abap'), generateClassSource(state.design), 'text/plain');
  for (const b of document.querySelectorAll('.rail-btn')) b.onclick = () => showPanel(b.dataset.panel);
  $('.rail').addEventListener('keydown', onRailKey);
  $('#layersFilter').addEventListener('input', (e) => { state.layersFilter = e.target.value; renderLayers(); });
  for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => setView(b.dataset.view);
  for (const b of document.querySelectorAll('[data-code]')) b.onclick = () => setCode(b.dataset.code);
  for (const b of document.querySelectorAll('[data-mode]')) {
    b.onclick = () => {
      state.mode = b.dataset.mode;
      press('[data-mode]', (x) => x === b);
      postPreview({ type: 'mode', mode: state.mode });
      renderEventLog();
      reflectMode();
      if (state.panel === 'layers') renderLayers();
    };
  }
  // a click on a line of the class selects the control it writes; Shift adds
  // it to the selection, instead of the browser's text from the last click
  // to here - text that is selected already still grows
  $('#code').addEventListener('mousedown', (e) => {
    if (e.shiftKey && e.target.closest('.ln[data-node]') && !getSelection().toString()) e.preventDefault();
  });
  $('#code').addEventListener('click', (e) => {
    const ln = e.target.closest('.ln[data-node]');
    if (ln && !getSelection().toString()) select(ln.dataset.node, { fromCode: true, extend: e.ctrlKey || e.metaKey || e.shiftKey });
  });
  // a device width is the width the view gets: zoomed out, or wider than
  // the pane, the frame on screen is that much narrower, the view inside as
  // wide as before (src/ui/device.js)
  const setDevice = (w) => {
    state.prefs.device = w;
    layoutCanvas();
    press('[data-device]', (b) => b.dataset.device === w);
  };
  setDevice(state.prefs.device);
  wireCanvasLayout();
  for (const b of document.querySelectorAll('[data-device]')) b.onclick = () => { setDevice(b.dataset.device); savePrefs(); };
  const zoom = $('#zoom');
  zoom.value = String(Number(state.prefs.zoom) || 1);
  zoom.onchange = () => { state.prefs.zoom = Number(zoom.value); setDevice(state.prefs.device); savePrefs(); };
  // the canvas theme: Auto follows the editor's appearance (src/ui/canvas-theme.js)
  const theme = $('#theme');
  theme.value = state.prefs.theme || 'auto';
  const themeChosen = followAppearance(themePreview);
  theme.onchange = () => { state.prefs.theme = theme.value; savePrefs(); themeChosen(); loadPreview(); };
  // The themes a UI5 does not have (Horizon before 1.102, Belize from
  // 1.136 on - themeInUi5( )) are not offered: disabled, and the option
  // says why. Decided as soon as the version is known - typed as a number
  // into the UI5 field at once, otherwise when the canvas says what it
  // runs ("latest", a UI5 by URL); a version not known yet offers all.
  for (const o of theme.options) o.dataset.name = o.textContent;
  const themeName = (v) => { const o = [...theme.options].find((x) => x.value === v); return o ? o.dataset.name : v; };
  const withhold = (opt, version) => { opt.disabled = true; opt.textContent = `${opt.dataset.name} (not in UI5 ${version})`; };
  const offerThemes = (version) => {
    for (const o of theme.options) {
      if (themeInUi5(o.value, version)) { o.disabled = false; o.textContent = o.dataset.name; } else withhold(o, version);
    }
    // the select names what the canvas shows: a Horizon picked for a newer
    // UI5 is Quartz on this one (the preference stays as it was picked)
    const picked = state.prefs.theme || 'auto';
    theme.value = themeInUi5(picked, version) ? picked : quartzFor(picked);
  };
  onUi5Version(offerThemes);
  // The safety net: a theme the list above takes for there, and the
  // canvas's UI5 has not - or one picked while the version was not known.
  // UI5 shows its default instead; the select says what is shown - back
  // on Auto - and offers that theme no more on this UI5.
  onThemeFallback((picked, shown, version) => {
    const name = themeName(picked);
    const opt = [...theme.options].find((x) => x.value === picked);
    if (opt) withhold(opt, version);
    state.prefs.theme = 'auto';
    theme.value = 'auto';
    savePrefs();
    // Auto may be the dark one: the canvas takes it in place
    if (canvasTheme() !== shown) themePreview(canvasTheme());
    themeChosen();
    toast(`UI5 ${version} has no ${name} theme - the canvas shows ${themeName(shown)}, the theme is back on Auto`);
  });
  // the UI5 of the canvas: a release of the list, any version or a URL
  const ver = $('#ui5version');
  fillUi5List($('#ui5versions'));
  ver.value = canvasUi5() && !canvasUi5().startsWith('local') ? canvasUi5() : '';
  offerThemes(canvasUi5());
  ver.onchange = () => {
    const v = readUi5(ver.value);
    if (v === null) { ver.classList.add('invalid'); toast('A version like 1.71 or 1.71.80, the URL of a UI5 of your own, or latest'); return; }
    ver.classList.remove('invalid');
    ver.value = v;
    state.prefs.ui5 = v;
    // typed here, it is the user's choice - a link's UI5 no longer holds
    delete state.linkUi5;
    const minor = minorOf(v);
    if (minor !== null && minor < 102 && /^sap_horizon/.test(state.prefs.theme)) state.prefs.theme = quartzFor(state.prefs.theme);
    // a version says at once which themes it has; "latest" and a URL say
    // it when the canvas is up
    offerThemes(v);
    savePrefs();
    loadPreview();
  };
  // the problems the status names: a click opens their list (on a phone,
  // the Controls pane that holds it)
  $('#statusProblems').onclick = () => { showPanel('issues'); if (onPhone()) showPane('drawer'); };
  // one pane at a time below 820px; a pane that comes on screen shows the
  // design as it is now
  wirePhoneTabs((pane) => {
    if (pane === 'code') renderCode();
    else if (pane === 'drawer') renderPanel();
  });
  document.addEventListener('keydown', onKey);

  // the drawer and the properties can be dragged wider or narrower
  wireResizer($('#resizeDrawer'), 'drawer', 200, 480);
  wireResizer($('#resizeInspector'), 'inspector', 240, 560);
  applyWidths();

  // the canvas around the frame takes drops too
  const pane = $('#canvasPane');
  pane.addEventListener('dragover', (e) => e.preventDefault());
  pane.addEventListener('drop', (e) => { e.preventDefault(); handleDrop(e.dataTransfer.getData('text/plain'), 'root'); });
  $('#layers').addEventListener('keydown', onLayersKey);
  $('#layers').addEventListener('dragover', (e) => e.preventDefault());
  $('#layers').addEventListener('drop', (e) => { e.preventDefault(); clearDropMarks(); handleDrop(e.dataTransfer.getData('text/plain'), 'root'); });
}

// ------------------------------------------------------------- start

on('change', scheduleRender);
// two tabs of the editor share one browser store: the last edit wins
onOtherTab((json) => toast('Another tab of the editor saved its design over this one - your next edit here wins, theirs goes to Recent', {
  label: 'Load theirs',
  run: () => { leaveTry(); try { replaceDesign(normalizeDesign(JSON.parse(json))); } catch { /* not a design */ } },
}));
on('panel', renderPanel);
// Try changes no design: what replaces it on the user's word - a link they
// opened, a template they ask for - goes back to Edit first
const leaveTry = () => { if (tryMode()) $('[data-mode="design"]').click(); };
on('select', (opts) => {
  if (state.panel === 'layers') renderLayers();
  renderProperties();
  renderCrumbs();
  renderInsertTarget();
  highlightCode(!opts.fromCode);
  postPreview({ type: 'select', selected: state.selected, also: state.also, label: labelOfSelection() });
});

loadPrefs();
state.design = loadDesign();
state.selected = state.design.root.aggs.content && state.design.root.aggs.content[0] ? state.design.root.aggs.content[0].id : 'root';
wire();
setView(state.view);
renderInsert();
// The stored design is rendered at every start. One that normalizeDesign( )
// took and a panel still cannot render would end the start here, each time,
// with no way back but clearing the browser's store: the editor starts with
// the form instead and says so. The stored one stays until the first edit.
let unreadable = null;
try {
  renderAll();
} catch (err) {
  unreadable = err;
  state.design = freshDesign();
  state.selected = state.design.root.aggs.content[0].id;
  renderAll();
}
loadPreview();
if (unreadable) toastError(`The design stored in this browser cannot be shown (${unreadable.message}) - the editor started with a new one.`);

// asked before the address is read below, which cleans it
const fromLink = location.hash.startsWith('#d=') || location.hash.startsWith('#playground=') || new URLSearchParams(location.search).has('src') || new URLSearchParams(location.search).has('class');

// a class to open: ?src=<raw GitHub URL> (the playground's parameter) or
// ?class=<name>&repo=<owner/repo>[&ref=<branch>][&path=<folder>]
openClassFromUrl(new URLSearchParams(location.search));
if (state.refusedUi5) toast(`The link named a UI5 on another host (${state.refusedUi5}); it is not loaded from a link. Type it into the UI5 field to use it.`);
if (state.refusedPlayground) toast(`The link named a playground on another host (${state.refusedPlayground}); Open in goes to the published one.`);

// a shared link: its design replaces the current one (Recent keeps that) -
// on load, and when a link is pasted into the address of an open editor
function openLinkedDesign() {
  if (!location.hash.startsWith('#d=')) return;
  designFromLink(location.hash).then((d) => {
    if (d) { leaveTry(); replaceDesign(d); toast(`Opened ${d.className} from the link`); }
  }).catch((err) => toastError(err.message))
    .finally(() => history.replaceState(null, '', location.pathname + location.search));
}
openLinkedDesign();
window.addEventListener('hashchange', openLinkedDesign);

// a class the playground handed over: #playground=<its share fragment>
openClassFromPlayground();
window.addEventListener('hashchange', () => { if (location.hash.startsWith('#playground=')) leaveTry(); openClassFromPlayground(); });

// the first visit's hint strip - not over a design a link or a class brought
if (!fromLink) {
  showFirstSteps({
    controls: () => { showPanel('insert'); if (onPhone()) showPane('drawer'); const list = $('#insertList'); list.classList.add('is-pointed'); setTimeout(() => list.classList.remove('is-pointed'), 1600); $('#insertSearch').focus(); },
    tryView: () => { if (onPhone()) showPane('canvas'); $('[data-mode="interact"]').click(); },
    template: () => { leaveTry(); newDialog(); },
    exportMenu: () => { $('#btnExport').click(); },
  });
}
// a design that arrives later by link takes the strip away for this visit
window.addEventListener('hashchange', () => closeFirstSteps(false));

// for the browser tests and the curious: the state and the generators
window.designer = { state, generateClass, generateClassSource, toXml, validate, problems, select, commit, handleDrop, openPalette, copySelection, pasteSelection, addControlByName, addControl, undo, redo };
