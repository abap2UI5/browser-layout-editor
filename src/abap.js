// Design -> abap2UI5 app class.
//
// The class follows the canonical template of abap2UI5's app guide
// (docs/agents/building-apps.md in abap2UI5/abap2UI5): one class
// implementing z2ui5_if_app, main( ) as the ONE IF/ELSEIF dispatcher,
// bound data in the PUBLIC SECTION, view_display / on_event / model_init
// in call order and the last two only when the app has events / data.
// The view is one z2ui5_cl_ui5_view_builder chain in the house layout
// (the view-chain-layout rules): one call per line, four spaces per tree
// level, end( ) in the column of the ele( ) it closes, the v = column
// aligned across an attribute block.

import { NAMESPACES, splitType } from './catalog.js';
import { aggNames, collectEvents, typeName, tableTypes, isDirectAgg } from './model.js';
import { usedNamespaces, namespaceUri, XML_FORBIDDEN } from './xml.js';
import { writeChain, literalPieces } from './vendor/linter/chain-write.mjs';

export const MAX_LINE = 255;

// ------------------------------------------------------------- the release

// The ABAP release the class is written for. 7.40 and later (ABAP Cloud
// included) is the syntax of every abap2UI5 sample: inline declarations,
// string templates, VALUE #( ). 7.02 is the oldest release abap2UI5 runs
// on: explicit declarations at the top of a method, && for a text with a
// line break, a row variable appended per sample row, WITH DEFAULT KEY, a
// functional call compared with abap_true. The chain is the same in both -
// method chaining is 7.02. Stored in the design (`release`), so a saved
// design always gives the same class.
export const ABAP_RELEASES = { 740: 'ABAP 7.40 or later, ABAP Cloud', 702: 'ABAP 7.02' };

export function releaseOf(design) {
  return design && design.release === '702' ? '702' : '740';
}

// ------------------------------------------------------------- literals

// a text with a line break or a tab: a string template on 7.40, the
// literal pieces around the constants of cl_abap_char_utilities on 7.02
const CHAR_CONST = { '\r\n': 'cl_abap_char_utilities=>cr_lf', '\n': 'cl_abap_char_utilities=>newline', '\r': 'cl_abap_char_utilities=>cr_lf(1)', '\t': 'cl_abap_char_utilities=>horizontal_tab' };

// The characters XML 1.0 forbids (XML_FORBIDDEN) are never written:
// abap2UI5 drops the control characters on the way to the browser, in a
// source they are invisible, and half a surrogate pair is saved as U+FFFD -
// a character the view does not have

