// The design document and every operation on it. Pure functions over plain
// objects, no DOM: the browser UI and the node tests share this module.
//
// A design:
//   { version, className, description, attributes: [Attribute], root: Node }
// A node:
//   { id, type, props: { name: Value }, events: { name: EVENT }, aggs: { name: [Node] } }
// A value is { m, v } with m one of
//   s  static text, written into the view as it is
//   b  bound to an ABAP attribute (v = attribute name) - client->_bind( )
//   f  a field of the row a bound list repeats (v = field name) - {FIELD}
//   x  a raw UI5 binding expression, written as it is
// The root is the mvc:View; its one aggregation is `content`.
// An attribute:
//   { name, type: string|int|decimal|bool|date|time|table, value, fields: [{ name, type }], rows: [{}] }

import { CONTROLS, NAMESPACES, getControl, defaultAggFor, accepts, dropAggOf, splitType } from './catalog.js';

export const DESIGN_VERSION = 1;
export const SCALAR_TYPES = ['string', 'int', 'decimal', 'bool', 'date', 'time'];
export const ATTRIBUTE_TYPES = [...SCALAR_TYPES, 'table'];

let counter = 0;
export function newId() {
  counter += 1;
  return `n${Date.now().toString(36)}${counter.toString(36)}`;
}

// A new node with the catalogue's starting content; `spec` ({ props, aggs })
// overrides it - props are merged, aggregations replace the starting ones
export function createNode(type, spec) {
  const c = getControl(type);
  const init = (c && c.init) || {};
  const node = { id: newId(), type, props: {}, events: {}, aggs: {} };
  const props = { ...(init.props || {}), ...((spec && spec.props) || {}) };
  for (const [k, v] of Object.entries(props)) node.props[k] = { m: 's', v };
  const aggs = (spec && spec.aggs) || init.aggs || {};
  for (const [agg, children] of Object.entries(aggs)) node.aggs[agg] = children.map((ch) => createNode(ch.type, ch));
  return node;
}

export function createDesign() {
  const root = { id: 'root', type: 'mvc:View', props: {}, events: {}, aggs: { content: [] } };
  const page = createNode('Page');
  page.props.title = { m: 's', v: 'My App' };
  page.aggs.content = [createNode('Text', { props: { text: 'Drag controls from the palette onto the page.' } })];
  root.aggs.content.push(page);
  return {
    version: DESIGN_VERSION,
    className: 'ZCL_MY_APP',
    description: 'My app',
    attributes: [],
    root,
  };
}

// A design that comes from a file: ids the canvas can find (n + base36,
// unique), else new ones - and the shape the editor relies on
// One step per version of the design format, from the version before it;
// a design of an older version is brought up step by step
const MIGRATIONS = {
  // 2: (d) => { ...; d.version = 2; },
};

export function normalizeDesign(d) {
  if (!isRecord(d) || !isRecord(d.root) || typeof d.version !== 'number') throw new Error('not a designer file');
  if (d.version > DESIGN_VERSION) throw new Error(`a design of version ${d.version} - this editor reads up to ${DESIGN_VERSION}`);
  while (d.version < DESIGN_VERSION) {
    const step = MIGRATIONS[d.version + 1];
    if (!step) throw new Error(`no migration from design version ${d.version}`);
    step(d);
    d.version += 1;
  }
  d.className = typeof d.className === 'string' && d.className ? d.className : 'ZCL_MY_APP';
  d.description = typeof d.description === 'string' ? d.description : '';
  // the ABAP release of the class: 7.02, or nothing for 7.40 and later
  if (d.release === '702') d.release = '702'; else delete d.release;
  d.attributes = (Array.isArray(d.attributes) ? d.attributes : []).filter((a) => a && typeof a === 'object');
  // the shape the panels and the generator rely on: a name and a type, a
  // table with fields and rows (a table field with fields of its own)
  const fieldsOf = (list) => (Array.isArray(list) ? list : []).filter((f) => f && typeof f === 'object').map((f) => {
    f.name = String(f.name || '');
    if (!ATTRIBUTE_TYPES.includes(f.type)) f.type = 'string';
    if (f.type === 'table') f.fields = fieldsOf(f.fields);
    return f;
  });
  // rows are records; the cell of a table field is a list of rows again,
  // every other cell a single value
  const rowsOf = (fields, rows) => (Array.isArray(rows) ? rows : []).filter(isRecord).map((r) => {
    for (const f of fields) {
      if (f.type === 'table') r[f.name] = rowsOf(f.fields, r[f.name]);
      else if (r[f.name] != null && typeof r[f.name] === 'object') r[f.name] = '';
    }
    return r;
  });
  for (const a of d.attributes) {
    a.name = String(a.name || '');
    if (!ATTRIBUTE_TYPES.includes(a.type)) a.type = 'string';
    if (a.type === 'table') {
      a.fields = fieldsOf(a.fields);
      a.rows = rowsOf(a.fields, a.rows);
    } else if (a.value != null && typeof a.value === 'object') a.value = '';
  }
  d.root.id = 'root';
  d.root.type = 'mvc:View';
  // every node in the shape the canvas, the panels and the generators read
  // without asking: a design that is stored is rendered at every start, so
  // one broken node would keep the editor from starting for good
  nodeShape(d.root);
  if (!Array.isArray(d.root.aggs.content)) d.root.aggs.content = [];
  if (d.namespaces !== undefined && !isRecord(d.namespaces)) delete d.namespaces;
  // a prefix the view can declare, with the library it stands for
  if (d.namespaces) d.namespaces = Object.fromEntries(Object.entries(d.namespaces).filter(([p, uri]) => XML_NAME.test(p) && !p.includes(':') && typeof uri === 'string' && uri));
  // the class a design was imported from: its source and where the chain
  // stood in it - without both the design is generated as one drawn here
  const abap = d.abap;
  const chain = abap && abap.chain;
  const whole = isRecord(abap) && typeof abap.source === 'string' && isRecord(chain)
    && [chain.start, chain.end, chain.indent].every((n) => Number.isInteger(n) && n >= 0)
    && chain.start <= chain.end && chain.end <= abap.source.length;
  if (abap !== undefined && !whole) delete d.abap;
  else if (abap) {
    // the attributes kept as ABAP, by node: [{ name, key, abap }]
    abap.raw = Object.fromEntries(Object.entries(isRecord(abap.raw) ? abap.raw : {})
      .filter(([, kept]) => Array.isArray(kept))
      .map(([id, kept]) => [id, kept.filter((a) => isRecord(a) && typeof a.name === 'string' && typeof a.abap === 'string')]));
    abap.declared = (Array.isArray(abap.declared) ? abap.declared : []).filter((name) => typeof name === 'string');
    if (!Number.isInteger(abap.insertAt)) abap.insertAt = null;
  }
  const seen = new Set(['root']);
  walk(d.root, (n) => {
    if (n.id === 'root') return true;
    if (typeof n.id !== 'string' || !/^n[0-9a-z]+$/.test(n.id) || seen.has(n.id)) n.id = newId();
    seen.add(n.id);
    return true;
  });
  return d;
}

const isRecord = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const VALUE_MODES = ['s', 'b', 'f', 'x'];

// One node of a design that comes from outside, and the nodes below it: a
// type is what a node cannot do without - the file is refused. Everything
// else is brought into shape: a property is a value { m, v } (a bare text
// is a static one), an event a name, an aggregation a list of nodes
export function normalizeNode(n) {
  nodeShape(n);
  return n;
}

// what the view writes as the name of a tag or an attribute, a prefix in
// front of it or not: anything else - a space, a quote - would end the
// name there, and the view is no XML or says something else
const XML_NAME = /^[\p{L}_][\p{L}\p{N}_.-]*(?::[\p{L}_][\p{L}\p{N}_.-]*)?$/u;

