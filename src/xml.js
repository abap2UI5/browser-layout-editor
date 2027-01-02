// Design -> UI5 XML view, and UI5 XML view -> design.
//
// The XML is what the generated ABAP class builds at runtime, with one
// difference the class cannot avoid: abap2UI5 decides the binding paths
// (client->_bind( ) returns them), so the view here binds `{/NAME}` against
// a model of upper-case keys, the shape abap2UI5 sends. The preview flavour
// adds an id per control (to find a clicked control in the design) and
// routes every event to one handler that shows the event name.

import { NAMESPACES, CONTROLS, getControl, splitType, dropAggOf } from './catalog.js';
import { aggNames, newId, isDirectAgg, prefixFor } from './model.js';

// as z2ui5_cl_ui5_util_context=>c_escape_xml( ) escapes: a line break or
// a tab as a character reference - written as it is, XML attribute-value
// normalization turns it into a space, and the canvas would show one line
// where the app shows two; the characters XML 1.0 forbids dropped (the
// control characters, U+FFFE, U+FFFF and half a surrogate pair)
export function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/\n/g, '&#xA;').replace(/\r/g, '&#xD;').replace(/\t/g, '&#x9;')
    .replace(XML_FORBIDDEN, '');
}
export const XML_FORBIDDEN = /[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF\p{Cs}]/gu;

// literal text must not be read as a binding: UI5 parses `{` in every
// attribute, the view's escape for a literal brace is a backslash
export function escapeBindingLiteral(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/\{/g, '\\{').replace(/\}/g, '\\}');
}

// A value the view writes: a static text that is not empty, a binding that
// names something. An empty binding would bind the whole model ({/}) or
// fail to parse ({}) - the class leaves it out, so does the view
export function isSetValue(value) {
  if (!value) return false;
  if (value.m === 's') return value.v !== '' && value.v != null;
  return !!value.v;
}

export function valueToXml(value, opts) {
  if (!value) return null;
  switch (value.m) {
    case 's': return escapeBindingLiteral(value.v ?? '');
    case 'b':
      if (value.arr) return `{path:'/${String(value.v).toUpperCase()}',parameters:{arrayNames:['${value.arr}']}}`;
      return `{/${String(value.v).toUpperCase()}}`;
    case 'f': return `{${value.v}}`;
    case 'x': return String(value.v ?? '');
    default: return opts && opts.strict ? (() => { throw new Error(`unknown value mode ${value.m}`); })() : null;
  }
}

// every prefix the design uses - of a control or of a prefixed attribute
// (custom data, app:foo) - so the View declares exactly those, in the
// order the view writes them, so the same view always declares them in the
// same order, however it was built. A prefix the design has no URI for
// cannot be declared: validate( ) reports it
export function usedNamespaces(design) {
  const used = new Set(['', 'mvc']);
  const visit = (n) => {
    used.add(splitType(n.type).ns);
    for (const p of Object.keys(n.props || {})) if (p.includes(':')) used.add(splitType(p).ns);
    for (const a of aggNames(n)) for (const ch of n.aggs[a] || []) visit(ch);
  };
  visit(design.root);
  return [...used].filter((ns) => ns in NAMESPACES || (design.namespaces && ns in design.namespaces));
}

export function namespaceUri(design, ns) {
  return NAMESPACES[ns] || (design.namespaces && design.namespaces[ns]);
}

