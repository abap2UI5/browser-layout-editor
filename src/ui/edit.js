// Edits that start from the UI: inserting a control or a building block
// at the selection or at a drop, moving by drop, and the clipboard.
import {
  createNode, clone, walk, findNode, newId, aggAccepts, insertNode, dropTarget, removeNode, moveNode, bindableAggs, bindListToTable,
  isAncestor, attrTypeFor, checkAttributeName, moveNodes, nodeNamespaces, adoptNamespaces, copyKeptAbap, normalizeNode, checkStatic, typeName,
} from '../model.js';
import { splitType, getControl } from '../catalog.js';
import { PATTERNS } from '../patterns.js';
import { state, commit, ancestors, selectedIds, selectMany, savePrefs } from './store.js';
import { toast, displayType } from './dom.js';
import { editsSelection } from './actions.js';
import { describeControl, propertyDefaults } from './preview.js';
import { renderInsert } from './insert.js';

// the controls inserted last, first in the Controls panel
function rememberType(type) {
  const list = [type, ...(state.prefs.recentTypes || []).filter((t) => t !== type)].slice(0, 6);
  if (list.join() === (state.prefs.recentTypes || []).join()) return;
  state.prefs.recentTypes = list;
  savePrefs();
  renderInsert();
}

export function addControl(type, onId = state.selected) {
  let id = null;
  commit((d) => {
    const t = dropTarget(d, onId || 'root', type);
    if (!t) {
      toast(`${displayType(type)} does not fit here`);
      return undefined;
    }
    id = insertNode(d, createNode(type), t.parentId, t.agg, t.index);
    return id;
  });
  if (id) { rememberType(type); offerRows(id); }
}

// A control that repeats rows (a list, a table, a tree) just inserted:
// one click binds it to a new table attribute of the class - a tree to
// one with a table field for its children
export function offerRows(id) {
  const hit = findNode(state.design.root, id);
  if (!hit) return;
  const node = hit.node;
  const agg = bindableAggs(node)[0];
  if (!agg || node.props[agg]) return;
  const tree = node.type === 'Tree';
  toast(`${displayType(node.type)}: ${tree ? 'its nodes come from a table with a table field' : 'its rows can come from a table attribute of the class'}`, {
    label: tree ? 'Create nodes table' : 'Create table attribute',
    run: () => commit((d) => {
      // deleted (or undone) since the offer: no table for nobody
      if (!findNode(d.root, node.id)) return undefined;
      const name = newTableAttribute(d, tree);
      bindListToTable(d, node.id, agg, name);
      return node.id;
    }),
  });
}

// a new table attribute with sample rows: t_items, with TITLE and INFO -
// or, for a tree, t_nodes with TEXT and the table field NODES
export function newTableAttribute(d, tree = false) {
  const base = tree ? 't_nodes' : 't_items';
  let i = 1;
  let name = base;
  // free is a name whose row type is free, too: items and t_items share one
  while (d.attributes.some((a) => a.name === name || (a.type === 'table' && typeName(a) === typeName({ name })))) name = `${base}${++i}`;
  d.attributes.push(tree
    ? {
      name, type: 'table',
      fields: [{ name: 'TEXT', type: 'string' }, { name: 'NODES', type: 'table', fields: [{ name: 'TEXT', type: 'string' }] }],
      rows: [{ TEXT: 'First', NODES: [{ TEXT: 'First child' }, { TEXT: 'Second child' }] }, { TEXT: 'Second', NODES: [] }],
    }
    : {
      name, type: 'table',
      fields: [{ name: 'TITLE', type: 'string' }, { name: 'INFO', type: 'string' }],
      rows: [{ TITLE: 'First', INFO: 'A' }, { TITLE: 'Second', INFO: 'B' }, { TITLE: 'Third', INFO: 'C' }],
    });
  return name;
}

