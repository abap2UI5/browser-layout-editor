// The context menu of a control - on the canvas, in the outline, or by
// Shift+F10: the edits of src/ui/actions.js and the clipboard, for the
// selection the control is part of. In Try the edits are there but
// disabled, and the menu says why: what is left is what changes nothing.
import { findNode } from '../model.js';
import { state, select, selectedIds } from './store.js';
import { $, h } from './dom.js';
import { WRAPPERS, TRY_HINT, tryMode, deleteSelection, duplicateSelection, moveSelection, selectParent, wrapSelection } from './actions.js';
import { copySelection, pasteSelection, copyProperties, pasteProperties } from './edit.js';

let open = null;
// where the focus was: it goes back there when the menu closes by a key or
// an entry - a click elsewhere takes it itself
let before = null;

export function closeContextMenu(giveBack = false) {
  if (!open) return;
  const had = open.contains(document.activeElement);
  open.remove();
  open = null;
  if (giveBack && had && before && before.isConnected) before.focus({ preventScroll: true });
  before = null;
}

// at (x, y) of the editor's page, for control `id` - which joins the
// selection unless it is in it already
export function openContextMenu(x, y, id) {
  // opened anew while it is open (a key and the event of that key on the
  // canvas): the focus still goes back to where it was before the first
  const focus = open ? before : document.activeElement;
  closeContextMenu();
  if (!findNode(state.design.root, id) || id === 'root') return;
  if (!selectedIds().includes(id)) select(id);
  const n = selectedIds().length;
  const hit = findNode(state.design.root, state.selected);
  const noEdit = tryMode();
  const item = (text, run, key, cls) => h('button', {
    role: 'menuitem', class: cls || null,
    onclick: () => { closeContextMenu(true); run(); },
  }, h('span', { text }), key ? h('kbd', { text: key }) : null);
  // an edit on the selection: disabled in Try
  const edit = (text, run, key, cls) => {
    const b = item(text, run, key, cls);
    if (noEdit) { b.disabled = true; b.title = TRY_HINT; }
    return b;
  };
  const sep = () => h('div', { class: 'sep', role: 'separator' });
  const menu = h('div', { class: 'menu ctx', role: 'menu', 'aria-label': n > 1 ? `${n} controls` : 'Control' },
    noEdit ? h('div', { class: 'ctx-label ctx-note', text: TRY_HINT }) : null,
    noEdit ? sep() : null,
    hit && hit.parent && hit.parent.id !== 'root' ? item('Select parent', () => selectParent(), 'Alt+↑') : null,
    edit('Move up', () => moveSelection(-1), 'Ctrl+↑'),
    edit('Move down', () => moveSelection(1), 'Ctrl+↓'),
    sep(),
    item('Copy', () => copySelection(false), 'Ctrl+C'),
    edit('Cut', () => copySelection(true), 'Ctrl+X'),
    edit('Paste', () => pasteSelection(), 'Ctrl+V'),
    edit('Duplicate', () => duplicateSelection(), 'Ctrl+D'),
    sep(),
    item('Copy properties', () => copyProperties()),
    state.propClipboard ? edit(`Paste properties${n > 1 ? ` onto ${n}` : ''}`, () => pasteProperties()) : null,
    sep(),
    h('div', { class: 'ctx-label', text: 'Wrap in' }),
    h('div', { class: 'ctx-row' }, WRAPPERS.map((w) => edit(w, () => wrapSelection(w)))),
    sep(),
    edit(n > 1 ? `Delete ${n} controls` : 'Delete', () => deleteSelection(), 'Del', 'danger'));
  // an element the selection above rendered anew is the one there now
  before = focus && focus.isConnected ? focus : document.activeElement;
  document.body.append(menu);
  open = menu;
  // inside the window, whatever the corner
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
  const items = () => [...menu.querySelectorAll('button:not(:disabled)')];
  items()[0].focus();
  menu.addEventListener('keydown', (e) => {
    // the editor's, as everywhere, never the browser's (src/ui/keys.js)
    if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[sk]$/i.test(e.key)) { closeContextMenu(true); return; }
    // the menu has the keys: Delete here is no Delete of the selection
    e.stopPropagation();
    // Tab leaves the menu, and a menu left is closed
    if (e.key === 'Tab') { e.preventDefault(); closeContextMenu(true); return; }
    const list = items();
    const i = list.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeContextMenu(true); return; }
    const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: list.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    list[(next + list.length) % list.length].focus();
  });
}

// at the selected control's row of the outline, or the middle of the canvas
export function openContextMenuAtSelection() {
  if (state.selected === 'root') return;
  const found = $(`#layers .lrow[data-id="${CSS.escape(state.selected)}"]`);
  // a row of the outline while another tab is open is not on screen
  const row = found && found.offsetParent ? found : null;
  const r = (row || $('#canvasPane')).getBoundingClientRect();
  openContextMenu(r.left + Math.min(40, r.width / 2), r.top + (row ? r.height : r.height / 3), state.selected);
}

if (typeof window !== 'undefined') {
  document.addEventListener('pointerdown', (e) => { if (open && !open.contains(e.target)) closeContextMenu(); }, true);
  // Escape closes the menu also when it lost the focus (a click on an
  // entry that is disabled) - and is no Escape of the selection then
  document.addEventListener('keydown', (e) => {
    if (!open || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    closeContextMenu(true);
  }, true);
  window.addEventListener('blur', () => closeContextMenu());
  window.addEventListener('resize', () => closeContextMenu());
  // a wheel, not a scroll: selecting the control scrolls the code to it
  document.addEventListener('wheel', (e) => { if (open && !open.contains(e.target)) closeContextMenu(); }, { capture: true, passive: true });
}