export function toXml(design, options = {}) {
  const preview = !!options.preview;
  const lines = [];
  const nsAttrs = usedNamespaces(design).map((ns) => (ns ? `xmlns:${ns}="${escapeXml(namespaceUri(design, ns))}"` : `xmlns="${NAMESPACES['']}"`));
  const viewAttrs = [...nsAttrs, 'displayBlock="true"', 'height="100%"'];
  lines.push(`<mvc:View ${viewAttrs.join(' ')}>`);
  for (const child of design.root.aggs.content || []) emit(child, 1);
  lines.push('</mvc:View>');
  return lines.join('\n');

  function emit(node, depth) {
    const pad = '  '.repeat(depth);
    const { ns } = splitType(node.type);
    const attrs = [];
    if (preview) attrs.push(`id="${node.id}"`);
    for (const [name, value] of Object.entries(node.props || {})) {
      if (!isSetValue(value)) continue;
      const v = valueToXml(value);
      if (v === null) continue;
      attrs.push(`${name}="${escapeXml(v)}"`);
    }
    for (const [ev, name] of Object.entries(node.events || {})) {
      if (!name) continue;
      attrs.push(`${ev}="${escapeXml(`.onEvent('${String(name).replace(/[\\']/g, '\\$&')}')`)}"`);
    }
    const open = `${pad}<${node.type}${attrs.length ? ' ' + attrs.join(' ') : ''}`;
    const aggs = aggNames(node).filter((a) => (node.aggs[a] || []).length);
    if (!aggs.length) { lines.push(`${open}/>`); return; }
    lines.push(`${open}>`);
    for (const a of aggs) {
      if (isDirectAgg(node, a)) {
        for (const ch of node.aggs[a]) emit(ch, depth + 1);
      } else {
        const tag = ns ? `${ns}:${a}` : a;
        lines.push(`${pad}  <${tag}>`);
        for (const ch of node.aggs[a]) emit(ch, depth + 2);
        lines.push(`${pad}  </${tag}>`);
      }
    }
    lines.push(`${pad}</${node.type}>`);
  }
}

// ------------------------------------------------------------- import

// A small XML reader: elements, attributes, self-closing tags, comments,
// processing instructions, CDATA and text (kept trimmed on the element, for
// a <Text>Hello</Text>; a CDATA section is text as it stands, unescaped).
// Enough for a view, and the same in the browser and in node, which
// DOMParser is not.
export function parseXml(src) {
  let i = 0;
  const root = { name: '#root', attrs: {}, children: [] };
  const stack = [root];
  const decode = (s) => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (m, e) => {
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'amp') return '&';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    if (!(cp <= 0x10FFFF)) throw new Error(`XML: ${m} is no character`);
    return String.fromCodePoint(cp);
  });
  const addText = (t) => { const top = stack[stack.length - 1]; top.text = top.text ? `${top.text} ${t}` : t; };
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) break;
    const text = src.slice(i, lt).trim();
    if (text) addText(decode(text));
    if (src.startsWith('<!--', lt)) { i = end(src.indexOf('-->', lt), 3); continue; }
    if (src.startsWith('<![CDATA[', lt)) {
      i = end(src.indexOf(']]>', lt), 3);
      const data = src.slice(lt + 9, i - 3).trim();
      if (data) addText(data);
      continue;
    }
    if (src.startsWith('<?', lt) || src.startsWith('<!', lt)) { i = end(src.indexOf('>', lt), 1); continue; }
    if (src[lt + 1] === '/') {
      const gt = src.indexOf('>', lt);
      if (gt < 0) throw new Error(`XML: unterminated closing tag in line ${line(lt)}`);
      const name = src.slice(lt + 2, gt).trim();
      const top = stack.pop();
      if (top === root) throw new Error(`XML: </${name}> in line ${line(lt)} closes nothing`);
      if (top.name !== name) throw new Error(`XML: </${name}> in line ${line(lt)} does not close <${top.name}> of line ${line(top.at)}`);
      i = gt + 1;
      continue;
    }
    const m = /^<([A-Za-z_][\w.:-]*)/.exec(src.slice(lt, lt + 200));
    if (!m) throw new Error(`XML: unexpected "<" in line ${line(lt)}`);
    const el = { name: m[1], attrs: {}, children: [] };
    let j = lt + m[0].length;
    const attrRe = /\s*([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')|\s*(\/?)>/y;
    for (;;) {
      attrRe.lastIndex = j;
      const a = attrRe.exec(src);
      if (!a) throw new Error(`XML: malformed tag <${el.name}> in line ${line(lt)}`);
      j = attrRe.lastIndex;
      // a line break or a tab written into the value is a space (XML's
      // attribute-value normalization); as a character reference it stays
      if (a[1]) { el.attrs[a[1]] = decode((a[3] !== undefined ? a[3] : a[4]).replace(/\r\n|[\n\r\t]/g, ' ')); continue; }
      stack[stack.length - 1].children.push(el);
      if (a[5] !== '/') { el.at = lt; stack.push(el); }
      break;
    }
    i = j;
  }
  if (stack.length !== 1) throw new Error(`XML: <${stack[stack.length - 1].name}> of line ${line(stack[stack.length - 1].at)} is not closed`);
  if (root.children.length > 1) throw new Error(`XML: more than one root element (<${root.children[0].name}>, <${root.children[1].name}>)`);
  return root.children[0];

  // the line of a position, for who has to find it in the text
  function line(pos) {
    return src.slice(0, pos).split('\n').length;
  }

  function end(pos, len) {
    if (pos < 0) throw new Error('XML: unterminated markup');
    return pos + len;
  }
}