function nodeShape(n) {
  if (!isRecord(n) || typeof n.type !== 'string' || !XML_NAME.test(n.type)) throw new Error('not a designer file');
  const props = {};
  for (const [name, value] of Object.entries(isRecord(n.props) ? n.props : {})) {
    // `id` is the node's own: the canvas writes one on every control
    if (!XML_NAME.test(name) || name === 'id') continue;
    if (isRecord(value) && VALUE_MODES.includes(value.m)) {
      if (value.m !== 's') value.v = value.v == null ? '' : String(value.v);
      else if (value.v == null || typeof value.v === 'object') value.v = '';
      props[name] = value;
    } else if (['string', 'number', 'boolean'].includes(typeof value)) props[name] = { m: 's', v: value };
  }
  n.props = props;
  n.events = Object.fromEntries(Object.entries(isRecord(n.events) ? n.events : {}).filter(([ev, name]) => XML_NAME.test(ev) && typeof name === 'string'));
  const aggs = {};
  for (const [agg, children] of Object.entries(isRecord(n.aggs) ? n.aggs : {})) {
    // '' holds what an import found without a wrapper tag in a control the
    // catalogue does not know
    if (!Array.isArray(children) || (agg !== '' && !XML_NAME.test(agg))) continue;
    aggs[agg] = children;
    children.forEach(nodeShape);
  }
  n.aggs = aggs;
}

// The prefix a library gets in this design's view: the catalogue's where
// it has one, else the one an import gave it, else `hint` (the prefix it
// had where it came from) or the library's last name
// (sap.suite.ui.microchart -> microchart), made unique and remembered
export function prefixFor(design, lib, hint) {
  for (const [p, uri] of Object.entries(NAMESPACES)) if (uri === lib) return p;
  design.namespaces = design.namespaces || {};
  for (const [p, uri] of Object.entries(design.namespaces)) if (uri === lib) return p;
  const name = /^[A-Za-z_][\w.-]*$/;
  let p = [hint, lib.split('.').pop(), ...lib.split(/[^\w-]+/).reverse()].find((x) => x && name.test(x) && !/^xml/i.test(x)) || 'ns';
  while (p in NAMESPACES || p in design.namespaces) p += '_';
  design.namespaces[p] = lib;
  return p;
}

// the prefixes a node uses: of its type and of its prefixed attributes
function nodePrefixes(n) {
  return [splitType(n.type).ns, ...Object.keys(n.props || {}).filter((p) => p.includes(':')).map((p) => splitType(p).ns)];
}

// the namespaces nodes use, prefix -> URI: what a clipboard carries with
// them, so a paste into another design can declare them
export function nodeNamespaces(design, nodes) {
  const out = {};
  for (const node of nodes) {
    walk(node, (n) => {
      for (const ns of nodePrefixes(n)) {
        const uri = NAMESPACES[ns] ?? (design.namespaces || {})[ns];
        if (uri !== undefined) out[ns] = uri;
      }
      return true;
    });
  }
  return out;
}

// nodes from another design under this design's prefixes: `namespaces`
// (nodeNamespaces( ) there) says which URI each prefix stood for; a URI
// this design has no prefix for yet gets one (prefixFor( )). The nodes are
// changed in place; a prefix with no URI stays as it is - validate( )
// reports it
export function adoptNamespaces(design, nodes, namespaces) {
  if (!namespaces) return nodes;
  const to = (ns) => (namespaces[ns] === undefined ? ns : prefixFor(design, namespaces[ns], ns || undefined));
  const rename = (name) => {
    const { ns, name: local } = splitType(name);
    const p = to(ns);
    return p ? `${p}:${local}` : local;
  };
  for (const node of nodes) {
    walk(node, (n) => {
      n.type = rename(n.type);
      if (Object.keys(n.props || {}).some((p) => p.includes(':'))) {
        n.props = Object.fromEntries(Object.entries(n.props).map(([p, v]) => {
          if (!p.includes(':')) return [p, v];
          const q = rename(p);
          return [q.includes(':') ? q : p, v];
        }));
      }
      return true;
    });
  }
  return nodes;
}

// the XML name of a control in this design: `Button` for sap.m, else
// prefix:Name
export function typeFor(design, lib, name) {
  const p = prefixFor(design, lib);
  return p ? `${p}:${name}` : name;
}

export function clone(x) {
  return JSON.parse(JSON.stringify(x));
}

// ------------------------------------------------------------- tree walking

export function walk(node, fn, parent = null, agg = null) {
  if (fn(node, parent, agg) === false) return false;
  for (const [a, children] of Object.entries(node.aggs || {})) {
    for (const ch of children) if (walk(ch, fn, node, a) === false) return false;
  }
  return true;
}

export function findNode(root, id) {
  let hit = null;
  walk(root, (n, parent, agg) => {
    if (n.id === id) {
      hit = { node: n, parent, agg, index: parent ? parent.aggs[agg].indexOf(n) : -1 };
      return false;
    }
    return true;
  });
  return hit;
}

// findNode( ) for a pass that asks for many nodes of one tree: the tree is
// walked once - good until the tree changes (`index` is left out)
function nodeFinder(root) {
  const hits = new Map();
  walk(root, (node, parent, agg) => {
    if (!hits.has(node.id)) hits.set(node.id, { node, parent, agg });
    return true;
  });
  return (id) => hits.get(id) || null;
}

export function isAncestor(root, ancestorId, id) {
  const a = findNode(root, ancestorId);
  if (!a) return false;
  let found = false;
  walk(a.node, (n) => {
    if (n.id === id) { found = true; return false; }
    return true;
  });
  return found;
}

// The aggregations of a node in the order the view writes them: the
// catalogue's order first, anything an import brought along after it
export function aggNames(node) {
  const c = getControl(node.type);
  const known = c && c.aggs ? Object.keys(c.aggs) : [];
  const extra = Object.keys(node.aggs || {}).filter((a) => !known.includes(a));
  if (node.type === 'mvc:View') return ['content'];
  return [...known, ...extra];
}

// Is aggregation `agg` written without its wrapper tag? Only UI5's default
// aggregation may be, and only when it is the one aggregation in use - a
// Table with columns AND items writes both tags, which reads better than a
// bare row template after a <columns> block
export function isDirectAgg(node, agg) {
  if (agg === '') return true;
  if (node.type === 'mvc:View') return true;
  const c = getControl(node.type);
  if (!c || c.defaultAgg !== agg) return false;
  return Object.entries(node.aggs || {}).every(([a, list]) => a === agg || !list.length);
}

export function canHaveChildren(node) {
  if (node.type === 'mvc:View') return true;
  const c = getControl(node.type);
  if (!c) return Object.keys(node.aggs || {}).length > 0;
  return !!(c.aggs && Object.keys(c.aggs).length);
}

export function aggAccepts(node, agg, childType) {
  if (node.type === 'mvc:View') return agg === 'content' && getControl(childType)?.category !== 'Parts';
  const c = getControl(node.type);
  if (!c) return true;
  const a = c.aggs && c.aggs[agg];
  if (!a) return false;
  if (a.single && (node.aggs[agg] || []).length >= 1) return false;
  return accepts(node.type, agg, childType);
}

// ------------------------------------------------------------- tree edits
// All edits mutate the design in place and return what the UI selects next.

export function insertNode(design, child, parentId, agg, index) {
  const p = findNode(design.root, parentId);
  if (!p) throw new Error(`no node ${parentId}`);
  const parent = p.node;
  const target = agg ?? (parent.type === 'mvc:View' ? 'content' : defaultAggFor(parent.type, child.type));
  if (target == null || !aggAccepts(parent, target, child.type)) throw new Error(`${parent.type} takes no ${child.type}${agg ? ` in ${agg}` : ''}`);
  parent.aggs[target] = parent.aggs[target] || [];
  const list = parent.aggs[target];
  list.splice(index == null || index > list.length ? list.length : index, 0, child);
  return child.id;
}

// Where a control dropped ON a node goes: into it when it takes the
// control, otherwise next to it in its parent - or as high up as it takes
// for somebody to take it, next to the branch that was dropped on
export function dropTarget(design, onId, childType) {
  let hit = findNode(design.root, onId);
  while (hit) {
    const agg = dropAggFor(hit.node, childType);
    if (agg != null) return { parentId: hit.node.id, agg, index: null };
    if (!hit.parent) return null;
    if (aggAccepts(hit.parent, hit.agg, childType)) return { parentId: hit.parent.id, agg: hit.agg, index: hit.index + 1 };
    hit = findNode(design.root, hit.parent.id);
  }
  return null;
}

// the aggregation of a node a drop on it goes into, null when none takes
// the control. One the catalogue does not know takes it beside the children
// it has without a wrapper tag (''), and nowhere else
function dropAggFor(n, childType) {
  if (n.type === 'mvc:View') return aggAccepts(n, 'content', childType) ? 'content' : null;
  const c = getControl(n.type);
  if (!c) return n.aggs[''] ? '' : null;
  if (!c.aggs) return null;
  return [dropAggOf(c), ...Object.keys(c.aggs)].filter(Boolean).find((a) => aggAccepts(n, a, childType)) || null;
}

