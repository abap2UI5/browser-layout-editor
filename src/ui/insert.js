// The Controls panel: building blocks and the palette, by category, to
// drag or click.
import { CONTROLS, CATEGORIES, DESCRIPTIONS, RUNTIME, getControl } from '../catalog.js';
import { PATTERNS } from '../patterns.js';
import { canHaveChildren, findNode } from '../model.js';
import { state } from './store.js';
import { $, h, displayType, composing } from './dom.js';
import { addControl, insertPattern, addControlByName } from './edit.js';

const GLYPHS = { Layout: '▦', Display: 'T', Input: '⌨', Lists: '☰', Parts: '◦' };


export function renderInsert() {
  const q = $('#insertSearch').value.trim().toLowerCase();
  const box = $('#insertList');
  // the entries are made anew, also by what one of them inserts (Recently
  // used): the one with the focus keeps it, and the arrows go on from there
  const a = document.activeElement;
  const had = !box.contains(a) ? null : a.id ? `#${a.id}` : ['recent', 'type', 'pattern'].filter((k) => a.dataset[k]).map((k) => `[data-${k}="${CSS.escape(a.dataset[k])}"]`)[0];
  box.replaceChildren();
  const match = (...texts) => !q || texts.some((t) => t && t.toLowerCase().includes(q));
  // Enter inserts the first match: what has the name searched for comes
  // first, then what starts with it or has it in its name, then what only
  // tells of it - within a group, and the groups by their best
  const rank = (name) => { const t = name.toLowerCase(); return !q || t === q ? 0 : t.startsWith(q) ? 1 : t.includes(q) ? 2 : 3; };
  const best = (list, name) => list.sort((x, y) => rank(name(x)) - rank(name(y)));
  const groups = [];
  const add = (list, name, el) => groups.push({ el, r: rank(name(list[0])) });

  const item = (type, glyph, cls) => h('div', {
    class: `ins-item${cls ? ` ${cls}` : ''}`,
    draggable: 'true',
    tabindex: '0',
    role: 'button',
    // the copy under Recently used is not the control's entry of the palette
    [cls === 'recent' ? 'data-recent' : 'data-type']: type,
    title: `${RUNTIME[type] ? RUNTIME[type].className : type} - drag onto the canvas or the outline, or click to insert at the selection`,
    ondragstart: (e) => { e.dataTransfer.setData('text/plain', `dsg:new:${type}`); e.dataTransfer.effectAllowed = 'copy'; },
    onclick: () => addControl(type),
  }, h('span', { class: 'ig', text: glyph }), h('span', { class: 'in', text: displayType(type) }), h('span', { class: 'id', text: DESCRIPTIONS[type] || (RUNTIME[type] ? RUNTIME[type].className : '') }));

  // the controls inserted last - only without a search, which finds them anyway
  const recent = q ? [] : (state.prefs.recentTypes || []).filter((t) => getControl(t));
  if (recent.length) {
    box.append(h('div', { class: 'ins-group recent' }, h('h3', { text: 'Recently used' }),
      recent.map((t) => item(t, CONTROLS[t] ? GLYPHS[CONTROLS[t].category] : '⚙', 'recent'))));
  }

  const pats = best(PATTERNS.filter((p) => match(p.title, p.text)), (p) => p.title);
  if (pats.length) {
    add(pats, (p) => p.title, h('div', { class: 'ins-group' }, h('h3', { text: 'Building blocks' }),
      pats.map((p) => h('div', {
        class: 'ins-item pattern',
        draggable: 'true',
        tabindex: '0',
        role: 'button',
        'data-pattern': p.id,
        title: 'Drag onto the canvas or the outline, or click to insert at the selection',
        ondragstart: (e) => { e.dataTransfer.setData('text/plain', `dsg:pattern:${p.id}`); e.dataTransfer.effectAllowed = 'copy'; },
        onclick: () => insertPattern(p.id, state.selected),
      }, h('span', { class: 'ig', text: '◆' }), h('span', { class: 'in', text: p.title }), h('span', { class: 'id', text: p.text })))));
  }
  for (const cat of CATEGORIES) {
    const items = best(Object.keys(CONTROLS).filter((k) => CONTROLS[k].category === cat && match(k, DESCRIPTIONS[k])), displayType);
    if (!items.length) continue;
    add(items, displayType, h('div', { class: 'ins-group' },
      h('h3', { text: cat === 'Parts' ? 'Parts - inside their parent' : cat }),
      items.map((type) => item(type, GLYPHS[cat]))));
  }
  const runtime = best(Object.keys(RUNTIME).filter((k) => match(k, RUNTIME[k].className)), displayType);
  if (runtime.length) {
    add(runtime, displayType, h('div', { class: 'ins-group' }, h('h3', { text: 'From the UI5 runtime - not checked against 1.71' }),
      runtime.map((type) => item(type, '⚙', 'runtime'))));
  }
  box.append(...groups.sort((x, y) => x.r - y.r).map((g) => g.el));
  if (!box.childElementCount) box.append(h('div', { class: 'empty', text: 'Nothing matches.' }));
  // any control UI5 has, by its class name
  const name = h('input', { placeholder: 'sap.m.Wizard, sap.f.ShellBar…', 'aria-label': 'Class name of a UI5 control', spellcheck: 'false', id: 'insertByName', value: q && q.includes('.') ? q : '' });
  const insert = () => { if (name.value.trim()) addControlByName(name.value.trim()); };
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !composing(e)) { e.preventDefault(); insert(); } });
  box.append(h('div', { class: 'ins-group byname' }, h('h3', { text: 'Any UI5 control' }),
    h('div', { class: 'add-row' }, name, h('button', { onclick: insert }, 'Add')),
    h('p', { class: 'hint', text: 'The canvas asks its UI5 for the control; its properties, aggregations and events come from there. Not checked against 1.71.' })));
  if (had) box.querySelector(had)?.focus();
}

// The keys of the Controls panel: Enter in the search inserts the first
// match, ↓ goes into the list; there ↑ ↓ walk, Enter or Space inserts
export function onInsertKey(e) {
  if (composing(e)) return;
  const items = [...$('#insertList').querySelectorAll('.ins-item')];
  if (e.target.id === 'insertSearch') {
    if (e.key === 'Enter' && items[0]) { e.preventDefault(); items[0].click(); }
    else if (e.key === 'ArrowDown' && items[0]) { e.preventDefault(); items[0].focus(); }
    return;
  }
  const i = items.indexOf(e.target);
  if (i < 0) return;
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.target.click(); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); (items[i + 1] || items[i]).focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); (items[i - 1] || $('#insertSearch')).focus(); }
}

// where a click in the insert panel puts the control
export function renderInsertTarget() {
  const box = $('#insertTarget');
  const hit = findNode(state.design.root, state.selected);
  const where = !hit || hit.node.id === 'root' ? 'the view' : displayType(hit.node.type);
  box.replaceChildren('A click inserts into ', h('b', { text: where }), canHaveChildren(hit ? hit.node : state.design.root) ? '' : ' (next to it)');
}
