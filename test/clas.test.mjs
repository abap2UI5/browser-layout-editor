// An ABAP class -> design (src/clas.js) and back: every starter's and the
// kitchen sink's class comes back as the design it was generated from -
// byte-identical whether the export patches the imported class or
// generates it anew -, a real sample from abap2UI5/samples imports with
// its view, and what the editor cannot take along is reported, never
// dropped. The abap2UI5 linter's own reconstruction of the chain is the
// independent witness for the view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepareAbap } from '@abap2ui5/linter/reconstruct';
import { allDesigns, allDesigns702 } from './fixtures.mjs';
import { generateClass } from '../src/abap.js';
import { toXml } from '../src/xml.js';
import { createDesign, createNode, insertNode, validate, walk, aggNames, clone, duplicateNode, renameAttribute, removeNode, copyKeptAbap, newId, attributeUsage } from '../src/model.js';
import { fromClass, classReport, classSource, generateClassSource, classFiles, readViewChain, readPublicSection, readSeeds, sourceUrl, repoClassUrl, maskSource, problems } from '../src/clas.js';

const SAMPLE = new URL('./fixtures/z2ui5_cl_smp_app_493.clas.abap', import.meta.url);

// The order of the WHEN branches follows the order the design's
// aggregations were filled in (collectEvents walks them as stored); a read
// class stores them in the order the view writes them, the catalogue's.
// The same view, the same class - up to that order, so the original is
// brought to it before the two are compared
function canonical(design) {
  const d = clone(design);
  walk(d.root, (n) => {
    const sorted = {};
    for (const a of aggNames(n)) if (n.aggs[a]) sorted[a] = n.aggs[a];
    n.aggs = sorted;
    return true;
  });
  return d;
}

// the two views as the runtime sees them: the preview's handler and the
// framework's for the same event
const events = (xml) => xml.replace(/"\.eB\(\)"/g, '"EVENT"').replace(/"\.onEvent\('[A-Z0-9_]+'\)"/g, '"EVENT"');
const flat = (xml) => xml.replace(/>\s+</g, '><');

for (const [id, design] of [...allDesigns(), ...allDesigns702()]) {
  test(`${id}: generate -> import -> generate is byte-identical`, () => {
    const src = generateClass(design);
    const back = fromClass(src, createDesign());
    const r = classReport();
    assert.deepEqual(r.dropped, [], 'every attribute of the chain came through');
    assert.deepEqual(r.unresolved, [], 'every binding found its attribute');
    assert.deepEqual(r.skipped, [], 'every public attribute has an editor type');
    assert.deepEqual(r.seeds, [], 'every seed was read');
    assert.equal(back.className, design.className);
    assert.deepEqual(validate(back).filter((i) => i.level === 'error'), []);
    // the export of an imported class patches the class it came from
    assert.equal(generateClassSource(back), src, 'patched');
    assert.deepEqual(classSource(back).notes, []);
    // and the design alone, generated from nothing, is the same class
    delete back.abap;
    assert.equal(generateClass(back), generateClass(canonical(design)), 'regenerated');
  });

  test(`${id}: the imported design builds the view the linter reconstructs from the class`, () => {
    const src = generateClass(design);
    const back = fromClass(src, createDesign());
    const p = prepareAbap(src);
    assert.equal(p.unplacedTokens, 0);
    assert.equal(events(flat(toXml(back))), events(p.docs[0]));
  });
}

// Until the linter's bind-path-flag the generator wrote the path of a tree
// as _bind( val = … path = abap_true ); classes written then are still read,
// and exported with _bind_path( ), the call the flag stands for
for (const [id, design] of [...allDesigns(), ...allDesigns702()]) {
  const src = generateClass(design);
  if (!src.includes('client->_bind_path( ')) continue;
  test(`${id}: a tree path spelled _bind( path = abap_true ) imports as _bind_path( ) does`, () => {
    const old = src.replace(/client->_bind_path\( (\w+) \)/g, 'client->_bind( val = $1 path = abap_true )');
    assert.notEqual(old, src);
    const back = fromClass(old, createDesign());
    assert.deepEqual(classReport().dropped, []);
    assert.deepEqual(classReport().unresolved, []);
    assert.equal(generateClassSource(back), src, 'the export writes _bind_path( )');
  });
}

test('the attributes and their seeds come out of the class as the data panel holds them', () => {
  const d = allDesigns().find(([id]) => id === 'kitchen-sink-1')[1];
  const back = fromClass(generateClass(d), createDesign());
  const by = Object.fromEntries(back.attributes.map((a) => [a.name, a]));
  assert.equal(by.text.value, 'Hello `world` {not a binding}');
  assert.equal(by.count.value, '42');
  assert.equal(by.amount.value, '1234.50', 'a decimal keeps its text');
  assert.equal(by.flag.value, true);
  assert.equal(by.day.value, '2026-10-14');
  assert.equal(by.clock.value, '12:30:00');
  assert.deepEqual(by.t_rows.fields.map((f) => `${f.name}:${f.type}`), ['NAME:string', 'QTY:int', 'PRICE:decimal', 'DONE:bool', 'DUE:date', 'AT:time']);
  assert.equal(by.t_rows.rows.length, 3);
  assert.deepEqual(by.t_rows.rows[1], { NAME: 'Beta', QTY: '2', PRICE: '19.99', DONE: false, DUE: '2026-02-01', AT: '09:30:00' });
  assert.deepEqual(by.t_blank.rows, [{}, {}], 'rows that set nothing are rows');
  assert.equal(by.t_tree.fields[1].type, 'table', 'a table field is a table');
  assert.deepEqual(by.t_tree.rows[0].NODES, [{ TEXT: 'Child 1', DONE: true }, { TEXT: 'Child 2', DONE: false }]);
  assert.deepEqual(by.t_tree.rows[1].NODES, undefined, 'a row without nodes has none');
});

test('line breaks, tabs and long texts come back as they were written, in both releases', () => {
  const [, d] = allDesigns().find(([id]) => id === 'texts');
  for (const release of ['', '702']) {
    const source = generateClass(Object.assign(clone(d), { release }));
    const back = fromClass(source, createDesign());
    const by = Object.fromEntries(back.attributes.map((a) => [a.name, a]));
    const want = Object.fromEntries(d.attributes.map((a) => [a.name, a]));
    assert.equal(by.note.value, want.note.value, `a string template / char constants (${release || '7.40'})`);
    assert.equal(by.long_text.value, want.long_text.value, `pieces joined with && (${release || '7.40'})`);
    assert.equal(by.t_notes.rows[0].BODY, 'first\nsecond');
    assert.equal(by.t_notes.rows[0].LINES[1].TEXT, want.long_text.value);
    assert.deepEqual(classReport().seeds || [], [], 'every seed was read');
  }
});

test('a string template with an expression in it is not a literal', () => {
  const d = createDesign();
  d.className = 'ZCL_LE_TEMPLATE';
  d.attributes = [{ name: 'greeting', type: 'string', value: '' }];
  const source = generateClass(d).replace("greeting = ``.", 'greeting = |Hello { sy-uname }|.');
  const back = fromClass(source, createDesign());
  assert.equal(back.attributes.find((a) => a.name === 'greeting').value, '');
});

test('a real sample imports: the view, the controls the palette does not know, and a report of what it could not take', () => {
  const src = readFileSync(SAMPLE, 'utf8');
  const d = fromClass(src, createDesign());
  const r = classReport();
  assert.equal(d.className, 'Z2UI5_CL_SMP_APP_493');
  assert.deepEqual(d.attributes, []);
  const shell = d.root.aggs.content[0];
  assert.equal(shell.type, 'Shell');
  assert.deepEqual(r.unknown, ['Shell']);
  const page = shell.aggs[''][0];
  assert.equal(page.type, 'Page');
  assert.equal(page.props.title.v, 'abap2UI5 - Basics I - Hello World, the Smallest App');
  const [strip, title] = page.aggs.content;
  assert.equal(strip.type, 'MessageStrip');
  assert.ok(strip.props.text.v.startsWith('The whole app is what you see below') && strip.props.text.v.endsWith('your own app.'), 'the && pieces are one text');
  assert.deepEqual(strip.props.showIcon, { m: 's', v: 'true' }, 'b = abap_true');
  assert.equal(title.props.level.v, 'H2');
  // what no field of the editor holds is kept as ABAP and reported, by control and attribute
  assert.deepEqual(r.kept, [
    { control: 'Page', attr: 'showNavButton', abap: 'client->check_app_prev_stack( )' },
    { control: 'Page', attr: 'navButtonPress', abap: 'client->_event_nav_app_leave( )' },
  ]);
  assert.deepEqual(r.dropped, []);
  assert.deepEqual(d.abap.raw[page.id].map((a) => `${a.name} ${a.key}`), ['showNavButton b', 'navButtonPress v']);
  // the linter agrees on everything it renders
  const p = prepareAbap(src);
  const mine = flat(toXml(d)).replace(/<mvc:View[^>]*>/, '<mvc:View>');
  const theirs = p.docs[0].replace(/<mvc:View[^>]*>/, '<mvc:View>').replace(/ showNavButton="[^"]*"| navButtonPress="[^"]*"/g, '');
  assert.equal(mine, theirs);
});