export function abapString(s, release) {
  const str = String(s ?? '').replace(XML_FORBIDDEN, '');
  if (/[\n\r\t]/.test(str)) {
    if (release === '702') return abapStringPieces(str, Infinity, release).join(' && ');
    return `|${str.replace(/[\\|{}]/g, '\\$&').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')}|`;
  }
  return '`' + str.replace(/`/g, '``') + '`';
}

// a long literal split into pieces joined with &&, so no line passes 255
function abapStringPieces(s, width, release) {
  const str = String(s ?? '').replace(XML_FORBIDDEN, '');
  if (/[\n\r\t]/.test(str)) {
    if (release !== '702') return templatePieces(str, width);
    return str.split(/(\r\n|[\n\r\t])/).filter(Boolean).flatMap((part) => (CHAR_CONST[part] ? [CHAR_CONST[part]] : abapStringPieces(part, width)));
  }
  // the width counts the text as written (a backtick is doubled), the two
  // delimiters on top of it
  return literalPieces(str, width + 2);
}

// a text with a line break on 7.40: string templates of at most `width`
// characters each, cut between two characters of the text so no escape
// is torn apart
function templatePieces(str, width) {
  const parts = [];
  let cur = '';
  let len = 2;
  for (const ch of str) {
    const esc = /[\\|{}\n\r\t]/.test(ch) ? 2 : 1;
    if (cur && len + esc > width) { parts.push(abapString(cur)); cur = ''; len = 2; }
    cur += ch;
    len += esc;
  }
  if (cur) parts.push(abapString(cur));
  return parts;
}

// A seed value too long for one line comes out of abapValue( ) as its
// pieces between markers; wrapPieces( ) puts every piece after the first
// on a line of its own, `&&` under the start of the value - wherever the
// value ended up in the line (a row of VALUE #( ), an assignment).
const PIECES = '\u0001';
const PIECE = '\u0002';

function wrapPieces(lines) {
  const out = [];
  const wrap = (line) => {
    const i = line.indexOf(PIECES);
    if (i < 0) { out.push(line); return; }
    const rest = line.slice(i + 1);
    const next = rest.indexOf(PIECES);
    const value = next < 0 ? rest : rest.slice(0, next);
    const tail = rest.slice(value.length);
    const segs = value.split(PIECE);
    const pad = ' '.repeat(Math.max(0, i - 3));
    if (segs.length === 1) { wrap(line.slice(0, i) + rest); return; }
    out.push(line.slice(0, i) + segs[0]);
    segs.slice(1, -1).forEach((seg) => out.push(`${pad}&& ${seg}`));
    wrap(`${pad}&& ${segs[segs.length - 1]}${tail}`);
  };
  lines.forEach(wrap);
  return out;
}

// A statement of some hundred operands joined with && does not compile on
// 7.02 - 82 are known to, 311 are known not to (`operands` in abap2UI5's
// own abapGit gate), and a text takes two for every line break there. A
// longer one is set in several statements: name = a && b. name = name && c.
const MAX_OPERANDS = 80;

function operandGroups(target, pieces) {
  const groups = [pieces.slice(0, MAX_OPERANDS)];
  for (let i = MAX_OPERANDS; i < pieces.length; i += MAX_OPERANDS - 1) groups.push([target, ...pieces.slice(i, i + MAX_OPERANDS - 1)]);
  return groups;
}

export function abapType(type) {
  switch (type) {
    case 'string': return 'string';
    case 'int': return 'i';
    case 'decimal': return 'p LENGTH 16 DECIMALS 2';
    case 'bool': return 'abap_bool';
    case 'date': return 'd';
    case 'time': return 't';
    default: throw new Error(`no ABAP type for ${type}`);
  }
}

// a seed value as an ABAP operand, or null when it is the initial value
export function abapValue(type, v, release) {
  if (v === undefined || v === null || v === '') return null;
  switch (type) {
    case 'string': {
      const pieces = abapStringPieces(v, 120, release);
      return pieces.length === 1 ? pieces[0] : PIECES + pieces.join(PIECE);
    }
    case 'int': {
      // the digits as typed (no exponent, however long); checkValue( ) warns
      // about a number outside the range of type i
      const t = String(v).trim();
      if (/^[-+]?\d+$/.test(t)) { const b = BigInt(t); return b === 0n ? null : String(b); }
      const n = parseInt(t, 10);
      return Number.isFinite(n) && n !== 0 ? String(n) : null;
    }
    case 'decimal': {
      // every number the field takes - .5 and 1e3 too - as ABAP writes it
      const t = String(v).trim();
      const n = Number(t);
      if (t === '' || !Number.isFinite(n) || n === 0) return null;
      if (/^-?\d+(\.\d+)?$/.test(t)) return `'${t}'`;
      if (Math.abs(n) < 1e21) return `'${n.toFixed(2)}'`;
      // toFixed( ) writes 1e21 and above with an exponent, which ABAP does
      // not read into a packed number: the digits as typed, the point moved
      return `'${expandExponent(t) ?? `${BigInt(n)}.00`}'`;
    }
    case 'bool': return v === true || v === 'true' || v === 'X' ? 'abap_true' : null;
    case 'date': {
      const d = String(v).replace(/-/g, '');
      return /^\d{8}$/.test(d) && d !== '00000000' ? `'${d}'` : null;
    }
    case 'time': {
      const t = String(v).replace(/:/g, '');
      return /^\d{6}$/.test(t) && t !== '000000' ? `'${t}'` : /^\d{4}$/.test(t) ? `'${t}00'` : null;
    }
    default: return null;
  }
}

// 2.5e22 as 25000000000000000000000.00, exactly as typed - null when the
// text is no exponent or leaves more than two decimals
function expandExponent(t) {
  const m = /^([-+]?)(\d*)(?:\.(\d*))?e([-+]?\d+)$/i.exec(t);
  if (!m) return null;
  const digits = (m[2] || '') + (m[3] || '');
  const point = (m[2] || '').length + Number(m[4]);
  if (point < 0 || digits.length - point > 2) return null;
  const int = (digits + '0'.repeat(Math.max(0, point - digits.length))).slice(0, point).replace(/^0+(?=\d)/, '') || '0';
  const dec = digits.slice(point).padEnd(2, '0');
  return `${m[1] === '-' ? '-' : ''}${int}.${dec}`;
}

export function fileName(className, ext) {
  return `${className.toLowerCase().replace(/\//g, '#')}.${ext}`;
}

// ------------------------------------------------------------- the view

// the width a text of the view is cut into pieces at, and the narrowest a
// piece gets where its control sits deep in the tree (viewChain) - what
// the chain writer's literalPieces( ) still cuts: ten with the delimiters
const PIECE_WIDTH = 120;
const MIN_PIECE_WIDTH = 8;

// A text of the view as the operands of one `v =`. On 7.02 a text that is
// one line break or one tab and nothing else is one constant of
// cl_abap_char_utilities - a c, which the string parameter does not take:
// the empty literal in front of it makes the operand a string
function textPieces(s, width, release) {
  const pieces = abapStringPieces(s, width, release);
  return release === '702' && pieces.length === 1 && Object.values(CHAR_CONST).includes(pieces[0]) ? ['``', ...pieces] : pieces;
}

// The path of an attribute in a ƒx value, as attributeUsage( ) of
// src/model.js finds it: /NAME after a brace, a quote, `$`, a colon or a
// blank - {/NAME}, {= ${/NAME} }, {path:'/NAME'}
const EXPR_PATH = /([{'"$:\s])\/([A-Za-z0-9_]+)(?!\w)/g;

// A ƒx value as the operands of one `v =`: text, and for every path of an
// attribute of the class client->_bind_path( name ) in its place. The call
// returns the path - the view is the same text - and it is what binds the
// attribute: abap2UI5 sends only what the class bound, so an attribute a
// view names in expressions alone would be missing in the app's model.
// `names`: the attributes of the class by their path (upper case)
function exprPieces(text, names, width, release) {
  const pieces = [];
  let at = 0;
  for (const m of text.matchAll(EXPR_PATH)) {
    const name = names.get(m[2]);
    if (!name) continue;
    const upto = m.index + m[1].length;
    pieces.push(...textPieces(text.slice(at, upto), width, release), `client->_bind_path( ${name} )`);
    at = upto + 1 + m[2].length;
  }
  if (!pieces.length) return textPieces(text, width, release);
  if (at < text.length) pieces.push(...textPieces(text.slice(at), width, release));
  return pieces;
}

const attributePaths = (design) => new Map((design.attributes || []).filter((a) => a.name).map((a) => [a.name.toUpperCase(), a.name]));

// a value of the view as the ABAP operand the class writes for it, on one
// line - for who compares it with ABAP that was read (src/clas.js)
export function valueOperand(value, design) {
  const expr = attrExpr(value, releaseOf(design), PIECE_WIDTH, attributePaths(design));
  return expr.raw !== undefined ? expr.raw : expr.pieces.join(' && ');
}

function attrExpr(value, release, width = PIECE_WIDTH, names = new Map()) {
  switch (value.m) {
    case 's': {
      const s = String(value.v ?? '');
      return { p: /[{}\\]/.test(s) ? 't' : 'v', pieces: textPieces(s, width, release) };
    }
    case 'b':
      // a tree: the path with the field its children come from - _bind_path( ),
      // not _bind( path = abap_true ), the same call spelled through a flag
      // (the linter's bind-path-flag)
      if (value.arr) {
        if (release === '702') return { p: 'v', pieces: [`\`{path:'\` && client->_bind_path( ${value.v} ) && \`',parameters:{arrayNames:['${value.arr}']}}\``] };
        return { p: 'v', pieces: [`|\\{path:'{ client->_bind_path( ${value.v} ) }',parameters:\\{arrayNames:['${value.arr}']\\}\\}|`] };
      }
      return { p: 'v', pieces: [`client->_bind( ${value.v} )`] };
    case 'f': return { p: 'v', pieces: [abapString(`{${value.v}}`)] };
    case 'x': return { p: 'v', pieces: exprPieces(String(value.v ?? ''), names, width, release) };
    // ABAP as it stands, from a class that was opened (src/clas.js): the
    // writer re-anchors a value that runs over several lines
    case 'raw': return { p: value.key || 'v', raw: value.v };
    default: throw new Error(`unknown value mode ${value.m}`);
  }
}

// The view as the tree the chain writer takes: the mvc:View root with its
// namespace declarations, every control with its properties and events as
// attributes, and a wrapper element for every aggregation that is not the
// control's default one. `id` is the design node a line of the chain
// belongs to - an aggregation's lines belong to its control.
// `widths`: the width the texts of a node are cut at, by node id, where it
// is not the usual one (viewChain).
export function viewTree(design, widths = new Map()) {
  const release = releaseOf(design);
  const names = attributePaths(design);
  const attr = ([name, expr]) => (expr.raw !== undefined ? { name, key: expr.p, raw: expr.raw } : { name, key: expr.p, pieces: expr.pieces });

  const viewAttrs = usedNamespaces(design).map((ns) => [ns ? `xmlns:${ns}` : 'xmlns', attrExpr({ m: 's', v: namespaceUri(design, ns) }, release)]);
  viewAttrs.push(['displayBlock', attrExpr({ m: 's', v: 'true' }, release)], ['height', attrExpr({ m: 's', v: '100%' }, release)]);
  return { name: 'View', ns: 'mvc', id: 'root', attrs: viewAttrs.map(attr), children: (design.root.aggs.content || []).map(nodeTree) };

  function nodeAttrs(node) {
    const attrs = [];
    for (const [name, value] of Object.entries(node.props || {})) {
      if (!value || (value.m === 's' && (value.v === '' || value.v == null))) continue;
      if ((value.m === 'b' || value.m === 'f' || value.m === 'x') && !value.v) continue;
      attrs.push([name, attrExpr(value, release, widths.get(node.id), names)]);
    }
    for (const [ev, name] of Object.entries(node.events || {})) {
      if (name) attrs.push([ev, { p: 'v', pieces: [`client->_event( ${abapString(name)} )`] }]);
    }
    return attrs;
  }

  function nodeTree(node) {
    const { ns, name } = splitType(node.type);
    const children = [];
    for (const agg of aggNames(node)) {
      const inAgg = (node.aggs[agg] || []).map(nodeTree);
      if (!inAgg.length) continue;
      if (isDirectAgg(node, agg)) children.push(...inAgg);
      else children.push({ name: agg, ns, id: node.id, attrs: [], children: inAgg });
    }
    return { name, ns, id: node.id, attrs: nodeAttrs(node).map(attr), children };
  }
}

// The view_display body: the chain lines, without the method frame. The
// layout is the abap2UI5 linter's chain writer (src/vendor/linter/), the
// one the playground and the VS Code extension write with too.
export function viewChain(design, indent = 4) {
  // on 7.02 the variable is declared at the top of the method (buildClass)
  const options = { indent, assignment: releaseOf(design) === '702' ? 'view = ' : 'DATA(view) = ' };
  // A text is cut into pieces of PIECE_WIDTH characters, which fits any line
  // of a view of usual depth. Where a control sits so deep that a line of
  // its texts passes 255, the writer - which lays the lines out, and alone
  // knows their columns - is asked again with narrower pieces for that
  // control: by what its longest line is over, and by half where that
  // changed nothing (the text was shorter than a piece). A control whose
  // longest line is as long in the end as it was holds no text to cut there
  // (a binding, the call itself): it gets its pieces back, and longLines( )
  // reports the line.
  const widths = new Map();
  const write = () => writeChain(viewTree(design, widths), options);
  const overOf = ({ lines: all, owners: by }) => {
    const over = new Map();
    all.forEach((line, i) => {
      const id = by[i] && by[i].id;
      if (id && line.length > MAX_LINE) over.set(id, Math.max(over.get(id) || 0, line.length - MAX_LINE));
    });
    return over;
  };
  let written = write();
  const first = new Map();
  const last = new Map();
  for (let round = 0; round < 8; round++) {
    let narrowed = false;
    for (const [id, by] of overOf(written)) {
      if (!first.has(id)) first.set(id, by);
      const now = widths.get(id) ?? PIECE_WIDTH;
      if (now <= MIN_PIECE_WIDTH) continue;
      widths.set(id, Math.max(MIN_PIECE_WIDTH, last.get(id) === by ? now >> 1 : now - by));
      last.set(id, by);
      narrowed = true;
    }
    if (!narrowed) break;
    written = write();
  }
  let undone = false;
  for (const [id, by] of overOf(written)) {
    if (by >= first.get(id) && widths.delete(id)) undone = true;
  }
  if (undone) written = write();
  const { lines, owners } = written;
  // which design node each line belongs to, for the code view that links
  // a line to its control - a blank line belongs to none
  lines.nodeIds = lines.map((line, i) => (line === '' ? null : owners[i] ? owners[i].id : 'root'));
  return lines;
}

// ------------------------------------------------------------- the class

function aligned(rows, indent) {
  // rows: [left, right] -> `left<pad> right`
  const w = Math.max(...rows.map(([l]) => l.length));
  return rows.map(([l, r]) => `${' '.repeat(indent)}${l.padEnd(w)} ${r}`);
}

const INITIAL = { string: '``', int: '0', decimal: '0', bool: 'abap_false', date: `'00000000'`, time: `'000000'` };

// the rows of a table (or of a table field) as cells [name, value]; a
// table field's value is a nested VALUE #( ) - its rows on lines of their
// own, which seedTable( ) indents under the row
function seedRows(fields, rowsIn) {
  const scalar = fields.filter((f) => f.type !== 'table');
  const nested = fields.filter((f) => f.type === 'table');
  const used = scalar.filter((f) => (rowsIn || []).some((r) => abapValue(f.type, r[f.name]) !== null));
  return (rowsIn || []).map((r) => [
    ...used.map((f) => [f.name.toLowerCase(), abapValue(f.type, r[f.name]) ?? INITIAL[f.type]]),
    ...nested.filter((f) => (r[f.name] || []).length).map((f) => [f.name.toLowerCase(), { rows: seedRows(f.fields || [], r[f.name]) }]),
  ]);
}

// a row on one line; one that sets nothing is an initial line ( )
const rowText = (cells) => (cells.length ? `( ${cells.map(([n, v]) => `${n} = ${v}`).join(' ')} )` : '( )');

// one row with a nested table in it, one field per line: ( a = 1
// nodes = VALUE #( ( ... ) ( ... ) ) ) over several lines
function nestedRowLines(cells, indent, tail) {
  const lines = [];
  const w = Math.max(...cells.map(([n]) => n.length));
  cells.forEach(([n, v], j) => {
    const pre = j === 0 ? '( ' : '  ';
    const last = j === cells.length - 1;
    if (typeof v === 'string') {
      lines.push(`${indent}${pre}${n.padEnd(w)} = ${v}${last ? ` )${tail}` : ''}`);
    } else {
      lines.push(`${indent}${pre}${n.padEnd(w)} = VALUE #(`);
      const inner = indent + '    ';
      v.rows.forEach((row, i) => {
        const rowTail = i === v.rows.length - 1 ? ` )${last ? ` )${tail}` : ''}` : '';
        const one = row.every(([, x]) => typeof x === 'string') ? `${inner}${rowText(row)}${rowTail}` : null;
        if (one !== null && one.length <= MAX_LINE) lines.push(one);
        else lines.push(...nestedRowLines(row, inner, rowTail));
      });
    }
  });
  return lines;
}

function seedTable(attr) {
  // a field that is set in any row is written in every row (its initial
  // value where a row leaves it empty), so all rows share one shape and the
  // columns line up; a field no row sets is left out
  const rows = seedRows(attr.fields, attr.rows);
  const hasNested = rows.some((r) => r.some(([, v]) => typeof v !== 'string'));
  if (hasNested) {
    const head = `    ${attr.name} = VALUE #(`;
    const lines = [head];
    rows.forEach((r, i) => {
      const tail = i === rows.length - 1 ? '.' : '';
      const rowTail = tail ? ' ).' : '';
      const one = `        ${rowText(r)}${rowTail}`;
      // an all-scalar row on one line only while it fits, else one field per line
      if (r.every(([, v]) => typeof v === 'string') && one.length <= MAX_LINE) lines.push(one);
      else lines.push(...nestedRowLines(r, '        ', rowTail));
    });
    return lines;
  }
  // every sample row is a row of the model the preview shows, so every row
  // is written - a row that sets nothing as an initial line ( )
  const nonEmpty = rows;
  if (!nonEmpty.length) return [];
  const sameShape = nonEmpty.every((r) => r.map(([n]) => n).join() === nonEmpty[0].map(([n]) => n).join());
  const cellText = (n, v) => `${n} = ${v}`;
  let rendered;
  if (!nonEmpty[0].length) {
    rendered = nonEmpty.map(() => '( )');
  } else if (sameShape && nonEmpty.length > 1) {
    const cols = nonEmpty[0].length;
    const widths = [];
    // a value in pieces goes onto lines of its own and sets no column
    for (let i = 0; i < cols; i++) widths[i] = Math.max(0, ...nonEmpty.map((r) => cellText(...r[i])).filter((t) => !t.includes(PIECES)).map((t) => t.length));
    rendered = nonEmpty.map((r) => `( ${r.map((cell, i) => (i < cols - 1 ? cellText(...cell).padEnd(widths[i]) : cellText(...cell))).join(' ')} )`);
  } else {
    rendered = nonEmpty.map((r) => `( ${r.map((cell) => cellText(...cell)).join(' ')} )`);
  }
  const head = `    ${attr.name} = VALUE #(`;
  if (rendered.length === 1 && head.length + rendered[0].length + 4 <= MAX_LINE) return [`${head} ${rendered[0]} ).`];
  const lines = [head];
  rendered.forEach((row, i) => {
    const tail = i === rendered.length - 1 ? ' ).' : '';
    if (8 + row.length + tail.length <= MAX_LINE) {
      lines.push(`        ${row}${tail}`);
    } else {
      // too wide for one line: one field per line, names aligned
      const cells = nonEmpty[i];
      const w = Math.max(...cells.map(([n]) => n.length));
      cells.forEach(([n, v], j) => {
        const pre = j === 0 ? '( ' : '  ';
        const post = j === cells.length - 1 ? ` )${tail}` : '';
        lines.push(`        ${pre}${n.padEnd(w)} = ${v}${post}`);
      });
    }
  });
  return lines;
}

// 7.02 has no VALUE #( ): one row variable per table (and per table
// field), filled field by field and appended, CLEAR before every row but
// the first - so a field a row leaves out is initial, as in VALUE #( ).
// `names`: the names a row variable must not take (the attributes, client,
// view, the row variables so far). Returns the declarations and the lines.
function seedTable702(attr, names) {
  const lines = [];
  const decls = [];
  const appended = new Set();
  const vars = new Map(); // type name -> row variable
  const declare = (type, stem) => {
    if (vars.has(type)) return vars.get(type);
    let v = `${stem}_row`;
    for (let i = 2; names.has(v); i++) v = `${stem}_row_${i}`;
    names.add(v);
    vars.set(type, v);
    decls.push([`DATA ${v}`, `TYPE ${type}.`]);
    return v;
  };
  const emitRows = (rows, fields, path, target, stem) => {
    const v = declare(typeName(attr, path), stem);
    const scalar = fields.filter((f) => f.type !== 'table' && (rows || []).some((r) => abapValue(f.type, r[f.name]) !== null));
    const nested = fields.filter((f) => f.type === 'table');
    const w = Math.max(0, ...scalar.map((f) => `${v}-${f.name.toLowerCase()}`.length));
    for (const r of rows || []) {
      if (appended.has(v)) lines.push('', `    CLEAR ${v}.`);
      for (const f of scalar) {
        const val = abapValue(f.type, r[f.name]);
        if (val === null) continue;
        const head = `    ${`${v}-${f.name.toLowerCase()}`.padEnd(w)} = `;
        // a long text in pieces, so no line passes 255
        const pieces = f.type === 'string' ? abapStringPieces(r[f.name], 120, '702') : [val];
        for (const [first, ...rest] of operandGroups(`${v}-${f.name.toLowerCase()}`, pieces)) {
          lines.push(`${head}${first}${rest.length ? '' : '.'}`);
          rest.forEach((piece, i) => lines.push(`${' '.repeat(head.length - 3)}&& ${piece}${i === rest.length - 1 ? '.' : ''}`));
        }
      }
      for (const f of nested) {
        if ((r[f.name] || []).length) emitRows(r[f.name], f.fields || [], [...path, f.name], `${v}-${f.name.toLowerCase()}`, f.name.toLowerCase());
      }
      lines.push(`    APPEND ${v} TO ${target}.`);
      appended.add(v);
    }
  };
  emitRows(attr.rows, attr.fields || [], [], attr.name, attr.name.replace(/^[a-z]?t_/, ''));
  return { decls, lines };
}

export function generateClass(design) {
  return buildClass(design).source;
}

// The lines of a class source ABAP does not take - more than 255
// characters: [{ line, length }], the line counted from 1
export function longLines(source) {
  const out = [];
  source.split('\n').forEach((text, i) => { if (text.length > MAX_LINE) out.push({ line: i + 1, length: text.length }); });
  return out;
}

// The class source with, per line, the design node it belongs to (null for
// every line outside the view chain) - what the code view links to the
// canvas with
export function generateClassMap(design) {
  return buildClass(design);
}

function buildClass(design) {
  const cls = design.className.toLowerCase();
  const release = releaseOf(design);
  const old = release === '702';
  const tableKey = old ? 'WITH DEFAULT KEY' : 'WITH EMPTY KEY';
  // 7.02 has no predicative method call: the result is compared
  const check = (m) => `client->${m}( )${old ? ' = abap_true' : ''}`;
  const events = collectEvents(design);
  const tables = design.attributes.filter((a) => a.type === 'table');
  const scalars = design.attributes.filter((a) => a.type !== 'table');

  const seed = [];
  for (const a of scalars) {
    const v = abapValue(a.type, a.value, release);
    if (v === null) continue;
    if (!v.startsWith(PIECES)) { seed.push(`    ${a.name} = ${v}.`); continue; }
    for (const group of operandGroups(a.name, v.slice(1).split(PIECE))) seed.push(`    ${a.name} = ${PIECES}${group.join(PIECE)}.`);
  }
  const seedDecls = [];
  if (old) {
    const names = new Set([...design.attributes.map((a) => a.name.toLowerCase()), 'client', 'view', 'me']);
    for (const t of tables) {
      const { decls, lines } = seedTable702(t, names);
      if (!lines.length) continue;
      seedDecls.push(...decls);
      if (seed.length) seed.push('');
      seed.push(...lines);
    }
  } else {
    for (const t of tables) seed.push(...seedTable(t));
  }
  const hasInit = seed.length > 0;
  const hasEvents = events.length > 0;

  const L = [];
  L.push(`CLASS ${cls} DEFINITION PUBLIC.`);
  L.push('');
  L.push('  PUBLIC SECTION.');
  L.push('    INTERFACES z2ui5_if_app.');
  if (design.attributes.length) L.push('');
  for (const t of tables) {
    // the row type, with the types of its table fields before it
    for (const ty of tableTypes(t)) {
      L.push('    TYPES:');
      L.push(`      BEGIN OF ${ty.name},`);
      L.push(...aligned(ty.fields.map((f) => [f.name.toLowerCase(), `TYPE ${f.type === 'table' ? `STANDARD TABLE OF ${typeName(t, [...ty.path, f.name])} ${tableKey}` : abapType(f.type)},`]), 8));
      L.push(`      END OF ${ty.name}.`);
    }
  }
  const dataRows = [
    ...tables.map((t) => [`DATA ${t.name}`, `TYPE STANDARD TABLE OF ${typeName(t)} ${tableKey}.`]),
    ...scalars.map((a) => [`DATA ${a.name}`, `TYPE ${abapType(a.type)}.`]),
  ];
  if (dataRows.length) L.push(...aligned(dataRows, 4));
  L.push('');
  L.push('  PROTECTED SECTION.');
  L.push('    DATA client TYPE REF TO z2ui5_if_client.');
  L.push('    METHODS view_display.');
  if (hasEvents) L.push('    METHODS on_event.');
  if (hasInit) L.push('    METHODS model_init.');
  L.push('');
  L.push('  PRIVATE SECTION.');
  L.push('ENDCLASS.');
  L.push('');
  L.push('');
  L.push(`CLASS ${cls} IMPLEMENTATION.`);
  L.push('');
  L.push('  METHOD z2ui5_if_app~main.');
  L.push('');
  L.push('    me->client = client.');
  if (hasInit) {
    L.push(`    IF ${check('check_on_init')}.`);
    L.push('      model_init( ).');
    L.push('      view_display( ).');
    L.push(`    ELSEIF ${check('check_on_navigated')}.`);
  } else {
    L.push(`    IF ${check('check_on_navigated')}.`);
  }
  L.push('      view_display( ).');
  if (hasEvents) {
    L.push(`    ELSEIF ${check('check_on_event')}.`);
    L.push('      on_event( ).');
  }
  L.push('    ENDIF.');
  L.push('');
  L.push('  ENDMETHOD.');
  L.push('');
  L.push('  METHOD view_display.');
  L.push('');
  if (old) {
    L.push('    DATA view TYPE REF TO z2ui5_cl_ui5_view_builder.');
    L.push('');
  }
  const chain = viewChain(design, 4);
  const chainStart = L.length;
  L.push(...chain);
  L.push('');
  L.push('    client->view_display( view->stringify( ) ).');
  L.push('');
  L.push('  ENDMETHOD.');
  if (hasEvents) {
    L.push('');
    L.push('  METHOD on_event.');
    L.push('');
    L.push('    CASE client->get_event( ).');
    for (const ev of events) {
      L.push(`      WHEN ${abapString(ev)}.`);
      L.push(`        client->message_toast_display( ${abapString(`${ev} - implement me in on_event`)} ).`);
    }
    L.push('    ENDCASE.');
    L.push('');
    L.push('  ENDMETHOD.');
  }
  if (hasInit) {
    L.push('');
    L.push('  METHOD model_init.');
    L.push('');
    if (seedDecls.length) {
      L.push(...aligned(seedDecls, 4));
      L.push('');
    }
    L.push(...wrapPieces(seed));
    L.push('');
    L.push('  ENDMETHOD.');
  }
  L.push('');
  L.push('ENDCLASS.');
  const source = L.map((l) => l.replace(/\s+$/, '')).join('\n') + '\n';
  // one entry per line of the source, the final newline's empty line too
  const nodeIds = L.map((_, i) => (i >= chainStart && i < chainStart + chain.length ? chain.nodeIds[i - chainStart] : null));
  nodeIds.push(null);
  return { source, nodeIds };
}

// ------------------------------------------------------------- abapGit files

function xmlText(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&apos;').replace(/"/g, '&quot;');
}

// A short text of the repository: one line of at most 60 characters, without
// the characters XML forbids, cut before a surrogate pair rather than in it
function shortText(s, fallback) {
  const line = (t) => String(t || '').replace(/[\r\n\t]+/g, ' ').replace(XML_FORBIDDEN, '').trim().slice(0, 60).replace(/\p{Cs}$/u, '').trim();
  return line(s) || line(fallback);
}

// The .clas.xml abapGit writes: with the BOM, LF line ends and a final
// newline - anything else comes back as a diff on the first pull
export function generateClassXml(design) {
  const desc = shortText(design.description, design.className);
  return '﻿' + [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<abapGit version="v1.0.0" serializer="LCL_OBJECT_CLAS" serializer_version="v1.0.0">',
    ' <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">',
    '  <asx:values>',
    '   <VSEOCLASS>',
    `    <CLSNAME>${xmlText(design.className)}</CLSNAME>`,
    '    <LANGU>E</LANGU>',
    `    <DESCRIPT>${xmlText(desc)}</DESCRIPT>`,
    '    <STATE>1</STATE>',
    '    <CLSCCINCL>X</CLSCCINCL>',
    '    <FIXPT>X</FIXPT>',
    '    <UNICODE>X</UNICODE>',
    '   </VSEOCLASS>',
    '  </asx:values>',
    ' </asx:abap>',
    '</abapGit>',
  ].join('\n') + '\n';
}

export function generateAbapGitXml() {
  return '﻿' + [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">',
    ' <asx:values>',
    '  <DATA>',
    '   <MASTER_LANGUAGE>E</MASTER_LANGUAGE>',
    '   <STARTING_FOLDER>/src/</STARTING_FOLDER>',
    '   <FOLDER_LOGIC>PREFIX</FOLDER_LOGIC>',
    '  </DATA>',
    ' </asx:values>',
    '</asx:abap>',
  ].join('\n') + '\n';
}

export function generatePackageXml(text, fallback = 'abap2UI5 app') {
  return '﻿' + [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<abapGit version="v1.0.0" serializer="LCL_OBJECT_DEVC" serializer_version="v1.0.0">',
    ' <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">',
    '  <asx:values>',
    '   <DEVC>',
    `    <CTEXT>${xmlText(shortText(text, fallback))}</CTEXT>`,
    '   </DEVC>',
    '  </asx:values>',
    ' </asx:abap>',
    '</abapGit>',
  ].join('\n') + '\n';
}

// Everything an abapGit offline repository needs for the class, by path
export function abapGitFiles(design) {
  return {
    '.abapgit.xml': generateAbapGitXml(),
    'src/package.devc.xml': generatePackageXml(design.description, design.className),
    [`src/${fileName(design.className, 'clas.abap')}`]: generateClass(design),
    [`src/${fileName(design.className, 'clas.xml')}`]: generateClassXml(design),
  };
}

export { NAMESPACES };