// UI5 XML view -> design. Controls the catalogue knows become ordinary
// nodes; anything else is kept as it is (its namespace is remembered), so
// an import never drops part of a view. A binding of the shape abap2UI5
// writes - {/NAME} on an attribute of the design, {FIELD} inside a bound
// list - becomes that binding; any other binding stays a raw expression.
// Event handlers, ids and core:require are dropped - they name controller
// methods abap2UI5 does not have - except the handler this module writes,
// `.onEvent('NAME')`: that is the event NAME, in an XML the editor exported
// and in a view read out of a class. Any other prefixed attribute (custom
// data: app:foo) is kept as a property of that name, its namespace
// declared with the View. What was dropped or could not be resolved is
// listed in the report (`importReport( )`), so the designer can say so and
// offer to create the attributes. `options.events` says the view was read
// out of a class: its events are all written that way, and nothing else is
// taken for a handler; `options.onNode(el, node)` sees every element with the node it became,
// `options.skipAttrs` names attributes the caller reads there itself.
export function fromXml(src, base, options = {}) {
  const doc = parseXml(src);
  if (!doc) throw new Error('XML: empty document');
  const report = { handlers: [], ids: 0, unresolved: [], expressions: 0, unknown: [], attributes: [] };
  const skipAttrs = new Set(options.skipAttrs || []);
  const attrs = new Map((base.attributes || []).map((a) => [a.name.toUpperCase(), a]));

  const design = base;
  design.root = { id: 'root', type: 'mvc:View', props: {}, events: {}, aggs: { content: [] } };
  design.namespaces = {};

  const scope0 = nsScope({}, doc);
  const [, viewName] = qname(doc.name, scope0);
  // a namespace the View declares stays known, used or not: an attribute
  // an imported class keeps as raw ABAP may be in it
  for (const [p, uri] of Object.entries(scope0)) if (p && p !== 'xml') canonOf(p, uri);
  if (viewName !== 'View') throw new Error(`XML: the root element is ${doc.name}, not an mvc:View`);
  // The View's own attributes: its namespaces are read, displayBlock and
  // height are what the editor writes itself - anything else
  // (controllerName, class, busy) has no place in the design, and is said.
  // Not for a view read from a class: src/clas.js keeps those as ABAP
  if (!options.events) {
    for (const [k, v] of Object.entries(doc.attrs)) {
      if (/^xmlns(:|$)/.test(k) || skipAttrs.has(k)) continue;
      if ((k === 'displayBlock' && v === 'true') || (k === 'height' && v === '100%')) continue;
      report.attributes.push(`View.${k}`);
    }
  }
  for (const ch of doc.children) {
    // <mvc:content>, the View's one aggregation the design has, written
    // with its tag: its children are the View's
    const scope = nsScope(scope0, ch);
    const [ns, local] = qname(ch.name, scope);
    const inContent = ns === 'mvc' && local === 'content';
    for (const el of inContent ? ch.children : [ch]) design.root.aggs.content.push(convert(el, inContent ? scope : scope0, null));
  }
  lastReport = report;
  return design;

  // {/NAME} -> b when NAME is an attribute, {FIELD} -> f inside a list
  // bound to a table with that field, else x
  function bindingValue(v, prop, isAgg, rowTable) {
    // a tree binding: the path and the field the children come from
    const tree = /^\{\s*path\s*:\s*'\/([A-Za-z0-9_]+)'\s*,\s*parameters\s*:\s*\{\s*arrayNames\s*:\s*\[\s*'([A-Za-z0-9_]+)'\s*\]\s*\}\s*\}$/.exec(v);
    if (tree && isAgg) {
      const a = attrs.get(tree[1].toUpperCase());
      if (a && a.type === 'table') return { m: 'b', v: a.name, arr: tree[2] };
    }
    const abs = /^\{\s*\/([A-Za-z0-9_]+)\s*\}$/.exec(v);
    if (abs) {
      const a = attrs.get(abs[1].toUpperCase());
      if (a && (isAgg ? a.type === 'table' : a.type !== 'table')) return { m: 'b', v: a.name };
      if (!report.unresolved.some((u) => u.path === abs[1])) report.unresolved.push({ path: abs[1], agg: isAgg });
      return { m: 'x', v };
    }
    const rel = /^\{\s*([A-Za-z0-9_]+)\s*\}$/.exec(v);
    const field = rel && rowTable && (rowTable.fields || []).find((f) => f.name === rel[1]);
    if (field && (isAgg ? field.type === 'table' : field.type !== 'table')) return { m: 'f', v: rel[1] };
    report.expressions += 1;
    return { m: 'x', v };
  }

  function nsScope(parent, el) {
    const scope = { ...parent };
    for (const [k, v] of Object.entries(el.attrs)) {
      if (k === 'xmlns') scope[''] = v;
      else if (k.startsWith('xmlns:')) scope[k.slice(6)] = v;
    }
    return scope;
  }

  // element name -> [canonical prefix, local name]
  function qname(name, scope) {
    const i = name.indexOf(':');
    const p = i < 0 ? '' : name.slice(0, i);
    const local = i < 0 ? name : name.slice(i + 1);
    const uri = scope[p];
    if (uri === undefined) throw new Error(`XML: prefix "${p}" of <${name}> is not declared`);
    return [canonOf(p, uri), local];
  }

  // the prefix a namespace URI has in the design: the catalogue's, else
  // the one the view gave it, or one made from the URI where the view
  // declares it as the default - made unique
  function canonOf(p, uri) {
    return prefixFor(design, uri, p);
  }

  // rowTable: the table attribute whose rows the enclosing list repeats
  function convert(el, parentScope, rowTable) {
    const scope = nsScope(parentScope, el);
    const [ns, local] = qname(el.name, scope);
    const type = ns ? `${ns}:${local}` : local;
    const c = getControl(type);
    if (!c && !report.unknown.includes(type)) report.unknown.push(type);
    const node = { id: newId(), type, props: {}, events: {}, aggs: {} };
    if (options.onNode) options.onNode(el, node);
    const bindable = c && c.aggs ? Object.keys(c.aggs).filter((a) => c.aggs[a].bindable) : [];
    for (const [k0, v] of Object.entries(el.attrs)) {
      if (k0 === 'xmlns' || k0.startsWith('xmlns:') || skipAttrs.has(k0)) continue;
      let k = k0;
      if (k0.includes(':')) {
        // a prefixed attribute under the design's prefix for its namespace;
        // core:require (modules for controller code), one in sap.m's own
        // namespace or with an undeclared prefix has no place: dropped
        const [p, aLocal] = [k0.slice(0, k0.indexOf(':')), k0.slice(k0.indexOf(':') + 1)];
        const uri = p === 'xml' ? undefined : scope[p];
        if (!keepsPrefixedAttr(uri, aLocal)) { report.attributes.push(`${local}.${k0}`); continue; }
        const canon = canonOf(p, uri);
        k = `${canon}:${aLocal}`;
      }
      if (k === 'id') { report.ids += 1; continue; }
      const named = /^\.onEvent\('([A-Z0-9_]+)'\)$/.exec(v);
      if (named) { node.events[k] = named[1]; continue; }
      // A controller's handler has no place in an abap2UI5 view: the value
      // of an event - and, where the catalogue does not know the attribute,
      // a value shaped like one (.onPress, .util.fmt(1)). A property's text
      // that starts with a dot (".NET export") is text; and a view read
      // from a class has its events written as .onEvent( ), nothing else.
      // A handler is also named without the dot (updateFinished="onDone",
      // "Util.handleDone($event)"); custom data (app:key) is never one
      const isEvent = c && c.events && c.events.includes(k);
      const isProp = c && c.props && c.props[k];
      if (isEvent || (!isProp && !options.events && !k.includes(':') && HANDLER.test(v))) { report.handlers.push(`${local}.${k}`); continue; }
      node.props[k] = isBinding(v) ? bindingValue(v, k, bindable.includes(k), rowTable) : { m: 's', v: unescapeBindingLiteral(v) };
    }
    if (el.text && c && c.props && c.props.text && !node.props.text) node.props.text = { m: 's', v: el.text };
    else if (el.text) report.attributes.push(`${local} text content`);
    // the rows a bound aggregation repeats, for the template inside it - or
    // inside the one that holds its templates (the columns of a grid table)
    const tableOf = (agg) => {
      const def = c && c.aggs && c.aggs[agg];
      const b = node.props[(def && def.templateFor) || agg];
      if (b && b.m === 'b') {
        const a = attrs.get(b.v.toUpperCase());
        if (a && a.type === 'table') return a;
      }
      if (b && b.m === 'f' && rowTable) {
        const f = (rowTable.fields || []).find((x) => x.name === b.v);
        if (f && f.type === 'table') return f;
      }
      return rowTable;
    };
    for (const ch of el.children) {
      const chScope = nsScope(scope, ch);
      const [chNs, chLocal] = qname(ch.name, chScope);
      // an aggregation is named in lower case, in its control's namespace -
      // and a control's name starts in upper case: html:span inside
      // html:div is an element inside an element, not an aggregation of it
      const isAgg = /^[a-z]/.test(chLocal) && chNs === ns && /^[A-Z]/.test(local);
      if (isAgg) {
        for (const g of ch.children) {
          const sub = convert(g, chScope, tableOf(chLocal));
          if (sub) (node.aggs[chLocal] = node.aggs[chLocal] || []).push(sub);
        }
      } else {
        // a child without a wrapper is in the default aggregation; where
        // the catalogue knows the control it goes where a drop would
        const agg = c ? dropAggOf(c) || '' : '';
        const sub = convert(ch, scope, tableOf(agg));
        (node.aggs[agg] = node.aggs[agg] || []).push(sub);
      }
    }
    return node;
  }
}

