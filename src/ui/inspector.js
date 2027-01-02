// The Properties panel: the rows of a bound list, the properties in
// groups with their kind of value, the events, the children.
import { CONTROLS, DESCRIPTIONS, getControl, splitType, NAMESPACES } from '../catalog.js';
import {
  createNode, findNode, insertNode, aggAccepts, rowContext, bindableAggs, bindListToTable, hasOwnTemplate, unbindList,
  attributeFits, checkEventName, checkStatic, collectEvents,
} from '../model.js';
import { state, commit, selectedIds } from './store.js';
import { $, h, textField, options, toast, choose, displayType, rememberFocus, restoreFocus } from './dom.js';
import { newTableAttribute, offerRows, newAttributeFor } from './edit.js';
import { WRAPPERS, wrapSelection, deleteSelection } from './actions.js';
import { propertyDefaults } from './preview.js';

const KINDS = { s: 'Aa', b: '@', f: '#', x: 'ƒx' };

const KIND_TITLE = 'Aa a value · @ bound to an attribute · # a field of the row · ƒx a UI5 expression';

function apiLink(type) {
  const { ns, name } = splitType(type);
  const lib = NAMESPACES[ns] || (state.design.namespaces || {})[ns];
  return lib ? `https://sdk.openui5.org/api/${lib}.${name}` : null;
}


const PROP_GROUPS = [
  ['Content', (d) => ['string', 'icon', 'uri'].includes(d.type)],
  ['Appearance', (d) => ['enum', 'cssSize', 'int', 'float'].includes(d.type)],
  ['Behaviour', (d) => d.type === 'boolean'],
];