test('the export of the sample keeps the class and writes the chain over the three statements it had', () => {
  const src = readFileSync(SAMPLE, 'utf8');
  const d = fromClass(src, createDesign());
  const out = generateClassSource(d);
  // the header comment, the definition, the IF around the view, the display call and the method end are untouched
  for (const kept of ['" @keywords hello world', 'CLASS z2ui5_cl_smp_app_493 DEFINITION PUBLIC.', '    IF client->check_on_navigated( ).', '      client->view_display( view->stringify( ) ).', '    ENDIF.\n\n  ENDMETHOD.\nENDCLASS.\n']) {
    assert.ok(out.includes(kept), `kept: ${kept}`);
  }
  assert.ok(!out.includes('DATA(page)'), 'the split chain is one chain now');
  assert.ok(out.includes('      DATA(view) = z2ui5_cl_ui5_view_builder=>factory(\n          )->ele( n = `View` ns = `mvc`'), 'in the column the old chain started in');
  assert.ok(out.includes("                      )->tag( `Title`\n                          )->a( n = `text`  v = `Hello World`"));
  // the attributes the editor has no field for are back, as they were written
  assert.ok(out.includes('                      )->a( n = `showNavButton`  b = client->check_app_prev_stack( )\n                      )->a( n = `navButtonPress` v = client->_event_nav_app_leave( )\n'), out);
  assert.ok(out.split('\n').every((l) => l.length <= 255));
  // the lines of the chain are linked to their controls, the rest to none
  const { nodeIds, source } = classSource(d);
  const lines = source.split('\n');
  assert.equal(nodeIds.length, lines.length);
  assert.ok(nodeIds[lines.findIndex((l) => l.includes('->tag( `Title`'))]);
  assert.equal(nodeIds[lines.findIndex((l) => l.startsWith('CLASS '))], null);
  // the linter reads the regenerated class to the same view, up to the two kept attributes
  const theirs = events(prepareAbap(out).docs[0]).replace(/<mvc:View[^>]*>/, '<mvc:View>').replace(/ showNavButton="[^"]*"| navButtonPress="[^"]*"/g, '');
  assert.equal(events(flat(toXml(d))).replace(/<mvc:View[^>]*>/, '<mvc:View>'), theirs);
  // and an import of the export is the same class again
  assert.equal(generateClassSource(fromClass(out, createDesign())), out);
});

test('an attribute and an event added in the editor are declared and handled in the imported class', () => {
  const form = allDesigns().find(([id]) => id === 'form')[1];
  const src = generateClass(form);
  const d = fromClass(src, createDesign());
  d.attributes.push({ name: 'note', type: 'string', value: '' });
  d.attributes.push({ name: 't_items', type: 'table', fields: [{ name: 'KEY', type: 'string' }, { name: 'QTY', type: 'int' }], rows: [] });
  const page = d.root.aggs.content[0];
  const input = createNode('Input');
  input.props.value = { m: 'b', v: 'note' };
  input.events.submit = 'ADD';
  insertNode(d, input, page.id);
  const out = generateClassSource(d);
  assert.ok(out.includes('    DATA is_active TYPE abap_bool.\n\n    TYPES:\n      BEGIN OF ty_s_items,\n        key TYPE string,\n        qty TYPE i,\n      END OF ty_s_items.\n    DATA t_items TYPE STANDARD TABLE OF ty_s_items WITH EMPTY KEY.\n    DATA note TYPE string.\n\n  PROTECTED SECTION.'), out);
  assert.ok(out.includes("      WHEN `CANCEL`.\n        client->message_toast_display( `CANCEL - implement me in on_event` ).\n      WHEN `ADD`.\n        client->message_toast_display( `ADD - implement me in on_event` ).\n    ENDCASE."), out);
  assert.ok(out.includes(')->a( n = `value`  v = client->_bind( note )'));
  assert.deepEqual(classSource(d).notes, []);
  // the chain lines still point at their controls after the lines above moved
  const { nodeIds, source } = classSource(d);
  const lines = source.split('\n');
  assert.equal(nodeIds[lines.findIndex((l) => l.includes('->tag( `Switch`'))], page.aggs.content[0].aggs.content[7].id);
  // the class is still what the linter reads as this view
  assert.equal(events(flat(toXml(d))), events(prepareAbap(out).docs[0]));
  // the abapGit files carry the patched class
  assert.equal(classFiles(d)['src/zcl_my_form.clas.abap'], out);
});

test('an attribute added under the name of a method or of an attribute of another section is an error', () => {
  const source = generateClass(createDesign()).replace('  PRIVATE SECTION.\n', `  PRIVATE SECTION.
    TYPES: BEGIN OF ty_s_line,
             city TYPE string,
           END OF ty_s_line.
    DATA: mv_secret TYPE string, mv_more TYPE i.
    METHODS render.
`);
  const d = fromClass(source, createDesign());
  const said = () => problems(d).filter((i) => i.level === 'error').map((i) => /^Attribute (\w+): the class has/.exec(i.text)?.[1]);
  assert.deepEqual(said(), []);
  for (const name of ['mv_more', 'render', 'ty_s_line', 'city']) d.attributes.push({ name, type: 'string', value: '' });
  // a component of a structure is no component of the class
  assert.deepEqual(said(), ['mv_more', 'render', 'ty_s_line']);
});

test('an event the class cannot take a branch for is said, not lost', () => {
  const src = readFileSync(SAMPLE, 'utf8');
  const d = fromClass(src, createDesign());
  const page = d.root.aggs.content[0].aggs[''][0];
  const b = createNode('Button', { props: { text: 'Go' } });
  b.events.press = 'GO';
  insertNode(d, b, page.id);
  const { source, notes } = classSource(d);
  assert.ok(source.includes('v = client->_event( `GO` )'));
  assert.equal(notes.length, 1);
  assert.match(notes[0], /GO/);
  assert.ok(!source.includes('WHEN `GO`'));
});

test('a chain in a variable of another name keeps that name', () => {
  const src = generateClass(allDesigns()[0][1]).replace(/DATA\(view\)/, 'DATA(page)').replace(/view->stringify/, 'page->stringify');
  const d = fromClass(src, createDesign());
  assert.equal(generateClassSource(d), src);
});

test('a 7.02 chain in a variable of another name keeps that name', () => {
  const src = generateClass(allDesigns702()[0][1])
    .replace(/DATA view TYPE REF TO/, 'DATA page TYPE REF TO').replace(/^(\s*)view = /m, '$1page = ').replace(/view->stringify/, 'page->stringify');
  const d = fromClass(src, createDesign());
  assert.equal(generateClassSource(d), src);
});

test('a class renamed in the editor is renamed in its source', () => {
  const src = generateClass(allDesigns()[0][1]);
  const d = fromClass(src, createDesign());
  d.className = 'ZCL_RENAMED';
  const out = generateClassSource(d);
  assert.match(out, /^CLASS zcl_renamed DEFINITION PUBLIC\./m);
  assert.match(out, /^CLASS zcl_renamed IMPLEMENTATION\./m);
  assert.equal(out.split('\n').length, src.split('\n').length);
  assert.equal(out.replace(/zcl_renamed/g, allDesigns()[0][1].className.toLowerCase()), src);
});

