// An abap2UI5 app class -> design (import), and the design -> that class
// again (export): the regenerated view_display chain written back into the
// class it came from, everything else - on_event branches, model_init, any
// method of the author's own - exactly as it was.
//
// The import reads the class in three places:
//   - the PUBLIC SECTION: every DATA attribute whose type the editor has
//     (string, i, p, abap_bool, d, t, a table of a structure of those) is an
//     attribute of the design; the structure types come from the TYPES
//   - the seeds: `name = literal.` and `t_rows = VALUE #( ( ... ) ).` in
//     model_init (or, without one, anywhere in the class) are the sample data
//   - the view: the z2ui5_cl_ui5_view_builder chain, read by an interpreter
//     of the builder's four calls (ele/tag/a/end) - the one-statement shape
//     the editor writes and the split shape of the samples (`DATA(page) =
//     view->ele( ... ).` then `page->tag( ... )`) alike. Every attribute
//     keeps the ABAP that produced it: `client->_bind( name )` is a binding
//     of that attribute, `client->_event( \`SAVE\` )` the event SAVE, a
//     literal (or `&&` of literals) its text. The tree is rendered as an XML
//     view and goes through fromXml( ), so an import of a class resolves
//     bindings, keeps unknown controls and reports exactly like an import of
//     a view does.
// What the editor cannot represent is never dropped silently. An attribute
// whose value is ABAP the editor has no field for (a method call, a
// variable, a template with ABAP in it), an `id` and a prefixed attribute
// the editor does not model (`core:require`; custom data such as `app:foo`
// it does) are kept with their control as raw ABAP
// (`design.abap.raw`, by node id) and written back into the regenerated
// chain - unless the editor sets that attribute itself, or the control is
// deleted. So is a binding the design would not write again: of a
// structure's component, of an attribute the Data tab has no type for, in a
// text the editor reads as an expression without the attribute - a literal
// path in its place would leave the data out of the app's model. And an
// event of a name the editor gives none (`back`). A copy of a control takes
// its kept ABAP along. A public attribute of a type the data panel has no
// editor for stays in the class untouched - every name the class declares
// is known (`design.abap.declared`), so the editor declares none twice. All
// of it is in the report.
//
// The export patches rather than generates: the design remembers the source
// and where its chain was (`design.abap`), the chain is written again in the
// house layout over exactly that range, attributes the editor added are
// declared at the end of the PUBLIC SECTION, and an event the editor named
// gets its WHEN branch in the CASE of on_event. A design without `abap` is
// generated as always.
// The chain is written as ONE statement, which declares one variable: the
// one the class renders the view from - `page` where a split chain ends in
// `page->stringify( )` (two of them: the import refuses). An attribute kept
// as ABAP stands on the line of its call; one that would pass 255
// characters there is written in the lines its author wrote it in.
// model_init stays the author's: sample values set in the editor that the
// class does not seed show on the canvas only, and the export's notes name
// them. problems( ) is validate( ) of the design plus what only the written
// class shows - a line longer than ABAP takes.

import { viewChain, generateClassMap, abapGitFiles, abapType, abapString, fileName, releaseOf, longLines, valueOperand, MAX_LINE } from './abap.js';
import { fromXml, importReport, escapeXml, escapeBindingLiteral, isSetValue, keepsPrefixedAttr, namespaceUri } from './xml.js';
import { collectEvents, tableTypes, typeName, clone, walk, validate, previewModel, checkEventName, prefixFor } from './model.js';

// ------------------------------------------------------------- scanning

// The source with its comments blanked to spaces and its literals to \x01,
// so a full stop or a parenthesis inside either counts for nothing. The
// three literal forms (' and ` with a doubled quote for one, |...| with
// backslash escapes and braces holding ABAP) and both comment forms.
export function maskSource(source) {
  const mask = source.split('');
  const blank = (from, to, fill) => { for (let i = from; i < to; i++) if (mask[i] !== '\n') mask[i] = fill; };
  let at = 0;
  while (at < source.length) {
    const ch = source[at];
    if (ch === '"' || (ch === '*' && (at === 0 || source[at - 1] === '\n'))) {
      const eol = source.indexOf('\n', at);
      const end = eol === -1 ? source.length : eol;
      blank(at, end, ' ');
      at = end;
    } else if (ch === "'" || ch === '`') {
      const end = closingQuote(source, at, ch);
      blank(at, end, '\x01');
      at = end;
    } else if (ch === '|') {
      const end = closingTemplate(source, at);
      blank(at, end, '\x01');
      at = end;
    } else {
      at += 1;
    }
  }
  return mask.join('');
}

function closingQuote(source, from, quote) {
  let at = from + 1;
  while (at < source.length) {
    if (source[at] === '\n') return at;
    if (source[at] === quote) {
      if (source[at + 1] === quote) { at += 2; continue; }
      return at + 1;
    }
    at += 1;
  }
  return source.length;
}

function closingTemplate(source, from) {
  const depths = [0];
  let at = from + 1;
  while (at < source.length) {
    const ch = source[at];
    const top = depths.length - 1;
    const depth = depths[top];
    if (ch === '\n' && depth === 0) { depths.pop(); if (!depths.length) return at; continue; }
    if (ch === '\\' && depth === 0) { at += 2; continue; }
    if (depth > 0 && (ch === "'" || ch === '`')) { at = closingQuote(source, at, ch); continue; }
    // a comment inside an embedded expression that runs over lines - `"`
    // to the line end, `*` in the first column - holds no brace: a `}` in
    // it does not end the expression (the linter's scrub( ) reads it so)
    if (depth > 0 && (ch === '"' || (ch === '*' && source[at - 1] === '\n'))) {
      const eol = source.indexOf('\n', at);
      at = eol === -1 ? source.length : eol;
      continue;
    }
    if (ch === '{') depths[top] += 1;
    else if (ch === '}') depths[top] = Math.max(0, depth - 1);
    else if (ch === '|' && depth === 0) { depths.pop(); if (!depths.length) return at + 1; } else if (ch === '|') depths.push(0);
    at += 1;
  }
  return source.length;
}

// the statements as ranges [start, end) on the mask, end past the full stop
function statementsOf(mask, from = 0, to = mask.length) {
  const out = [];
  let start = from;
  for (let at = from; at < to; at++) {
    if (mask[at] !== '.') continue;
    if (mask.slice(start, at).trim() !== '') out.push({ start, end: at + 1 });
    start = at + 1;
  }
  return out;
}

function closingParen(mask, from, to = mask.length) {
  let depth = 0;
  for (let at = from; at < to; at++) {
    if (mask[at] === '(') depth += 1;
    else if (mask[at] === ')') { depth -= 1; if (depth === 0) return at; }
  }
  return -1;
}

// the constants of cl_abap_char_utilities the 7.02 class joins its line
// breaks and tabs with (src/abap.js, CHAR_CONST)
const CHAR_UTILITIES = {
  'cl_abap_char_utilities=>cr_lf': '\r\n',
  'cl_abap_char_utilities=>newline': '\n',
  'cl_abap_char_utilities=>cr_lf(1)': '\r',
  'cl_abap_char_utilities=>horizontal_tab': '\t',
};
const TEMPLATE_ESCAPES = { n: '\n', r: '\r', t: '\t', '\\': '\\', '|': '|', '{': '{', '}': '}' };

// the text of a literal token ('...', `...`), of a string template with
// no embedded expression (|a\nb|, the way 7.40 writes a line break), or of
// a char constant of cl_abap_char_utilities - undefined for anything else
function literalText(token) {
  const t = token.trim();
  const constant = CHAR_UTILITIES[t.toLowerCase()];
  if (constant !== undefined) return constant;
  const q = t[0];
  if (t.length < 2 || t[t.length - 1] !== q) return undefined;
  if (q === '|') return plainTemplateText(t.slice(1, -1));
  if (q !== "'" && q !== '`') return undefined;
  // one literal only: a lone quote inside means two literals and
  // what stands between them (`a` && `b`), which concatText( ) reads
  const inner = t.slice(1, -1).split(q + q);
  if (inner.some((part) => part.includes(q))) return undefined;
  // a text field literal ('...') loses its trailing blanks where ABAP makes
  // a string of it - as a parameter, and as an operand of && - a string
  // literal (`...`) keeps them
  return q === "'" ? inner.join(q).replace(/ +$/, '') : inner.join(q);
}

// the body of a string template as text, or undefined when it embeds an
// expression ({ ... }) or holds an escape the generator does not write
function plainTemplateText(body) {
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '{' || ch === '}' || ch === '|') return undefined;
    if (ch !== '\\') { out += ch; continue; }
    const esc = TEMPLATE_ESCAPES[body[i + 1]];
    if (esc === undefined) return undefined;
    out += esc;
    i += 1;
  }
  return out;
}

// an ABAP operand on one line: every run of blanks outside a literal (and
// a comment, which the mask blanks) one space - what a raw attribute is
// written back as, inside the one-call-per-line chain
function oneLine(abap) {
  const t = abap.trim();
  const mask = maskSource(t);
  let out = '';
  for (let i = 0; i < t.length; i++) {
    if (/\s/.test(mask[i]) && mask[i] !== '\x01') { if (!out.endsWith(' ')) out += ' '; } else out += t[i];
  }
  return out.trim();
}

// An ABAP operand that runs over several lines, as the lines it is written
// back in: without its comments (a `*` comment would leave its first
// column when the chain writer re-anchors the value), no blanks at a line's
// end, no empty lines. Undefined for an operand on one line - oneLine( )
// is all there is to it then
function ownLines(abap) {
  const t = abap.trim();
  const mask = maskSource(t);
  let bare = '';
  for (let i = 0; i < t.length; i++) bare += mask[i] === '\x01' ? t[i] : mask[i];
  const lines = bare.split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim() !== '');
  return lines.length > 1 ? lines.join('\n') : undefined;
}

// a literal, or literals joined with && (the way a long text is written),
// as one string - undefined for anything else
function concatText(mask, source, from, to) {
  const parts = [];
  let at = from;
  while (at < to) {
    const seg = mask.indexOf('&&', at);
    const end = seg < 0 || seg >= to ? to : seg;
    const text = literalText(source.slice(at, end));
    if (text === undefined) return undefined;
    parts.push(text);
    at = end + 2;
  }
  return parts.join('');
}

// ------------------------------------------------------------- the view chain

const FACTORY = 'z2ui5_cl_ui5_view_builder=>factory';