export function insertPattern(id, onId, place) {
  const pattern = PATTERNS.find((p) => p.id === id);
  if (!pattern) return;
  commit((d) => {
    const nodes = pattern.nodes.map((spec) => createNode(spec.type, spec));
    let t = place;
    if (!t && pattern.agg) {
      // a pattern meant for one aggregation (a page footer) goes there when
      // the target, or one of its ancestors, has it free
      const chain = [findNode(d.root, onId)?.node, ...ancestors(onId).reverse()].filter(Boolean);
      const host = chain.find((n) => aggAccepts(n, pattern.agg, nodes[0].type));
      if (host) t = { parentId: host.id, agg: pattern.agg, index: null };
    }
    t = t || dropTarget(d, onId || 'root', nodes[0].type);
    if (!t) {
      toast(`${pattern.title} does not fit here`);
      return undefined;
    }
    let index = t.index;
    for (const n of nodes) {
      insertNode(d, n, t.parentId, t.agg, index);
      if (index != null) index += 1;
    }
    // the last one: what is inserted next goes after all of them, not
    // between a label and its field
    return nodes[nodes.length - 1].id;
  });
}

// Any UI5 control by its class name: the canvas describes it, then it is
// inserted like one of the palette's
export async function addControlByName(className, onId = state.selected) {
  try {
    const type = await describeControl(className);
    addControl(type, onId);
    renderInsert();
  } catch (err) {
    toast(err.message);
  }
}

// the place next to a node: before it or after it in its parent's list
function placeBeside(onId, zone) {
  const hit = findNode(state.design.root, onId);
  if (!hit || !hit.parent || (zone !== 'before' && zone !== 'after')) return null;
  return { parentId: hit.parent.id, agg: hit.agg, index: hit.index + (zone === 'after' ? 1 : 0) };
}

// a drop: "dsg:new:<type>", "dsg:pattern:<id>", "dsg:move:<id>" or
// "dsg:paste" onto a node, or into an aggregation / at a position (`place`);
// `zone` is where on the node the canvas saw the pointer (before / inside /
// after)
export function handleDrop(data, onId, place, zone) {
  const m = /^dsg:(new|move|pattern|paste):(.*)$/.exec(data || '');
  if (!m) return;
  const [, kind, what] = m;
  place = place || placeBeside(onId, zone);
  if (kind === 'paste') { pasteNodes(onId, place); return; }
  if (kind === 'pattern') {
    insertPattern(what, onId, place);
  } else if (kind === 'new') {
    if (!place) { addControl(what, onId); return; }
    let id = null;
    commit((d) => {
      const p = findNode(d.root, place.parentId);
      if (!p || !aggAccepts(p.node, place.agg, what)) {
        toast(`${displayType(what)} does not fit here`);
        return undefined;
      }
      id = insertNode(d, createNode(what), place.parentId, place.agg, place.index);
      return id;
    });
    if (id) { rememberType(what); offerRows(id); }
  } else if (what.includes(',')) {
    // several selected controls dragged together
    const ids = what.split(',');
    commit((d) => {
      // the place is that of a control that moves, not of one inside it
      const first = findNode(d.root, ids.find((id) => !ids.some((o) => o !== id && isAncestor(d.root, o, id))));
      if (!first) return undefined;
      const t = place || dropTarget(d, onId, first.node.type);
      const r = t && moveNodes(d, ids, t.parentId, t.agg, t.index);
      if (!r) toast('They cannot go there');
      return r || undefined;
    });
    if (ids.every((id) => findNode(state.design.root, id))) selectMany(ids);
  } else {
    commit((d) => {
      const hit = findNode(d.root, what);
      if (!hit) return undefined;
      const t = place || dropTarget(d, onId, hit.node.type);
      const r = t && moveNode(d, what, t.parentId, t.agg, t.index);
      if (!r) toast('It cannot go there');
      return r || undefined;
    });
  }
}


