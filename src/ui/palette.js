// The command palette (Ctrl+K): insert, jump to or run anything.
import { CONTROLS, DESCRIPTIONS } from '../catalog.js';
import { PATTERNS } from '../patterns.js';
import { walk, findNode } from '../model.js';
import { generateClassSource } from '../clas.js';
import { state, select, undo, redo, selectedIds } from './store.js';
import { $, h, displayType, nodeLabel, composing } from './dom.js';
import { addControl, insertPattern, copySelection, pasteSelection, copyProperties, pasteProperties } from './edit.js';
import { setView, copyText } from './code.js';
import { exportZip, newDialog, importDialog, recentDialog, shareLink, insertByNameDialog, saveDesign, saveToBrowser, openFile, openIn, openInVscode } from './files.js';
import { helpDialog } from './keys.js';
import { TOOLS, EXPORT_ENTRIES, APPEARANCES, APPEARANCE_NAME, KEYS } from '../family.js';
import { setAppearance, toggleFullscreen } from './appearance.js';
import { PANES, onPhone, showPane } from './phone.js';
import { toXml } from '../xml.js';
import { fileName } from '../abap.js';
import { download } from './dom.js';
import { WRAPPERS, tryMode, deleteSelection, duplicateSelection, moveSelection, selectParent, wrapSelection } from './actions.js';


function commands() {
  const list = [];
  const sel = findNode(state.design.root, state.selected);
  // Try changes no design (changesDesign( ) in src/ui/store.js): what would
  // is not offered there - the way back to Edit is, under the words one
  // would look for
  const noEdit = tryMode();
  if (!noEdit) {
    for (const p of PATTERNS) list.push({ kind: 'block', title: p.title, detail: p.text, run: () => insertPattern(p.id, state.selected) });
    for (const t of Object.keys(CONTROLS)) list.push({ kind: 'insert', title: displayType(t), detail: DESCRIPTIONS[t], run: () => addControl(t) });
  }
  walk(state.design.root, (n) => {
    if (n.id !== 'root') list.push({ kind: 'go to', title: displayType(n.type), detail: nodeLabel(n), run: () => select(n.id) });
    return true;
  });
  const action = (title, run, detail) => list.push({ kind: 'action', title, detail, run });
  if (noEdit) action('Switch to Edit', () => $('[data-mode="design"]').click(), 'Try uses the view - insert, delete, duplicate, cut, paste, move, wrap, undo and the File menu\'s New, Open and Import are in Edit');
  // on a phone the panes below stand in for the Design / Split / Code switch
  if (!onPhone()) action('Show design and code', () => setView('split'));
  // the Export menu, entry for entry (EXPORT_ENTRIES in src/family.js)
  action(EXPORT_ENTRIES.zip, exportZip, 'Export');
  action(EXPORT_ENTRIES.copyAbap, () => copyText(generateClassSource(state.design), 'ABAP'), 'Export');
  action(EXPORT_ENTRIES.shareLink, shareLink, 'Export - the design in a URL');
  for (const t of TOOLS.filter((x) => x.id !== 'layout')) action(`${EXPORT_ENTRIES.openIn} ${t.name}`, () => openIn(t.id), t.blurb);
  action(`${EXPORT_ENTRIES.openIn} ${EXPORT_ENTRIES.vscode}`, openInVscode, 'the abap2UI5 extension takes the class');
  action('Download ABAP (.clas.abap)', () => download(fileName(state.design.className, 'clas.abap'), generateClassSource(state.design), 'text/plain'), 'Export');
  action('Copy XML view', () => copyText(toXml(state.design), 'XML'), 'Export');
  for (const a of APPEARANCES) action(`Appearance: ${APPEARANCE_NAME[a]}`, () => setAppearance(a), 'the editor, and the canvas on Auto');
  if (document.fullscreenEnabled) action('Full screen', toggleFullscreen, 'on and off');
  if (onPhone()) for (const p of PANES) action(`Show ${p.name}`, () => showPane(p.id), 'the pane on screen');
  if (!noEdit) action('New from template', newDialog);
  if (!noEdit) action('Import UI5 XML view', importDialog);
  action('Save design (.json)', saveDesign);
  action('Save as draft', saveToBrowser, 'Ctrl+S - in this browser, under its class name');
  if (!noEdit) action('Open design, view or class', () => openFile('.json,.xml,.abap'));
  if (!noEdit) action('Drafts', recentDialog, 'kept in this browser, and recent');
  if (!noEdit) action('Insert any UI5 control by class name', insertByNameDialog, 'e.g. sap.m.Wizard');
  if (!onPhone()) action('Show design only', () => setView('canvas'));
  if (!onPhone()) action('Show code only', () => setView('code'));
  if (!noEdit) action('Paste', pasteSelection, 'Ctrl+V');
  action('Help', helpDialog, `${KEYS.help} - what the editor does, and its keyboard shortcuts`);
  if (!noEdit) action('Undo', undo, 'Ctrl+Z');
  if (!noEdit) action('Redo', redo, 'Ctrl+Shift+Z');
  if (sel && sel.parent) {
    const n = selectedIds().length;
    const what = n > 1 ? `${n} selected controls` : 'selection';
    action(`Copy ${what}`, () => copySelection(false), 'Ctrl+C');
    action('Select parent', () => selectParent(), 'Alt+↑');
    action('Copy properties', copyProperties, 'to set them on another control');
    if (!noEdit) {
      action(`Delete ${what}`, () => deleteSelection(), 'Del');
      action(`Duplicate ${what}`, () => duplicateSelection(), 'Ctrl+D');
      action(`Cut ${what}`, () => copySelection(true), 'Ctrl+X');
      action(`Move ${what} up`, () => moveSelection(-1), 'Ctrl+↑');
      action(`Move ${what} down`, () => moveSelection(1), 'Ctrl+↓');
      if (state.propClipboard) action(`Paste properties onto ${what}`, pasteProperties, `of ${displayType(state.propClipboard.type)}`);
      for (const w of WRAPPERS) action(`Wrap ${what} in ${w}`, () => wrapSelection(w));
    }
  }
  return list;
}