// The chain of a class as a tree of { name, ns, attrs: [{ name, raw, key }],
// children } with the range of the source it occupies. `{ ok: false, why }`
// when there is none, or when it is more than the four builder calls.
export function readViewChain(source) {
  const mask = maskSource(source);
  const statements = statementsOf(mask);
  const buildsView = (s) => mask.slice(s.start, s.end).toLowerCase().includes(FACTORY);
  const first = statements.findIndex(buildsView);
  if (first < 0) return { ok: false, why: 'Nothing here builds a view with z2ui5_cl_ui5_view_builder.' };
  if (statements.some((s, i) => i > first && buildsView(s))) return { ok: false, why: 'This class builds more than one view - the editor edits one.' };

  // a statement as a reason names it: its first line of code
  const said = (s) => {
    const from = s.start + mask.slice(s.start, s.end).search(/\S/);
    return source.slice(from, s.end).split('\n')[0].trim().slice(0, 40);
  };
  const assign = 'start it with DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ) in the ABAP first.';

  const root = { name: '', ns: '', attrs: [], children: [], parent: null };
  const vars = new Map();
  // how each variable of the chain is declared: inline (`DATA(page)`,
  // `FINAL(page)`), or before the chain (null)
  const inline = new Map();
  let regionStart = null;
  let regionEnd = null;
  let variable = null;
  let indent = 0;
  let stop = statements.length;
  for (let i = first; i < statements.length; i++) {
    const st = statements[i];
    const text = mask.slice(st.start, st.end);
    if (i > first && /\bstringify\s*\(/i.test(text)) { stop = i; break; }
    const m = /^(\s*)((?:(?:DATA|FINAL)\(\s*(\w+)\s*\)|(\w+))\s*=\s*)?(z2ui5_cl_ui5_view_builder=>factory|[a-z_]\w*)\s*(?=\(|->)/i.exec(text);
    if (!m) {
      if (i === first) return { ok: false, why: `The chain does not start with a plain assignment (${said(st)}) - ${assign}` };
      stop = i;
      break;
    }
    const target = m[5].toLowerCase();
    const isFactory = target === FACTORY;
    if (!isFactory && !vars.has(target)) {
      if (i === first) return { ok: false, why: `The chain is part of another statement (${said(st)}) - ${assign}` };
      stop = i;
      break;
    }
    const declared = (m[3] || m[4] || '').toLowerCase();
    if (i === first) {
      regionStart = st.start + m[1].length;
      variable = declared || null;
      const lineStart = source.lastIndexOf('\n', regionStart - 1) + 1;
      if (source.slice(lineStart, regionStart).trim() === '') { indent = regionStart - lineStart; regionStart = lineStart; }
    }
    let cursor = isFactory ? root : vars.get(target);
    let at = st.start + m[0].length;
    const to = st.end - 1;
    const skip = () => { while (at < to && /\s/.test(mask[at])) at += 1; };
    skip();
    if (isFactory) {
      if (mask[at] !== '(') return { ok: false, why: 'factory( ) is called without parentheses.' };
      const close = closingParen(mask, at, st.end);
      if (close < 0) return { ok: false, why: 'A parenthesis in the chain is never closed.' };
      if (mask.slice(at + 1, close).trim() !== '') return { ok: false, why: 'factory( ) takes no arguments.' };
      at = close + 1;
    }
    for (;;) {
      skip();
      if (at >= to) break;
      const call = /^->\s*(\w+)\s*(?=\()/.exec(mask.slice(at, to + 1));
      if (!call) return { ok: false, why: `The chain has a call this cannot read: ${source.slice(at, Math.min(to, at + 30)).trim()}` };
      at += call[0].length;
      const close = closingParen(mask, at, st.end);
      if (close < 0) return { ok: false, why: 'A parenthesis in the chain is never closed.' };
      const applied = apply(cursor, call[1].toLowerCase(), readArgs(mask, source, at + 1, close));
      if (!applied.ok) return applied;
      cursor = applied.cursor;
      at = close + 1;
    }
    if (declared) { vars.set(declared, cursor); if (!inline.has(declared)) inline.set(declared, m[3] ? `${/^\s*FINAL/i.test(text) ? 'FINAL' : 'DATA'}(${declared})` : null); }
    regionEnd = st.end;
  }
  // the view goes on after a statement of another kind (an IF around part
  // of it): what comes after is not read, and the export, which writes the
  // view over the statements it read, would leave it calling a variable it
  // no longer declares - refused, not half imported
  // The export writes the chain as ONE statement, so one variable is all it
  // declares. stringify( ) renders the whole view whichever element it is
  // called on, so the statement may as well declare the variable the class
  // renders from (`page->stringify( )`, page declared by a later statement
  // of the chain) - `head`, the text in front of its ` = `. Two of them it
  // cannot declare
  const rendered = new Set();
  for (let i = stop; i < statements.length; i++) {
    const text = mask.slice(statements[i].start, statements[i].end);
    if (/^\s*ENDMETHOD\b/i.test(text)) break;
    const uses = [...vars.keys()].filter((v) => new RegExp(`(^|[^\\w>-])${v}\\s*->`, 'i').test(text));
    if (/\bstringify\s*\(/i.test(text)) { uses.forEach((v) => rendered.add(v)); continue; }
    const used = uses[0];
    if (used) return { ok: false, why: `The view is built on after other statements (${used}-> after ${said(statements[stop])}) - the editor reads a chain without branches.` };
    // handed to something else - `add_table( page )`, `lo_box = page` -, which
    // builds on the view where this does not see it
    const handed = [...vars.keys()].find((v) => new RegExp(`[(=]\\s*${v}\\s*[.,)\\s](?!\\s*=(?!=))`, 'i').test(text));
    if (handed) return { ok: false, why: `The view is built on elsewhere (${handed} in ${said(statements[i])}) - the editor reads a chain that is complete in one place.` };
  }
  if (root.children.length !== 1) return { ok: false, why: 'The chain does not build exactly one root element.' };
  // a variable that outlives the method - an attribute of the class - another
  // method may build on
  const before = mask.slice(0, regionStart);
  const local = before.split(/\bMETHOD\b/i).pop();
  const outside = `${before}\n${mask.slice(regionEnd)}`;
  for (const [v, how] of inline) {
    if (how || new RegExp(`\\b${v}\\s+TYPE\\b`, 'i').test(local)) continue;
    if (new RegExp(`(^|[^\\w>-]|\\bme->)${v}\\s*->\\s*(ele|tag|a|end)\\s*\\(`, 'i').test(outside)) {
      return { ok: false, why: `The view is built on elsewhere (${v}->, an attribute of the class) - the editor reads a chain that is complete in one place.` };
    }
  }
  const named = variable || 'view';
  const others = [...rendered].filter((v) => v !== named);
  if (others.length > 1 || (others.length && rendered.has(named))) {
    return { ok: false, why: `The view is rendered from more than one variable (${[...rendered].join(', ')}) - the editor writes the chain as one statement, which declares one.` };
  }
  const from = others[0] || named;
  const head = others.length || /^FINAL/.test(inline.get(from)) ? inline.get(from) || from : undefined;
  return { ok: true, root: root.children[0], start: regionStart, end: regionEnd, indent, variable: named, ...(head ? { head } : {}) };
}

// the named arguments (n, ns, v, b, t) of one call, or the positional one
function readArgs(mask, source, from, to) {
  const marks = [];
  let depth = 0;
  for (let at = from; at < to; at++) {
    const ch = mask[at];
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    else if (depth === 0) {
      const m = /^(ns|n|v|b|t)\s*=(?!=)/i.exec(mask.slice(at, to));
      if (m && (at === from || /[\s(]/.test(mask[at - 1]))) {
        marks.push({ key: m[1].toLowerCase(), from: at, valueAt: at + m[0].length });
        at += m[0].length - 1;
      }
    }
  }
  const args = {};
  const value = (a, b) => {
    const masked = mask.slice(a, b);
    const s = a + (masked.length - masked.trimStart().length);
    const e = a + masked.trimEnd().length;
    return { raw: source.slice(s, e), text: concatText(mask, source, s, e) };
  };
  if (!marks.length) {
    if (mask.slice(from, to).trim() !== '') args.positional = value(from, to);
    return args;
  }
  marks.forEach((mark, i) => { args[mark.key] = value(mark.valueAt, i + 1 < marks.length ? marks[i + 1].from : to); });
  return args;
}

// One builder call against the tree, the class's own semantics: a( ) lands
// on the last child when there is one, else on the node itself
function apply(cursor, method, args) {
  if (method === 'ele' || method === 'tag') {
    const name = (args.n || args.positional || {}).text;
    if (name === undefined) return { ok: false, why: 'An element is added under a name that is not a literal.' };
    if (args.ns && args.ns.text === undefined) return { ok: false, why: 'A namespace prefix is not a literal.' };
    // `mvc:View` without ns: the builder writes the name as it is
    const colon = args.ns ? -1 : name.indexOf(':');
    const node = { name: name.slice(colon + 1), ns: args.ns ? args.ns.text : name.slice(0, Math.max(colon, 0)), attrs: [], children: [], parent: cursor };
    cursor.children.push(node);
    return { ok: true, cursor: method === 'ele' ? node : cursor };
  }
  if (method === 'a') {
    const target = cursor.children.length ? cursor.children[cursor.children.length - 1] : cursor;
    if (target.name === '') return { ok: false, why: 'An attribute is set before any element was added.' };
    const name = args.n && args.n.text;
    if (name === undefined) return { ok: false, why: 'An attribute is set under a name that is not a literal.' };
    const key = args.v ? 'v' : args.b ? 'b' : args.t ? 't' : null;
    if (!key) return { ok: false, why: `\`${name}\` is set without a value.` };
    // more than one of v, b and t (the builder still takes the old
    // `v = \`\` b = client->_bind_edit( x )`): read as the first, the binding
    // would be gone from the design - and from the class written back. Not
    // guessed at (the playground's src/shell/chain-read.mjs refuses it too)
    if (['v', 'b', 't'].filter((k) => args[k]).length > 1) {
      return { ok: false, why: `\`${name}\` is given more than one of v, b and t - pass exactly one in the ABAP first.` };
    }
    // the same attribute twice on one control: the view keeps one of them,
    // and the class written back would have lost the other. Which one is
    // meant is not guessed either
    if (target.attrs.some((a) => a.name === name)) {
      return { ok: false, why: `\`${name}\` is set twice on ${target.ns ? `${target.ns}:` : ''}${target.name} - take one of them out in the ABAP first.` };
    }
    target.attrs.push({ name, key, raw: args[key].raw, text: args[key].text });
    return { ok: true, cursor };
  }
  if (method === 'end') {
    if (!cursor.parent) return { ok: false, why: 'The chain ascends past its own root.' };
    return { ok: true, cursor: cursor.parent };
  }
  if (method === 'stringify') return { ok: false, why: 'The chain is rendered in the statement that builds it - assign it to a variable and call view->stringify( ) in a statement of its own first.' };
  return { ok: false, why: `${method}( ) is not one of the builder's calls.` };
}

// ------------------------------------------------------------- attribute values

// What one attribute of the chain means in the view, from the ABAP that
// produced it: { xml } for a value the XML view can carry (bindings in the
// shape abap2UI5 writes, so fromXml( ) resolves them), { event } for a
// client->_event( ), null when the ABAP is beyond the editor
function attrValue(attr) {
  const raw = attr.raw.trim();
  if (attr.key === 'b') {
    if (/^abap_true$/i.test(raw)) return { xml: 'true' };
    if (/^(abap_false|space|' ?'|` ?`)$/i.test(raw)) return { xml: 'false' };
    return null;
  }
  if (attr.text !== undefined) return { xml: attr.key === 't' ? escapeBindingLiteral(attr.text) : attr.text };
  // an event of a name the editor gives one (A-Z, 0-9, _): any other - `back`,
  // `BtnSave` - is the class's own, and kept as the ABAP it is
  const ev = /^(?:me->)?client->_event\(\s*(?:val\s*=\s*)?([`'][A-Za-z0-9_]+[`'])\s*\)$/i.exec(raw);
  if (ev) return checkEventName(literalText(ev[1])) ? null : { event: literalText(ev[1]) };
  const bind = bindPath(raw);
  if (bind) return { xml: `{${bind}}` };
  // one template, whole - `|a| && x && |b|` starts and ends like one, and is
  // a concatenation
  if (raw[0] === '|' && closingTemplate(raw, 0) === raw.length) return templateText(raw.slice(1, -1));
  return concatBindText(raw);
}

// the 7.02 form of the tree binding: literals and bare bind paths joined
// with && (`{path:'` && client->_bind( ... ) && `',...}`) as the text it
// renders to; null when a piece is anything else
function concatBindText(raw) {
  const mask = maskSource(raw);
  if (mask.indexOf('&&') < 0) return null;
  let out = '';
  let at = 0;
  while (at <= raw.length) {
    const seg = mask.indexOf('&&', at);
    const end = seg < 0 ? raw.length : seg;
    const piece = raw.slice(at, end).trim();
    const text = literalText(piece);
    if (text !== undefined) out += text;
    else {
      const p = bindPath(piece, true);
      if (!p) return null;
      out += p;
    }
    if (seg < 0) break;
    at = seg + 2;
  }
  return { xml: out };
}

// A string template whose embedded expressions are all bare bind paths -
// the tree binding the editor writes - as the text it renders to; null
// when an expression is anything else
function templateText(body) {
  let out = '';
  let at = 0;
  while (at < body.length) {
    const ch = body[at];
    if (ch === '\\') { out += body[at + 1] === 'n' ? '\n' : body[at + 1] === 't' ? '\t' : body[at + 1] === 'r' ? '\r' : body[at + 1]; at += 2; continue; }
    if (ch === '{') {
      let depth = 1;
      let end = at + 1;
      while (end < body.length && depth) { if (body[end] === '{') depth += 1; else if (body[end] === '}') depth -= 1; end += 1; }
      const p = bindPath(body.slice(at + 1, end - 1).trim(), true);
      if (!p) return null;
      out += p;
      at = end;
      continue;
    }
    out += ch;
    at += 1;
  }
  return { xml: out };
}

// client->_bind( name ) -> /NAME; client->_bind_path( s-f ), which the
// generator writes, and client->_bind( val = s-f path = abap_true ), the same
// call as older classes spell it -> /S/F when `bare` is allowed; null for
// every other call
function bindPath(expr, bare = false) {
  const m = /^(?:me->)?client->_bind(_edit|_path)?\(\s*(.*?)\s*\)$/is.exec(expr);
  if (!m) return null;
  const inner = m[2];
  let name = null;
  let isBare = /^_path$/i.test(m[1] || '');
  if (/^(me->)?\w+(-\w+)*$/i.test(inner)) name = inner;
  else {
    const named = /^val\s*=\s*((?:me->)?\w+(?:-\w+)*)(\s+path\s*=\s*abap_true)?$/i.exec(inner);
    if (!named) return null;
    // _bind_path( ) has no path flag to take
    if (isBare && named[2]) return null;
    name = named[1];
    isBare = isBare || !!named[2];
  }
  if (isBare !== bare) return null;
  return '/' + name.replace(/^me->/i, '').toUpperCase().replace(/-/g, '/');
}

// the attributes of the View element the generator writes itself
const VIEW_OWN = /^(xmlns(:\w+)?|displayBlock|height)$/;
const VIEW_FIXED = { displayBlock: 'true', height: '100%' };

// the chain as an XML view: literals escaped, bindings as abap2UI5 writes
// them, events as the preview flavour of toXml( ) writes them (so the same
// reader takes both). What has no XML is collected in `raw` - one entry
// per element that has some, its index in a RAW_MARK attribute fromXml( )
// skips - and, on the View itself, which the generator writes alone, in
// `dropped`
const RAW_MARK = 'le:raw';

// an attribute as it is kept: `abap` is the operand on one line - what the
// report shows; one the author wrote over several lines goes back in those
// (`lines`)
function keptAs(a) {
  const lines = ownLines(a.raw);
  return { name: a.name, key: a.key, abap: oneLine(a.raw), ...(lines ? { lines } : {}) };
}

// maskSource( ), with the expressions a string template embeds ({ ... })
// as the code they are: what a template computes is ABAP like any other,
// only the text around it is a literal
export function maskCode(source) {
  const mask = maskSource(source).split('');
  let at = 0;
  while (at < source.length) {
    const ch = source[at];
    if (mask[at] !== '\x01') { at += 1; continue; }
    if (ch !== '|') { at = Math.max(at + 1, closingQuote(source, at, ch)); continue; }
    const end = closingTemplate(source, at);
    let i = at + 1;
    while (i < end - 1) {
      if (source[i] === '\\') { i += 2; continue; }
      if (source[i] !== '{') { i += 1; continue; }
      // to the brace that closes the expression: not one in a literal or
      // in a template inside it
      let close = i + 1;
      while (close < end - 1 && source[close] !== '}') {
        const c = source[close];
        close = c === "'" || c === '`' ? closingQuote(source, close, c) : c === '|' ? closingTemplate(source, close) : close + 1;
      }
      const inner = maskCode(source.slice(i + 1, close));
      for (let k = 0; k < inner.length; k++) mask[i + 1 + k] = inner[k];
      i = close + 1;
    }
    at = Math.max(at + 1, end);
  }
  return mask.join('');
}

// the attributes ABAP binds: the paths of its client->_bind( ),
// _bind_path( ) and _bind_edit( ) calls - those in the expressions a
// string template embeds too -, sorted; null when one of them is a call the
// editor does not read
function boundPaths(abap) {
  const mask = maskCode(abap);
  const paths = [];
  for (const m of mask.matchAll(/client->_bind\w*\(/gi)) {
    const close = closingParen(mask, m.index + m[0].length - 1, mask.length);
    if (close < 0) return null;
    const call = abap.slice(m.index, close + 1);
    const path = bindPath(call, true) || bindPath(call, false);
    if (!path) return null;
    paths.push(path);
  }
  return paths.sort().join(' ');
}

// Whether `client` is a name the method that builds the view can use: the
// method is main (its parameter), or it calls client-> itself. A class that
// holds its client under another name (mo_client) has none - and a
// client->_bind( ) written into its chain would not compile
let scopeOf = { source: null, at: -1, client: true };
function clientInScope(source, at) {
  if (scopeOf.source !== source || scopeOf.at !== at) {
    const mask = maskCode(source);
    let from = -1;
    for (const m of mask.slice(0, at).matchAll(/\bMETHOD\s+(\S+?)\s*\./gi)) from = m.index;
    const end = /\bENDMETHOD\b/i.exec(mask.slice(at));
    const body = from < 0 ? '' : mask.slice(from, end ? at + end.index : mask.length);
    scopeOf = { source, at, client: from < 0 || /^METHOD\s+z2ui5_if_app~main\b/i.test(body) || /\bclient->/i.test(body) };
  }
  return scopeOf.client;
}

function chainToXml(root, raw, dropped) {
  const lines = [];
  // the namespaces the View declares: a prefixed attribute fromXml( ) keeps
  // (custom data) is written into the XML, any other stays raw ABAP
  const declared = {};
  for (const a of root.attrs) if (/^xmlns:/.test(a.name) && a.text !== undefined) declared[a.name.slice(6)] = a.text;
  const rawPrefixed = (name) => {
    const i = name.indexOf(':');
    return i >= 0 && !keepsPrefixedAttr(declared[name.slice(0, i)], name.slice(i + 1));
  };
  emit(root, 0, '');
  return lines.join('\n');

  function emit(node, depth, path) {
    const tag = node.ns ? `${node.ns}:${node.name}` : node.name;
    const here = `${path}/${tag}`;
    const attrs = [];
    const kept = [];
    const bound = [];
    for (const a of node.attrs) {
      if (depth === 0) {
        // the View: its namespaces are what fromXml( ) needs, the rest is the generator's
        const own = VIEW_OWN.test(a.name) && a.text !== undefined && (VIEW_FIXED[a.name] === undefined || VIEW_FIXED[a.name] === a.text);
        if (own) attrs.push(`${a.name}="${escapeXml(a.text)}"`);
        else dropped.push({ control: tag, attr: a.name, abap: oneLine(a.raw) });
        continue;
      }
      const v = attrValue(a);
      if (!v || a.name === 'id' || rawPrefixed(a.name) || (a.name.includes(':') && v.event !== undefined)) {
        kept.push(keptAs(a));
        continue;
      }
      if (v.event !== undefined) attrs.push(`${a.name}=".onEvent('${v.event}')"`);
      else {
        attrs.push(`${a.name}="${escapeXml(v.xml)}"`);
        // a value ABAP computes - a client->_bind...( ) in it: it stays in
        // the design only when the design writes those calls again
        // (fromClass), else it is kept as ABAP like the ones above. And a
        // literal that names a path stays a value of the design only where
        // the design may write client-> for it
        if (a.key !== 'b' && (a.text === undefined || a.text.includes('/'))) bound.push({ ...keptAs(a), literal: a.text !== undefined });
      }
    }
    if (kept.length || bound.length) { attrs.push(`${RAW_MARK}="${raw.length}"`); raw.push({ control: tag, attrs: kept, bound }); }
    const pad = '  '.repeat(depth);
    const open = `${pad}<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}`;
    if (!node.children.length) { lines.push(`${open}/>`); return; }
    lines.push(`${open}>`);
    for (const ch of node.children) emit(ch, depth + 1, here);
    lines.push(`${pad}</${tag}>`);
  }
}

// ------------------------------------------------------------- the data

const SCALAR = [
  [/^string$/i, 'string'], [/^c(\s+LENGTH\s+\d+)?$/i, 'string'], [/^n(\s+LENGTH\s+\d+)?$/i, 'string'],
  [/^i$/i, 'int'], [/^int[48]$/i, 'int'],
  [/^p(\s+LENGTH\s+\d+)?(\s+DECIMALS\s+\d+)?$/i, 'decimal'], [/^f$/i, 'decimal'], [/^decfloat(16|34)$/i, 'decimal'],
  [/^(abap_bool|abap_boolean|xsdboolean|xsd_boolean)$/i, 'bool'],
  [/^d$/i, 'date'], [/^t$/i, 'time'],
];

function scalarType(abap) {
  const t = abap.trim();
  for (const [re, type] of SCALAR) if (re.test(t)) return type;
  return null;
}

// the elements of `DATA a TYPE x.` and `DATA: a TYPE x, b TYPE y.` alike
function elementsOf(text, keyword) {
  const m = new RegExp(`^\\s*${keyword}\\s*:?\\s*([\\s\\S]*)\\.$`, 'i').exec(text);
  if (!m) return null;
  // split at the commas outside the literals: `Walldorf, DE` is one value
  const body = m[1];
  const lit = maskSource(body);
  const out = [];
  let from = 0;
  for (let i = 0; i <= body.length; i++) {
    if (i === body.length || lit[i] === ',') { out.push(body.slice(from, i).trim()); from = i + 1; }
  }
  return out.filter(Boolean);
}

// The definition of the class that builds the view, as its match (index, and
// the name in [1]): a source may hold a helper class in front of it, and a
// `CLASS lcl_x DEFINITION DEFERRED.` announces one and defines none. The
// first definition where no implementation holds the chain
function appClass(mask) {
  const defs = [...mask.matchAll(/\bCLASS\s+(\S+)\s+DEFINITION\b(?!\s+(?:DEFERRED|LOAD|LOCAL\s+FRIENDS)\b)/gi)];
  const chain = mask.toLowerCase().indexOf(FACTORY);
  const impl = [...mask.slice(0, Math.max(chain, 0)).matchAll(/\bCLASS\s+(\S+)\s+IMPLEMENTATION\b/gi)].pop();
  return (impl && defs.find((d) => d[1].toLowerCase() === impl[1].toLowerCase())) || defs[0] || null;
}

// The attributes of the PUBLIC SECTION, with the structures the TYPES
// declare; what the editor cannot type is listed in `skipped`
export function readPublicSection(source) {
  const mask = maskSource(source);
  const def = appClass(mask);
  if (!def) return null;
  const pub = /\bPUBLIC\s+SECTION\s*\./i.exec(mask.slice(def.index));
  if (!pub) return null;
  const from = def.index + pub.index + pub[0].length;
  const rest = mask.slice(from);
  const endRe = /\b(PROTECTED\s+SECTION|PRIVATE\s+SECTION|ENDCLASS)\b/i;
  const endM = endRe.exec(rest);
  const to = endM ? from + endM.index : mask.length;
  // where a new declaration goes: the start of the line that ends the section
  const insertAt = source.lastIndexOf('\n', to - 1) + 1;

  const structures = new Map(); // NAME -> [{ name, type }] (type: abap text)
  const tableTypesByName = new Map(); // NAME -> row type name
  const attributes = [];
  const declared = [];
  const skipped = [];
  // a structure type that is open (TYPES BEGIN OF ... END OF), and a
  // structure that is declared as data (DATA BEGIN OF ... END OF): `depth`
  // counts the ones nested in it
  let open = null;
  let struct = null;
  for (const st of statementsOf(mask, from, to)) {
    // the statement without its comments (blank on the mask) and its
    // pragmas (##NEEDED), literals kept
    const pragmas = [...mask.slice(st.start, st.end).matchAll(/##\w+(\[\w*\])?/g)].map((m) => [st.start + m.index, st.start + m.index + m[0].length]);
    let text = '';
    for (let i = st.start; i < st.end; i++) text += mask[i] === ' ' || pragmas.some(([a, b]) => i >= a && i < b) ? ' ' : source[i];
    text = oneLine(text).replace(/ \.$/, '.');
    const types = elementsOf(text, 'TYPES');
    if (types) {
      for (const el of types) {
        const begin = /^BEGIN OF (\w+)$/i.exec(el);
        const end = /^END OF (\w+)$/i.exec(el);
        // a structure inside the structure: more than the Data tab's fields
        if (begin) { if (open) { open.partial = true; open.depth += 1; } else open = { name: begin[1].toUpperCase(), fields: [], depth: 1 }; continue; }
        if (end) {
          if (open && (open.depth -= 1) === 0) { structures.set(open.name, open.partial ? null : open.fields); open = null; }
          continue;
        }
        const comp = /^(\w+) TYPE (.+)$/i.exec(el);
        if (!comp) { if (open) open.partial = true; continue; }
        if (open) open.fields.push({ name: comp[1], type: comp[2] });
        else {
          const tab = /^(?:STANDARD |SORTED |HASHED )?TABLE OF (\w+)/i.exec(comp[2]);
          if (tab) tableTypesByName.set(comp[1].toUpperCase(), tab[1].toUpperCase());
        }
      }
      continue;
    }
    // INCLUDE TYPE inside an open structure: components the TYPES do not show
    if (open && /^INCLUDE\b/i.test(text)) { open.partial = true; continue; }
    for (const kind of ['DATA', 'CLASS-DATA', 'CONSTANTS']) {
      for (const el of elementsOf(text, kind) || []) declare(el, kind);
    }
  }
  return { attributes, declared, skipped, insertAt };

  // One element of a DATA, CLASS-DATA or CONSTANTS statement. Every name it
  // declares is in `declared` - the class has it, the editor must not
  // declare it again; an attribute the Data tab has a type for is one of
  // the design, every other is `skipped`, the class's own
  function declare(el, kind) {
    const begin = /^BEGIN OF (\w+)/i.exec(el);
    if (begin) { if (struct) struct.depth += 1; else struct = { name: begin[1].toLowerCase(), depth: 1 }; return; }
    if (/^END OF \w+/i.test(el)) {
      if (struct && (struct.depth -= 1) === 0) {
        declared.push(struct.name);
        if (kind !== 'CONSTANTS') skipped.push({ name: struct.name, type: 'a structure' });
        struct = null;
      }
      return;
    }
    // a component of the structure that is open, not an attribute
    if (struct) return;
    const word = /^\w+/.exec(el);
    if (!word) return;
    const name = word[0].toLowerCase();
    declared.push(name);
    if (kind === 'CONSTANTS') return;
    const m = /^(\w+) TYPE (.+?)(?: VALUE (.+?))?(?: READ-ONLY)?$/i.exec(el);
    const attr = kind === 'DATA' && m ? attributeOf(name, m[2]) : null;
    if (attr) {
      if (m[3] && attr.type !== 'table') attr.value = seedValue(attr.type, m[3]) ?? '';
      attributes.push(attr);
      return;
    }
    const type = m ? m[2] : el.slice(word[0].length).trim() || 'c';
    skipped.push({ name, type: kind === 'CLASS-DATA' ? `${type}, static` : type });
  }

  function attributeOf(name, type) {
    const scalar = scalarType(type);
    if (scalar) return { name, type: scalar, value: '' };
    let row = null;
    const tab = /^(?:STANDARD |SORTED |HASHED )?TABLE OF (\w+)(?:\s+WITH\b.*)?$/i.exec(type.trim());
    if (tab) row = tab[1].toUpperCase();
    else if (tableTypesByName.has(type.trim().toUpperCase())) row = tableTypesByName.get(type.trim().toUpperCase());
    if (!row) return null;
    const fields = fieldsOf(row, new Set());
    if (!fields) return null;
    return { name, type: 'table', fields, rows: [] };
  }

  function fieldsOf(structName, seen) {
    const comps = structures.get(structName);
    if (!comps || seen.has(structName)) return null;
    seen.add(structName);
    const fields = [];
    for (const c of comps) {
      const scalar = scalarType(c.type);
      if (scalar) { fields.push({ name: c.name.toUpperCase(), type: scalar }); continue; }
      const tab = /^(?:STANDARD |SORTED |HASHED )?TABLE OF (\w+)(?:\s+WITH\b.*)?$/i.exec(c.type.trim());
      const sub = tab ? fieldsOf(tab[1].toUpperCase(), seen) : null;
      if (!sub) return null;
      fields.push({ name: c.name.toUpperCase(), type: 'table', fields: sub });
    }
    return fields;
  }
}

// an ABAP operand as the data panel's value of that type, or undefined
function seedValue(type, operand) {
  const op = operand.trim();
  // one literal, or the pieces a long text or a line break is written in
  const lit = literalText(op) ?? concatText(maskSource(op), op, 0, op.length);
  switch (type) {
    case 'string': return lit;
    case 'int': return /^-?\d+$/.test(op) ? op : lit !== undefined && /^-?\d+$/.test(lit) ? lit : undefined;
    case 'decimal': {
      const t = lit !== undefined ? lit : op;
      return /^-?\d+(\.\d+)?$/.test(t) ? t : undefined;
    }
    case 'bool':
      if (/^abap_true$/i.test(op) || lit === 'X') return true;
      if (/^(abap_false|space)$/i.test(op) || lit === '' || lit === ' ') return false;
      return undefined;
    // the initial date and time are no value: what a row leaves empty, the
    // class writes as '00000000' to keep its columns, and abap2UI5 sends ''
    case 'date': return lit !== undefined && /^\d{8}$/.test(lit) ? (lit === '00000000' ? '' : `${lit.slice(0, 4)}-${lit.slice(4, 6)}-${lit.slice(6)}`) : undefined;
    case 'time': return lit !== undefined && /^\d{6}$/.test(lit) ? (lit === '000000' ? '' : `${lit.slice(0, 2)}:${lit.slice(2, 4)}:${lit.slice(4)}`) : undefined;
    default: return undefined;
  }
}

// The seeds of the attributes: `name = operand.` for a scalar, `name =
// VALUE #( ( f = v ... ) ... ).` for a table, or its rows added one by one
// (APPEND, INSERT ... INTO TABLE) - read from model_init when the class has
// one, else from the whole implementation
export function readSeeds(source, attributes) {
  const mask = maskSource(source);
  const name = (appClass(mask) || [])[1];
  const impl = [...mask.matchAll(/\bCLASS\s+(\S+)\s+IMPLEMENTATION\s*\./gi)].find((m) => !name || m[1].toLowerCase() === name.toLowerCase());
  let from = impl ? impl.index : 0;
  const endclass = /\bENDCLASS\s*\./i.exec(mask.slice(from));
  let to = impl && endclass ? from + endclass.index : mask.length;
  const init = /\bMETHOD\s+model_init\s*\./i.exec(mask.slice(from, to));
  if (init) {
    from += init.index + init[0].length;
    const end = /\bENDMETHOD\s*\./i.exec(mask.slice(from));
    if (end) to = from + end.index;
  }
  const byName = new Map(attributes.map((a) => [a.name, a]));
  const notes = [];
  // the 7.02 form of the rows: fields set on a work area, the work area
  // APPENDed to the table (or to a table field of an outer work area),
  // CLEARed for the next row (one that is not keeps its fields, as ABAP
  // does) - kept as operands until the APPEND to the attribute says which
  // fields, and so which types, they are
  const work = new Map();
  const workArea = (name) => { if (!work.has(name)) work.set(name, {}); return work.get(name); };
  // rows added one by one belong to what the app starts with in model_init,
  // or in the method that fills the table - an event that adds a row does not
  let method = 1;
  const startsWith = (attr) => (attr.seeded ? attr.seeded === method : !!init);
  // how many loops are open: what one adds is no row of literals
  let loops = 0;
  const looped = new Set();
  const inLoop = (attr) => {
    if (loops && !looped.has(attr)) { looped.add(attr); notes.push(`${attr.name}: a loop adds rows to it, they are left out`); }
    return loops > 0;
  };
  for (const st of statementsOf(mask, from, to)) {
    const text = mask.slice(st.start, st.end);
    if (/^\s*METHOD\s/i.test(text)) { method += 1; loops = 0; continue; }
    if (/^\s*(LOOP|DO|WHILE)\b/i.test(text)) { loops += 1; continue; }
    if (/^\s*(ENDLOOP|ENDDO|ENDWHILE)\b/i.test(text)) { loops -= 1; continue; }
    const field = /^\s*(\w+)-(\w+)\s*=(?!=)/.exec(text);
    if (field && !byName.has(field[1].toLowerCase())) {
      const area = workArea(field[1].toLowerCase());
      const key = field[2].toUpperCase();
      // row-f = row-f && ...: a long text, set in several statements
      const more = /^\s*(\w+-\w+)\s*=\s*\1\s*&&/i.exec(text);
      if (more && typeof area[key] === 'string') area[key] += ` && ${source.slice(st.start + more[0].length, st.end - 1)}`;
      else area[key] = source.slice(st.start + field[0].length, st.end - 1);
      continue;
    }
    // APPEND VALUE #( a = 1 ) TO t_rows, INSERT ... INTO TABLE t_rows
    const added = /^\s*(?:APPEND\s+VALUE\s+(?:#|\w+)\s*(\([\s\S]*\))\s+TO|INSERT\s+VALUE\s+(?:#|\w+)\s*(\([\s\S]*\))\s+INTO\s+TABLE)\s+(?:me->)?(\w+)\s*\.$/i.exec(text);
    if (added) {
      const attr = byName.get(added[3].toLowerCase());
      if (attr && attr.type === 'table' && startsWith(attr) && !inLoop(attr)) {
        const open = text.indexOf('(');
        const abap = `VALUE #( ${source.slice(st.start + open, st.start + open + (added[1] || added[2]).length)} )`;
        attr.rows.push(...(valueRows(maskSource(abap), abap, 0, abap.length, attr.fields, attr.name, notes) || []));
      }
      continue;
    }
    const append = /^\s*(?:APPEND\s+(\w+)\s+TO|INSERT\s+(\w+)\s+INTO\s+TABLE)\s+(?:me->)?(\w+)(?:-(\w+))?\s*\.$/i.exec(text);
    if (append) {
      const insert = !append[1];
      append.splice(1, 2, append[1] || append[2]);
      const row = workArea(append[1].toLowerCase());
      const target = append[2].toLowerCase();
      const attr = byName.get(target);
      if (attr && !append[3] && attr.type === 'table') {
        if ((startsWith(attr) || (!attr.seeded && !insert)) && !inLoop(attr)) attr.rows.push(workRow(row, attr.fields, attr.name, notes));
      } else if (!attr && append[3]) {
        const outer = workArea(target);
        const key = append[3].toUpperCase();
        if (!Array.isArray(outer[key])) outer[key] = [];
        outer[key].push(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Array.isArray(v) ? [...v] : v])));
      }
      continue;
    }
    const clear = /^\s*CLEAR\b\s*:?([\w\s,-]+)\.$/i.exec(text);
    if (clear) {
      for (const [area, part] of clear[1].split(',').map((c) => c.trim().split('-'))) {
        if (byName.has(area.toLowerCase())) continue;
        if (part) delete workArea(area.toLowerCase())[part.toUpperCase()];
        else work.set(area.toLowerCase(), {});
      }
      continue;
    }
    const m = /^\s*(?:me->|DATA\(\s*)?(\w+)(?:\s*\))?\s*=(?!=)/i.exec(text);
    if (!m) continue;
    const attr = byName.get(m[1].toLowerCase());
    // name = name && ...: a long text, set in several statements
    const more = /^\s*(?:me->)?(\w+)\s*=\s*(?:me->)?\1\s*&&/i.exec(text);
    if (more && attr && attr.type === 'string' && attr.seeded === 'text') {
      const rest = seedValue('string', source.slice(st.start + more[0].length, st.end - 1));
      if (rest === undefined) notes.push(`${attr.name}: a part of its value is not a literal, the sample value is without it`);
      else attr.value += rest;
    }
    const valueAt = st.start + m[0].length;
    const valueEnd = st.end - 1;
    // a work area filled in one go: ls_row = VALUE #( a = 1 b = `x` )
    if (!attr) { work.set(m[1].toLowerCase(), operandsOf(mask, source, valueAt, valueEnd)); continue; }
    if (attr.seeded) continue;
    if (attr.type !== 'table') {
      const v = seedValue(attr.type, source.slice(valueAt, valueEnd));
      if (v === undefined) notes.push(`${attr.name}: its value is not a literal, the sample value stays empty`);
      else { attr.value = v; attr.seeded = 'text'; continue; }
    } else {
      const rows = valueRows(mask, source, valueAt, valueEnd, attr.fields, attr.name, notes);
      if (rows) attr.rows = rows;
    }
    attr.seeded = method;
  }
  for (const a of attributes) delete a.seeded;
  return notes;
}

// the operands of a VALUE #( a = 1 b = `x` ) by field, {} for any other ABAP
function operandsOf(mask, source, from, to) {
  const out = {};
  const head = /^\s*VALUE\s+(?:#|\w+)\s*\(/i.exec(mask.slice(from, to));
  if (!head) return out;
  const close = closingParen(mask, from + head[0].length - 1, to);
  const a = from + head[0].length;
  const marks = [...mask.slice(a, close).matchAll(/\s(\w+)\s*=(?![=>])/g)].filter((m) => !/\([^)]*$/.test(flat(mask.slice(a, a + m.index))));
  marks.forEach((m, i) => { out[m[1].toUpperCase()] = source.slice(a + m.index + m[0].length, i + 1 < marks.length ? a + marks[i + 1].index : close); });
  return out;
}

// a work area of the 7.02 form (field -> operand, or -> the work areas
// APPENDed to that table field) as a row of the data panel
function workRow(area, fields, where, notes) {
  const row = {};
  for (const [name, value] of Object.entries(area)) {
    const field = (fields || []).find((f) => f.name === name);
    if (!field) { notes.push(`${where}-${name}: no such field`); continue; }
    if (Array.isArray(value)) {
      if (field.type === 'table') row[name] = value.map((sub) => workRow(sub, field.fields, `${where}-${name}`, notes));
      else notes.push(`${where}-${name}: not a table field, its value is left out`);
      continue;
    }
    if (field.type === 'table') { notes.push(`${where}-${name}: a table field set to a value, left out`); continue; }
    const v = seedValue(field.type, value);
    if (v === undefined) notes.push(`${where}-${name}: not a literal, left empty`);
    else row[name] = v;
  }
  return row;
}

// a piece of the mask without the parentheses that are closed in it
function flat(mask) {
  let out = mask;
  for (let was = ''; was !== out;) { was = out; out = out.replace(/\([^()]*\)/g, ''); }
  return out;
}

// VALUE #( ( a = 1 b = `x` ) ( ... ) ) -> rows; a field that is itself a
// VALUE #( ) is a nested table
function valueRows(mask, source, from, to, fields, where, notes) {
  const head = /^\s*VALUE\s+(?:#|\w+)\s*\(/i.exec(mask.slice(from, to));
  if (!head) { notes.push(`${where}: its rows are not a VALUE #( ) of literals, the sample rows stay empty`); return null; }
  const open = from + head[0].length - 1;
  const close = closingParen(mask, open, to + 1);
  if (close < 0) return null;
  const rows = [];
  let at = open + 1;
  while (at < close) {
    if (mask[at] === '(') {
      const rc = closingParen(mask, at, close);
      if (rc < 0) break;
      rows.push(rowOf(at + 1, rc));
      at = rc + 1;
    } else if (/\s/.test(mask[at])) at += 1;
    else {
      // `LET`, `BASE`, a `FOR` - not a row
      notes.push(`${where}: the VALUE #( ) has more than rows of literals, that part is left out`);
      break;
    }
  }
  return rows;

  function rowOf(a, b) {
    const row = {};
    let p = a;
    while (p < b) {
      const m = /^\s*(\w+)\s*=(?!=)\s*/.exec(mask.slice(p, b));
      if (!m) break;
      const fieldName = m[1].toUpperCase();
      p += m[0].length;
      const field = fields.find((f) => f.name === fieldName);
      let end;
      if (/^VALUE\s+(?:#|\w+)\s*\(/i.test(mask.slice(p, b))) {
        const o = mask.indexOf('(', p);
        end = closingParen(mask, o, b) + 1;
        if (field && field.type === 'table') row[fieldName] = valueRows(mask, source, p, end, field.fields || [], `${where}-${fieldName}`, notes) || [];
        else notes.push(`${where}-${fieldName}: not a table field, its value is left out`);
      } else {
        // the operand runs up to the next `name =` at this level - not one
        // in the parentheses of a call - or the end
        const next = [...mask.slice(p, b).matchAll(/\s\w+\s*=(?![=>])/g)].find((m) => !/\([^)]*$/.test(flat(mask.slice(p, p + m.index))));
        end = next ? p + next.index : b;
        if (field && field.type !== 'table') {
          const v = seedValue(field.type, source.slice(p, end));
          if (v === undefined) notes.push(`${where}-${fieldName}: not a literal, left empty`);
          else row[fieldName] = v;
        } else if (!field) notes.push(`${where}-${fieldName}: no such field`);
      }
      p = end;
    }
    return row;
  }
}

// ------------------------------------------------------------- the import

// The design an app class describes, and what the import could not take
// along. `base` is the design the result starts from (its className is
// replaced, its description emptied, its attributes are those of the class).
export function fromClass(source, base) {
  const src = String(source).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const chain = readViewChain(src);
  if (!chain.ok) throw new Error(chain.why);
  const { root } = chain;
  // whatever prefix the class gave sap.ui.core.mvc - none, when it is the default
  const viewNs = (root.attrs.find((a) => a.name === (root.ns ? `xmlns:${root.ns}` : 'xmlns')) || {}).text;
  if (root.name !== 'View' || (root.ns !== 'mvc' && viewNs !== 'sap.ui.core.mvc')) throw new Error(`The chain builds ${chain.root.ns ? `${chain.root.ns}:` : ''}${chain.root.name}, not an mvc:View - the editor edits views (a popup or fragment is not one).`);
  const pub = readPublicSection(src);
  if (!pub) throw new Error('No class definition with a PUBLIC SECTION in this source.');
  const masked = maskSource(src);
  const design = base;
  design.className = appClass(masked)[1].toUpperCase();
  // the description is the abapGit sidecar's, which a .clas.abap does not carry
  design.description = '';
  design.attributes = pub.attributes;
  // a class without inline declarations (and constructor expressions, and
  // empty keys) that declares its builder is the 7.02 form (src/abap.js) - and stays 7.02 when it is generated anew
  design.release = /\bDATA\b[^.]*\sTYPE\s+REF\s+TO\s+z2ui5_cl_ui5_view_builder\b/i.test(masked) && !/\b(?:DATA|FINAL)\s*\(|#\s*\(|\bEMPTY\s+KEY\b/i.test(masked) ? '702' : '';
  const seedNotes = readSeeds(src, design.attributes);
  const dropped = [];
  const raws = [];
  const xml = chainToXml(chain.root, raws, dropped);
  const rawById = {};
  const boundById = {};
  fromXml(xml, design, {
    events: true,
    skipAttrs: [RAW_MARK],
    onNode: (el, node) => {
      if (el.attrs[RAW_MARK] === undefined) return;
      const r = raws[Number(el.attrs[RAW_MARK])];
      if (r.attrs.length) rawById[node.id] = r.attrs;
      if (r.bound.length) boundById[node.id] = r;
    },
  });
  // What ABAP bound stays a value of the design only when the design binds
  // the same attributes again: client->_bind( name ) of an attribute the
  // Data tab has, an expression over such attributes. A binding of
  // anything else - a structure's component, an attribute of a type the
  // Data tab has not, a path in a binding the editor takes for text - would
  // go out as a literal path, and the class would no longer send the data:
  // it is kept as ABAP
  // A prefixed attribute carries the prefix its author gave the namespace;
  // the design - and the view that is written - has its own for it (the
  // catalogue's `core`, whatever the class called it): the name the
  // attribute has there. A namespace the design writes without a prefix
  // (sap.m) keeps the author's, declared beside it
  const uriOf = {};
  for (const a of chain.root.attrs) if (/^xmlns:/.test(a.name) && a.text !== undefined) uriOf[a.name.slice(6)] = a.text;
  const designName = (name) => {
    const colon = name.indexOf(':');
    const uri = colon < 0 ? undefined : uriOf[name.slice(0, colon)];
    if (!uri) return name;
    let prefix = prefixFor(design, uri, name.slice(0, colon));
    if (!prefix) {
      prefix = name.slice(0, colon);
      while (namespaceUri(design, prefix) !== undefined && namespaceUri(design, prefix) !== uri) prefix += '_';
      design.namespaces[prefix] = uri;
    }
    return `${prefix}:${name.slice(colon + 1)}`;
  };
  const client = clientInScope(src, chain.start);
  walk(design.root, (n) => {
    const r = boundById[n.id];
    for (const b of r ? r.bound : []) {
      const name = designName(b.name);
      const value = n.props[name];
      const writes = value && ['b', 'x'].includes(value.m) ? boundPaths(valueOperand(value, design)) : '';
      // a literal: the design's to write, bindings and all - unless the
      // class has no `client` there to bind with
      if (b.literal ? client || !writes : value && writes === boundPaths(b.abap)) continue;
      delete n.props[name];
      delete b.literal;
      r.attrs.push(b);
      rawById[n.id] = r.attrs;
    }
    return true;
  });
  // a kept attribute under the prefix the written view declares - or it
  // would name a prefix nothing declares
  for (const list of Object.values(rawById)) for (const a of list) a.name = designName(a.name);
  const kept = raws.flatMap((r) => r.attrs.map((a) => ({ control: r.control, attr: a.name, abap: a.abap })));
  // what the view's report counted of the values that are now kept as ABAP
  const viewReport = importReport();
  const expressions = [];
  walk(design.root, (n) => { for (const v of Object.values(n.props)) if (v && v.m === 'x') expressions.push(String(v.v)); return true; });
  const unresolvedNow = viewReport.unresolved.filter((u) => expressions.some((x) => new RegExp(`^\\{\\s*/${u.path}\\s*\\}$`, 'i').test(x)));
  const report = {
    ...viewReport,
    unresolved: unresolvedNow,
    expressions: expressions.length - expressions.filter((x) => /^\{\s*\/[A-Za-z0-9_]+\s*\}$/.test(x)).length,
    kept, dropped, seeds: seedNotes, skipped: pub.skipped,
    // the comments between the calls of the chain: the chain is written
    // anew, call by call, and has no place for them
    comments: src.slice(chain.start, chain.end).split('\n').filter((line, i, lines) => {
      const from = chain.start + lines.slice(0, i).join('\n').length + (i ? 1 : 0);
      for (let at = 0; at < line.length; at++) if (masked[from + at] === ' ' && !/\s/.test(line[at])) return true;
      return false;
    }).length,
  };
  design.abap = {
    source: src,
    chain: { start: chain.start, end: chain.end, indent: chain.indent, variable: chain.variable, ...(chain.head ? { head: chain.head } : {}) },
    declared: pub.declared,
    insertAt: pub.insertAt,
    raw: rawById,
  };
  lastClassReport = report;
  return design;
}

let lastClassReport = null;

// What the last fromClass( ) left out: the view's report (fromXml) plus
//   kept:    [{ control, attr, abap }]   attributes the editor cannot edit, kept as raw ABAP and written back
//   dropped: [{ control, attr, abap }]   attributes of the View the generator writes on its own - not written back
//   skipped: [{ name, type }]            public attributes of a type the data panel has not
//   seeds:   [text]                      sample values that were not literals
//   comments: n                          lines of the view chain with a comment - not written back
export function classReport() {
  return lastClassReport;
}

// ------------------------------------------------------------- the export

// where a new attribute's declaration goes and what it says - the table
// key as src/abap.js writes it for the release (7.02 has no EMPTY KEY)
// `taken`: the names the class uses already, lower case - a row type takes
// a free one (ty_s_rows is what the class may well have: a table renamed on
// the Data tab is declared anew beside the one the class keeps)
function declarations(attrs, release, taken = new Set()) {
  const tableKey = release === '702' ? 'WITH DEFAULT KEY' : 'WITH EMPTY KEY';
  const L = [];
  for (const t of attrs.filter((a) => a.type === 'table')) {
    const names = new Map();
    const nameOf = (path) => {
      const key = path.join('/');
      if (!names.has(key)) {
        const wanted = typeName(t, path);
        let name = wanted;
        for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${wanted.slice(0, 30 - `_${i}`.length)}_${i}`;
        taken.add(name.toLowerCase());
        names.set(key, name);
      }
      return names.get(key);
    };
    for (const ty of tableTypes(t)) {
      L.push('    TYPES:');
      L.push(`      BEGIN OF ${nameOf(ty.path)},`);
      const w = Math.max(...ty.fields.map((f) => f.name.length));
      for (const f of ty.fields) L.push(`        ${f.name.toLowerCase().padEnd(w)} TYPE ${f.type === 'table' ? `STANDARD TABLE OF ${nameOf([...ty.path, f.name])} ${tableKey}` : abapType(f.type)},`);
      L.push(`      END OF ${nameOf(ty.path)}.`);
    }
    L.push(`    DATA ${t.name} TYPE STANDARD TABLE OF ${nameOf([])} ${tableKey}.`);
  }
  for (const a of attrs.filter((a) => a.type !== 'table')) L.push(`    DATA ${a.name} TYPE ${abapType(a.type)}.`);
  return L;
}

// The CASE statements on client->get_event( ): { at, whens, others, end } as
// offsets, with the event names of its WHENs - not those of a CASE nested in
// one of its branches. Read by statement: CASE is a word inside others too
// (TRANSLATE ... TO UPPER CASE, FIND ... IGNORING CASE)
function eventCases(source) {
  const mask = maskSource(source);
  const out = [];
  const open = [];
  for (const st of statementsOf(mask)) {
    const text = mask.slice(st.start, st.end);
    const word = /^\s*(CASE|WHEN|ENDCASE)\b(\s+OTHERS\b)?/i.exec(text);
    if (!word) continue;
    const at = st.start + text.length - text.trimStart().length;
    const top = open[open.length - 1];
    if (/^CASE$/i.test(word[1])) {
      const ofEvents = /^\s*CASE\s+(me->)?client->get_event\(\s*\)\s*\.$/i.test(text);
      open.push({ ofEvents, at, whens: [], others: null, end: null, handled: [] });
    } else if (!top) continue;
    else if (/^ENDCASE$/i.test(word[1])) {
      top.end = at;
      if (top.ofEvents) out.push(top);
      open.pop();
    } else {
      top.whens.push(at);
      if (word[2] && top.others === null) top.others = at;
      // every literal of a WHEN statement: WHEN `SAVE` OR `CANCEL` handles both
      for (const lit of source.slice(st.start, st.end).matchAll(/([`'])([A-Za-z0-9_]+)\1/g)) top.handled.push(lit[2]);
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

// the events the opened class handles, or raises in its own view: a branch
// for one of its own would take it from wherever the author handles it (WHEN
// OTHERS, an IF on client->get_event( ), a constant) - read once per source
let eventsOf = { source: null, names: new Set() };
function ownEvents(source) {
  if (eventsOf.source === source) return eventsOf.names;
  const names = new Set();
  const mask = maskSource(source);
  const cases = eventCases(source);
  for (const c of cases) c.handled.forEach((name) => names.add(name));
  // no CASE client->get_event( ): any WHEN may be one of the events' (CASE lv_event)
  if (!cases.length) {
    for (const m of mask.matchAll(/\bWHEN\b[^.]*\./gi)) {
      for (const lit of source.slice(m.index, m.index + m[0].length).matchAll(/([`'])([A-Za-z0-9_]+)\1/g)) names.add(lit[2]);
    }
  }
  for (const m of source.matchAll(/check_on_event\(\s*([`'])([A-Za-z0-9_]+)\1\s*\)/gi)) if (mask[m.index] !== ' ') names.add(m[2]);
  const chain = readViewChain(source);
  const raised = (node) => {
    for (const a of node.attrs) { const v = attrValue(a); if (v && v.event) names.add(v.event); }
    node.children.forEach(raised);
  };
  if (chain.ok) raised(chain.root);
  eventsOf = { source, names };
  return names;
}

// the WHEN branch for an event the class does not handle yet, placed in the
// CASE client->get_event( ) before WHEN OTHERS, else before ENDCASE
function placeEvents(source, events) {
  const [found] = eventCases(source);
  if (!found) return { source, unplaced: events };
  const { at: caseAt, whens, others, end } = found;
  const lineStart = (i) => source.lastIndexOf('\n', i - 1) + 1;
  const indentAt = (i) => /^[ \t]*/.exec(source.slice(lineStart(i)))[0];
  const indent = others !== null ? indentAt(others) : whens.length ? indentAt(whens[0]) : `${indentAt(caseAt)}  `;
  const lines = events.flatMap((ev) => [`${indent}WHEN ${abapString(ev)}.`, `${indent}  client->message_toast_display( ${abapString(`${ev} - implement me in on_event`)} ).`]);
  // the start of the line of WHEN OTHERS / ENDCASE, so its indentation stays
  // its own - where something stands before it on that line, a line of its own
  const before = others !== null ? others : end;
  const at = lineStart(before);
  const shared = source.slice(at, before).trim() !== '';
  const text = shared
    ? `${source.slice(0, before).trimEnd()}\n${lines.join('\n')}\n${indentAt(before)}${source.slice(before)}`
    : `${source.slice(0, at)}${lines.join('\n')}\n${source.slice(at)}`;
  return { source: text, unplaced: [] };
}

// The class of a design: generated when the design was drawn here, the
// imported class with the regenerated chain when it came from one. With
// nodeIds per line (the code view's link to the canvas) and `notes` on what
// the patch could not place
export function classSource(design) {
  if (!design.abap || !design.abap.source) return { ...generateClassMap(design), notes: [] };
  const { source: orig, chain, declared, insertAt } = design.abap;
  const notes = [];
  // 1. the chain, in the house layout, over the range the old one occupied -
  // the raw attributes with their ABAP as it stands, which the chain writer
  // puts behind the attribute's name: on one line, as every call of the
  // chain - and where that line passes 255, in the lines its author wrote it
  // in, which the writer re-anchors
  let lines = viewChain(withRawAttributes(design), chain.indent);
  const tooLong = new Set(lines.flatMap((line, i) => (line.length > MAX_LINE && lines.nodeIds[i] ? [lines.nodeIds[i]] : [])));
  if (tooLong.size) lines = viewChain(withRawAttributes(design, tooLong), chain.indent);
  // the head of the chain is the author's: the variable they named, declared
  // inline (DATA(page) =) or before (page = on 7.02, or any release) - and
  // where the class renders the view from a variable a later statement of
  // the chain declared (page->stringify( )), that one: it is the only
  // variable the one statement written here declares
  const head = chain.head ? [null, chain.head] : /^\s*(DATA\(\s*\w+\s*\)|\w+)\s*=(?!=)/i.exec(maskSource(orig.slice(chain.start, chain.end)));
  if (head) lines[0] = lines[0].replace(/^(\s*)(?:DATA\(view\)|view)(?= = )/, `$1${head[1]}`);
  else if (chain.variable && chain.variable !== 'view') lines[0] = lines[0].replace(/^(\s*)DATA\(view\)/, `$1DATA(${chain.variable})`);
  const chainText = lines.join('\n');
  let out = orig.slice(0, chain.start) + chainText + orig.slice(chain.end);
  let chainLine = orig.slice(0, chain.start).split('\n').length - 1;
  // 2. attributes the editor added, declared at the end of the PUBLIC SECTION
  const known = new Set((declared || []).map((n) => n.toLowerCase()));
  const added = design.attributes.filter((a) => !known.has(a.name.toLowerCase()));
  if (added.length && insertAt != null && insertAt <= chain.start) {
    const decl = declarations(added, releaseOf(design), new Set(maskSource(orig).toLowerCase().match(/[a-z_][a-z0-9_]*/g) || []));
    const before = out.slice(0, insertAt);
    const blankBefore = /\n\n$/.test(before) || before === '';
    const text = (blankBefore ? '' : '\n') + decl.join('\n') + '\n\n';
    out = before + text + out.slice(insertAt);
    chainLine += text.split('\n').length - 1;
  } else if (added.length) {
    notes.push(`${added.length} attribute(s) could not be declared - add them to the PUBLIC SECTION by hand: ${added.map((a) => a.name).join(', ')}`);
  }
  // an attribute the class declares is the class's: what the Data tab
  // changed of its type or its fields is not written - said, so a field
  // bound here is not missed in the class
  const changed = changedDeclarations(design);
  if (changed.length) notes.push(`${changed.join(', ')}: the class declares ${changed.length === 1 ? 'it' : 'them'} - the type and the fields changed on the Data tab are not written, change the PUBLIC SECTION by hand`);
  const left = leftBehind(design);
  if (left.length) notes.push(`${left.join(', ')}: renamed or removed on the Data tab, but the class still declares ${left.length === 1 ? 'it' : 'them'} and its code uses ${left.length === 1 ? 'it' : 'them'} - change the class's code by hand`);
  // 3. events without a WHEN branch
  const handled = ownEvents(orig);
  const newEvents = collectEvents(design).filter((e) => !handled.has(e));
  if (newEvents.length) {
    const placed = placeEvents(out, newEvents);
    if (placed.unplaced.length) notes.push(`${placed.unplaced.length} event(s) have no on_event branch - the class has no CASE client->get_event( ) to put one in: ${placed.unplaced.join(', ')}`);
    else {
      const chainOffset = out.split('\n').slice(0, chainLine).join('\n').length;
      const insertedBefore = placed.source.length !== out.length && placed.source.slice(0, chainOffset) !== out.slice(0, chainOffset);
      if (insertedBefore) chainLine += placed.source.split('\n').length - out.split('\n').length;
    }
    out = placed.source;
  }
  // 4. the sample values: the editor writes no line of model_init
  const canvasOnly = canvasOnlyValues(design);
  if (canvasOnly.length) notes.push(`the sample values of ${canvasOnly.join(', ')} show on the canvas only - model_init is the class's own, set them there`);
  // a class renamed in the editor: its CLASS statements follow, or the file
  // name and the class inside it would differ - abapGit refuses that. Last,
  // because insertAt is an offset into the source as it came; a rename
  // changes no line, so the line map holds
  out = renameClass(out, design.className);
  if (!out.endsWith('\n')) out += '\n';
  const total = out.split('\n').length;
  const nodeIds = new Array(total).fill(null);
  lines.nodeIds.forEach((id, i) => { nodeIds[chainLine + i] = id; });
  return { source: out, nodeIds, notes };
}

// The attributes the opened class declares whose type or fields the Data
// tab has changed since: the export writes no declaration the class has
function changedDeclarations(design) {
  const shape = (a) => JSON.stringify([a.type, fieldShape(a.fields)]);
  const fieldShape = (fields) => (fields || []).map((f) => [String(f.name).toUpperCase(), f.type, f.type === 'table' ? fieldShape(f.fields) : null]);
  const was = new Map(sourceAttributes(design.abap.source).map((a) => [a.name.toLowerCase(), shape(a)]));
  // a name the class declares with a type the Data tab has not (a reference,
  // a constant), added there: as little written as a changed one
  for (const name of design.abap.declared || []) if (!was.has(name.toLowerCase())) was.set(name.toLowerCase(), null);
  return design.attributes.filter((a) => was.has(a.name.toLowerCase()) && was.get(a.name.toLowerCase()) !== shape(a)).map((a) => a.name);
}

// The attributes the editor adds to the opened class under a name the class
// has already: a method, or an attribute of another section - `known` are
// those the editor read from it, which it does not declare again
function takenNames(design) {
  const { source, declared } = design.abap;
  const mask = maskSource(source);
  const def = appClass(mask);
  const definition = def ? (/^[\s\S]*?\bENDCLASS\b/i.exec(mask.slice(def.index)) || [''])[0] : '';
  const taken = new Set();
  // a component between BEGIN OF and END OF is its structure's, not the class's
  let depth = 0;
  for (const { start, end } of statementsOf(definition)) {
    const m = /^\s*(?:CLASS-)?(?:DATA|METHODS|EVENTS|CONSTANTS|TYPES|ALIASES)\b(\s*:)?([\s\S]*)$/i.exec(definition.slice(start, end - 1));
    for (const part of m ? (m[1] ? m[2].split(',') : [m[2]]) : []) {
      const [, block, name] = /^\s*(?:(BEGIN|END)\s+OF\s+)?(\w+)/i.exec(part) || [];
      const opens = block && block.toUpperCase() === 'BEGIN';
      if (name && !depth && (opens || !block)) taken.add(name.toLowerCase());
      if (block) depth += opens ? 1 : -1;
    }
  }
  const known = new Set((declared || []).map((n) => n.toLowerCase()));
  return design.attributes.map((a) => a.name).filter((name) => !known.has(name.toLowerCase()) && taken.has(name.toLowerCase()));
}

// the attributes the PUBLIC SECTION of `source` declares, read once per source
let sectionOf = { source: null, attributes: [] };
function sourceAttributes(source) {
  if (sectionOf.source !== source) {
    const pub = readPublicSection(source);
    sectionOf = { source, attributes: pub ? pub.attributes : [] };
  }
  return sectionOf.attributes;
}

// The attributes whose sample values are not what the opened class seeds:
// one the editor added and gave a value, one whose value or rows were
// changed in the Data tab. The export leaves model_init to its author, so
// the canvas shows a model the class does not build - said, not hidden.
// What the class seeds is read from its source, once per source
let seeded = { source: null, model: {} };
function canvasOnlyValues(design) {
  const { source } = design.abap;
  if (seeded.source !== source) {
    const attributes = clone(sourceAttributes(source));
    readSeeds(source, attributes);
    seeded = { source, model: previewModel({ attributes }) };
  }
  const now = previewModel(design);
  return design.attributes.filter((a) => {
    const key = a.name.toUpperCase();
    const was = key in seeded.model ? seeded.model[key] : previewModel({ attributes: [{ ...a, value: '', rows: [] }] })[key];
    return JSON.stringify(now[key]) !== JSON.stringify(was);
  }).map((a) => a.name);
}

// Everything that stands between a design and a class that activates: what
// validate( ) finds in the design, and what only the written class shows -
// a line ABAP does not take. A control nested very deep leaves its line no
// room (the chain writer cuts a text, never a call or a binding), and so
// does an attribute kept as ABAP that is longer than a line
// `write`: the class of this very design, where the caller has it already
export function problems(design, write = () => classSource(design)) {
  const issues = validate(design);
  let written;
  try { written = write(); } catch (err) {
    issues.push({ level: 'error', text: `The class cannot be written: ${err.message}` });
    return issues;
  }
  if (design.abap && design.abap.source && !clientInScope(design.abap.source, design.abap.chain.start)) {
    const mask = maskCode(written.source).split('\n');
    const nodes = new Set(mask.flatMap((line, i) => (written.nodeIds[i] && /\bclient->/i.test(line) ? [written.nodeIds[i]] : [])));
    for (const node of nodes) issues.push({ level: 'error', text: 'The class has no `client` where it builds the view - a binding or an event set here is written as client->..., which does not compile there', node });
  }
  if (design.abap && design.abap.source) {
    for (const name of takenNames(design)) issues.push({ level: 'error', text: `Attribute ${name}: the class has a component of that name already - rename it` });
    for (const name of changedDeclarations(design)) issues.push({ level: 'warning', text: `${name}: the class declares it - its type and fields as changed here are not written, change the PUBLIC SECTION by hand` });
    for (const name of leftBehind(design)) issues.push({ level: 'warning', text: `${name}: renamed or removed on the Data tab, but the class still declares it and its code uses it - change the class's code by hand` });
  }
  for (const { line, length } of longLines(written.source)) {
    const node = written.nodeIds[line - 1] || undefined;
    issues.push({ level: 'error', text: `Line ${line} of the class has ${length} characters, ABAP takes ${MAX_LINE}${node ? ' - its control sits too deep in the view, or holds ABAP longer than a line' : ''}`, node });
  }
  const length = chainLength(written);
  if (length > MAX_STATEMENT) {
    issues.push({ level: releaseOf(design) === '702' ? 'error' : 'warning', text: `The view is one ABAP statement of ${length} characters, a system up to ABAP 7.40 takes ${MAX_STATEMENT} - take controls out or shorten their texts to activate the class there` });
  }
  return issues;
}

// The attributes of the opened class the Data tab has no longer - renamed
// there, or removed - that the class's own code uses (model_init seeds them,
// on_event reads them): the export renames nothing in that code, and what it
// does with the old name no longer reaches the view
function leftBehind(design) {
  const { source, chain } = design.abap;
  const now = new Set(design.attributes.map((a) => a.name.toLowerCase()));
  const gone = sourceAttributes(source).filter((a) => !now.has(a.name.toLowerCase()));
  if (!gone.length) return [];
  const mask = maskCode(source);
  const impl = /\bCLASS\s+\S+\s+IMPLEMENTATION\s*\./i.exec(mask);
  const from = impl ? impl.index : 0;
  const code = `${mask.slice(from, Math.max(from, chain.start))} ${mask.slice(Math.max(from, chain.end))}`;
  return gone.map((a) => a.name).filter((n) => new RegExp(`(?<![\\w-])${n}(?!\\w)`, 'i').test(code));
}

// What a system up to 7.40 takes in one statement ("greater than the allowed
// maximum length of 28 kilobytes"), blanks between the words counted once -
// abaplint's parser_error holds the same number. The chain is one statement,
// of a class opened with its view in several too
const MAX_STATEMENT = 28000;
function chainLength({ source, nodeIds }) {
  const chain = source.split('\n').slice(nodeIds.findIndex(Boolean), nodeIds.findLastIndex(Boolean) + 1).join('\n');
  return chain.length > MAX_STATEMENT ? oneLine(chain).length : 0;
}

// The class under its new name - only when the name differs, and in the
// case the author wrote it: `CLASS old DEFINITION` and `CLASS old
// IMPLEMENTATION`, and every other place the class names itself
// (NEW old( ), old=>c_name, TYPE REF TO old, CAST old( ... ) - in the
// expression of a string template too). Comments and literals stay as they
// are: a name in a text is not the editor's to change
function renameClass(source, className) {
  const mask = maskCode(source);
  const defM = appClass(mask);
  if (!defM) return source;
  const from = defM[1].toLowerCase();
  const to = className.toLowerCase();
  if (from === to) return source;
  // the whole name, and not a component or a member of that name (x-old,
  // x->old), nor a message class in MESSAGE e001(old)
  const re = new RegExp(`(?<![\\w/>~(-])${from.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![\\w/])`, 'gi');
  let out = '';
  let last = 0;
  for (const m of mask.matchAll(re)) {
    const name = source.slice(m.index, m.index + m[0].length);
    out += source.slice(last, m.index) + (name === name.toUpperCase() ? to.toUpperCase() : to);
    last = m.index + m[0].length;
  }
  return out + source.slice(last);
}

// The design with each kept raw attribute as a value of its own kind (`raw`,
// which the generator hands the chain writer as ABAP) - on the node it was
// read with, when that node is still there and the editor does not set the
// attribute itself. A copy: the design never holds such a value. `inLines`:
// the nodes whose raw attributes are written in their author's lines
function withRawAttributes(design, inLines = new Set()) {
  const raw = (design.abap && design.abap.raw) || {};
  if (!Object.keys(raw).length) return design;
  const copy = clone(design);
  walk(copy.root, (n) => {
    for (const a of raw[n.id] || []) {
      if (isSetValue(n.props[a.name]) || (n.events && n.events[a.name])) continue;
      n.props[a.name] = { m: 'raw', v: (inLines.has(n.id) && a.lines) || a.abap, key: a.key };
    }
    return true;
  });
  return copy;
}

export function generateClassSource(design) {
  return classSource(design).source;
}

// the abapGit files, with the imported class where the design came from one
export function classFiles(design) {
  const files = abapGitFiles(design);
  files[`src/${fileName(design.className, 'clas.abap')}`] = generateClassSource(design);
  return files;
}

// ------------------------------------------------------------- where a class comes from

const RAW_HOSTS = ['raw.githubusercontent.com', 'gist.githubusercontent.com'];

// The URL a class may be fetched from: this site, or GitHub's raw hosts; a
// github.com page URL (blob/raw) is translated to the raw host. Throws for
// anything else - the editor fetches on behalf of whoever opened the link
export function sourceUrl(raw, origin) {
  let url;
  try { url = new URL(raw, origin); } catch { throw new Error(`${raw} is not a URL`); }
  if (url.username || url.password) throw new Error('A link to a class carries no user name or password');
  if (url.hostname === 'github.com') {
    const m = /^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/.exec(url.pathname);
    if (m) url = new URL(`https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`);
  }
  if (origin && url.origin === new URL(origin).origin) return url.href;
  if (url.protocol === 'https:' && RAW_HOSTS.includes(url.hostname)) return url.href;
  throw new Error(`Classes are opened from ${RAW_HOSTS.join(' or ')} or from this site - not from ${url.hostname || url.protocol}`);
}

// ?class=zcl_my_app&repo=owner/repo[&ref=main][&path=src] -> the raw URL
// `.` and `..` walk up in a URL: no owner, branch or folder is called so
const isDots = (s) => /^\.\.?$/.test(s);
export function repoClassUrl(className, repo, ref = 'main', path = 'src') {
  const m = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(String(repo || '').trim());
  if (!m || m.slice(1).some(isDots)) throw new Error(`${repo} is not owner/repo`);
  if (!/^[A-Za-z0-9_/]+$/.test(className || '')) throw new Error(`${className} is not a class name`);
  const dir = String(path || '').replace(/^\/+|\/+$/g, '');
  // a branch like feature/x keeps its slashes; a namespaced class's file
  // name has # (fileName( ) writes / as #), which a URL takes as fragment
  const segments = (what, text) => {
    const parts = String(text).split('/');
    if (!parts.every((s) => s && !isDots(s))) throw new Error(`${text} is not a ${what}`);
    return parts.map(encodeURIComponent).join('/');
  };
  const refPath = segments('branch', ref);
  return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${refPath}/${dir ? `${segments('folder', dir)}/` : ''}${encodeURIComponent(fileName(className, 'clas.abap'))}`;
}