// a new attribute for property `p` of a node, named after both, typed
// after the property, with its value as the start - the property is bound
// to it; returns the name
export function newAttributeFor(d, nodeId, p, def) {
  const n = findNode(d.root, nodeId).node;
  // (an imported control may be named _Inner: no number makes that a name)
  const base = `${splitType(n.type).name}_${p}`.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^[^a-z]+/, '').slice(0, 26) || 'attr';
  let name = base;
  let i = 1;
  while (d.attributes.some((a) => a.name === name) || checkAttributeName(name)) name = `${base}${++i}`;
  const cur = n.props[p];
  const type = attrTypeFor(def);
  let value = type === 'bool' ? false : '';
  if (cur && cur.m === 's') value = type === 'bool' ? String(cur.v) === 'true' : cur.v;
  // UI5 fails the view on an empty enumeration: its default, or a value it has
  else if (def && def.type === 'enum' && def.values) {
    const dflt = (propertyDefaults(n.type) || {})[p];
    value = def.values.includes(dflt) ? dflt : def.values[0];
  }
  d.attributes.push({ name, type, value });
  n.props[p] = { m: 'b', v: name };
  return name;
}


// the selection as text: design nodes in JSON, with a marker so a paste
// knows them - the system clipboard carries them between designs and tabs,
// the editor's own copy covers a browser that refuses to read the clipboard
const CLIP_MARK = 'abap2ui5-designer:node';
// The ABAP an opened class keeps on the copied controls (design.abap.raw),
// for a paste of this very copy into that very class: it stays in this
// editor and never goes to the system clipboard - text pasted from
// elsewhere brings no ABAP into a class, and ABAP of one class (its
// variables, its attributes) none into another
let clipKept = null;

export function copySelection(cut) {
  // a cut edits the selection: not in Try (src/ui/actions.js)
  if (cut && !editsSelection()) return;
  const root = state.design.root;
  const ids = selectedIds().filter((id) => !selectedIds().some((o) => o !== id && isAncestor(root, o, id)));
  const hits = ids.map((id) => findNode(root, id)).filter((x) => x && x.parent);
  if (!hits.length) return;
  // in the order of the view, whatever the order of the clicks
  const order = [];
  walk(root, (n) => { order.push(n.id); return true; });
  hits.sort((a, b) => order.indexOf(a.node.id) - order.indexOf(b.node.id));
  const nodes = hits.map((x) => x.node);
  // with the namespaces of the nodes: a paste into another design
  // declares them there (adoptNamespaces( ))
  const namespaces = nodeNamespaces(state.design, nodes);
  const text = JSON.stringify(nodes.length === 1 ? { [CLIP_MARK]: 1, node: nodes[0], namespaces } : { [CLIP_MARK]: 1, nodes, namespaces });
  state.clipboard = text;
  const raw = state.design.abap && state.design.abap.raw;
  clipKept = null;
  if (raw) {
    const kept = {};
    for (const n of nodes) walk(n, (x) => { if (raw[x.id]) kept[x.id] = clone(raw[x.id]); return true; });
    if (Object.keys(kept).length) clipKept = { text, raw: kept, source: state.design.abap.source };
  }
  try { navigator.clipboard.writeText(text).catch(() => {}); } catch { /* no clipboard */ }
  if (cut) {
    commit((d) => {
      let next;
      for (const n of nodes) next = removeNode(d, n.id) || next;
      return next && findNode(d.root, next) ? next : 'root';
    });
  }
  const what = nodes.length === 1 ? displayType(nodes[0].type) : `${nodes.length} controls`;
  toast(`${what} ${cut ? 'cut' : 'copied'}`);
}

export async function pasteSelection() {
  if (!editsSelection()) return;
  let text = state.clipboard;
  try {
    const sys = await navigator.clipboard.readText();
    if (sys && sys.includes(CLIP_MARK)) text = sys;
  } catch { /* permission or no clipboard - the editor's own copy */ }
  if (!text) { toast('Nothing to paste'); return; }
  pasteNodes(state.selected, null, text);
}