// `keepHead`: only what stands under the head is drawn anew - the filter
// and its checkbox ask for it: the field typed into stays the same
// element, as an input method that composes the word needs it
export function renderInspector({ keepHead } = {}) {
  const box = $('#inspector');
  const focus = rememberFocus(box);
  const scroll = box.scrollTop;
  const d = state.design;
  const hit = findNode(d.root, state.selected);
  const head = keepHead && hit ? box.querySelector('.insp-head') : null;
  if (head) while (head.nextSibling) head.nextSibling.remove(); else box.replaceChildren();
  if (!hit || hit.node.id === 'root') {
    box.append(h('div', { class: 'empty' },
      h('div', { class: 'big', text: '{ }' }),
      h('p', { text: 'Select a control on the canvas, in the outline or in the code.' }),
      h('p', { class: 'hint', text: 'Drag controls from the left onto the canvas. Bind their properties to attributes on the Data tab - each becomes a public attribute of the class.' })));
    return;
  }
  const node = hit.node;
  const c = getControl(node.type);
  const link = apiLink(node.type);
  const many = selectedIds();
  if (!head && many.length > 1) box.append(multiBar(many));
  // the defaults of the canvas's UI5, asked once per control class
  const defaults = propertyDefaults(node.type, () => {
    // whichever control of that type is selected by the time they come
    const now = findNode(state.design.root, state.selected);
    if (now && now.node.type === node.type) renderInspector();
  }) || {};
  const ctx = rowContext(d, node.id);

  const filter = head ? null : h('input', {
    type: 'search', placeholder: 'Filter properties…', value: state.inspector.filter, 'aria-label': 'Filter properties', 'data-focus': 'filter',
    oninput: (e) => { state.inspector.filter = e.target.value; renderInspector({ keepHead: true }); },
  });
  if (!head) box.append(h('div', { class: 'insp-head' },
    h('div', { class: 'insp-title' }, h('b', { text: displayType(node.type) }), link ? h('a', { href: link, target: '_blank', rel: 'noopener', 'data-focus': 'api', text: 'UI5 API ↗' }) : null),
    h('div', { class: 'insp-desc', text: DESCRIPTIONS[node.type] || (c && c.runtime ? `${c.className} - from the UI5 runtime, not checked against 1.71` : c ? '' : 'Imported control - kept as it is') }),
    h('div', { class: 'insp-tools' }, filter,
      h('label', {}, h('input', { type: 'checkbox', checked: state.inspector.onlySet, 'data-focus': 'only-set', onchange: (e) => { state.inspector.onlySet = e.target.checked; renderInspector({ keepHead: true }); } }), 'set only'))));

  // rows of a list
  for (const agg of bindableAggs(node)) {
    const tables = d.attributes.filter((a) => a.type === 'table');
    // the table fields of the row this list sits in: a list in a list
    const rowFields = ctx ? (ctx.fields || []).filter((f) => f.type === 'table') : [];
    const b = node.props[agg];
    const cur = b && b.m === 'b' ? b.v : b && b.m === 'f' ? `#${b.v}` : b && b.v ? 'ƒx' : '';
    // bound to what is not offered - a deleted table, an expression of an
    // opened class: shown as it is, never as static items
    const offered = !cur || tables.some((t) => t.name === cur) || rowFields.some((f) => `#${f.name}` === cur);
    const tree = node.type === 'Tree';
    box.append(group('Rows', h('div', {},
      h('div', { class: 'add-row' },
        h('select', {
          'aria-label': `Bind ${agg} to a table`,
          'data-focus': `rows-${agg}`,
          onchange: async (e) => {
            const v = e.target.value;
            const replace = !v || !hasOwnTemplate(node, agg, d) || await askReplace(node, agg, v);
            if (replace === null) { renderInspector(); return; }
            commit((dd) => {
              if (v.startsWith('#')) bindListToTable(dd, node.id, agg, v.slice(1), replace, true);
              else if (v) bindListToTable(dd, node.id, agg, v, replace);
              else unbindList(dd, node.id, agg);
            });
          },
        }, h('option', { value: '', text: tree ? '— not bound yet —' : tables.length ? '— static items —' : '— no table attribute yet —' }),
        offered ? null : h('option', { value: cur, selected: 'selected', text: cur === 'ƒx' ? `ƒx ${b.v}` : `${cur} (missing)` }),
        options(tables.map((t) => t.name), cur),
        rowFields.length ? h('optgroup', { label: `table fields of the row (${ctx.name})` }, options(rowFields.map((f) => `#${f.name}`), cur, Object.fromEntries(rowFields.map((f) => [`#${f.name}`, `# ${f.name}`])))) : null),
        h('button', { onclick: () => newTableFor(node, agg), title: tree ? 'Create a table attribute with a table field for the children and bind the nodes to it' : 'Create a table attribute and bind the rows to it' }, tree ? '+ Nodes table' : '+ Table')),
      h('p', { class: 'hint', text: cur === 'ƒx' ? 'The rows come from an expression. Pick a table to bind to it instead.' : cur
        ? tree
          ? `One node per row of ${cur}; the children come from its table field${b.arr ? ` ${b.arr}` : ''}. The template's properties take the row's fields (#).`
          : `One line per row of ${cur}. The template inside repeats per row; its properties take the row's fields (#).`
        : tree
          ? 'A tree has to be bound: its nodes are the rows of a table attribute, the children the rows of a table field in it.'
          : 'Bind to a table attribute and the template repeats per row - or to a table field of the row this list sits in.' }))));
  }

  // properties, grouped
  const q = state.inspector.filter.trim().toLowerCase();
  const visible = ([p]) => !bindableAggs(node).includes(p) && (!q || p.toLowerCase().includes(q)) && (!state.inspector.onlySet || isSet(node.props[p]));
  const defs = (c ? Object.entries(c.props || {}) : []).filter(visible);
  for (const [title, test] of PROP_GROUPS) {
    const rows = defs.filter(([, def]) => test(def));
    if (!rows.length) continue;
    box.append(group(title, h('div', {}, title === 'Content' ? h('p', { class: 'hint', text: KIND_TITLE }) : null, rows.map(([p, def]) => propRow(node, p, def, ctx, defaults[p])))));
  }
  // what an import brought along that the catalogue does not know: shown
  // as text, written to the class as it is, and removable
  const extras = Object.keys(node.props).filter((p) => !(c && c.props && c.props[p])).map((p) => [p, { type: 'string' }]).filter(visible);
  if (extras.length || !c) {
    const addProp = () => {
      const n = inp.value.trim();
      if (!/^[a-zA-Z][\w]*$/.test(n)) { inp.classList.add('invalid'); toast('A property name: a letter, then letters, digits or _'); return; }
      if (node.props[n] || (c && c.props && c.props[n])) { toast(`${n} is there already`); return; }
      // the focus goes on into its value - lost to the page, the next
      // Backspace would delete the control
      inp.dataset.focus = `p-${n}`;
      commit((dd) => { findNode(dd.root, node.id).node.props[n] = { m: 's', v: '' }; });
    };
    const inp = h('input', {
      placeholder: 'add property…', spellcheck: 'false', 'aria-label': 'Property name',
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addProp(); } },
      oninput: (e) => e.target.classList.remove('invalid'),
    });
    box.append(group(c ? 'Imported' : 'Properties', h('div', {},
      c ? h('p', { class: 'hint', text: 'Not in the palette - written to the class as it is.' }) : null,
      extras.map(([p, def]) => h('div', { class: 'extra' }, propRow(node, p, def, ctx),
        h('button', { class: 'icon danger', title: `Remove ${p}`, 'aria-label': `Remove ${p}`, 'data-focus': 'filter', onclick: () => commit((dd) => { delete findNode(dd.root, node.id).node.props[p]; }) }, '✕'))),
      !q && !state.inspector.onlySet ? h('div', { class: 'add-row' }, inp, h('button', { onclick: addProp }, 'Add')) : null)));
  }

  // events
  if (c && c.events && c.events.length && (!q || c.events.some((e) => e.toLowerCase().includes(q)))) {
    const evs = c.events.filter((e) => !q || e.toLowerCase().includes(q)).filter((e) => !state.inspector.onlySet || node.events[e]);
    if (evs.length) {
      box.append(group('Events', h('div', {},
        h('p', { class: 'hint', text: 'A name becomes client->_event( ) in the view and a WHEN branch in on_event.' }),
        evs.map((ev) => eventRow(node, ev)),
        // the names the design raises already: one WHEN branch for two controls
        h('datalist', { id: 'eventNames' }, collectEvents(d).map((n) => h('option', { value: n }))))));
    }
  }

  // children
  if (c && c.aggs && !q && !state.inspector.onlySet) {
    const rows = [];
    for (const agg of Object.keys(c.aggs)) {
      const allowed = Object.keys(CONTROLS).filter((t) => aggAccepts(node, agg, t));
      if (!allowed.length) continue;
      const sel = h('select', {
        'aria-label': `Add to ${agg}`,
        onchange: () => {
          if (!sel.value) return;
          let id = null;
          commit((dd) => { id = insertNode(dd, createNode(sel.value), node.id, agg); return id; });
          // a list or a table added here gets the offer of its rows too
          if (id) offerRows(id);
        },
      }, h('option', { value: '', text: `+ add to ${agg}…` }), options(allowed, null, Object.fromEntries(allowed.map((t) => [t, displayType(t)]))));
      rows.push(h('div', { class: 'add-row' }, sel));
    }
    if (rows.length) box.append(group('Children', h('div', {}, rows), false));
  }
  box.scrollTop = scroll;
  if (!head) restoreFocus(box, focus);
}