export function removeNode(design, id) {
  const hit = findNode(design.root, id);
  if (!hit || !hit.parent) return null;
  const list = hit.parent.aggs[hit.agg];
  list.splice(hit.index, 1);
  if (!list.length) delete hit.parent.aggs[hit.agg];
  const next = list[hit.index] || list[hit.index - 1] || hit.parent;
  return next.id;
}

export function moveNode(design, id, parentId, agg, index) {
  if (id === parentId || isAncestor(design.root, id, parentId)) return null;
  const hit = findNode(design.root, id);
  if (!hit || !hit.parent) return null;
  const p = findNode(design.root, parentId);
  if (!p) return null;
  const sameList = hit.parent.id === parentId && hit.agg === agg;
  if (!sameList && !aggAccepts(p.node, agg, hit.node.type)) return null;
  hit.parent.aggs[hit.agg].splice(hit.index, 1);
  let i = index;
  if (sameList && i != null && i > hit.index) i -= 1;
  if (!hit.parent.aggs[hit.agg].length && !sameList) delete hit.parent.aggs[hit.agg];
  p.node.aggs[agg] = p.node.aggs[agg] || [];
  const list = p.node.aggs[agg];
  list.splice(i == null || i > list.length ? list.length : i, 0, hit.node);
  return id;
}

// several nodes to one place, together and in the order of the view:
// before the node that is at `index` of the target list now (the end
// when null) - returns the id of the last, or null when the target takes
// one of them not, or would end up inside one of them
export function moveNodes(design, ids, parentId, agg, index) {
  const order = [];
  walk(design.root, (n) => { order.push(n.id); return true; });
  const list = [...new Set(ids)].filter((id) => !ids.some((o) => o !== id && isAncestor(design.root, o, id)))
    .map((id) => findNode(design.root, id)).filter((x) => x && x.parent)
    .sort((a, b) => order.indexOf(a.node.id) - order.indexOf(b.node.id));
  if (!list.length) return null;
  if (list.some((x) => x.node.id === parentId || isAncestor(design.root, x.node.id, parentId))) return null;
  const p = findNode(design.root, parentId);
  if (!p) return null;
  // a marker holds the place while the nodes leave their lists
  const marker = { id: '\u0000' };
  p.node.aggs[agg] = p.node.aggs[agg] || [];
  const target = p.node.aggs[agg];
  target.splice(index == null || index > target.length ? target.length : index, 0, marker);
  for (const x of list) {
    const h = findNode(design.root, x.node.id);
    h.parent.aggs[h.agg].splice(h.index, 1);
    if (!h.parent.aggs[h.agg].length && h.parent.aggs[h.agg] !== target) delete h.parent.aggs[h.agg];
  }
  const at = target.indexOf(marker);
  target.splice(at, 1);
  for (const [i, x] of list.entries()) {
    // what sits in this list already stays in it, as when it moves alone: an
    // import may hold what the catalogue would not put there
    const stays = x.parent === p.node && x.agg === agg;
    if (!stays && !aggAccepts(p.node, agg, x.node.type)) throw new Error(`${p.node.type} takes no ${x.node.type}${agg ? ` in ${agg}` : ''}`);
    target.splice(at + i, 0, x.node);
  }
  return list[list.length - 1].node.id;
}

export function shiftNode(design, id, delta) {
  const hit = findNode(design.root, id);
  if (!hit || !hit.parent) return null;
  const list = hit.parent.aggs[hit.agg];
  const j = hit.index + delta;
  if (j < 0 || j >= list.length) return id;
  [list[hit.index], list[j]] = [list[j], list[hit.index]];
  return id;
}

export function duplicateNode(design, id) {
  const hit = findNode(design.root, id);
  if (!hit || !hit.parent) return null;
  const copy = clone(hit.node);
  const ids = new Map();
  walk(copy, (n) => { const was = n.id; n.id = newId(); ids.set(was, n.id); });
  const list = hit.parent.aggs[hit.agg];
  const c = getControl(hit.parent.type);
  if (c && c.aggs && c.aggs[hit.agg] && c.aggs[hit.agg].single) return null;
  list.splice(hit.index + 1, 0, copy);
  copyKeptAbap(design, design.abap && design.abap.raw, ids);
  return copy.id;
}

// An opened class keeps ABAP by node (design.abap.raw, src/clas.js): copies
// of nodes (`ids`: original id -> copy's id) get what their originals have
// in `raw` - all but an `id`, which a view has once
export function copyKeptAbap(design, raw, ids) {
  if (!raw || !design.abap || !design.abap.raw) return;
  // the ids the view has: those kept on the controls that are in it
  const copies = new Set(ids.values());
  const inView = new Set();
  walk(design.root, (n) => { if (!copies.has(n.id)) inView.add(n.id); return true; });
  const taken = new Set(Object.entries(design.abap.raw).filter(([id]) => inView.has(id)).flatMap(([, kept]) => kept.filter((a) => a.name === 'id').map((a) => a.abap)));
  for (const [was, now] of ids) {
    // a control that was cut comes back with its id; a copy beside its
    // original comes without
    const own = (raw[was] || []).filter((a) => a.name !== 'id' || (!inView.has(was) && !taken.has(a.abap) && taken.add(a.abap)));
    if (own.length) design.abap.raw[now] = clone(own);
  }
}

// the controls `ids`, side by side in one parent, into a new control of
// `type` in their place - returns its id; throws when they do not sit in
// one aggregation of one parent, or the parent or the wrapper refuses
export function wrapNodes(design, ids, type) {
  const hits = [...new Set(ids)].map((id) => findNode(design.root, id)).filter((x) => x && x.parent);
  if (!hits.length) throw new Error('Nothing to wrap');
  const { parent, agg } = hits[0];
  if (hits.some((x) => x.parent.id !== parent.id || x.agg !== agg)) throw new Error('Only controls side by side in one parent can be wrapped together');
  hits.sort((a, b) => a.index - b.index);
  const wrapper = createNode(type);
  wrapper.aggs = {};
  const into = defaultAggFor(type, hits[0].node.type);
  if (!into || hits.some((x) => !accepts(type, into, x.node.type))) throw new Error(`${type} takes no ${hits.find((x) => !into || !accepts(type, into, x.node.type)).node.type}`);
  const list = parent.aggs[agg];
  for (const x of [...hits].reverse()) list.splice(x.index, 1);
  if (!aggAccepts(parent, agg, type)) throw new Error(`${parent.type} takes no ${type}${agg ? ` in ${agg}` : ''}`);
  list.splice(hits[0].index, 0, wrapper);
  wrapper.aggs[into] = hits.map((x) => x.node);
  return wrapper.id;
}

// an entry of a list one place up (-1) or down (+1): attributes, fields
export function moveItem(list, index, delta) {
  const j = index + delta;
  if (!list || j < 0 || j >= list.length) return false;
  [list[index], list[j]] = [list[j], list[index]];
  return true;
}