export function openPalette() {
  const dlg = $('#cmdk');
  const input = $('#cmdkInput');
  const listBox = $('#cmdkList');
  const all = commands();
  let active = 0;
  let shown = [];
  const render = () => {
    const q = input.value.trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    // the very name first (Icon before IconTabBar), then what starts with
    // the words, then what has them in its title, then the rest - in the order of the list within each
    const rank = (c) => {
      const t = c.title.toLowerCase();
      if (!q || t === q) return 0;
      if (t.startsWith(q) || `${c.kind} ${t}`.startsWith(q)) return 1;
      if (words.every((w) => t.includes(w))) return 2;
      return 3;
    };
    shown = all.filter((c) => words.every((w) => `${c.kind} ${c.title} ${c.detail || ''}`.toLowerCase().includes(w)))
      .map((c, i) => ({ c, i, r: rank(c) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.c).slice(0, 60);
    active = Math.min(active, Math.max(0, shown.length - 1));
    listBox.replaceChildren(...shown.map((c, i) => h('div', {
      class: `cmdk-item${i === active ? ' active' : ''}`,
      role: 'option',
      id: `cmdk-${i}`,
      'aria-selected': i === active ? 'true' : 'false',
      onmousemove: () => { if (active !== i) { active = i; render(); } },
      onclick: () => run(i),
    }, h('span', { class: 'ck', text: c.kind }), h('span', { text: c.title }), c.detail ? h('span', { class: 'cd', text: c.detail }) : null)));
    listBox.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
    // the focus stays in the field: this names the entry Enter runs
    if (shown.length) input.setAttribute('aria-activedescendant', `cmdk-${active}`); else input.removeAttribute('aria-activedescendant');
  };
  const run = (i) => {
    const c = shown[i];
    dlg.close();
    if (c) c.run();
  };
  input.value = '';
  // a click on the backdrop (the dialog element itself, outside its box) closes it
  dlg.onclick = (e) => { if (e.target === dlg) dlg.close(); };
  input.oninput = () => { active = 0; render(); };
  input.onkeydown = (e) => {
    if (composing(e)) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(active + 1, shown.length - 1); render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(active - 1, 0); render(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(active); }
  };
  render();
  dlg.showModal();
  input.focus();
}