// the groups the user opened or closed stay so when the panel is drawn
// anew - while the filter searches, all of them are open
const folded = new Map();

function group(title, body, open = true) {
  const searching = state.inspector.filter.trim() || state.inspector.onlySet;
  return h('details', { class: 'group', 'data-group': title, open: searching || (folded.has(title) ? !folded.get(title) : open) ? 'open' : null },
    h('summary', { 'data-focus': `group-${title}`, onclick: (e) => { folded.set(title, e.currentTarget.parentElement.open); } }, h('h2', { text: title })), h('div', { class: 'gbody' }, body));
}

function isSet(v) {
  return !!v && (v.m !== 's' || (v.v !== '' && v.v != null));
}

const eventName = (text) => text.toUpperCase().replace(/[^A-Z0-9_]/g, '_');

function eventRow(node, ev) {
  const val = node.events[ev] || '';
  const bad = val && checkEventName(val);
  const inp = h('input', {
    value: val,
    class: bad ? 'invalid' : null,
    title: bad || null,
    placeholder: suggestEvent(node, ev),
    // named after the text as it is by now: it may have been typed since
    onfocus: (e) => { e.target.placeholder = suggestEvent(node, ev); },
    spellcheck: 'false',
    'aria-label': `Event ${ev}`,
    'data-focus': `ev-${ev}`,
    list: 'eventNames',
    autocomplete: 'off',
    oninput: (e) => {
      const v = eventName(e.target.value);
      // the field shows what the class gets, the caret stays where it was
      // (ß is two letters there) - not while an input method composes a
      // word: it would write the whole word again after each letter
      if (e.target.value !== v && !e.isComposing) {
        const at = eventName(e.target.value.slice(0, e.target.selectionStart)).length;
        e.target.value = v;
        try { e.target.setSelectionRange(at, at); } catch { /* not focused */ }
      }
      const w = v ? checkEventName(v) : null;
      e.target.classList.toggle('invalid', !!w);
      e.target.title = w || '';
      commit((dd) => {
        const n = findNode(dd.root, node.id).node;
        if (v) n.events[ev] = v; else delete n.events[ev];
      }, { mergeKey: `ev:${node.id}:${ev}`, keepFocus: true });
    },
    oncompositionend: (e) => e.target.dispatchEvent(new Event('input')),
    // the suggestion is taken by a click into the empty field, or by Enter
    // - never by the focus alone: tabbing through the events would name
    // every one of them
    onclick: (e) => { if (!e.target.value) take(e.target); },
    onkeydown: (e) => { if (e.key === 'Enter' && !e.target.value) { e.preventDefault(); take(e.target); } },
  });
  const take = (el) => {
    el.value = el.placeholder;
    el.dispatchEvent(new Event('input'));
    el.select();
  };
  return h('div', { class: 'event' }, h('label', { text: ev }), inp);
}