// Sample rows pasted as text - from a spreadsheet (tab separated) or CSV
// (`;` or `,`, "quoted" cells). `header`: the first line names the
// fields; a name the table has not becomes a new string field. Without a
// header the columns fill the scalar fields in their order, and what is
// left over is counted in `ignored`. Returns { rows, added, ignored }.
export function parseSampleRows(text, fields, header) {
  const all = String(text || '').replace(/\r\n?/g, '\n');
  if (!all.trim()) return { rows: [], added: [], ignored: 0 };
  const sep = all.includes('\t') ? '\t' : all.split('\n').find((l) => l.trim()).includes(';') ? ';' : ',';
  // The lines, each as its cells. A quote that opens a cell runs to the
  // quote that closes it - over a separator and over a line end: a
  // spreadsheet quotes the cell that holds a line break, whatever the
  // separator. A quote nothing closes is a character like any other
  const lines = [];
  const literal = new Set();
  for (let done = false; !done;) {
    lines.length = 0;
    let line = [];
    let cur = '';
    let opened = -1;
    let quoted = false;
    let closed = false;
    const endCell = () => { line.push(cur); cur = ''; closed = false; };
    for (let i = 0; i < all.length; i++) {
      const ch = all[i];
      if (quoted) {
        if (ch === '"' && all[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') { quoted = false; closed = true; } else cur += ch;
      } else if (ch === '"' && !cur.trim() && !closed && !literal.has(i)) { quoted = true; opened = i; cur = ''; } else if (ch === sep) endCell();
      else if (ch === '\n') { endCell(); lines.push(line); line = []; } else cur += ch;
    }
    if (quoted) { literal.add(opened); continue; }
    endCell();
    lines.push(line);
    done = true;
  }
  // a line without a cell that holds something is no row
  const filled = lines.filter((cells) => cells.some((c) => c.trim()));
  if (!filled.length) return { rows: [], added: [], ignored: 0 };
  const scalar = fields.filter((f) => f.type !== 'table');
  const added = [];
  let columns;
  let body = filled;
  if (header) {
    body = filled.slice(1);
    columns = filled[0].map((raw) => {
      let name = raw.trim().toUpperCase().replace(/[^A-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
      if (!name) return null;
      if (!/^[A-Z]/.test(name)) name = `F_${name}`;
      name = name.slice(0, 30);
      const known = fields.find((f) => f.name === name) || added.find((f) => f.name === name);
      if (known) return known.type === 'table' ? null : known;
      const f = { name, type: 'string' };
      added.push(f);
      return f;
    });
  } else {
    columns = scalar;
  }
  let ignored = 0;
  const rows = body.map((cells) => {
    const row = {};
    cells.forEach((v, i) => {
      const f = columns[i];
      if (!f) { if (v.trim()) ignored += 1; return; }
      const t = v.trim();
      row[f.name] = f.type === 'bool' ? /^(x|true|1|yes|ja)$/i.test(t) : t;
    });
    return row;
  });
  return { rows, added, ignored };
}

// ------------------------------------------------------------- data binding

// The path an aggregation's rows come from in a binding written by hand -
// {/NAME}, {path:'/NAME', sorter:{ ... }}: its own `path`, not the one of a
// sorter or a filter inside it. Null for anything else
function bindingPath(text) {
  const t = String(text).trim();
  const plain = /^\{\s*(\/?\w+)\s*\}$/.exec(t);
  if (plain) return plain[1];
  if (!/^\{.*\}$/s.test(t)) return null;
  let own = t.slice(1, -1);
  while (/\{[^{}]*\}/.test(own)) own = own.replace(/\{[^{}]*\}/g, '');
  const m = /\bpath\s*:\s*(['"])(\/?\w+)\1/.exec(own);
  return m ? m[2] : null;
}

// The list whose rows repeat the node of `hit` - of the aggregation it is
// in: { table, field, arr }, `field` where the rows are those of a table
// field of the row above; null when nothing repeats it. `inner`: the
// aggregation of the node the question came up from
function listAround(design, hit, inner, find) {
  // the aggregation itself, or the one its templates are for (a grid
  // table's columns hold the templates of its rows - in `template` alone:
  // the column itself, its label or its width, is there once)
  const pc = getControl(hit.parent.type);
  const def = pc && pc.aggs && pc.aggs[hit.agg];
  const boundAgg = def && def.templateFor && inner === 'template' ? def.templateFor : hit.agg;
  const binding = hit.parent.props && hit.parent.props[boundAgg];
  if (!binding) return null;
  const path = binding.m === 'x' ? bindingPath(binding.v) : null;
  const attr = design.attributes.find((a) => (binding.m === 'b' ? a.name === binding.v : path === `/${a.name.toUpperCase()}`));
  if (attr && attr.type === 'table') return { table: attr, arr: binding.arr };
  // rows of a table field of the row above (a list inside a list)
  const fieldName = binding.m === 'f' ? binding.v : path;
  if (fieldName && !fieldName.startsWith('/')) {
    const outer = rowContext(design, hit.parent.id, find);
    const field = outer && outer.fields.find((f) => f.name === fieldName);
    if (field && field.type === 'table') return { table: field, field: fieldName, arr: binding.arr };
  }
  return null;
}

// The table attribute an aggregation's rows come from, for the node whose
// properties may then use `f` (field) values: the nearest bound aggregation
// above it. `find`: nodeFinder( ) of the tree, where many nodes are asked for
export function rowContext(design, id, find = (x) => findNode(design.root, x)) {
  let inner = null;
  for (let hit = find(id); hit && hit.parent; hit = find(hit.parent.id)) {
    const list = listAround(design, hit, inner, find);
    if (list) return list.table;
    inner = hit.agg;
  }
  return null;
}

// The rows of the model a node is repeated for - the rows of what
// rowContext( ) names: of the table attribute, of a table field in every
// row above it, and for a tree of every level of its children. A field a
// child does not have is undefined there, as it is for UI5
export function contextRows(design, id, find = (x) => findNode(design.root, x)) {
  let inner = null;
  for (let hit = find(id); hit && hit.parent; hit = find(hit.parent.id)) {
    const list = listAround(design, hit, inner, find);
    if (list) {
      const rows = list.field ? contextRows(design, hit.parent.id, find).flatMap((r) => r[list.field] || []) : jsRows(list.table.fields, list.table.rows);
      const below = (some) => some.flatMap((r) => [r, ...below(Array.isArray(r[list.arr]) ? r[list.arr] : [])]);
      return list.arr ? below(rows) : rows;
    }
    inner = hit.agg;
  }
  return [];
}

// the field a tree repeats its children from: the first table field of
// the rows - none for a flat tree
export function childrenField(table) {
  const f = (table.fields || []).find((x) => x.type === 'table');
  return f ? f.name : null;
}

export function bindableAggs(node) {
  const c = getControl(node.type);
  if (!c || !c.aggs) return [];
  return Object.entries(c.aggs).filter(([, a]) => a.bindable).map(([n]) => n);
}

// Bind a list to a table attribute and give it one template row built from
// the table's fields - what a designer would otherwise click together cell
// by cell
// With `replace` false the template that is there stays, only the binding
// is set - for a list someone has built by hand. `viaField`: `attrName`
// is a table field of the row the list sits in (a list inside a bound
// list repeats the rows of that field).
export function bindListToTable(design, nodeId, agg, attrName, replace = true, viaField = false) {
  const hit = findNode(design.root, nodeId);
  let attr;
  if (viaField) {
    const ctx = rowContext(design, nodeId);
    attr = ctx && ctx.fields.find((x) => x.name === attrName);
  } else {
    attr = design.attributes.find((a) => a.name === attrName);
  }
  if (!hit || !attr || attr.type !== 'table') return;
  const node = hit.node;
  // the scalar fields make the template; a table field is what a tree
  // descends into, never the text of a cell. A table of table fields only
  // gets a template with the catalogue's static texts, to bind by hand
  const fields = (attr.fields || []).filter((x) => x.type !== 'table');
  const f = (i) => (fields.length ? { m: 'f', v: (fields[i] || fields[0]).name } : undefined);
  // the columns of a table: one per scalar field, or one of static text
  const cols = fields.length ? fields : [{ name: 'ITEM', type: 'string', fixed: true }];
  node.props[agg] = viaField ? { m: 'f', v: attr.name } : { m: 'b', v: attr.name };
  if (node.type === 'Tree' && childrenField(attr)) node.props[agg].arr = childrenField(attr);
  if (!replace) return;
  if (node.type === 'Tree') {
    const item = createNode('StandardTreeItem');
    if (fields.length) item.props.title = f(0); else item.props.title = { m: 's', v: 'Node' };
    node.aggs.items = [item];
  } else if (node.type === 'Table') {
    node.aggs.columns = cols.map((fld) => {
      const col = createNode('Column');
      col.aggs.header = [createNode('Text', { props: { text: label(fld.name) } })];
      return col;
    });
    const row = createNode('ColumnListItem');
    row.aggs.cells = cols.map((fld) => {
      const cell = createNode(fld.type === 'bool' ? 'CheckBox' : 'Text');
      delete cell.props.text;
      if (fld.type === 'bool') {
        cell.props.selected = { m: 'f', v: fld.name };
        cell.props.editable = { m: 's', v: 'false' };
      } else {
        cell.props.text = fld.fixed ? { m: 's', v: 'Item' } : { m: 'f', v: fld.name };
      }
      return cell;
    });
    node.aggs.items = [row];
  } else if (node.type === 'List') {
    const item = createNode('StandardListItem');
    item.props.title = fields.length ? f(0) : { m: 's', v: 'Item' };
    if (fields[1]) item.props.description = f(1);
    if (fields[2]) item.props.info = f(2);
    node.aggs.items = [item];
  } else if (node.type === 'table:Table') {
    node.aggs.columns = cols.map((fld) => {
      const col = createNode('table:Column', { props: { label: label(fld.name) }, aggs: {} });
      const cell = createNode(fld.type === 'bool' ? 'CheckBox' : 'Text');
      delete cell.props.text;
      if (fld.type === 'bool') {
        cell.props.selected = { m: 'f', v: fld.name };
        cell.props.editable = { m: 's', v: 'false' };
      } else {
        cell.props.text = fld.fixed ? { m: 's', v: 'Item' } : { m: 'f', v: fld.name };
      }
      col.aggs.template = [cell];
      return col;
    });
  } else {
    // a choice of entries, each with a key and a text: the items of a
    // Select, the tokens of a MultiInput
    const item = createNode(getControl(node.type).aggs[agg].allow[0]);
    if (fields.length) {
      item.props.key = f(0);
      item.props.text = fields[1] ? f(1) : f(0);
    }
    node.aggs[agg] = [item];
  }
}

// Is the content of a list's aggregation still what the catalogue starts
// it with - or what binding it to a table generated? Then binding it anew
// may replace it without asking. A table's columns count too: binding
// replaces them with the rows' template (a grid table keeps its template
// in the columns alone). `design`: to recognise what the current binding
// generated
const REPLACED = { Table: ['columns', 'items'], 'table:Table': ['columns'] };

export function hasOwnTemplate(node, agg, design) {
  const aggs = REPLACED[node.type] || [agg];
  if (aggs.every((a) => !(node.aggs[a] || []).length)) return false;
  const shape = (n, a) => JSON.stringify(n.aggs[a] || [], (k, v) => (k === 'id' ? undefined : v));
  const sameAs = (other) => aggs.every((a) => shape(node, a) === shape(other, a));
  // the catalogue's start
  if (sameAs(createNode(node.type))) return false;
  // what binding to the table it is bound to generates
  const b = node.props[agg];
  if (design && b && (b.m === 'b' || b.m === 'f')) {
    const copy = clone(design);
    bindListToTable(copy, node.id, agg, b.v, true, b.m === 'f');
    const regenerated = findNode(copy.root, node.id);
    if (regenerated && sameAs(regenerated.node)) return false;
  }
  if (REPLACED[node.type]) return true;
  // one template whose values are all fields: generated by a binding
  const items = node.aggs[agg] || [];
  const generated = (n) => Object.values(n.props).every((v) => v.m === 'f' || (v.m === 's' && v.v === 'false'))
    && Object.values(n.aggs).flat().every(generated);
  return !(items.length === 1 && generated(items[0]));
}

export function unbindList(design, nodeId, agg) {
  const hit = findNode(design.root, nodeId);
  if (!hit) return;
  delete hit.node.props[agg];
}

function label(fieldName) {
  return fieldName.toLowerCase().split('_').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

// Every event name the design raises, in tree order, each once
export function collectEvents(design) {
  const out = [];
  walk(design.root, (n) => {
    for (const ev of Object.values(n.events || {})) if (ev && !out.includes(ev)) out.push(ev);
  });
  return out;
}

// the path of an attribute in a UI5 expression: /NAME, as abap2UI5 sends
// it - {/NAME}, {= ${/NAME} }, {path:'/NAME'} - and a path below it
// ({= ${/T_ROWS/length} }). In upper case, as the model has it: /name is
// another path, and the class binds nothing for it (src/abap.js)
function pathPattern(name) {
  return new RegExp(`([{'"$:\\s])/${name.replace(/[^\w]/g, '').toUpperCase()}(?!\\w)`, 'g');
}

// Where an attribute is used - bound, or named in an expression - so the
// data panel can refuse to delete a used one silently
export function attributeUsage(design, name) {
  let count = 0;
  const re = pathPattern(name);
  walk(design.root, (n) => {
    for (const v of Object.values(n.props || {})) {
      if (v && v.m === 'b' && v.v === name) count += 1;
      else if (v && v.m === 'x' && typeof v.v === 'string' && v.v.match(re)) count += 1;
    }
  });
  return count;
}

// a renamed attribute: its bindings follow, and so do the expressions
// that name its path
export function renameAttribute(design, from, to) {
  const re = pathPattern(from);
  walk(design.root, (n) => {
    for (const v of Object.values(n.props || {})) {
      if (v && v.m === 'b' && v.v === from) v.v = to;
      else if (v && v.m === 'x' && typeof v.v === 'string') v.v = v.v.replace(re, `$1/${to.toUpperCase()}`);
    }
  });
}

// rename a field - of the table `design.attributes[idx]`, or of a table
// field `fieldPath` down - in its rows, in every binding that names it in
// that context, and in the expressions that do
export function renameField(design, idx, fieldPath, fi, to) {
  const at = design.attributes[idx];
  const list = fieldPath.reduce((fields, name) => fields.find((f) => f.name === name).fields, at.fields);
  const from = list[fi].name;
  list[fi].name = to;
  const renameRows = (rows, depth) => {
    for (const r of rows || []) {
      if (depth === fieldPath.length) { if (from in r) { r[to] = r[from]; delete r[from]; } } else renameRows(r[fieldPath[depth]], depth + 1);
    }
  };
  renameRows(at.rows, 0);
  // the field as a path relative to the row: {NAME}, ${NAME}, path:'NAME'
  // and the entries of parts:[ ] - not the same word in a text
  const path = new RegExp(`(\\{\\s*|\\bpath["']?\\s*:\\s*["'])${from}(?!\\w)`, 'g');
  const part = new RegExp(`(["'])${from}(?!\\w)`, 'g');
  walk(design.root, (n) => {
    const ctx = rowContext(design, n.id);
    const inRow = !!ctx && ctx.fields === list;
    for (const v of Object.values(n.props || {})) {
      if (!v) continue;
      if (inRow && v.m === 'f' && v.v === from) v.v = to;
      if (inRow && v.m === 'x' && typeof v.v === 'string') {
        v.v = v.v.replace(path, (m, before) => before + to)
          .replace(/\bparts["']?\s*:\s*\[[^\]]*\]/g, (parts) => parts.replace(part, (m, quote) => quote + to));
      }
      if (v.m === 'b' && v.v === at.name && v.arr === from && !fieldPath.length) v.arr = to;
    }
    return true;
  });
}

// ------------------------------------------------------------- validation

// the names the generated class uses itself - its methods included: an
// attribute on_event would clash with the method of that name
const ABAP_RESERVED = new Set(['client', 'view', 'me', 'result', 'super', 'data', 'type', 'table', 'value', 'line', 'index',
  'view_display', 'on_event', 'model_init', 'main', 'z2ui5_if_app',
  // the constants the class seeds and compares a flag with
  'abap_true', 'abap_false']);

export function checkClassName(name) {
  if (!name) return 'Class name is empty';
  if (!/^(Z|Y|\/[A-Z0-9_]{1,10}\/)[A-Z0-9_]+$/.test(name)) return 'Class name must start with Z, Y or a namespace /XYZ/ and use A-Z, 0-9 and _';
  if (name.length > 30) return 'Class name is longer than 30 characters';
  return null;
}

export function checkAttributeName(name) {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) return 'Use a-z, 0-9 and _, starting with a letter';
  if (name.length > 30) return 'Longer than 30 characters';
  if (ABAP_RESERVED.has(name)) return `"${name}" is taken by the generated class`;
  return null;
}

export function checkFieldName(name) {
  if (!/^[A-Z][A-Z0-9_]*$/.test(name)) return 'Use A-Z, 0-9 and _, starting with a letter';
  if (name.length > 30) return 'Longer than 30 characters';
  return null;
}

export function checkEventName(name) {
  if (!/^[A-Z][A-Z0-9_]*$/.test(name)) return 'Use A-Z, 0-9 and _, starting with a letter';
  if (name.length > 60) return 'Longer than 60 characters';
  return null;
}

// Problems that would make the generated class fail to compile or the
// view fail to render - shown in the UI, asserted empty in the tests
export function validate(design) {
  const issues = [];
  const cn = checkClassName(design.className);
  if (cn) issues.push({ level: 'error', text: cn });
  const names = new Set();
  // what an opened class declares itself stands there as its author wrote
  // it, and compiled: no name, row type or use of it is the editor's to judge
  const declared = new Set(((design.abap && design.abap.declared) || []).map((name) => name.toLowerCase()));
  const own = (a) => !declared.has(a.name.toLowerCase());
  for (const a of design.attributes) {
    const e = own(a) && checkAttributeName(a.name);
    if (e) issues.push({ level: 'error', text: `Attribute ${a.name}: ${e}` });
    if (names.has(a.name)) issues.push({ level: 'error', text: `Attribute ${a.name} is defined twice` });
    names.add(a.name);
    if (a.type === 'table') {
      const checkFields = (fields, where) => {
        if (!fields.length) issues.push({ level: 'error', text: `Table ${where} has no fields` });
        const fn = new Set();
        for (const f of fields) {
          const fe = checkFieldName(f.name);
          if (fe) issues.push({ level: 'error', text: `Field ${where}-${f.name}: ${fe}` });
          if (fn.has(f.name)) issues.push({ level: 'error', text: `Field ${where}-${f.name} is defined twice` });
          fn.add(f.name);
          if (f.type === 'table') checkFields(f.fields || [], `${where}-${f.name}`);
        }
      };
      checkFields(a.fields, a.name);
      for (const t of own(a) ? tableTypes(a) : []) {
        if (t.name.length > 30) issues.push({ level: 'error', text: `Table ${a.name}: its row type ${t.name} is longer than 30 characters` });
      }
    }
  }
  // the row types and the attributes are components of one class, and a
  // class has one namespace for them: two table fields whose paths spell
  // the same type (A-B_C and A_B-C), two tables, a type and an attribute
  const rowType = (a, path) => (path.length ? `${a.name}-${path.join('-')}` : a.name);
  const seenTypes = new Map();
  for (const a of design.attributes.filter((x) => x.type === 'table' && own(x))) {
    for (const t of tableTypes(a)) {
      const first = seenTypes.get(t.name);
      if (!first) { seenTypes.set(t.name, { attr: a, path: t.path }); continue; }
      issues.push({
        level: 'error',
        text: first.attr === a
          ? `Table ${a.name}: ${rowType(a, first.path)} and ${rowType(a, t.path)} share the row type ${t.name} - rename one of the fields`
          : `Tables ${first.attr.name} and ${a.name} share the row type ${t.name} - rename one`,
      });
    }
  }
  for (const a of design.attributes) {
    const clash = seenTypes.get(a.name);
    if (clash) issues.push({ level: 'error', text: `Attribute ${a.name} has the name of the row type of ${rowType(clash.attr, clash.path)} - rename one` });
  }
  const attrByName = new Map(design.attributes.map((a) => [a.name, a]));
  const find = nodeFinder(design.root);
  // what the view binds and the expressions it holds, collected once: the
  // attributes ask for it one by one
  const bound = new Set();
  const expressions = [];
  walk(design.root, (n) => {
    for (const v of Object.values(n.props || {})) {
      if (v && v.m === 'b') bound.add(v.v);
      else if (v && v.m === 'x' && typeof v.v === 'string') expressions.push(v.v);
    }
    return true;
  });
  const isUsed = (name) => {
    if (bound.has(name)) return true;
    const re = pathPattern(name);
    return expressions.some((x) => x.match(re));
  };
  for (const a of design.attributes) {
    if (own(a) && !isUsed(a.name)) issues.push({ level: 'warning', text: `Attribute ${a.name} is public, but nothing binds it - bind it or remove it`, fix: { kind: 'removeAttribute', name: a.name, label: 'Remove' } });
    const rowValues = (fields, rows, where) => (rows || []).flatMap((r) => fields.flatMap((f) => (f.type === 'table'
      ? rowValues(f.fields || [], r[f.name], `${where}-${f.name}`)
      : [[f.type, r[f.name], `${where}-${f.name}`]])));
    const values = a.type === 'table' ? rowValues(a.fields, a.rows, a.name) : [[a.type, a.value, a.name]];
    for (const [type, v, where] of values) {
      const w = checkValue(type, v);
      if (w) issues.push({ level: 'warning', text: `${where}: ${w}` });
    }
  }
  const sent = new Set([...names, ...((design.abap && design.abap.declared) || [])].map((name) => name.toUpperCase()));
  walk(design.root, (n, parent, agg) => {
    const nodeDef = getControl(n.type);
    // a prefix the View cannot declare: the view does not load
    for (const ns of new Set(nodePrefixes(n))) {
      if (!(ns in NAMESPACES) && !(design.namespaces && ns in design.namespaces)) {
        issues.push({ level: 'error', text: `${n.type}: the prefix ${ns} names no namespace - the view cannot declare it`, node: n.id });
      }
    }
    for (const [p, v] of Object.entries(n.props || {})) {
      if (!v) continue;
      if (v.m === 's') {
        const pd = nodeDef && nodeDef.props && nodeDef.props[p];
        const w = checkStatic(pd, v.v);
        // what UI5 cannot parse fails the view; a flag it takes for false,
        // and of a number it reads the start (3.0, 3px)
        if (w) issues.push({ level: pd.type === 'boolean' || (['int', 'float'].includes(pd.type) && !Number.isNaN(parseFloat(v.v))) ? 'warning' : 'error', text: `${n.type}.${p}: ${w}`, node: n.id, prop: p, fix: { kind: 'resetProp', node: n.id, prop: p, label: 'Reset to default' } });
      }
      if (v.m === 'x') {
        // {/NAME}, {= ${/NAME} }, {path:'/NAME'}: the class sends the data of
        // its attributes, in upper case, and nothing else. An opened class
        // may declare one the Data tab has not, and a path like /ProductSet
        // is an OData model's, which a class can set for its view
        const paths = [...String(v.v ?? '').matchAll(/(?:\{\s*|\bpath\s*:\s*['"])\/([A-Za-z0-9_]+)/g)].map((m) => m[1]);
        for (const name of new Set(paths)) {
          if (!sent.has(name) && (name === name.toUpperCase() || sent.has(name.toUpperCase()))) issues.push({ level: 'warning', text: `${n.type}.${p} names /${name}, which is not an attribute - it stays empty`, node: n.id, prop: p });
        }
        // and {NAME} in the rows of a table: a field of theirs - a list
        // bound by hand names fields of its own rows too, in a sorter
        const ctx = bindableAggs(n).includes(p) ? null : rowContext(design, n.id, find);
        const fields = ctx ? [...String(v.v ?? '').matchAll(/(?:\{\s*|\bpath\s*:\s*['"])([A-Z][A-Z0-9_]*)(?=\s*[}/'"])/g)].map((m) => m[1]) : [];
        for (const name of new Set(fields)) {
          if (!ctx.fields.some((f) => f.name === name)) issues.push({ level: 'warning', text: `${n.type}.${p} names ${name}, and ${ctx.name} has no such field - it stays empty`, node: n.id, prop: p });
        }
      }
      if (v.m === 'b' && !names.has(v.v)) {
        const isAgg = bindableAggs(n).includes(p);
        const pd = nodeDef && nodeDef.props && nodeDef.props[p];
        issues.push({
          level: 'error', text: `${n.type}.${p} is bound to ${v.v}, which is not an attribute`, node: n.id, prop: p,
          fix: v.v && !checkAttributeName(v.v) ? { kind: 'createAttribute', name: v.v, type: isAgg ? 'table' : attrTypeFor(pd), ...startValue(pd), label: `Create ${v.v}` } : undefined,
        });
      }
      else if (v.m === 'b') {
        const attr = attrByName.get(v.v);
        const isAgg = bindableAggs(n).includes(p);
        if (isAgg && attr.type !== 'table') issues.push({ level: 'error', text: `${n.type}.${p} repeats the rows of ${v.v}, which is not a table`, node: n.id });
        if (!isAgg && attr.type === 'table') issues.push({ level: 'error', text: `${n.type}.${p} is bound to the table ${v.v} - a property takes a single value`, node: n.id });
        const def = nodeDef && nodeDef.props && nodeDef.props[p];
        if (def && !isAgg && attr.type !== 'table') {
          const value = jsValue(attr.type, attr.value);
          const e = checkBound(n.type, p, def, attr.type, [value]);
          const said = { type: `${v.v} is ${attr.type}`, empty: `is bound to ${v.v}, which is empty`, value: `is bound to ${v.v}` };
          if (e) issues.push({ level: e.level, text: boundText(n.type, p, def, e, said), node: n.id, prop: p });
        }
      }
      if (v.m === 'f') {
        const ctx = rowContext(design, n.id, find);
        const field = ctx && ctx.fields.find((f) => f.name === v.v);
        const isAgg = bindableAggs(n).includes(p);
        if (!ctx) issues.push({ level: 'error', text: `${n.type}.${p} uses field ${v.v} outside a bound list`, node: n.id });
        else if (!field) issues.push({ level: 'error', text: `${n.type}.${p}: ${ctx.name} has no field ${v.v}`, node: n.id });
        else if (isAgg && field.type !== 'table') issues.push({ level: 'error', text: `${n.type}.${p} repeats the rows of field ${v.v}, which is not a table`, node: n.id });
        else if (!isAgg && field.type === 'table') issues.push({ level: 'error', text: `${n.type}.${p} is bound to the table field ${v.v} - a property takes a single value`, node: n.id });
        else {
          const pd = nodeDef && nodeDef.props && nodeDef.props[p];
          const found = pd && !isAgg ? checkBound(n.type, p, pd, field.type, contextRows(design, n.id, find).map((r) => r[v.v])) : null;
          // a flag in a text shows as true or false: what binding a list
          // to a table with one makes, and no problem of the view
          const e = found && !(field.type === 'bool' && found.level === 'warning') ? found : null;
          const rows = e && `${e.count} row${e.count === 1 ? '' : 's'} of ${ctx.name}`;
          const s = e && e.count === 1 ? 's' : '';
          const said = { type: `field ${v.v} is ${field.type}`, empty: `${rows} leave${s} ${v.v} empty`, value: `${rows} set${s} ${v.v}` };
          if (e) issues.push({ level: e.level, text: boundText(n.type, p, pd, e, said), node: n.id, prop: p });
        }
      }
    }
    for (const [e, name] of Object.entries(n.events || {})) {
      const err = name && checkEventName(name);
      if (err) issues.push({ level: 'error', text: `${n.type}.${e}: ${err}`, node: n.id });
    }
    for (const a of bindableAggs(n)) {
      const b = n.props[a];
      const def = getControl(n.type).aggs[a];
      if (b && b.v && (b.m !== 's') && !def.noTemplate && (n.aggs[a] || []).length !== 1) {
        const many = (n.aggs[a] || []).length > 1;
        // a template built from the fields replaces columns built by hand,
        // and needs a table to build from: offered only where neither stands
        // in its way
        const ctx = b.m === 'f' ? rowContext(design, n.id, find) : null;
        const source = b.m === 'b' ? attrByName.get(b.v) : ctx && ctx.fields.find((f) => f.name === b.v);
        const fromTable = source && source.type === 'table';
        const ownColumns = n.type === 'Table' && (n.aggs.columns || []).length > 0;
        const fix = many ? { kind: 'template', node: n.id, agg: a, label: 'Keep the first as template' }
          : fromTable && !ownColumns ? { kind: 'template', node: n.id, agg: a, label: 'Build a template' } : undefined;
        // none fails the view; of several UI5 takes one
        issues.push({ level: many ? 'warning' : 'error', text: `${n.type}: a bound ${a} aggregation needs exactly one template item`, node: n.id, fix });
      }
      if (n.type === 'Tree' && !(b && (b.m === 'b' || b.m === 'f' || b.m === 'x'))) {
        issues.push({ level: 'error', text: 'Tree: its items have to be bound to a table - UI5 fails on static tree items', node: n.id, fix: { kind: 'nodesTable', node: n.id, agg: a, label: 'Create nodes table' } });
      }
      if (b && b.arr) {
        const ctx = b.m === 'b' ? attrByName.get(b.v) : null;
        if (ctx && !(ctx.fields || []).some((f) => f.name === b.arr && f.type === 'table')) issues.push({ level: 'error', text: `${n.type}.${a}: ${b.v} has no table field ${b.arr} to take the children from`, node: n.id });
      }
    }
    const c = getControl(n.type);
    if (c && c.input && !rowContext(design, n.id, find)) {
      const v = n.props[c.input];
      const wired = (v && (v.m === 'b' || v.m === 'x')) || Object.values(n.events || {}).some(Boolean);
      const def = c.props && c.props[c.input];
      if (!wired && def && def.texts) issues.push({ level: 'info', text: `${n.type}: what the user selects goes nowhere - ${c.input} takes a list of texts, which no attribute of the Data tab is`, node: n.id, prop: c.input });
      else if (!wired) issues.push({ level: 'info', text: `${n.type}: what the user enters goes nowhere - bind ${c.input} to an attribute (or name an event)`, node: n.id, prop: c.input, fix: { kind: 'bindNew', node: n.id, prop: c.input, label: 'Bind to a new attribute' } });
    }
    if (parent && !CONTROLS[n.type] && n.type !== 'mvc:View') {
      issues.push({ level: 'info', text: `${n.type} is not in the palette - not checked against UI5 1.71`, node: n.id });
    }
    return true;
  });
  return issues;
}

const oneOf = (def) => (def.values && def.values.length ? `; it takes ${def.values.join(', ')}` : '');

// the range of ABAP's type i
const INT_MIN = -2147483648n;
const INT_MAX = 2147483647n;

// A sample value the class cannot carry as it is: more than two decimals
// (the type is p LENGTH 16 DECIMALS 2), a number too large for its type, a
// time without seconds, a date or time in another shape than the data
// panel writes
export function checkValue(type, v) {
  if (v === '' || v == null) return null;
  const t = String(v).trim();
  if (type === 'decimal') {
    const n = Number(t);
    if (!Number.isFinite(n)) return `"${t}" is not a number`;
    // p LENGTH 16 DECIMALS 2 holds 29 digits before the point
    if (Math.abs(n) >= 1e29) return `"${t}" is too large for p LENGTH 16 DECIMALS 2 (29 digits before the point) - the class dumps`;
    if (/^-?\d*\.\d{3,}$/.test(t) || (/e/i.test(t) && n !== Math.round(n * 100) / 100)) return `"${t}" has more than 2 decimals - the class rounds it`;
    if (typeof cents(t) === 'string') return `"${t}" has more than 15 digits - abap2UI5 sends it as a text, not as a number`;
  }
  if (type === 'int' && !/^-?\d+$/.test(t)) return `"${t}" is not a whole number`;
  if (type === 'int' && (BigInt(t) < INT_MIN || BigInt(t) > INT_MAX)) return `"${t}" is outside the range of type i (${INT_MIN} to ${INT_MAX}) - the class dumps`;
  if (type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(t)) return `"${t}" is not a date (yyyy-mm-dd)`;
  if (type === 'time' && !/^\d{2}:\d{2}:\d{2}$/.test(t)) return `"${t}" is not a time (hh:mm:ss)`;
  if (type === 'time' && t === '00:00:00') return 'midnight is ABAP\'s initial time - the app gets no time, as if it were empty';
  return null;
}

// sap.ui.core.CSSSize as UI5 1.71 checks it (sap/ui/core/library.js)
const CSS_UNIT = '([rR][eE][mM]|[eE][mM]|[eE][xX]|[pP][xX]|[cC][mM]|[mM][mM]|[iI][nN]|[pP][tT]|[pP][cC]|[vV][wW]|[vV][hH]|[vV][mM][iI][nN]|[vV][mM][aA][xX]|%)';
const CSS_NUM = '([0-9]+|[0-9]*\\.[0-9]+)';
const CSS_SIZE = new RegExp(`^(auto|inherit|[-+]?(0*|${CSS_NUM}${CSS_UNIT})|calc\\(\\s*(\\(\\s*)*[-+]?(${CSS_NUM}${CSS_UNIT}?)(\\s*(\\)\\s*)*(\\s[-+]\\s|[*\\/])\\s*(\\(\\s*)*([-+]?(${CSS_NUM}${CSS_UNIT}?)))*\\s*(\\)\\s*)*\\))$`);

// A static value UI5 does not take for the type of its property - it logs
// it, and the control falls back to its default: null when it fits
export function checkStatic(def, v) {
  if (!def || v === '' || v == null) return null;
  const t = String(v);
  if (def.type === 'int' && !/^[-+]?\d+$/.test(t)) return `"${t}" is not a whole number`;
  if (def.type === 'float' && !/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t)) return `"${t}" is not a number`;
  if (def.type === 'boolean' && t !== 'true' && t !== 'false') return `"${t}" is not true or false`;
  if (def.type === 'cssSize' && !CSS_SIZE.test(t)) return `"${t}" is not a CSS size - e.g. 10rem, 50%, 200px or auto`;
  if (def.pattern && !def.pattern.test(t)) return `"${t}" is not of the form UI5 takes - e.g. ${def.sample}`;
  if (def.type === 'enum' && def.values && !def.values.includes(t) && !(def.also && def.also.test(t))) return `"${t}" is not one of ${def.values.join(', ')}`;
  return null;
}

// UI5 checks what a binding brings strictly, and a value the property does
// not take fails the view - a text for a flag, a number for a size. These
// take a text for a number all the same, in setters of their own
const READS_TEXT = ['ProgressIndicator.percentValue', 'StepInput.value', 'StepInput.min', 'StepInput.max', 'RangeSlider.value'];

// Does property `p` of a `type` take the `values` the model has for it,
// those of an attribute or a field of `attrType`? Null when it does, else
// { level, kind: type|long|empty|value, count, text }: the type does not fit
// (`long`: a decimal too long to be sent as a number, `texts`: a list is
// wanted), or
// `count` of the values are empty or wrong (`text`: the first of them)
function checkBound(type, p, def, attrType, values) {
  const text = ['string', 'date', 'time'].includes(attrType);
  const number = attrType === 'int' || attrType === 'decimal';
  if (def.type === 'boolean' && attrType !== 'bool') return { level: 'error', kind: 'type' };
  if (def.type === 'int' && !number) return { level: 'error', kind: 'type' };
  if (def.type === 'float' && !number) return { level: READS_TEXT.includes(`${type}.${p}`) ? 'warning' : 'error', kind: 'type' };
  if (def.list || (!text && (def.pattern || def.loose || ['enum', 'cssSize', 'uri', 'icon'].includes(def.type)))) return { level: 'error', kind: 'type' };
  const set = values.filter((v) => v !== undefined);
  // a decimal of more than 15 digits comes as a text
  if (['int', 'float'].includes(def.type) && set.some((v) => typeof v === 'string')) return { level: 'error', kind: 'long' };
  if (def.type === 'int' && attrType === 'decimal') return { level: set.every(Number.isInteger) ? 'warning' : 'error', kind: 'type' };
  const empty = def.type === 'enum' || (def.pattern && !def.pattern.test('')) ? set.filter((v) => v === '').length : 0;
  if (empty) return { level: 'error', kind: 'empty', count: empty };
  const wrong = text ? set.map((v) => checkStatic(def, v)).filter(Boolean) : [];
  if (wrong.length) return { level: 'error', kind: 'value', count: wrong.length, text: wrong[0] };
  if (def.texts) return { level: 'warning', kind: 'texts' };
  return attributeFits(def, attrType) ? null : { level: 'warning', kind: 'type' };
}

// what checkBound( ) found, in words: `said` names the attribute or the rows
function boundText(type, p, def, e, said) {
  if (e.kind === 'type') return `${type}.${p} is ${def.type}, ${said.type}${e.level === 'error' ? ' - UI5 fails the view on it' : ''}`;
  if (e.kind === 'long') return `${type}.${p} is ${def.type}, ${said.type}, and a decimal of more than 15 digits is sent as a text - UI5 fails the view on it`;
  if (e.kind === 'texts') return `${type}.${p} takes a list, ${said.type}: UI5 makes one entry of it, and what the user selects does not come back`;
  const sep = said[e.kind].startsWith('is ') ? ' ' : ': ';
  if (e.kind === 'empty') return `${type}.${p}${sep}${said.empty} - UI5 fails the view on an empty ${p}${oneOf(def)}`;
  return `${type}.${p}${sep}${said.value}: ${e.text} - UI5 fails the view on it`;
}

// Does an attribute of `attrType` fit a property of `def`? A boolean takes
// a flag, a number a number, text takes anything that prints
// the value a new attribute for a property starts with, where an empty one
// fails the view: the first of an enumeration
function startValue(def) {
  return def && def.type === 'enum' && def.values && def.values.length ? { value: def.values[0] } : {};
}

// the attribute type a property binds best: a flag, a number, a text
export function attrTypeFor(def) {
  if (def && def.type === 'boolean') return 'bool';
  if (def && def.type === 'int') return 'int';
  if (def && def.type === 'float') return 'decimal';
  return 'string';
}

export function attributeFits(def, attrType) {
  if (attrType === 'table') return false;
  if (def.type === 'boolean') return attrType === 'bool';
  if (def.type === 'int') return attrType === 'int';
  if (def.type === 'float') return attrType === 'int' || attrType === 'decimal';
  return attrType !== 'bool';
}

// the row type of a table attribute (t_rows -> ty_s_rows), and of a table
// field inside it (field NODES of t_rows -> ty_s_rows_nodes)
export function typeName(attr, path = []) {
  const base = attr.name.startsWith('t_') ? attr.name.slice(2) : attr.name;
  return [`ty_s_${base}`, ...path.map((f) => f.toLowerCase())].join('_');
}

// Every table type a table attribute needs, innermost first: [{ name,
// fields, path }] - a field of type table has fields of its own
export function tableTypes(attr) {
  const out = [];
  const walkFields = (fields, path) => {
    for (const f of fields) if (f.type === 'table') walkFields(f.fields || [], [...path, f.name]);
    out.push({ name: typeName(attr, path), fields, path });
  };
  walkFields(attr.fields || [], []);
  return out;
}

// The model the preview binds: what abap2UI5 would send, keys upper case
export function previewModel(design) {
  const out = {};
  for (const a of design.attributes) {
    const key = a.name.toUpperCase();
    if (a.type === 'table') {
      out[key] = jsRows(a.fields, a.rows);
    } else {
      out[key] = jsValue(a.type, a.value);
    }
  }
  return out;
}

function jsRows(fields, rows) {
  return (rows || []).map((r) => {
    const row = {};
    for (const f of fields) row[f.name] = f.type === 'table' ? jsRows(f.fields || [], r[f.name]) : jsValue(f.type, r[f.name]);
    return row;
  });
}

// What abap2UI5 sends of the p LENGTH 16 DECIMALS 2 that holds the text `t`.
// Digits as typed reach the class as they are, and ABAP rounds them half
// away from zero - on the digits, where a JS number has no exact 1.005.
// Anything else (.5, 1e3) the generator writes with toFixed( ), so that is
// what counts. A number of more than 15 significant digits, which a JS
// number does not keep, goes to the browser as a text
function cents(t) {
  const n = Number(t) || 0;
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(t) || /^(-?)(\d+)\.(\d+)$/.exec(n.toFixed(2));
  if (!m) return n;
  const dec = (m[3] || '').padEnd(3, '0');
  const hundredths = BigInt(m[2] + dec.slice(0, 2)) + (dec[2] >= '5' ? 1n : 0n);
  const digits = String(hundredths);
  if (digits.replace(/0+$/, '').length > 15) return `${m[1]}${digits.slice(0, -2)}.${digits.slice(-2)}`;
  return (m[1] ? -1 : 1) * (Number(hundredths) / 100) + 0;
}

// what abap2UI5 sends for the value model_init seeds: the class rounds a
// decimal to 2 places and pads a time to seconds, so does the canvas
function jsValue(type, v) {
  if (type === 'bool') return v === true || v === 'true' || v === 'X';
  // + 0: a -0 is a 0, as abap2UI5 sends it
  if (type === 'int') return v === '' || v == null ? 0 : (parseInt(v, 10) || 0) + 0;
  if (type === 'decimal') return v === '' || v == null ? 0 : cents(String(v).trim());
  // a date or a time the class cannot write (01.02.2024, 8:30) is not in
  // it, and the initial one - midnight - abap2UI5 sends as none
  if (type === 'date') {
    const d = /^(\d{4})(\d\d)(\d\d)$/.exec(String(v ?? '').replace(/-/g, ''));
    return d && d[0] !== '00000000' ? d.slice(1).join('-') : '';
  }
  if (type === 'time') {
    const t = /^(\d\d)(\d\d)(\d\d)?$/.exec(String(v ?? '').replace(/:/g, ''));
    const hms = t ? [t[1], t[2], t[3] || '00'].join(':') : '';
    return hms === '00:00:00' ? '' : hms;
  }
  // the characters XML forbids (XML_FORBIDDEN of src/xml.js): the class
  // does not write them
  return v == null ? '' : String(v).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF\p{Cs}]/gu, '');
}
