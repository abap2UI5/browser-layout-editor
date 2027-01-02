// The generated class, checked without an SAP system: its file format (what
// abapGit and the 255-character limit need), its shape (the app guide's
// template), and - through a JS model of z2ui5_cl_ui5_view_builder - that
// its chain builds exactly the view the designer shows. tools/verify-abap.mjs
// does the last part for real, on the transpiled abap2UI5.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { allDesigns, allDesigns702, kitchenSink } from './fixtures.mjs';
import { generateClass, generateClassXml, abapGitFiles, viewChain, abapString, releaseOf } from '../src/abap.js';
import { toXml, fromXml, escapeBindingLiteral } from '../src/xml.js';
import { validate, clone, walk, createDesign, createNode, insertNode } from '../src/model.js';
import { zip, crc32 } from '../src/zip.js';
import { builderXml } from './builder.mjs';

const flat = (xml) => xml.replace(/>\s+</g, '><');

for (const [id, design] of [...allDesigns(), ...allDesigns702()]) {
  test(`${id}: the design has no problems`, () => {
    assert.deepEqual(validate(design).filter((i) => i.level !== 'info'), []);
  });

  test(`${id}: the class is a clean abapGit source file`, () => {
    const src = generateClass(design);
    assert.ok(!src.startsWith('﻿'), 'an .abap file carries no BOM');
    assert.ok(!src.includes('\r'), 'LF line ends only');
    assert.ok(!src.includes('\t'), 'no tabs');
    assert.ok(src.endsWith('\n') && !src.endsWith('\n\n'), 'one final newline');
    src.split('\n').forEach((line, i) => {
      assert.ok(line.length <= 255, `line ${i + 1} is ${line.length} characters long`);
      assert.ok(!/\s$/.test(line), `line ${i + 1} ends in whitespace`);
    });
  });

  test(`${id}: the class follows the app template`, () => {
    const src = generateClass(design);
    const cls = design.className.toLowerCase();
    assert.match(src, new RegExp(`^CLASS ${cls} DEFINITION PUBLIC\\.\\n`));
    assert.match(src, /INTERFACES z2ui5_if_app\./);
    assert.match(src, /DATA client TYPE REF TO z2ui5_if_client\./);
    assert.match(src, releaseOf(design) === '702'
      ? /me->client = client\.\n {4}IF client->check_on_(init|navigated)\( \) = abap_true\./
      : /me->client = client\.\n {4}IF client->check_on_(init|navigated)\( \)\./);
    assert.match(src, /client->view_display\( view->stringify\( \) \)\./);
    const hasEvents = JSON.stringify(design.root).includes('"events":{"');
    assert.equal(/METHOD on_event\./.test(src), hasEvents, 'on_event exactly when the view raises events');
    // every bound attribute is public
    const pub = src.split('PROTECTED SECTION.')[0];
    for (const a of design.attributes) assert.match(pub, new RegExp(`DATA ${a.name} +TYPE `), `${a.name} is a public attribute`);
  });

  test(`${id}: the chain builds the designer's view`, () => {
    const chain = viewChain(design).join('\n');
    assert.equal(builderXml(chain), flat(toXml(design)));
  });

  test(`${id}: the chain keeps the house layout`, () => {
    const lines = viewChain(design);
    const segs = lines.filter((l) => l.includes(')->'));
    let depth = 0;
    const stack = [];
    for (const l of segs) {
      const col = l.indexOf(')->');
      assert.equal(col % 4, 0, `four spaces per level: ${l}`);
      const verb = /\)->(ele|tag|a|end)\(/.exec(l)[1];
      if (verb === 'end') {
        assert.equal(col, stack.pop(), `end( ) stands in the column of its ele( ): ${l}`);
      } else if (verb === 'ele') {
        stack.push(col);
      }
      depth = stack.length;
    }
    assert.ok(depth >= 0);
    assert.ok(lines[lines.length - 1].endsWith(' ).'), 'the chain ends in a single ).');
    assert.ok(!lines.some((l) => /^\s*\)\s*$/.test(l)), 'no ) alone on a line');
  });

  test(`${id}: an imported view comes back as the same view`, () => {
    const xml = toXml(design);
    const back = fromXml(xml, clone(design));
    const strip = (x) => x.replace(/ (\w+)="\.onEvent\('[A-Z0-9_]+'\)"/g, '');
    assert.equal(strip(toXml(back)), strip(xml));
  });
}