function suggestEvent(node, ev) {
  const t = splitType(node.type).name.toUpperCase();
  const p = node.props.text && node.props.text.m === 's' ? node.props.text.v : '';
  // a name the class can have: it starts with a letter, and a long text
  // leaves room for the event's own name
  const base = p ? p.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^[^A-Z]+/, '').slice(0, 30).replace(/_$/, '') : t;
  return ev === 'press' ? (base || t) : `${base || t}_${ev.toUpperCase()}`;
}

// Replace a template built by hand? true: replace, false: keep it and
// only bind, null: neither (the dialog was closed)
function askReplace(node, agg, table) {
  return choose(`Bind the ${agg} to ${table}`, [
    `This ${displayType(node.type)} has ${agg} of its own. Replace them with a template built from the fields of ${table}, or keep them and only set the binding?`,
  ], [
    { text: 'Keep, only bind', value: false },
    { text: 'Replace with a template', value: true, primary: true },
  ]);
}

async function newTableFor(node, agg) {
  // a template built by hand stays unless the user lets it go - as when
  // the rows are bound to a table that is there
  const replace = !hasOwnTemplate(node, agg, state.design) || await askReplace(node, agg, 'a new table');
  if (replace === null) return;
  commit((d) => {
    const name = newTableAttribute(d, node.type === 'Tree');
    bindListToTable(d, node.id, agg, name, replace);
    return node.id;
  });
  toast('Table attribute created - edit it on the Data tab');
}

// several controls selected: what can be done with all of them
function multiBar(ids) {
  const wrap = h('select', {
    'aria-label': 'Wrap the selection',
    onchange: (e) => { if (e.target.value) wrapSelection(e.target.value); },
  }, h('option', { value: '', text: 'Wrap in…' }), options(WRAPPERS, null));
  return h('div', { class: 'multi-bar' },
    h('b', { text: `${ids.length} controls selected` }),
    h('span', { class: 'hint', text: 'Ctrl+click adds or removes one. The properties are those of the last.' }),
    h('div', { class: 'add-row' }, wrap, h('button', { class: 'danger', onclick: () => deleteSelection() }, 'Delete all')));
}

// a value as the UI5 expression that says the same: a binding keeps its
// path, so switching to ƒx is a start to edit, not a blank
function asExpression(value) {
  if (!value || !value.v) return '';
  if (value.m === 's') return value.v;
  if (value.m === 'b') return value.arr ? `{path:'/${value.v.toUpperCase()}',parameters:{arrayNames:['${value.arr}']}}` : `{/${value.v.toUpperCase()}}`;
  if (value.m === 'f') return `{${value.v}}`;
  return value.v;
}