// a value that names a controller's method: with a leading dot, or called
// the way UI5 code calls them
const HANDLER = /^\s*(\.[A-Za-z_$][\w$.]*|([A-Za-z_$][\w$]*\.)*(on|handle)[A-Z][\w$]*)\s*(\(.*\))?\s*$/s;

let lastReport = null;

// Does fromXml( ) keep an attribute of namespace `uri` named `local` as a
// property? Not core:require (modules for controller code), not one in
// sap.m's own namespace, not one whose prefix nothing declares
export function keepsPrefixedAttr(uri, local) {
  return uri !== undefined && uri !== NAMESPACES[''] && !(uri === NAMESPACES.core && local === 'require');
}

// What the last fromXml( ) dropped or left as an expression:
//   { handlers: ['Button.press'], ids, unresolved: [{ path, agg }], expressions, unknown: [type],
//     attributes: ['Page.core:require', 'Label text content'] }   (the rest dropped)
export function importReport() {
  return lastReport;
}

function isBinding(v) {
  // a brace that is not escaped - a backslash before it may itself be one
  // that is: C:\\{/NAME} is C:\ and a binding
  return v.replace(/\\[\\{}]/g, '').includes('{');
}

function unescapeBindingLiteral(s) {
  return s.replace(/\\([\\{}])/g, '$1');
}

export function knownTypes() {
  return Object.keys(CONTROLS);
}