function pasteNodes(onId, place, text = state.clipboard) {
  let nodes;
  let namespaces;
  try {
    const parsed = JSON.parse(text);
    nodes = parsed && parsed[CLIP_MARK] ? parsed.nodes || (parsed.node ? [parsed.node] : null) : null;
    namespaces = parsed && parsed.namespaces && typeof parsed.namespaces === 'object' ? parsed.namespaces : null;
  } catch { nodes = null; }
  // the clipboard is text from anywhere: nodes in the shape the editor
  // relies on, or nothing
  try { for (const node of nodes || []) normalizeNode(node); } catch { nodes = null; }
  if (!nodes || !nodes.length) { toast('Nothing to paste'); return; }
  const newIds = new Map();
  const fresh = nodes.map((node) => {
    const f = clone(node);
    walk(f, (n) => { const was = n.id; n.id = newId(); newIds.set(was, n.id); return true; });
    return f;
  });
  const ids = [];
  let left = false;
  commit((d) => {
    // the nodes under this design's prefixes - the namespaces only stay
    // when the paste does
    const before = d.namespaces && { ...d.namespaces };
    adoptNamespaces(d, fresh, namespaces);
    const refuse = () => { d.namespaces = before; toast(`${displayType(fresh[0].type)} does not fit here`); return undefined; };
    const t = place || dropTarget(d, onId || 'root', fresh[0].type);
    if (!t) return refuse();
    const p = findNode(d.root, t.parentId);
    if (!p || !aggAccepts(p.node, t.agg, fresh[0].type)) return refuse();
    let index = t.index;
    for (const f of fresh) {
      if (!p || !aggAccepts(p.node, t.agg, f.type)) {
        // nothing of a paste that does not fit as a whole
        throw new Error(`${displayType(f.type)} does not fit here`);
      }
      ids.push(insertNode(d, f, t.parentId, t.agg, index));
      if (index != null) index += 1;
    }
    if (clipKept && clipKept.text === text) {
      if (d.abap && d.abap.source === clipKept.source) copyKeptAbap(d, clipKept.raw, newIds);
      else left = true;
    }
    return ids[ids.length - 1];
  });
  if (left && ids.length) toast('Pasted without the ABAP its class kept on it - that belongs to the class it was copied from');
  if (ids.length > 1 && findNode(state.design.root, ids[0])) selectMany(ids);
}


// The properties of the selected control, to set on others: a format
// painter. A list's row binding stays behind - it belongs to its template.
export function copyProperties() {
  const hit = findNode(state.design.root, state.selected);
  if (!hit || !hit.parent) return;
  const skip = bindableAggs(hit.node);
  const props = Object.fromEntries(Object.entries(hit.node.props).filter(([p]) => !skip.includes(p)));
  state.propClipboard = { type: hit.node.type, props: clone(props) };
  toast(`${Object.keys(props).length} propert${Object.keys(props).length === 1 ? 'y' : 'ies'} of ${displayType(hit.node.type)} copied`);
}

// onto every selected control, each property that control has - and whose
// value it takes: a Button's type is none of an Input's
export function pasteProperties() {
  if (!editsSelection()) return;
  const clip = state.propClipboard;
  if (!clip) { toast('Copy the properties of a control first'); return; }
  let set = 0;
  commit((d) => {
    for (const id of selectedIds()) {
      const n = findNode(d.root, id)?.node;
      if (!n) continue;
      const c = getControl(n.type);
      const skip = bindableAggs(n);
      for (const [p, v] of Object.entries(clip.props)) {
        if (skip.includes(p) || (c && c.props && !c.props[p] && n.type !== clip.type)) continue;
        if (n.type !== clip.type && v.m === 's' && checkStatic(c && c.props && c.props[p], v.v)) continue;
        n.props[p] = clone(v);
        set += 1;
      }
    }
  });
  toast(set ? `${set} propert${set === 1 ? 'y' : 'ies'} set` : 'None of them fits the selected control');
}