// What a property held in each kind of value, as long as the editor is
// open: switching the kind back brings the text, the binding or the
// expression back instead of an empty field
const kept = new Map();
const keptOf = (id, p) => {
  const key = `${state.doc}:${id}:${p}`;
  if (!kept.has(key)) kept.set(key, {});
  return kept.get(key);
};

// the property in another kind of value: what it says now where the new
// kind can say it, else what it was in that kind before, else the first
// attribute or field that fits
function switchKind(d, n, p, def, to, ctx) {
  const was = n.props[p];
  const before = keptOf(n.id, p);
  const written = was && was.m === 'x' ? was.v || '' : '';
  const path = /^\{(\/?)(\w+)\}$/.exec(written);
  if (!was || was.m === 's') before.s = was && was.v;
  // of an expression only what somebody wrote: a mere path or text is
  // made again from the binding or the text
  else if (was.m !== 'x') before[was.m] = was.v;
  else if (/[{}]/.test(written) && !path) before.x = written;
  if (to === 's') {
    // bound since before the editor was open: the text the binding shows
    const attr = was && was.m === 'b' && !('s' in before) ? d.attributes.find((a) => a.name === was.v && a.type !== 'table') : null;
    const shown = attr && !checkStatic(def, String(attr.value ?? '')) ? String(attr.value ?? '') : '';
    const v = (/[{}]/.test(written) ? '' : written) || before.s || shown;
    if (v) n.props[p] = { m: 's', v }; else delete n.props[p];
  } else if (to === 'x') {
    n.props[p] = { m: 'x', v: before.x || asExpression(was) };
  } else {
    const all = (to === 'b' ? d.attributes : ctx ? ctx.fields : []).filter((a) => a.type !== 'table');
    const named = path && !!path[1] === (to === 'b') ? path[2].toUpperCase() : null;
    const hit = all.find((a) => a.name.toUpperCase() === named) || all.find((a) => a.name === before[to])
      || all.find((a) => attributeFits(def, a.type)) || (to === 'f' ? all[0] : null);
    n.props[p] = { m: to, v: hit ? hit.name : '' };
  }
}

// the option of a binding that names nothing of the list: none chosen yet,
// or one that is gone - without it the select would show the first there is
function notOffered(name, list) {
  if (list.some((x) => x.name === name)) return null;
  return h('option', { value: name || '', selected: 'selected', text: name ? `${name} (missing)` : '— choose —' });
}