test('a rename and a new attribute together: the declaration lands on a line of its own', () => {
  const d = fromClass(generateClass(allDesigns()[0][1]), createDesign());
  d.className = 'ZCL_A_MUCH_LONGER_NAME_NOW';
  d.attributes.push({ name: 'extra', type: 'string', value: '' });
  const out = generateClassSource(d);
  assert.match(out, /^CLASS zcl_a_much_longer_name_now DEFINITION PUBLIC\./m);
  assert.match(out, /\n {4}DATA extra TYPE string\.\n/);
  for (const line of out.split('\n')) assert.ok(!/\bTY$/.test(line), line);
  const { source, nodeIds } = classSource(d);
  const first = nodeIds.findIndex(Boolean);
  assert.match(source.split('\n')[first], /z2ui5_cl_ui5_view_builder=>factory\(/);
});

const appClass = (pub, main, onEvent = '') => `CLASS zcl_x DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
${pub}
  PROTECTED SECTION.
  PRIVATE SECTION.
ENDCLASS.

CLASS zcl_x IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
${main}
  ENDMETHOD.
${onEvent}
ENDCLASS.
`;
const viewHead = `    DATA(view) = z2ui5_cl_ui5_view_builder=>factory(
        )->ele( n = \`View\` ns = \`mvc\`
            )->a( n = \`xmlns\` v = \`sap.m\`
            )->a( n = \`xmlns:mvc\` v = \`sap.ui.core.mvc\` ).`;

test('a view built on after an IF is refused, not half imported', () => {
  const src = appClass('    DATA name TYPE string.', `${viewHead}
    DATA(page) = view->ele( \`Page\` ).
    IF name IS INITIAL.
      page->tag( \`Text\` )->a( n = \`text\` v = \`empty\` ).
    ENDIF.
    page->tag( \`Button\` )->a( n = \`text\` v = \`Go\` ).
    client->view_display( view->stringify( ) ).`);
  assert.throws(() => fromClass(src, createDesign()), /page->/);
});

test('a view another method builds on is refused, not opened without that part', () => {
  const open = (main, more) => fromClass(appClass('', main, more), createDesign());
  // handed to a helper: what the helper adds was not said, and `page` was gone from the class written back
  for (const call of ['add_table( page ).', 'add_table( io_view = page mode = 1 ).', 'DATA(lo_box) = page.']) {
    assert.throws(() => open(`${viewHead}
    DATA(page) = view->ele( \`Page\` ).
    ${call}
    client->view_display( view->stringify( ) ).`), /built on elsewhere \(page in /, call);
  }
  // held in an attribute of the class
  const attribute = viewHead.replace('DATA(view)', 'mo_view');
  const show = '\n    add_table( ).\n    client->view_display( mo_view->stringify( ) ).';
  for (const ref of ['mo_view', 'me->mo_view']) {
    assert.throws(() => open(attribute + show, `  METHOD add_table.\n    ${ref}->tag( \`Table\` ).\n  ENDMETHOD.`), /built on elsewhere \(mo_view->/);
  }
  // another method's own variable of that name is not this one, a parameter of that name neither
  assert.doesNotThrow(() => open(`${viewHead}\n    log( view = name ).\n    client->view_display( view->stringify( ) ).`, '  METHOD other.\n    view->tag( `X` ).\n  ENDMETHOD.'));
  assert.doesNotThrow(() => open(attribute + show));
});

test('FINAL( ) declares the variable of a chain as DATA( ) does, and stays', () => {
  const src = appClass('', `${viewHead.replace('DATA(view)', 'FINAL(view)')}
    FINAL(page) = view->ele( \`Page\` ).
    page->tag( \`Text\` ).
    client->view_display( page->stringify( ) ).`);
  assert.match(generateClassSource(fromClass(src, createDesign())), /^ {4}FINAL\(page\) = z2ui5_cl_ui5_view_builder=>factory\($/m);
  const own = src.replace('page->stringify', 'view->stringify');
  assert.match(generateClassSource(fromClass(own, createDesign())), /^ {4}FINAL\(view\) = z2ui5_cl_ui5_view_builder=>factory\($/m);
});

test('a new event goes into the CASE of the events, not into one nested in a branch, and WHEN A OR B handles both', () => {
  const onEvent = `  METHOD on_event.
    CASE client->get_event( ).
      WHEN \`SAVE\` OR \`CANCEL\`.
        CASE name.
          WHEN \`x\`.
          WHEN OTHERS.
        ENDCASE.
      WHEN OTHERS.
    ENDCASE.
  ENDMETHOD.`;
  const src = appClass('    DATA name TYPE string.', `${viewHead.replace(' ).', '')}
            )->ele( \`Page\`
                )->tag( \`Button\`
                    )->a( n = \`press\` v = client->_event( \`SAVE\` ) ).
    client->view_display( view->stringify( ) ).`, onEvent);
  const d = fromClass(src, createDesign());
  const btn = createNode('Button');
  btn.events.press = 'DELETE';
  const btn2 = createNode('Button');
  btn2.events.press = 'CANCEL';
  insertNode(d, btn, d.root.aggs.content[0].id);
  insertNode(d, btn2, d.root.aggs.content[0].id);
  const out = generateClassSource(d);
  assert.ok(!out.includes('WHEN `CANCEL`.'), 'CANCEL is handled by WHEN `SAVE` OR `CANCEL`');
  assert.match(out, /ENDCASE\.\n {6}WHEN `DELETE`\.\n.*\n {6}WHEN OTHERS\.\n {4}ENDCASE\./);
});

// a class whose view raises SAVE, its on_event as given; `edit` adds a
// button that raises GO
const eventClass = (onEvent) => appClass('', `${viewHead.replace(' ).', '')}
            )->ele( \`Page\`
                )->tag( \`Button\`
                    )->a( n = \`press\` v = client->_event( \`SAVE\` ) ).
    client->view_display( view->stringify( ) ).`, `  METHOD on_event.
${onEvent}
  ENDMETHOD.`);
const onEventOf = (source) => source.slice(source.indexOf('  METHOD on_event.'));
const withGo = (src) => {
  const d = fromClass(src, createDesign());
  const b = createNode('Button');
  b.events.press = 'GO';
  insertNode(d, b, d.root.aggs.content[0].id);
  return classSource(d);
};

test('an event the opened class raises itself gets no branch: WHEN OTHERS or an IF handles it', () => {
  for (const body of [
    '    CASE client->get_event( ).\n      WHEN OTHERS.\n        handle( client->get_event( ) ).\n    ENDCASE.',
    '    IF client->get_event( ) = `SAVE`.\n      save( ).\n    ENDIF.',
  ]) {
    const src = eventClass(body);
    const { source, notes } = classSource(fromClass(src, createDesign()));
    assert.equal(onEventOf(source), onEventOf(src));
    assert.deepEqual(notes, []);
  }
});

test('a new event gets its branch whatever else says CASE, WHEN or check_on_event', () => {
  const branch = '      WHEN `GO`.\n        client->message_toast_display( `GO - implement me in on_event` ).\n';
  const cases = (body, before = '') => `${before}    CASE client->get_event( ).\n      WHEN \`SAVE\`.\n${body}    ENDCASE.`;
  for (const src of [
    // the word CASE inside other statements
    cases('        TRANSLATE name TO UPPER CASE.\n        FIND `a` IN name IGNORING CASE.\n'),
    // a WHEN of another CASE, and a comment, handle no event
    cases('', '    CASE name.\n      WHEN `GO`.\n        RETURN.\n    ENDCASE.\n'),
    cases('', '*   IF client->check_on_event( `GO` ).\n'),
  ]) {
    const { source, notes } = withGo(eventClass(src));
    assert.equal(onEventOf(source), onEventOf(eventClass(src.replace(/ {4}ENDCASE\.$/, `${branch}$&`))));
    assert.deepEqual(notes, []);
  }
  // all on one line: the branch stands in the CASE, not in front of it
  const { source } = withGo(eventClass('    CASE client->get_event( ). WHEN `SAVE`. save( ). ENDCASE.'));
  assert.match(source, /CASE client->get_event\( \)\. WHEN `SAVE`\. save\( \)\.\n +WHEN `GO`\.\n.*\n +ENDCASE\.\n/);
});

test('public attributes: a comma in a literal, VALUE with READ-ONLY, => in a seed row', () => {
  const pub = readPublicSection(appClass("    DATA city TYPE string VALUE `Walldorf, DE`.\n    DATA cnt TYPE i VALUE 5 READ-ONLY.", ''));
  assert.deepEqual(pub.attributes.map((a) => [a.name, a.value]), [['city', 'Walldorf, DE'], ['cnt', '5']]);
  const attrs = [{ name: 't_x', type: 'table', fields: [{ name: 'ID', type: 'string' }, { name: 'NAME', type: 'string' }], rows: [] }];
  const notes = readSeeds(appClass('', '    t_x = VALUE #( ( id = `1` name = `a` && cl_abap_char_utilities=>newline && `b` ) ).'), attrs);
  assert.deepEqual(notes, []);
  assert.deepEqual(attrs[0].rows, [{ ID: '1', NAME: 'a\nb' }]);
});

test('a table added to an imported 7.02 class is declared with the key 7.02 has', () => {
  const d = fromClass(generateClass(allDesigns702()[0][1]), createDesign());
  assert.equal(d.release, '702');
  d.attributes.push({ name: 't_items', type: 'table', fields: [{ name: 'KEY', type: 'string' }, { name: 'SUB', type: 'table', fields: [{ name: 'X', type: 'string' }] }], rows: [] });
  const out = generateClassSource(d);
  assert.match(out, /DATA t_items TYPE STANDARD TABLE OF ty_s_items WITH DEFAULT KEY\./);
  assert.match(out, /sub +TYPE STANDARD TABLE OF \w+ WITH DEFAULT KEY,/);
  assert.doesNotMatch(out, /WITH EMPTY KEY/);
});

test('a 7.02 class is 7.02 whatever its builder variable is called', () => {
  const src = generateClass(allDesigns702()[0][1]).replace(/DATA view TYPE REF TO/, 'DATA lo_view TYPE REF TO')
    .replace(/^(\s*)view = /m, '$1lo_view = ').replace(/view->stringify/, 'lo_view->stringify');
  assert.equal(fromClass(src, createDesign()).release, '702');
});

test('what cannot be read is refused with a reason', () => {
  assert.throws(() => fromClass('CLASS zcl_x DEFINITION PUBLIC.\n  PUBLIC SECTION.\n    INTERFACES z2ui5_if_app.\nENDCLASS.\nCLASS zcl_x IMPLEMENTATION.\nENDCLASS.\n', createDesign()), /Nothing here builds a view/);
  const two = generateClass(allDesigns()[0][1]);
  assert.throws(() => fromClass(two + two, createDesign()), /more than one view/);
  assert.throws(() => fromClass(two.replace('tag( `Page`', 'tag( lv_name'), createDesign()), /not a literal/);
  assert.throws(() => fromClass(two.replace("ele( n = `View` ns = `mvc`", "ele( n = `FragmentDefinition` ns = `core`"), createDesign()), /not an mvc:View/);
  // the reason names what stands in the way, in the words of the class
  const why = (main) => readViewChain(`METHOD x. ${main} ENDMETHOD.`).why;
  assert.match(why('client->view_display( z2ui5_cl_ui5_view_builder=>factory( )->ele( `View` )->stringify( ) ).'), /part of another statement \(client->view_display\(/);
  assert.match(why('DATA(xml) = z2ui5_cl_ui5_view_builder=>factory( )->ele( `View` )->stringify( ).'), /rendered in the statement that builds it/);
  assert.match(why('DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).\n" the title\nDATA(title) = `x`.\nview->ele( `View` ).'), /view-> after DATA\(title\) = `x`\./);
  const chain = readViewChain('METHOD x. DATA(v) = z2ui5_cl_ui5_view_builder=>factory( )->ele( `View` )->foo( ). ENDMETHOD.');
  assert.equal(chain.ok, false);
  assert.match(chain.why, /foo/);
});

test('an attribute set twice, or given two of v, b and t, is refused - never one of them dropped', () => {
  const at = (chain) => readViewChain(`METHOD x. DATA(v) = z2ui5_cl_ui5_view_builder=>factory( )->ele( n = \`View\` ns = \`mvc\` )->tag( \`Button\` )${chain}. ENDMETHOD.`);
  // the same attribute twice: the view would keep the last, A gone
  let chain = at('->a( n = `text` v = `A` )->a( n = `text` v = `B` )');
  assert.equal(chain.ok, false);
  assert.match(chain.why, /`text` is set twice on Button/);
  // twice, another attribute between, the second a b
  chain = at('->a( n = `text` v = `A` )->a( n = `type` v = `Emphasized` )->a( n = `text` b = abap_true )');
  assert.equal(chain.ok, false);
  assert.match(chain.why, /set twice/);
  // the old `v = `` b = client->_bind_edit( x )`: read as an empty v, the binding was lost
  chain = at('->a( n = `value` v = `` b = client->_bind_edit( name ) )');
  assert.equal(chain.ok, false);
  assert.match(chain.why, /`value` is given more than one of v, b and t/);
  assert.equal(at('->a( n = `text` v = `A` t = `B` )').ok, false);
  // one of each is read as before
  assert.equal(at('->a( n = `text` v = `A` )->a( n = `type` v = `Emphasized` )').ok, true);
  // and a class with one says so on import
  const form = generateClass(allDesigns().find(([id]) => id === 'form')[1]);
  const src = form.replace('->a( n = `text` v = `Name`', '->a( n = `text` v = `Name` )->a( n = `text` v = `Again`');
  assert.notEqual(src, form);
  assert.throws(() => fromClass(src, createDesign()), /set twice/);
});

test('a comment inside a string template\'s embedded expression holds no brace', () => {
  // |...{ ... }...| whose expression runs over lines may carry a comment,
  // and a } in it is the comment's: read as the expression's end, the
  // template ended at that line, its closing | opened another, and the
  // statement ran on into the chain below (the linter's scrub( ) reads it
  // the same way, as does the playground's chain-read.mjs)
  const template = '    DATA(hello) = |Hello { to_upper(\n'
    + '      " a } in a comment, and a | too\n'
    + '* a line comment with a }\n'
    + '      name ) }!|.\n';
  const masked = maskSource(template);
  assert.equal(masked.indexOf('.'), template.indexOf('|.') + 1, 'the statement ends after the template');
  assert.doesNotMatch(masked, /[|{}]/);
  const form = generateClass(allDesigns().find(([id]) => id === 'form')[1]);
  const at = '    DATA(view) = z2ui5_cl_ui5_view_builder=>factory(';
  const src = form.replace(at, template + at);
  assert.notEqual(src, form);
  const design = fromClass(src, createDesign());
  assert.deepEqual(classReport().dropped, []);
  assert.equal(generateClassSource(design), src, 'the template stays, the chain round-trips');
  assert.equal(readViewChain(src).start, readViewChain(form).start + template.length);
});

test('the public section: the types the editor has, the rest reported, DATA: chains and VALUE', () => {
  const pub = readPublicSection(`CLASS zcl_x DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
    TYPES: BEGIN OF ty_row,
             id    TYPE string,
             qty   TYPE i,
             price TYPE p LENGTH 16 DECIMALS 2,
             done  TYPE abap_bool,
           END OF ty_row.
    TYPES ty_t_rows TYPE STANDARD TABLE OF ty_row WITH DEFAULT KEY.
    TYPES: BEGIN OF ty_deep, name TYPE string, obj TYPE REF TO object, END OF ty_deep.
    DATA: mv_name TYPE string VALUE 'Jane', " a comment with a . in it
          mv_count TYPE i,
          mv_when TYPE d.
    DATA mt_rows TYPE ty_t_rows.
    DATA mt_rows2 TYPE TABLE OF ty_row.
    DATA mt_deep TYPE STANDARD TABLE OF ty_deep WITH EMPTY KEY.
    DATA mv_bukrs TYPE bukrs.
    DATA mo_ref TYPE REF TO zcl_other.
    DATA ms_row TYPE ty_row.
    CONSTANTS c TYPE string VALUE 'x'.
    METHODS foo.
  PROTECTED SECTION.
ENDCLASS.`);
  assert.deepEqual(pub.attributes.map((a) => [a.name, a.type, a.value]), [['mv_name', 'string', 'Jane'], ['mv_count', 'int', ''], ['mv_when', 'date', ''], ['mt_rows', 'table', undefined], ['mt_rows2', 'table', undefined]]);
  assert.deepEqual(pub.attributes[3].fields, [{ name: 'ID', type: 'string' }, { name: 'QTY', type: 'int' }, { name: 'PRICE', type: 'decimal' }, { name: 'DONE', type: 'bool' }]);
  assert.deepEqual(pub.skipped.map((s) => s.name), ['mt_deep', 'mv_bukrs', 'mo_ref', 'ms_row']);
  // a constant is no attribute, but a name the class has
  assert.deepEqual(pub.declared, ['mv_name', 'mv_count', 'mv_when', 'mt_rows', 'mt_rows2', 'mt_deep', 'mv_bukrs', 'mo_ref', 'ms_row', 'c']);
});

test('seeds: model_init first, literals only, the rest said', () => {
  const attrs = [{ name: 'name', type: 'string', value: '' }, { name: 'n', type: 'int', value: '' }, { name: 't_rows', type: 'table', fields: [{ name: 'A', type: 'string' }, { name: 'B', type: 'bool' }], rows: [] }];
  const notes = readSeeds(`CLASS zcl_x IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    name = \`not this one\`.
  ENDMETHOD.
  METHOD model_init.
    me->name = 'it''s'.
    n = lv_other.
    t_rows = VALUE #( ( a = \`x\` b = abap_true ) ( a = \`y\` ) ( a = lv_z ) ).
  ENDMETHOD.
ENDCLASS.`, attrs);
  assert.equal(attrs[0].value, "it's");
  assert.equal(attrs[1].value, '');
  assert.deepEqual(attrs[2].rows, [{ A: 'x', B: true }, { A: 'y' }, {}]);
  assert.deepEqual(notes, ['n: its value is not a literal, the sample value stays empty', 't_rows-A: not a literal, left empty']);
});

test('seeds: rows added one by one, work areas that keep their fields, no row of an event or a loop', () => {
  const table = '    TYPES: BEGIN OF ty_s, a TYPE string, b TYPE i, END OF ty_s.\n    DATA t_rows TYPE STANDARD TABLE OF ty_s WITH EMPTY KEY.\n';
  const read = (init, more = '') => {
    const src = appClass(table, '', (init ? `  METHOD model_init.\n${init}\n  ENDMETHOD.\n` : '') + more);
    const { attributes } = readPublicSection(src);
    const notes = readSeeds(src, attributes);
    return { rows: attributes[0].rows, notes };
  };
  assert.deepEqual(read('APPEND VALUE #( a = `1` b = 1 ) TO t_rows.\nINSERT VALUE ty_s( a = `2` ) INTO TABLE me->t_rows.'), { rows: [{ A: '1', B: '1' }, { A: '2' }], notes: [] });
  // after the VALUE #( ): the first rows are not dropped for the added one
  assert.deepEqual(read('t_rows = VALUE #( ( a = `1` ) ).\nls-a = `2`.\nAPPEND ls TO t_rows.').rows, [{ A: '1' }, { A: '2' }]);
  // ABAP clears no work area on its own; INSERT adds as APPEND does, and VALUE fills one in one go
  assert.deepEqual(read('ls-a = `1`.\nls-b = 1.\nAPPEND ls TO t_rows.\nls-b = 2.\nINSERT ls INTO TABLE t_rows.\nCLEAR: ls.\nls-b = 3.\nAPPEND ls TO t_rows.\nls = VALUE #( a = `4` ).\nAPPEND ls TO t_rows.').rows,
    [{ A: '1', B: '1' }, { A: '1', B: '2' }, { B: '3' }, { A: '4' }]);
  const loop = read('DO 3 TIMES.\n  APPEND VALUE #( b = 1 ) TO t_rows.\nENDDO.');
  assert.deepEqual(loop, { rows: [], notes: ['t_rows: a loop adds rows to it, they are left out'] });
  // what an event adds is not what the app starts with
  const event = '  METHOD on_event.\n    APPEND VALUE #( a = `9` ) TO t_rows.\n    ls-a = `8`.\n    APPEND ls TO t_rows.\n  ENDMETHOD.\n';
  assert.deepEqual(read('', `  METHOD on_init.\n    t_rows = VALUE #( ( a = \`1\` ) ).\n  ENDMETHOD.\n${event}`).rows, [{ A: '1' }]);
  // a parameter of a call in a row is no field of the row
  assert.deepEqual(read('t_rows = VALUE #( ( a = text( n = `x` b = 3 ) ) ( a = `q` b = 2 ) ).'), { rows: [{}, { A: 'q', B: '2' }], notes: ['t_rows-A: not a literal, left empty'] });
});

test('blanks in a VALUE of the public section stay, and 7.02 is told from a chained DATA: too', () => {
  const pub = readPublicSection(appClass('    DATA  title   TYPE string\n      VALUE `a   b`   READ-ONLY.', ''));
  assert.deepEqual(pub.attributes.map((a) => [a.name, a.value]), [['title', 'a   b']]);
  const src = (data, pubs = '') => fromClass(appClass(pubs, `    ${data}\n${viewHead.replace('DATA(view)', 'view')}\n    client->view_display( view->stringify( ) ).`), createDesign()).release;
  assert.equal(src('DATA: lv_x TYPE i,\n          view TYPE REF TO z2ui5_cl_ui5_view_builder.'), '702');
  assert.equal(src('DATA view TYPE REF TO z2ui5_cl_ui5_view_builder.', '    DATA t TYPE STANDARD TABLE OF string WITH EMPTY KEY.'), '', '7.02 has no EMPTY KEY');
});

test('ABAP in capitals, me->client, and the view under another prefix are read as what they are', () => {
  const src = appClass('    DATA NAME TYPE STRING.', `${viewHead.replace(' ).', '')}
            )->TAG( N = \`Input\`
                )->A( N = \`value\`  V = CLIENT->_BIND( NAME )
                )->A( N = \`submit\` V = CLIENT->_EVENT( VAL = \`SAVE\` )
            )->TAG( \`Text\`
                )->A( N = \`text\` V = me->client->_bind( name ) ).
    client->view_display( view->stringify( ) ).`);
  const d = fromClass(src, createDesign());
  assert.deepEqual(classReport().kept, []);
  const [input, text] = d.root.aggs.content;
  assert.deepEqual(input.props.value, text.props.text);
  assert.equal(input.props.value.m, 'b');
  assert.equal(input.events.submit, 'SAVE');
  const root = (view) => fromClass(appClass('', `    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( )->${view} ).\n    client->view_display( view->stringify( ) ).`), createDesign());
  for (const view of [
    'ele( `mvc:View` )->a( n = `xmlns` v = `sap.m` )->a( n = `xmlns:mvc` v = `sap.ui.core.mvc` )->tag( `Button`',
    'ele( `View` )->a( n = `xmlns` v = `sap.ui.core.mvc` )->a( n = `xmlns:m` v = `sap.m` )->tag( n = `Button` ns = `m`',
  ]) assert.deepEqual(root(view).root.aggs.content.map((n) => n.type), ['Button'], view);
  assert.throws(() => root('ele( `core:FragmentDefinition` )->a( n = `xmlns:core` v = `sap.ui.core` )->tag( `Button`'), /builds core:FragmentDefinition, not an mvc:View/);
});

test('where a class may come from', () => {
  const here = 'https://abap2ui5.github.io/browser-layout-editor/index.html';
  assert.equal(sourceUrl('https://raw.githubusercontent.com/abap2UI5/samples/main/src/z2ui5_cl_smp_app_493.clas.abap', here), 'https://raw.githubusercontent.com/abap2UI5/samples/main/src/z2ui5_cl_smp_app_493.clas.abap');
  assert.equal(sourceUrl('https://github.com/abap2UI5/samples/blob/main/src/z2ui5_cl_smp_app_493.clas.abap', here), 'https://raw.githubusercontent.com/abap2UI5/samples/main/src/z2ui5_cl_smp_app_493.clas.abap');
  assert.equal(sourceUrl('/test/fixtures/x.clas.abap', here), 'https://abap2ui5.github.io/test/fixtures/x.clas.abap');
  assert.throws(() => sourceUrl('https://example.com/x.clas.abap', here), /not from example.com/);
  assert.throws(() => sourceUrl('https://user:pw@raw.githubusercontent.com/a/b/c.clas.abap', here), /user name/);
  assert.equal(repoClassUrl('ZCL_MY_APP', 'abap2UI5/samples'), 'https://raw.githubusercontent.com/abap2UI5/samples/main/src/zcl_my_app.clas.abap');
  assert.equal(repoClassUrl('/abc/cl_app', 'o/r', 'dev', ''), 'https://raw.githubusercontent.com/o/r/dev/%23abc%23cl_app.clas.abap');
  assert.equal(repoClassUrl('ZCL_X', 'o/r', 'feature/x'), 'https://raw.githubusercontent.com/o/r/feature/x/src/zcl_x.clas.abap');
  assert.equal(repoClassUrl('ZCL_X', 'o/r', 'a b/#c'), 'https://raw.githubusercontent.com/o/r/a%20b/%23c/src/zcl_x.clas.abap');
  assert.throws(() => repoClassUrl('ZCL_X', 'not a repo'), /owner\/repo/);
  // the folder is a path, never a query or a fragment - and nothing walks up
  assert.equal(repoClassUrl('ZCL_X', 'o/r', 'main', '/src/a?b#c/'), 'https://raw.githubusercontent.com/o/r/main/src/a%3Fb%23c/zcl_x.clas.abap');
  assert.throws(() => repoClassUrl('ZCL_X', 'o/..'), /owner\/repo/);
  for (const ref of ['..', 'a/../b', '.', 'a//b']) assert.throws(() => repoClassUrl('ZCL_X', 'o/r', ref), /not a branch/, ref);
  for (const path of ['..', 'src/../../x']) assert.throws(() => repoClassUrl('ZCL_X', 'o/r', 'main', path), /not a folder/, path);
});

test('raw attributes: kept on their control, replaced by what the editor sets, gone with the control', () => {
  const src = generateClass(allDesigns().find(([id]) => id === 'form')[1])
    .replace(')->tag( `Input`\n', ')->tag( `Input`\n                                )->a( n = `id`             v = `nameInput`\n                                )->a( n = `core:require`   v = `{ Util: \'z/util\' }`\n                                )->a( n = `valueState`     v = COND #( WHEN name IS INITIAL\n                                                                THEN `Error` ELSE `None` )\n')
    .replace(')->a( n = `height`       v = `100%`', ')->a( n = `height`       v = `100%`\n            )->a( n = `controllerName` v = lv_controller');
  const d = fromClass(src, createDesign());
  const r = classReport();
  assert.deepEqual(r.kept.map((k) => `${k.control}.${k.attr} = ${k.abap}`), [
    'Input.id = `nameInput`',
    "Input.core:require = `{ Util: 'z/util' }`",
    'Input.valueState = COND #( WHEN name IS INITIAL THEN `Error` ELSE `None` )',
  ], 'a multi-line operand is one line, its literal untouched');
  assert.deepEqual(r.dropped, [{ control: 'mvc:View', attr: 'controllerName', abap: 'lv_controller' }]);
  const out = generateClassSource(d);
  assert.ok(out.includes(')->a( n = `valueState`   v = COND #( WHEN name IS INITIAL THEN `Error` ELSE `None` )'), out);
  assert.ok(out.includes(')->a( n = `core:require` v = `{ Util: \'z/util\' }`'));
  assert.ok(!out.includes('controllerName'), 'the View is the generator\'s');
  // the editor's own value wins over the kept one
  const form = d.root.aggs.content[0].aggs.content[0];
  const input = form.aggs.content[1];
  input.props.valueState = { m: 's', v: 'Warning' };
  const set = generateClassSource(d);
  assert.ok(set.includes('v = `Warning`') && !set.includes('COND #('));
  // a deleted control takes its raw attributes along
  form.aggs.content.splice(1, 1);
  assert.ok(!generateClassSource(d).includes('nameInput'));
});

test('an initial date or time in a seed row is no value, as abap2UI5 sends it', () => {
  const attrs = [{ name: 't_x', type: 'table', fields: [{ name: 'D', type: 'date' }, { name: 'T', type: 'time' }], rows: [] }];
  readSeeds(appClass('', "    t_x = VALUE #( ( d = '00000000' t = '000000' ) ( d = '20240229' t = '123000' ) )."), attrs);
  assert.deepEqual(attrs[0].rows, [{ D: '', T: '' }, { D: '2024-02-29', T: '12:30:00' }]);
});

test('a view rendered from a variable a later statement declared: the one statement written back declares that variable', () => {
  const body = (render) => `${viewHead}
    DATA(page) = view->ele( \`Page\` ).
    page->tag( \`Text\` )->a( n = \`text\` v = client->_bind( name ) ).
    client->view_display( ${render} ).`;
  const d = fromClass(appClass('    DATA name TYPE string.', body('page->stringify( )')), createDesign());
  const out = generateClassSource(d);
  // `view` is gone with the statement that declared it; what is left is
  // `page`, which the class still renders - declared by the chain
  assert.match(out, /\n {4}DATA\(page\) = z2ui5_cl_ui5_view_builder=>factory\(\n/);
  assert.ok(!/\bview\s*(=|->)/.test(maskSource(out).replace(/client->view_display/g, '')), out);
  assert.match(out, /client->view_display\( page->stringify\( \) \)\./);
  // the chain as a whole is the same view
  assert.deepEqual(canonical(fromClass(out, createDesign())).root.aggs.content[0].type, 'Page');
  assert.equal(generateClassSource(fromClass(out, createDesign())), out, 'and is stable from there');
  // rendered from the first variable: nothing changes
  const same = generateClassSource(fromClass(appClass('    DATA name TYPE string.', body('view->stringify( )')), createDesign()));
  assert.match(same, /\n {4}DATA\(view\) = z2ui5_cl_ui5_view_builder=>factory\(\n/);
  // declared before the chain (7.02, or any release): assigned, not declared again
  const before = appClass('    DATA name TYPE string.', `    DATA view TYPE REF TO z2ui5_cl_ui5_view_builder.
    DATA page TYPE REF TO z2ui5_cl_ui5_view_builder.
    view = z2ui5_cl_ui5_view_builder=>factory(
        )->ele( n = \`View\` ns = \`mvc\`
            )->a( n = \`xmlns\` v = \`sap.m\`
            )->a( n = \`xmlns:mvc\` v = \`sap.ui.core.mvc\` ).
    page = view->ele( \`Page\` ).
    page->tag( \`Text\` )->a( n = \`text\` v = client->_bind( name ) ).
    client->view_display( page->stringify( ) ).`);
  assert.match(generateClassSource(fromClass(before, createDesign())), /\n {4}page = z2ui5_cl_ui5_view_builder=>factory\(\n/);
  // two of them cannot be declared by one statement: refused, not written wrong
  assert.throws(() => fromClass(appClass('    DATA name TYPE string.', `${viewHead}
    DATA(page) = view->ele( \`Page\` ).
    page->tag( \`Text\` )->a( n = \`text\` v = client->_bind( name ) ).
    IF name IS INITIAL.
      client->view_display( page->stringify( ) ).
    ELSE.
      client->view_display( view->stringify( ) ).
    ENDIF.`), createDesign()), /rendered from more than one variable \(page, view\)/);
});

test('an attribute kept as ABAP: on one line while that fits, in its author\'s lines where it does not', () => {
  const rows = Array.from({ length: 8 }, (_, i) => `                        ( \`argument number ${i} that is quite long indeed, really\` )`).join('\n');
  const src = appClass('    DATA name TYPE string.', `${viewHead.replace(' ).', '')}
            )->ele( \`Page\`
                )->tag( \`Button\`
                    )->a( n = \`text\`  v = \`Go\`
                    )->a( n = \`press\` v = client->_event( val   = \`GO\` " the event
                                               t_arg = VALUE #(
${rows} ) )
                )->tag( \`Button\`
                    )->a( n = \`press\` v = client->_event( val   = \`NO\`
                                               t_arg = VALUE #( ( \`short\` ) ) ) ).
    client->view_display( view->stringify( ) ).`);
  const d = fromClass(src, createDesign());
  const kept = classReport().kept;
  assert.equal(kept.length, 2);
  assert.ok(kept[0].abap.length > 255 && !kept[0].abap.includes('\n'), 'the report shows the operand on one line');
  const out = generateClassSource(d);
  out.split('\n').forEach((line, i) => assert.ok(line.length <= 255, `line ${i + 1} is ${line.length} characters long`));
  assert.ok(!/[ \t]\n/.test(out), 'no line ends in whitespace');
  // the long one in its lines, its comment left out (a comment is not part of an operand)
  assert.match(out, /\)->a\( n = `press` v = client->_event\( val {3}= `GO`\n\s+t_arg = VALUE #\(\n/);
  assert.ok(!out.includes('" the event'));
  for (let i = 0; i < 8; i++) assert.ok(out.includes(`( \`argument number ${i} that is quite long indeed, really\` )`));
  // the short one on its line, as every call of the chain
  assert.ok(out.includes(')->a( n = `press` v = client->_event( val = `NO` t_arg = VALUE #( ( `short` ) ) ) ).'), out);
  // what was written is read again as the same two attributes
  fromClass(out, createDesign());
  assert.deepEqual(classReport().kept.map((k) => k.abap), kept.map((k) => k.abap));
  assert.deepEqual(problems(d).filter((i) => i.level === 'error'), []);
  // an attribute kept as ABAP that is one line of more than 255 characters
  // cannot be cut here: the line is a problem, not a silent export
  const one = fromClass(appClass('    DATA name TYPE string.', `${viewHead.replace(' ).', '')}
            )->ele( \`Page\`
                )->tag( \`Button\`
                    )->a( n = \`press\` v = client->_event( val = \`GO\` t_arg = VALUE #( ${Array.from({ length: 8 }, (_, i) => `( \`argument number ${i} that is quite long indeed\` )`).join(' ')} ) ) ).
    client->view_display( view->stringify( ) ).`), createDesign());
  assert.match(problems(one).filter((i) => i.level === 'error')[0].text, /^Line \d+ of the class has \d+ characters, ABAP takes 255/);
});

test('sample values the opened class does not seed are named: the export leaves model_init to its author', () => {
  const src = appClass('    DATA name TYPE string.\n    DATA t_x TYPE STANDARD TABLE OF ty_s_x WITH EMPTY KEY.', `    name = \`Ada\`.
    t_x = VALUE #( ( a = \`1\` ) ).
${viewHead.replace(' ).', '')}
            )->ele( \`Page\`
                )->tag( \`Text\`
                    )->a( n = \`text\` v = client->_bind( name ) ).
    client->view_display( view->stringify( ) ).`).replace('    INTERFACES z2ui5_if_app.', '    INTERFACES z2ui5_if_app.\n    TYPES:\n      BEGIN OF ty_s_x,\n        a TYPE string,\n      END OF ty_s_x.');
  const d = fromClass(src, createDesign());
  assert.deepEqual(d.attributes.map((a) => [a.name, a.value ?? a.rows]), [['name', 'Ada'], ['t_x', [{ A: '1' }]]]);
  assert.deepEqual(classSource(d).notes, [], 'as it came: the class seeds what the canvas shows');
  // an attribute the editor adds, with a value; a value and a row changed
  d.attributes.push({ name: 'city', type: 'string', value: 'Walldorf' });
  d.attributes.push({ name: 'empty', type: 'string', value: '' });
  d.attributes[0].value = 'Grace';
  d.attributes[1].rows.push({ A: '2' });
  const { source, notes } = classSource(d);
  assert.deepEqual(notes, ['the sample values of name, t_x, city show on the canvas only - model_init is the class\'s own, set them there']);
  assert.match(source, /\n {4}DATA city TYPE string\.\n/);
  assert.ok(!source.includes('Walldorf') && !source.includes('Grace'), 'no line of model_init is written');
});

test('a helper class in front of the app class, or announced there, is not the class that is opened', () => {
  const app = appClass('    DATA name TYPE string.', `${viewHead.replace(' ).', '')}
            )->tag( \`Input\`
                )->a( n = \`value\` v = client->_bind( name ) ).
    client->view_display( view->stringify( ) ).`, '  METHOD model_init.\n    name = `Jane`.\n  ENDMETHOD.');
  const helper = `CLASS lcl_h DEFINITION.
  PUBLIC SECTION.
    DATA other TYPE string.
    METHODS model_init.
ENDCLASS.
CLASS lcl_h IMPLEMENTATION.
  METHOD model_init.
    other = \`x\`.
  ENDMETHOD.
ENDCLASS.
`;
  for (const front of ['CLASS lcl_h DEFINITION DEFERRED.\n', helper]) {
    const d = fromClass(front + app, createDesign());
    assert.equal(d.className, 'ZCL_X');
    assert.deepEqual(d.attributes.map((a) => [a.name, a.value]), [['name', 'Jane']]);
    assert.deepEqual(classReport().kept, [], 'the binding found its attribute');
    // an attribute and a name of the editor's go to the app class
    d.className = 'ZCL_Y';
    d.attributes.push({ name: 'added', type: 'string', value: '' });
    const out = generateClassSource(d);
    assert.ok(out.startsWith(front), 'the helper class stays as it was');
    assert.match(out.slice(front.length), /CLASS zcl_y DEFINITION[\s\S]*DATA added TYPE string\.[\s\S]*CLASS zcl_y IMPLEMENTATION/);
  }
});

test('the public section: a structure is one name and never its components, and every name the class declares is known', () => {
  const pub = readPublicSection(`CLASS zcl_x DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
    TYPES BEGIN OF ty_s_incl.
    INCLUDE TYPE ty_s_base.
    TYPES extra TYPE string.
    TYPES END OF ty_s_incl.
    TYPES: BEGIN OF ty_s_nested,
             name TYPE string,
             BEGIN OF inner,
               x TYPE string,
             END OF inner,
           END OF ty_s_nested.
    DATA: BEGIN OF ms_screen,
            name TYPE string,
            BEGIN OF ms_inner,
              city TYPE string,
            END OF ms_inner,
          END OF ms_screen,
          title TYPE string ##NEEDED.
    DATA BEGIN OF ms_old.
    DATA zip TYPE string.
    DATA END OF ms_old.
    DATA name TYPE string.
    DATA name2 LIKE name.
    DATA code(10) TYPE c.
    DATA flag.
    DATA t_incl TYPE STANDARD TABLE OF ty_s_incl WITH EMPTY KEY.
    DATA t_nested TYPE STANDARD TABLE OF ty_s_nested WITH EMPTY KEY.
    CLASS-DATA gv_title TYPE string.
    CONSTANTS: BEGIN OF c_mode, edit TYPE string VALUE 'E', END OF c_mode.
  PROTECTED SECTION.
ENDCLASS.`);
  // only what the Data tab can hold whole: a pragma is no part of a type
  assert.deepEqual(pub.attributes.map((a) => [a.name, a.type]), [['title', 'string'], ['name', 'string']]);
  assert.deepEqual(pub.skipped, [
    { name: 'ms_screen', type: 'a structure' },
    { name: 'ms_old', type: 'a structure' },
    { name: 'name2', type: 'LIKE name' },
    { name: 'code', type: '(10) TYPE c' },
    { name: 'flag', type: 'c' },
    // a structure with an INCLUDE, or with a structure inside, has more than the fields its TYPES list
    { name: 't_incl', type: 'STANDARD TABLE OF ty_s_incl WITH EMPTY KEY' },
    { name: 't_nested', type: 'STANDARD TABLE OF ty_s_nested WITH EMPTY KEY' },
    { name: 'gv_title', type: 'string, static' },
  ]);
  assert.deepEqual(pub.declared, ['ms_screen', 'title', 'ms_old', 'name', 'name2', 'code', 'flag', 't_incl', 't_nested', 'gv_title', 'c_mode']);
});

test('what ABAP binds stays bound: an attribute the Data tab has not, a structure component, a binding with more than its path', () => {
  const pub = `    TYPES:
      BEGIN OF ty_s_head,
        name TYPE string,
      END OF ty_s_head.
    DATA ms_head TYPE ty_s_head.
    DATA mt_names TYPE string_table.
    DATA title TYPE string.
    DATA count TYPE i.`;
  const chain = [
    viewHead.replace(' ).', ''),
    '            )->ele( `Page`',
    '                )->a( n = `title` v = client->_bind( title )',
    '                )->tag( `Input`',
    '                    )->a( n = `value` v = client->_bind( ms_head-name )',
    '                )->tag( `Text`',
    "                    )->a( n = `text` v = |\\{path:'{ client->_bind_path( count ) }',type:'sap.ui.model.type.Integer'\\}|",
    '                )->tag( `Label`',
    "                    )->a( n = `text` v = |\\{path:'{ client->_bind_path( ms_head-name ) }',type:'sap.ui.model.type.String'\\}|",
    '                )->ele( `List`',
    '                    )->a( n = `items` v = client->_bind( mt_names )',
    '                    )->tag( `StandardListItem`',
    '                        )->a( n = `title` v = `{}` ).',
    '    client->view_display( view->stringify( ) ).',
  ].join('\n');
  const d = fromClass(appClass(pub, chain), createDesign());
  const r = classReport();
  // an attribute of the Data tab is a binding of the design, an expression
  // over one an expression of the design
  const page = d.root.aggs.content[0];
  assert.deepEqual(page.props.title, { m: 'b', v: 'title' });
  assert.deepEqual(page.aggs.content[1].props.text, { m: 'x', v: "{path:'/COUNT',type:'sap.ui.model.type.Integer'}" });
  // everything else ABAP bound is kept as the ABAP it was - a literal path
  // in its place would take the data out of the app's model
  assert.deepEqual(r.kept.map((k) => `${k.control}.${k.attr} = ${k.abap}`), [
    'Input.value = client->_bind( ms_head-name )',
    "Label.text = |\\{path:'{ client->_bind_path( ms_head-name ) }',type:'sap.ui.model.type.String'\\}|",
    'List.items = client->_bind( mt_names )',
  ]);
  assert.deepEqual(r.unresolved, [], 'nothing to create: the class declares what it binds');
  const out = generateClassSource(d);
  for (const call of ['client->_bind( title )', 'client->_bind( ms_head-name )', 'client->_bind_path( count )', 'client->_bind_path( ms_head-name )', 'client->_bind( mt_names )']) assert.ok(out.includes(call), `${call} in:\n${out}`);
  assert.ok(!/v = `\{\/[A-Z_]+/.test(out), 'no path written as a literal');
  assert.equal(generateClassSource(fromClass(out, createDesign())), out, 'and stable from there');
});

test('an event of a name the editor would not give, and a text that starts with a dot, come back as they were', () => {
  const chain = [
    viewHead.replace(' ).', ''),
    '            )->ele( `Page`',
    '                )->tag( `Button`',
    '                    )->a( n = `text` v = `.NET export`',
    '                    )->a( n = `press` v = client->_event( `back` )',
    '                )->tag( `Button`',
    '                    )->a( n = `press` v = client->_event( `SAVE` ) ).',
    '    client->view_display( view->stringify( ) ).',
  ].join('\n');
  const d = fromClass(appClass('', chain), createDesign());
  const r = classReport();
  const [first, second] = d.root.aggs.content[0].aggs.content;
  assert.deepEqual(first.props.text, { m: 's', v: '.NET export' });
  assert.deepEqual(r.handlers, [], 'no controller handler in a class');
  // `back` is no event name of the editor (A-Z, 0-9, _): the class's own
  assert.deepEqual(r.kept.map((k) => `${k.control}.${k.attr} = ${k.abap}`), ['Button.press = client->_event( `back` )']);
  assert.deepEqual(second.events, { press: 'SAVE' });
  const out = generateClassSource(d);
  for (const line of ['v = `.NET export`', 'v = client->_event( `back` )', 'v = client->_event( `SAVE` )']) assert.ok(out.includes(line), `${line} in:\n${out}`);
});

test('an attribute kept as ABAP follows the prefix the view declares for its namespace', () => {
  const chain = [
    viewHead.replace(' ).', ''),
    '            )->a( n = `xmlns:c` v = `sap.ui.core`',
    '            )->ele( `Page`',
    '                )->tag( n = `Icon` ns = `c`',
    "                    )->a( n = `c:require` v = `{ Fmt: 'sap/ui/core/format/DateFormat' }`",
    '                    )->a( n = `src` v = `sap-icon://home` ).',
    '    client->view_display( view->stringify( ) ).',
  ].join('\n');
  const d = fromClass(appClass('', chain), createDesign());
  const out = generateClassSource(d);
  assert.ok(out.includes('n = `xmlns:core`'), out);
  assert.ok(out.includes('n = `core:require`'), out);
  assert.ok(!/`c:require`|`xmlns:c`/.test(out), 'no prefix that nothing declares');
  assert.equal(generateClassSource(fromClass(out, createDesign())), out, 'and stable from there');
});

// a class the editor wrote, with places of its own that name the class and a row type
const selfNaming = () => {
  const gen = createDesign();
  gen.className = 'ZCL_SELF';
  gen.attributes = [{ name: 't_rows', type: 'table', fields: [{ name: 'NAME', type: 'string' }], rows: [] }, { name: 'title', type: 'string', value: '' }];
  gen.root.aggs.content[0].props.title = { m: 'b', v: 'title' };
  const list = createNode('List');
  insertNode(gen, list, gen.root.aggs.content[0].id);
  list.props.items = { m: 'b', v: 't_rows' };
  const item = createNode('StandardListItem');
  insertNode(gen, item, list.id);
  item.props.title = { m: 'f', v: 'NAME' };
  return generateClass(gen)
    .replace('    INTERFACES z2ui5_if_app.', '    INTERFACES z2ui5_if_app.\n    CONSTANTS c_name TYPE string VALUE `ZCL_SELF`.')
    .replace('      view_display( ).\n', '      view_display( ).\n      DATA(lo_copy) = NEW zcl_self( ). " zcl_self, again\n      DATA(lv_name) = zcl_self=>c_name.\n');
};

test('a view longer than a system up to 7.40 takes in one statement is said', () => {
  const said = (release, controls) => {
    const d = createDesign();
    d.release = release;
    for (let i = 0; i < controls; i++) insertNode(d, createNode('Text', { props: { text: `text ${i} `.repeat(8) } }), d.root.aggs.content[0].id);
    return problems(d).filter((p) => /one ABAP statement/.test(p.text)).map((p) => p.level);
  };
  assert.deepEqual(said('', 300), ['warning']);
  assert.deepEqual(said('702', 300), ['error']);
  assert.deepEqual(said('702', 240), [], 'its indentation does not count');
});

test('a class renamed in the editor is renamed wherever it names itself - not in a text, not in a comment', () => {
  const src = selfNaming();
  assert.ok(src.includes('NEW zcl_self( )') && src.includes('zcl_self=>c_name'), src);
  const d = fromClass(src, createDesign());
  d.className = 'ZCL_OTHER';
  const out = classSource(d).source;
  for (const line of ['CLASS zcl_other DEFINITION', 'CLASS zcl_other IMPLEMENTATION', 'NEW zcl_other( ). " zcl_self, again', 'zcl_other=>c_name', 'VALUE `ZCL_SELF`']) assert.ok(out.includes(line), `${line} in:\n${out}`);
  assert.equal(out.split('\n').length, src.split('\n').length, 'no line more, no line less');
});

test('a table renamed or added in an opened class declares no type the class has, and a changed declaration is said', () => {
  const src = selfNaming();
  const d = fromClass(src, createDesign());
  renameAttribute(d, 't_rows', 'rows');
  d.attributes.find((a) => a.name === 't_rows').name = 'rows';
  const out = classSource(d).source;
  assert.equal(out.match(/BEGIN OF ty_s_rows,/g).length, 1, 'the type of the class, once');
  assert.ok(out.includes('BEGIN OF ty_s_rows_2,') && out.includes('DATA rows TYPE STANDARD TABLE OF ty_s_rows_2 WITH EMPTY KEY.'), out);

  const e = fromClass(src, createDesign());
  assert.deepEqual(problems(e).filter((p) => /declares/.test(p.text)), [], 'nothing changed, nothing said');
  e.attributes.find((a) => a.name === 't_rows').fields.push({ name: 'CITY', type: 'string' });
  e.attributes.find((a) => a.name === 'title').type = 'int';
  const written = classSource(e);
  assert.ok(written.notes.some((n) => /^t_rows, title: the class declares them/.test(n)), JSON.stringify(written.notes));
  assert.deepEqual(problems(e).filter((p) => /declares/.test(p.text)).map((p) => [p.level, p.text.split(':')[0]]), [['warning', 't_rows'], ['warning', 'title']]);
  assert.ok(!/city/i.test(written.source), 'the declaration stays the class\'s');
});

test('the names, row types and unbound attributes an opened class declares are no problems', () => {
  const src = generateClassSource(createDesign()).replace('    INTERFACES z2ui5_if_app.\n', `    INTERFACES z2ui5_if_app.
    TYPES:
      BEGIN OF ty_row,
        text TYPE string,
      END OF ty_row.
    DATA t_rows TYPE STANDARD TABLE OF ty_row WITH EMPTY KEY.
    DATA rows TYPE STANDARD TABLE OF ty_row WITH EMPTY KEY.
    DATA a_table_with_a_rather_long_nam TYPE STANDARD TABLE OF ty_row WITH EMPTY KEY.
    DATA value TYPE string.
`);
  const d = fromClass(src, createDesign());
  assert.equal(d.attributes.length, 4);
  assert.deepEqual(problems(d), []);
  // one the editor adds is the editor's to write
  d.attributes.push({ name: 'line', type: 'string', value: '' });
  assert.deepEqual(problems(d).map((p) => p.level), ['error', 'warning']);
});

test('an attribute renamed or removed that the opened class\'s own code uses is said', () => {
  const gen = createDesign();
  gen.attributes = [{ name: 'title', type: 'string', value: 'Hello' }, { name: 'plain', type: 'string', value: '' }];
  gen.root.aggs.content[0].props.title = { m: 'b', v: 'title' };
  const src = generateClass(gen);
  const said = (edit) => {
    const d = fromClass(src, createDesign());
    edit(d);
    const { notes } = classSource(d);
    return [notes, problems(d).map((p) => p.text)].map((list) => list.filter((t) => /its code uses it/.test(t)).map((t) => t.split(':')[0]));
  };
  const rename = (from, to) => (d) => { renameAttribute(d, from, to); d.attributes.find((a) => a.name === from).name = to; };
  assert.deepEqual(said(() => {}), [[], []]);
  assert.deepEqual(said(rename('title', 'head')), [['title'], ['title']], 'model_init seeds title');
  assert.deepEqual(said(rename('plain', 'other')), [[], []], 'nothing in the class uses plain');
});

test('an attribute added under a name the opened class declares with a type the Data tab has not is said', () => {
  const d = fromClass(selfNaming().replace('  PROTECTED SECTION.', '    DATA mo_ref TYPE REF TO object.\n\n  PROTECTED SECTION.'), createDesign());
  d.attributes.push({ name: 'mo_ref', type: 'string', value: '' });
  assert.deepEqual(problems(d).filter((p) => /the class declares it/.test(p.text)).map((p) => p.text.split(':')[0]), ['mo_ref']);
  assert.ok(!/DATA mo_ref TYPE string/.test(classSource(d).source));
});

test('a duplicated control of an opened class keeps its ABAP - all but the id a view has once', () => {
  const chain = [
    '    DATA(lv_tip) = `tip`.',
    viewHead.replace(' ).', ''),
    '            )->ele( `Page`',
    '                )->tag( `Button`',
    '                    )->a( n = `id` v = `go`',
    '                    )->a( n = `tooltip` v = lv_tip ).',
    '    client->view_display( view->stringify( ) ).',
  ].join('\n');
  const d = fromClass(appClass('', chain), createDesign());
  const page = d.root.aggs.content[0];
  duplicateNode(d, page.aggs.content[0].id);
  const out = classSource(d).source;
  assert.equal(out.match(/n = `tooltip` v = lv_tip/g).length, 2, out);
  assert.equal(out.match(/n = `id` {0,8}v = `go`/g).length, 1, out);
});

test('a text field literal loses its trailing blanks as ABAP drops them, and a comment in the chain is counted', () => {
  const chain = [
    viewHead.replace(' ).', ''),
    '            )->ele( `Page`',
    '* the title: a comment line',
    "                )->a( n = `title` v = 'keep me '",
    '                )->tag( `Text` " the text',
    "                    )->a( n = `text` v = 'a ' && `b ` && 'c' ).",
    '    client->view_display( view->stringify( ) ). " not of the chain',
  ].join('\n');
  const d = fromClass(appClass('', chain), createDesign());
  const page = d.root.aggs.content[0];
  assert.deepEqual(page.props.title, { m: 's', v: 'keep me' });
  assert.deepEqual(page.aggs.content[0].props.text, { m: 's', v: 'ab c' });
  assert.equal(classReport().comments, 2);
  assert.equal(fromClass(appClass('', chain.replace('* the title: a comment line\n', '').replace(' " the text', '')), createDesign()) && classReport().comments, 0);
});

for (const release of ['', '702']) {
  test(`an expression over lines that binds an attribute comes back as it was written (${release || '7.40'})`, () => {
    const d = createDesign();
    if (release) d.release = release;
    d.attributes = [{ name: 'count', type: 'int', value: '5' }, { name: 't_rows', type: 'table', fields: [{ name: 'NAME', type: 'string' }], rows: [] }];
    const text = createNode('Text');
    insertNode(d, text, d.root.aggs.content[0].id);
    // a line break on both sides of the path: on 7.40 a template on both sides of the call
    text.props.text = { m: 'x', v: '{=\n  ${/COUNT} > 1\n}' };
    text.props.visible = { m: 'x', v: '{= ${/T_ROWS/length} > 0 }' };
    const src = generateClass(d);
    assert.ok(src.includes('client->_bind_path( count )') && src.includes('client->_bind_path( t_rows )'), src);
    const back = fromClass(src, createDesign());
    assert.deepEqual(classReport().kept, []);
    let got;
    walk(back.root, (n) => { if (n.type === 'Text' && n.props.visible) got = n.props; return true; });
    assert.deepEqual(got.text, text.props.text);
    assert.deepEqual(got.visible, text.props.visible);
    assert.equal(generateClassSource(back), src);
    // a path below the attribute is a use of it; /count is another path
    assert.equal(attributeUsage(d, 't_rows'), 1);
    text.props.text = { m: 'x', v: '{= ${/count} > 1 }' };
    assert.equal(attributeUsage(d, 'count'), 0);
    assert.ok(!generateClass(d).includes('_bind_path( count )'));
  });
}

test('a class that holds its client under another name gets no client-> written into its view', () => {
  const src = `CLASS zcl_mo DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
    DATA count TYPE i.
    DATA title TYPE string.
  PROTECTED SECTION.
    DATA mo_client TYPE REF TO z2ui5_if_client.
    METHODS view_display.
  PRIVATE SECTION.
ENDCLASS.

CLASS zcl_mo IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    mo_client = client.
    view_display( ).
  ENDMETHOD.

  METHOD view_display.
${viewHead.replace(' ).', '')}
            )->ele( \`Page\`
                )->a( n = \`title\` v = \`{/TITLE}\`
                )->tag( \`StepInput\`
                    )->a( n = \`value\` v = mo_client->_bind( count )
                )->tag( \`Text\`
                    )->a( n = \`text\`    v = \`a/b\`
                    )->a( n = \`visible\` v = \`{= \${/COUNT} > 1 }\` ).
    mo_client->view_display( view->stringify( ) ).
  ENDMETHOD.
ENDCLASS.
`;
  const d = fromClass(src, createDesign());
  // the paths stay the literals they were - and a text with a slash a text of the design
  assert.deepEqual(classReport().kept.map((k) => `${k.control}.${k.attr} = ${k.abap}`), ['Page.title = `{/TITLE}`', 'StepInput.value = mo_client->_bind( count )', 'Text.visible = `{= ${/COUNT} > 1 }`']);
  const page = d.root.aggs.content[0];
  assert.deepEqual(page.aggs.content[1].props.text, { m: 's', v: 'a/b' });
  const out = classSource(d).source;
  assert.ok(!/\bclient->_bind/.test(out.replace(/mo_client->/g, '')), out);
  assert.deepEqual(problems(d).filter((p) => p.level === 'error'), []);
  // a binding set in the editor would be written with client->: said, with the control
  page.aggs.content[1].props.text = { m: 'b', v: 'title' };
  const errors = problems(d).filter((p) => p.level === 'error');
  assert.equal(errors.length, 1);
  assert.match(errors[0].text, /no `client`/);
  assert.equal(errors[0].node, page.aggs.content[1].id);
  // the same literals in a class that has its client: bindings of the design
  const own = fromClass(src.replace(/mo_client->/g, 'client->').replace('    mo_client = client.\n', '').replace('    view_display( ).', '    me->client = client.\n    view_display( ).').replace('DATA mo_client', 'DATA client'), createDesign());
  assert.deepEqual(own.root.aggs.content[0].props.title, { m: 'b', v: 'title' });
  assert.deepEqual(classReport().kept, []);
});

test('a renamed class is renamed in the expression of a template too, and a message class of its name is not', () => {
  const src = selfNaming().replace('      DATA(lv_name) = zcl_self=>c_name.\n', '      DATA(lv_name) = |{ zcl_self=>c_name } of zcl_self: { COND string( WHEN 1 = 1 THEN zcl_self=>c_name ) }|.\n      MESSAGE e001(zcl_self) INTO lv_name.\n');
  const d = fromClass(src, createDesign());
  d.className = 'ZCL_OTHER';
  const out = classSource(d).source;
  assert.ok(out.includes('|{ zcl_other=>c_name } of zcl_self: { COND string( WHEN 1 = 1 THEN zcl_other=>c_name ) }|'), out);
  assert.ok(out.includes('MESSAGE e001(zcl_self)'), out);
});

test('a kept attribute under a prefix of the class: compared and written under the prefix the view declares', () => {
  const chain = (attr) => [
    viewHead.replace(' ).', ''),
    '            )->a( n = `xmlns:c` v = `sap.ui.core`',
    '            )->a( n = `xmlns:m` v = `sap.m`',
    '            )->ele( `Page`',
    '                )->tag( `Text`',
    `                    )->a( ${attr} ).`,
    '    client->view_display( view->stringify( ) ).',
  ].join('\n');
  const pub = '    DATA: BEGIN OF ms_data,\n            title TYPE string,\n          END OF ms_data.';
  // a binding the design does not write, on a prefixed attribute: kept, under the design's prefix
  let d = fromClass(appClass(pub, chain('n = `c:foo` v = client->_bind( ms_data-title )')), createDesign());
  assert.deepEqual(classReport().kept.map((k) => `${k.attr} = ${k.abap}`), ['core:foo = client->_bind( ms_data-title )']);
  let out = generateClassSource(d);
  assert.ok(out.includes('n = `core:foo` v = client->_bind( ms_data-title )'), out);
  assert.ok(!out.includes('MS_DATA/TITLE'), out);
  // the namespace the view writes without a prefix keeps the author's, declared
  d = fromClass(appClass('', chain('n = `m:busy` v = lv_busy').replace(viewHead.replace(' ).', ''), `    DATA(lv_busy) = \`true\`.\n${viewHead.replace(' ).', '')}`)), createDesign());
  out = generateClassSource(d);
  assert.ok(/n = `xmlns:m` +v = `sap\.m`/.test(out) && out.includes('n = `m:busy` v = lv_busy'), out);
  assert.ok(!out.includes('`:busy`'), out);
  assert.equal(generateClassSource(fromClass(out, createDesign())), out, 'and stable from there');
});

test('a control that was cut comes back with its id, a copy beside its original without', () => {
  const chain = [
    viewHead.replace(' ).', ''),
    '            )->ele( `Page`',
    '                )->tag( `Button`',
    '                    )->a( n = `id` v = `btnSave`',
    '                    )->a( n = `press` v = client->_event( `save` ) ).',
    '    client->view_display( view->stringify( ) ).',
  ].join('\n');
  const d = fromClass(appClass('', chain), createDesign());
  const page = d.root.aggs.content[0];
  const button = page.aggs.content[0];
  const kept = { [button.id]: clone(d.abap.raw[button.id]) };
  removeNode(d, button.id);
  const paste = () => {
    const copy = clone(button);
    copy.id = newId();
    insertNode(d, copy, page.id);
    copyKeptAbap(d, kept, new Map([[button.id, copy.id]]));
  };
  paste();
  let out = classSource(d).source;
  assert.equal(out.match(/n = `id` +v = `btnSave`/g).length, 1, out);
  assert.equal(out.match(/client->_event\( `save` \)/g).length, 1, out);
  // pasted once more: the id is taken
  paste();
  out = classSource(d).source;
  assert.equal(out.match(/n = `id` +v = `btnSave`/g).length, 1, out);
  assert.equal(out.match(/client->_event\( `save` \)/g).length, 2, out);
});