// What 7.02 does not have - the constructs abap2UI5's own downport
// (abaplint's `downport` rule at v702) rewrites. Each is a statement or an
// expression that would not compile there; the abaplint run below is the
// authority, this list is the readable half of it.
const NOT_IN_702 = [
  [/\bDATA\(/, 'inline declaration DATA( )'],
  [/\bFIELD-SYMBOL\(/, 'inline FIELD-SYMBOL( )'],
  [/\|[^|\n]*\|/, 'string template |...|'],
  [/\b(VALUE|NEW|COND|SWITCH|CONV|REF|CORRESPONDING|EXACT|REDUCE|FILTER)\s+#?\w*\s*\(/, 'constructor expression'],
  [/\bLINE_EXISTS\(/, 'line_exists( )'],
  [/\w\[\s/, 'table expression itab[ ]'],
  [/\bFOR\s+\w+\s+IN\b/, 'FOR iteration'],
  [/\bWITH EMPTY KEY\b/, 'WITH EMPTY KEY'],
  [/\b(IF|ELSEIF)\s+\w+->\w+\(\s*\)\.$/m, 'predicative method call'],
  [/->\*/, 'dereference chain ->*'],
];

for (const [id, design] of allDesigns702()) {
  test(`${id}: the class uses no construct 7.02 lacks`, () => {
    const src = generateClass(design);
    assert.match(src, /^ {4}DATA view TYPE REF TO z2ui5_cl_ui5_view_builder\.$/m);
    assert.match(src, /^ {4}view = z2ui5_cl_ui5_view_builder=>factory\($/m);
    for (const line of src.split('\n')) {
      // a backtick literal may hold anything; what is outside it is ABAP
      const code = line.replace(/`(?:[^`]|``)*`/g, '``');
      for (const [re, what] of NOT_IN_702) assert.ok(!re.test(code), `${what} in: ${line.trim()}`);
    }
    if (design.attributes.some((a) => a.type === 'table' && (a.rows || []).length)) {
      assert.match(src, /^ {4}DATA \w+_row +TYPE ty_s_\w+\.$/m, 'a row variable per table');
      assert.match(src, /^ {4}APPEND \w+_row TO \w+\.$/m);
    }
  });
}

test('the 7.02 classes pass abaplint at v702 (abaplint-702.jsonc)', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const { writeClasses } = await import('../tools/gen-classes.mjs');
  await writeClasses();
  const bin = fileURLToPath(new URL('../node_modules/@abaplint/cli/abaplint', import.meta.url));
  let out;
  try {
    out = execFileSync('node', [bin, 'abaplint-702.jsonc', '--format', 'json'], { cwd: root, encoding: 'utf8' });
  } catch (err) {
    out = `${err.stdout || ''}${err.stderr || ''}`;
    assert.fail(`abaplint: ${out.slice(0, 1500)}`);
  }
  // the JSON report is the list of issues: none
  const issues = JSON.parse(out.slice(out.indexOf('[')));
  assert.deepEqual(issues.map((i) => `${i.file.filename}:${i.start.row} ${i.key} ${i.description}`), []);
  const { readdirSync } = await import('node:fs');
  const written = readdirSync(`${root}.verify/abap`).filter((f) => f.endsWith('_702.clas.abap'));
  assert.equal(written.length, allDesigns702().length, 'every 7.02 class was checked');
});

test('the .clas.xml is what abapGit writes', () => {
  const d = kitchenSink();
  d.description = "Tom's <app> & more";
  const xml = generateClassXml(d);
  assert.ok(xml.startsWith('﻿<?xml version="1.0" encoding="utf-8"?>\n'), 'BOM and declaration');
  assert.ok(xml.endsWith('</abapGit>\n'));
  assert.ok(!xml.includes('\r'));
  assert.match(xml, /<CLSNAME>ZCL_DSG_KITCHEN_SINK<\/CLSNAME>/);
  assert.match(xml, /<DESCRIPT>Tom&apos;s &lt;app&gt; &amp; more<\/DESCRIPT>/);
});

test('a namespaced class gets abapGit file names', () => {
  const d = kitchenSink();
  d.className = '/ABC/CL_MY_APP';
  const files = Object.keys(abapGitFiles(d));
  assert.ok(files.includes('src/#abc#cl_my_app.clas.abap'));
  assert.ok(files.includes('src/#abc#cl_my_app.clas.xml'));
  assert.match(generateClass(d), /^CLASS \/abc\/cl_my_app DEFINITION PUBLIC\./);
});

test('literals', () => {
  assert.equal(abapString('a`b'), '`a``b`');
  assert.equal(abapString('two\nlines {x} |y|'), '|two\\nlines \\{x\\} \\|y\\||');
  assert.equal(abapString('two\nlines {x} |y|', '702'), '`two` && cl_abap_char_utilities=>newline && `lines {x} |y|`');
  assert.equal(abapString('a\r\nb\tc', '702'), '`a` && cl_abap_char_utilities=>cr_lf && `b` && cl_abap_char_utilities=>horizontal_tab && `c`');
  assert.equal(escapeBindingLiteral('a {b} \\c'), 'a \\{b\\} \\\\c');
});

test('a long text is split so no line passes 255 characters', () => {
  for (const release of ['740', '702']) {
    const d = kitchenSink();
    d.release = release;
    const long = 'x'.repeat(700);
    walk(d.root, (n) => { if (n.type === 'Title') n.props.text = { m: 's', v: `${long}\n${long}` }; });
    d.attributes.find((a) => a.name === 't_rows').rows[0].NAME = long;
    const src = generateClass(d);
    assert.ok(src.split('\n').every((l) => l.length <= 255), release);
    assert.equal(builderXml(viewChain(d).join('\n')), flat(toXml(d)), release);
  }
});

// 7.02 compiles no statement of some hundred && operands, and a text takes
// two for every line break there
test('a text of many lines is set in several statements, and read back as the text it was', async () => {
  const { fromClass, generateClassSource } = await import('../src/clas.js');
  const { previewModel } = await import('../src/model.js');
  const lines = Array.from({ length: 150 }, (_, i) => `line ${i + 1}`).join('\n');
  for (const [release, text] of [['', 'several words '.repeat(1500)], ['702', lines], ['702', `${lines}\n`.repeat(3)]]) {
    const d = createDesign();
    if (release) d.release = release;
    d.attributes = [{ name: 'note', type: 'string', value: text }];
    if (release) d.attributes.push({ name: 't_notes', type: 'table', fields: [{ name: 'BODY', type: 'string' }, { name: 'N', type: 'int' }], rows: [{ BODY: text, N: '1' }, { BODY: 'short', N: '2' }] });
    const src = generateClass(d);
    const init = src.slice(src.indexOf('METHOD model_init.')).replace(/`(?:[^`]|``)*`/g, '``');
    for (const st of init.split('.\n')) assert.ok(st.split('&&').length <= 80, `${st.split('&&').length} operands`);
    assert.match(src, /^ {4}note = note$/m);
    const back = fromClass(src, createDesign());
    assert.deepEqual(previewModel(back), previewModel(d));
    assert.equal(generateClassSource(back), src);
  }
});

test('a wide row of a table with a nested table is split field by field, as any other wide row', () => {
  const long = 'x'.repeat(100);
  for (const release of ['', '702']) {
    const d = createDesign();
    if (release) d.release = release;
    d.attributes = [{
      name: 'items', type: 'table',
      fields: [{ name: 'aaaa', type: 'string' }, { name: 'bbbb', type: 'string' }, { name: 'cccc', type: 'string' }, { name: 'kids', type: 'table', fields: [{ name: 'k', type: 'string' }] }],
      rows: [{ aaaa: long, bbbb: long, cccc: long, kids: [] }, { aaaa: 'a', kids: [{ k: 'z' }] }],
    }];
    const src = generateClass(d);
    assert.deepEqual(src.split('\n').filter((l) => l.length > 255), [], release || '740');
    if (!release) assert.match(src, /\( aaaa = `x+`\n\s+bbbb = `x+`\n\s+cccc = `x+` \)\n/, 'one field per line');
  }
});

test('a row that sets nothing is ( ), next to a table field and inside one', () => {
  const d = createDesign();
  d.attributes = [{
    name: 'items', type: 'table',
    fields: [{ name: 'A', type: 'string' }, { name: 'KIDS', type: 'table', fields: [{ name: 'K', type: 'string' }, { name: 'SUB', type: 'table', fields: [{ name: 'S', type: 'int' }] }] }],
    rows: [{ KIDS: [{ SUB: [{ S: '1' }, { S: '' }] }, {}] }, {}],
  }];
  const src = generateClass(d);
  assert.ok(!src.includes('(  )'), src);
  assert.match(src, /\n {12}\( \) \) \)\n {8}\( \) \)\.\n/);
});

test('the zip is a zip', () => {
  const files = abapGitFiles(kitchenSink());
  const bytes = zip(files);
  const dv = new DataView(bytes.buffer);
  const eocd = bytes.length - 22;
  assert.equal(dv.getUint32(eocd, true), 0x06054b50);
  assert.equal(dv.getUint16(eocd + 10, true), Object.keys(files).length);
  let off = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (const [path, content] of Object.entries(files)) {
    assert.equal(dv.getUint32(off, true), 0x02014b50);
    const nameLen = dv.getUint16(off + 28, true);
    assert.equal(dec.decode(bytes.slice(off + 46, off + 46 + nameLen)), path);
    const local = dv.getUint32(off + 42, true);
    const size = dv.getUint32(off + 20, true);
    const data = bytes.slice(local + 30 + nameLen, local + 30 + nameLen + size);
    assert.equal(dec.decode(data, { stream: false }).replace(/^﻿/, ''), content.replace(/^﻿/, ''));
    assert.equal(dv.getUint32(off + 16, true), crc32(new TextEncoder().encode(content)));
    off += 46 + nameLen;
  }
});

test('every chain line belongs to the node it writes', async () => {
  const { generateClassMap } = await import('../src/abap.js');
  const d = kitchenSink();
  const { source, nodeIds } = generateClassMap(d);
  const lines = source.split('\n');
  assert.equal(nodeIds.length, lines.length);
  const ids = new Set();
  walk(d.root, (n) => { ids.add(n.id); });
  lines.forEach((l, i) => {
    const m = /\)->(tag|ele)\( (?:`(\w+)`|n = `(\w+)` ns = `(\w+)`)/.exec(l);
    if (!m || nodeIds[i] === 'root') return;
    assert.ok(ids.has(nodeIds[i]), `line ${i + 1} names a node that exists`);
    const n = [...ids].includes(nodeIds[i]) && (() => { let hit; walk(d.root, (x) => { if (x.id === nodeIds[i]) hit = x; }); return hit; })();
    const name = m[2] || m[3];
    // a control line names its own type, a wrapper line its parent's aggregation
    assert.ok(n.type.endsWith(name) || Object.keys(n.aggs).includes(name), `line ${i + 1}: ${l.trim()} belongs to ${n.type}`);
  });
  assert.ok(nodeIds.filter((x) => x && x !== 'root').length > 100);
});

test('a text of backticks is cut by its written width: no line passes 255, no character is torn', () => {
  for (const release of ['', '702']) {
    for (const v of ['`'.repeat(130), `${'x'.repeat(119)}😀${'y'.repeat(130)}`]) {
      const d = createDesign();
      if (release) d.release = release;
      d.attributes = [{ name: 'txt', type: 'string', value: v }];
      const t = createNode('Text');
      t.props.text = { m: 's', v };
      insertNode(d, t, d.root.aggs.content[0].id);
      const src = generateClass(d);
      assert.ok(src.split('\n').every((l) => l.length <= 255), 'no line over 255');
      assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(src), 'no lone surrogate');
    }
  }
});

test('a line break in a value is a character reference in the view, as abap2UI5 writes it', () => {
  const d = createDesign();
  const t = createNode('Text');
  t.props.text = { m: 's', v: 'a\nb\tc' };
  insertNode(d, t, d.root.aggs.content[0].id);
  assert.match(toXml(d), /text="a&#xA;b&#x9;c"/);
  const back = fromXml(toXml(d), createDesign());
  assert.equal(back.root.aggs.content[0].aggs.content.at(-1).props.text.v, 'a\nb\tc');
});

test('a view of two root elements is refused', () => {
  assert.throws(() => fromXml('<mvc:View xmlns:mvc="sap.ui.core.mvc"/><mvc:View xmlns:mvc="sap.ui.core.mvc"/>', createDesign()), /more than one root/);
});

test('the namespaces are declared in the order the view writes its controls, however it was built', () => {
  const build = (order) => {
    const d = createDesign();
    const page = d.root.aggs.content[0];
    page.aggs = {};
    for (const agg of order) page.aggs[agg] = [createNode(agg === 'headerContent' ? 'core:Icon' : 'l:HorizontalLayout')];
    return generateClass(d);
  };
  assert.equal(build(['headerContent', 'content']), build(['content', 'headerContent']));
});

test('a control character is written by neither the class nor the canvas - abap2UI5 drops it', async () => {
  const { previewModel } = await import('../src/model.js');
  for (const release of ['', '702']) {
    const d = createDesign();
    if (release) d.release = release;
    d.attributes = [{ name: 's', type: 'string', value: 'a\u0001b' }];
    const t = createNode('Text');
    t.props.text = { m: 's', v: 'c\u0002d' };
    insertNode(d, t, d.root.aggs.content[0].id);
    assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(generateClass(d)));
    assert.deepEqual(previewModel(d), { S: 'ab' });
  }
});

test('half a surrogate pair and U+FFFE are written by neither the class nor the model - a file cannot hold the one, XML not the other', async () => {
  const { previewModel } = await import('../src/model.js');
  for (const release of ['', '702']) {
    const d = createDesign();
    if (release) d.release = release;
    d.attributes = [{ name: 's', type: 'string', value: 'a\uD83Db\u{1F600}\uFFFE' }];
    const t = createNode('Text');
    t.props.text = { m: 's', v: 'c\uDE00\nd\u{1F600}' };
    insertNode(d, t, d.root.aggs.content[0].id);
    const src = generateClass(d);
    // what the file holds is what was generated
    assert.equal(new TextDecoder().decode(new TextEncoder().encode(src)), src);
    assert.ok(!src.includes('\uFFFE'));
    assert.ok(src.includes('ab\u{1F600}'));
    assert.deepEqual(previewModel(d), { S: 'ab\u{1F600}' });
    assert.equal(builderXml(viewChain(d).join('\n')), flat(toXml(d)));
  }
});

test('7.02: a text that is one line break or one tab is a string, not the constant alone', () => {
  for (const [ch, constant] of [['\n', 'newline'], ['\r\n', 'cr_lf'], ['\t', 'horizontal_tab']]) {
    const d = createDesign();
    d.release = '702';
    const t = createNode('Text');
    t.props.text = { m: 's', v: ch };
    insertNode(d, t, d.root.aggs.content[0].id);
    const src = generateClass(d);
    // `v` is a string: the constant, a c, alone is not compatible with it
    assert.ok(!new RegExp(`v = cl_abap_char_utilities=>${constant}\\b`).test(src), src);
    assert.match(src, new RegExp(`v = \`\`\\n\\s+&& cl_abap_char_utilities=>${constant} \\)`));
    // the 7.40 class writes the template, as ever
    delete d.release;
    assert.match(generateClass(d), /\)->a\( n = `text` v = \|\\[nrt]/);
  }
});

test('a text deep in the view is cut to what its line has room for, and read back as the text it was', async () => {
  const { fromClass, problems } = await import('../src/clas.js');
  const deep = (depth, text, release) => {
    const d = createDesign();
    if (release) d.release = release;
    let parent = d.root.aggs.content[0];
    for (let i = 0; i < depth; i++) {
      const box = createNode('VBox');
      insertNode(d, box, parent.id);
      parent = box;
    }
    const t = createNode('Text');
    t.props.text = { m: 's', v: text };
    insertNode(d, t, parent.id);
    return d;
  };
  const longest = (src) => Math.max(...src.split('\n').map((l) => l.length));
  // the Text at the bottom: the last one of the view
  const textOf = (d) => { let last; walk(d.root, (n) => { if (n.type === 'Text') last = n; return true; }); return last.props.text.v; };
  for (const release of ['', '702']) {
    for (const [depth, text] of [[26, 'y'.repeat(130)], [30, 'several words of a text, with `quotes` and {braces}, '.repeat(6)], [45, 'y'.repeat(40)], [49, 'a b c d e f g h i j k l m n o p q r s t u v w x y z'], [40, 'line one\nline two\tand a tab in a text that is long enough to pass the line']]) {
      const d = deep(depth, text, release);
      const src = generateClass(d);
      assert.ok(longest(src) <= 255, `${depth} deep, ${text.length} characters: ${longest(src)}`);
      assert.deepEqual(problems(d).filter((i) => i.level === 'error'), []);
      assert.equal(textOf(fromClass(src, createDesign())), text, `${depth} deep: the text survives its pieces`);
    }
  }
  // where no cut helps - a piece would be shorter than the chain writer
  // cuts one, or the call itself no longer fits - the line is a problem
  // the list names, with the control it is the line of
  for (const [depth, text] of [[52, 'a b c d e f g h i j k l m n o p q r s t u v w x y z'], [61, 'x']]) {
    const long = deep(depth, text);
    assert.ok(longest(generateClass(long)) > 255);
    assert.match(problems(long).filter((i) => i.level === 'error')[0].text, /^Line \d+ of the class has \d+ characters, ABAP takes 255/);
  }
  const d = deep(61, 'x');
  assert.ok(longest(generateClass(d)) > 255);
  const found = problems(d).filter((i) => i.level === 'error');
  assert.ok(found.length > 0);
  assert.match(found[0].text, /^Line \d+ of the class has \d+ characters, ABAP takes 255 - its control sits too deep in the view/);
  assert.ok(found[0].node);
  assert.deepEqual(validate(d).filter((i) => i.level === 'error'), [], 'validate( ) alone does not see it');
});

// An attribute the view names only inside an expression is data the app has
// to send too: the class binds it there, or the model arrives without it
for (const release of ['750', '702']) {
  test(`an expression binds every attribute it names (${release})`, () => {
    const d = createDesign();
    d.release = release;
    d.attributes = [{ name: 'count', type: 'int', value: '5' }, { name: 'name', type: 'string', value: 'Ada' }];
    const text = createNode('Text');
    insertNode(d, text, d.root.aggs.content[0].id);
    text.props.text = { m: 'x', v: "{= ${/COUNT} > 1 ? ${/NAME} + ${/OTHER} : ${/COUNTER} }" };
    const src = generateClass(d);
    assert.equal(src.match(/client->_bind_path\( count \)/g).length, 1, src);
    assert.equal(src.match(/client->_bind_path\( name \)/g).length, 1, src);
    // a path that names no attribute - and one that only starts like one - stays text
    assert.ok(src.includes('${/OTHER} : ${/COUNTER} }`'), src);
    assert.equal(builderXml(viewChain(d).join('\n')), flat(toXml(d)), 'and the view is the one the designer shows');
  });
}

test('the description is one line of valid XML, cut between characters', () => {
  const xmlOf = (description) => {
    const d = createDesign();
    d.className = 'ZCL_X';
    d.description = description;
    const files = abapGitFiles(d);
    return [files['src/zcl_x.clas.xml'].match(/<DESCRIPT>([^]*?)<\/DESCRIPT>/)[1], files['src/package.devc.xml'].match(/<CTEXT>([^]*?)<\/CTEXT>/)[1]];
  };
  assert.deepEqual(xmlOf('Orders\r\nto\u0001 process\uFFFF'), ['Orders to process', 'Orders to process']);
  // the 60th place is the first half of a pair
  const cut = 'x'.repeat(59);
  assert.deepEqual(xmlOf(`${cut}\u{1F600}y`), [cut, cut]);
  // nothing left to say: the class name
  assert.deepEqual(xmlOf(' \n\u0002'), ['ZCL_X', 'ZCL_X']);
});