function propRow(node, p, def, ctx, dflt) {
  const d = state.design;
  const value = node.props[p];
  const m = value ? value.m : 's';
  const kinds = { s: KINDS.s, b: KINDS.b, x: KINDS.x };
  if (ctx || m === 'f') kinds.f = KINDS.f;
  const update = (fn, opts) => commit((dd) => { fn(findNode(dd.root, node.id).node); }, opts);

  const kind = h('select', {
    class: `kind k-${m}`,
    title: KIND_TITLE,
    'aria-label': `${p}: kind of value`,
    'data-focus': `p-${p}-kind`,
    onchange: (e) => commit((dd) => { switchKind(dd, findNode(dd.root, node.id).node, p, def, e.target.value, ctx); }),
  }, options(Object.keys(kinds), m, kinds));

  let editor;
  const focusKey = `p-${p}`;
  if (m === 's') {
    const v = value ? value.v : '';
    if (def.type === 'enum' || def.type === 'boolean') {
      const vals = def.type === 'boolean' ? ['true', 'false'] : def.values;
      const bad = checkStatic(def, v);
      editor = h('select', {
        class: bad ? 'invalid' : null,
        title: bad || null,
        'aria-label': p,
        'data-focus': focusKey,
        onchange: (e) => update((n) => { if (e.target.value) n.props[p] = { m: 's', v: e.target.value }; else delete n.props[p]; }),
      }, h('option', { value: '', text: dflt != null && dflt !== '' ? `— default (${dflt}) —` : '— default —' }),
      // a value this UI5 does not know, from a file: shown, so it can be reset
      bad ? h('option', { value: v, selected: 'selected', text: `${v} (not valid)` }) : null, options(vals, v));
    } else {
      const bad = checkStatic(def, v);
      editor = textField({
        value: v,
        class: bad ? 'invalid' : null,
        title: bad || null,
        'aria-label': p,
        'data-focus': focusKey,
        spellcheck: def.type === 'string' ? 'true' : 'false',
        placeholder: dflt != null && dflt !== '' ? `default: ${dflt}` : def.hint || (def.type === 'cssSize' ? 'e.g. 10rem' : def.type === 'icon' ? 'sap-icon://…' : ''),
        oninput: (e) => {
          // a value UI5 would refuse shows as one while it is typed
          const w = checkStatic(def, e.target.value);
          e.target.classList.toggle('invalid', !!w);
          e.target.title = w || '';
          update((n) => { if (e.target.value !== '') n.props[p] = { m: 's', v: e.target.value }; else delete n.props[p]; }, { mergeKey: `p:${node.id}:${p}`, keepFocus: true });
        },
      });
    }
  } else if (m === 'b') {
    const attrs = d.attributes.filter((a) => attributeFits(def, a.type) || (a.name === value.v && a.type !== 'table'));
    editor = h('div', { class: 'val' },
      h('select', {
        'aria-label': `${p}: attribute`,
        'data-focus': `${focusKey}-attr`,
        onchange: (e) => update((n) => { n.props[p].v = e.target.value; }),
      }, notOffered(value.v, attrs),
      options(attrs.map((a) => a.name), value.v, Object.fromEntries(attrs.map((a) => [a.name, `${a.name} : ${a.type}`])))),
      h('button', { class: 'icon', title: 'New attribute for this property', 'aria-label': 'New attribute', 'data-focus': `${focusKey}-attr`, onclick: () => newAttrFor(node, p, def) }, '+'));
  } else if (m === 'f') {
    const fields = (ctx ? ctx.fields : []).filter((f) => f.type !== 'table');
    editor = h('select', {
      'aria-label': `${p}: field`,
      'data-focus': `${focusKey}-field`,
      onchange: (e) => update((n) => { n.props[p].v = e.target.value; }),
    }, notOffered(value.v, fields),
    options(fields.map((f) => f.name), value.v));
  } else {
    editor = textField({
      value: value.v || '',
      'aria-label': `${p}: expression`,
      'data-focus': focusKey,
      spellcheck: 'false',
      placeholder: '{= ${/X} > 0 }',
      oninput: (e) => update((n) => { n.props[p] = { m: 'x', v: e.target.value }; }, { mergeKey: `p:${node.id}:${p}`, keepFocus: true }),
    });
  }
  return h('div', { class: `prop${isSet(value) ? ' set' : ''}`, 'data-prop': p, title: `${p} : ${def.type}${def.values ? ` (${def.values.join(', ')})` : ''}` },
    h('label', { text: p }), h('div', { class: 'val' }, editor), kind);
}

function newAttrFor(node, p, def) {
  commit((d) => {
    // a text switched to @ is what the new attribute starts with
    const n = findNode(d.root, node.id).node;
    const text = keptOf(n.id, p).s;
    if (text) n.props[p] = { m: 's', v: text };
    newAttributeFor(d, n.id, p, def);
  });
  toast('Attribute created on the Data tab');
}

// a property brought into view and focused - from a line of the Problems:
// the filter that would hide it is cleared, its group opened
export function focusProp(p) {
  if (state.inspector.filter || state.inspector.onlySet) {
    state.inspector.filter = '';
    state.inspector.onlySet = false;
    renderInspector();
  }
  const row = $('#inspector').querySelector(`.prop[data-prop="${CSS.escape(p)}"]`);
  if (!row) return;
  const g = row.closest('details');
  if (g) { g.open = true; folded.set(g.dataset.group, false); }
  row.scrollIntoView({ block: 'center' });
  row.classList.add('flash');
  setTimeout(() => row.classList.remove('flash'), 1200);
  const ed = row.querySelector('.val input, .val textarea, .val select');
  if (ed) ed.focus();
}
