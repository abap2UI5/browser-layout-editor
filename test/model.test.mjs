// The design document (src/model.js): every edit, the validation and the
// preview model, on designs built here - and one regression test per bug
// found, so it stays found.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createDesign, createNode, insertNode, removeNode, moveNode, shiftNode, duplicateNode, dropTarget, findNode,
  rowContext, aggAccepts, bindListToTable, unbindList, validate, previewModel, typeName, attributeFits, renameAttribute, attributeUsage, collectEvents, normalizeDesign,
} from '../src/model.js';
import { generateClass } from '../src/abap.js';
import { toXml } from '../src/xml.js';

const page = (d) => d.root.aggs.content[0];
const errors = (d) => validate(d).filter((i) => i.level === 'error').map((i) => i.text);
const table = (name, fields, rows) => ({ name, type: 'table', fields: fields.map((f) => ({ name: f, type: 'string' })), rows });

test('B1: sample rows that set nothing are still rows of the class', () => {
  const d = createDesign();
  d.attributes = [table('t_x', ['A'], [{ A: '' }, {}])];
  assert.equal(previewModel(d).T_X.length, 2);
  const src = generateClass(d);
  assert.match(src, /METHOD model_init/);
  assert.match(src, /t_x = VALUE #\(\s+\( \)\s+\( \) \)\./);
});

test('B2: an empty binding is written by neither the view nor the class', () => {
  const d = createDesign();
  const text = page(d).aggs.content[0];
  for (const m of ['b', 'f', 'x']) {
    text.props.text = { m, v: '' };
    assert.ok(!toXml(d).includes('text='), `${m}: no text attribute in the view`);
    assert.ok(!generateClass(d).includes('`text`'), `${m}: no text attribute in the class`);
  }
});

test('B3: two tables with the same row type are an error', () => {
  const d = createDesign();
  d.attributes = [table('t_rows', ['A'], []), table('rows', ['B'], [])];
  assert.equal(typeName(d.attributes[0]), typeName(d.attributes[1]));
  assert.ok(errors(d).some((t) => t.includes('share the row type')));
  d.attributes[1].name = 'lines';
  assert.deepEqual(errors(d), []);
});

test('B4: a binding has to fit - rows take a table, a property a scalar, a boolean a flag', () => {
  const d = createDesign();
  d.attributes = [table('t', ['A'], [{ A: '1' }]), { name: 'flag', type: 'bool', value: true }, { name: 'name', type: 'string', value: '' }];
  const list = createNode('List');
  insertNode(d, list, page(d).id);
  bindListToTable(d, list.id, 'items', 't');
  assert.deepEqual(errors(d), []);
  d.attributes[0].type = 'string';
  assert.ok(errors(d).some((t) => t.includes('which is not a table')));
  d.attributes[0].type = 'table';
  const input = createNode('Input');
  input.props.value = { m: 'b', v: 't' };
  insertNode(d, input, page(d).id);
  assert.ok(errors(d).some((t) => t.includes('takes a single value')));
  input.props.value = { m: 'b', v: 'name' };
  input.props.enabled = { m: 'b', v: 'name' };
  assert.ok(errors(d).includes('Input.enabled is boolean, name is string - UI5 fails the view on it'));
  assert.equal(attributeFits({ type: 'boolean' }, 'bool'), true);
  assert.equal(attributeFits({ type: 'boolean' }, 'string'), false);
  assert.equal(attributeFits({ type: 'float' }, 'decimal'), true);
  assert.equal(attributeFits({ type: 'string' }, 'table'), false);
  assert.equal(attributeFits({ type: 'string' }, 'date'), true);
});

test('B9: an aggregation that takes one child takes one', () => {
  const d = createDesign();
  const t = createNode('Table');
  insertNode(d, t, page(d).id);
  const col = t.aggs.columns[0];
  assert.throws(() => insertNode(d, createNode('Text'), col.id, 'header'), /takes no/);
  assert.equal(col.aggs.header.length, 1);
  const footer = createNode('OverflowToolbar');
  insertNode(d, footer, page(d).id, 'footer');
  assert.equal(duplicateNode(d, footer.id), null, 'no second footer');
  assert.equal(page(d).aggs.footer.length, 1);
  assert.equal(moveNode(d, createNode('Toolbar').id, page(d).id, 'footer', null), null);
});

test('insert, remove, move, shift and duplicate keep the tree sound', () => {
  const d = createDesign();
  page(d).aggs.content = [];
  const a = createNode('Text', { props: { text: 'a' } });
  const b = createNode('Text', { props: { text: 'b' } });
  const box = createNode('VBox');
  insertNode(d, a, page(d).id);
  insertNode(d, b, page(d).id);
  insertNode(d, box, page(d).id, 'content', 0);
  assert.deepEqual(page(d).aggs.content.map((n) => n.id), [box.id, a.id, b.id]);
  assert.equal(shiftNode(d, box.id, 1), box.id);
  assert.deepEqual(page(d).aggs.content.map((n) => n.id), [a.id, box.id, b.id]);
  assert.equal(moveNode(d, b.id, box.id, 'items', null), b.id);
  assert.deepEqual(box.aggs.items.map((n) => n.id), [b.id]);
  assert.equal(moveNode(d, box.id, b.id, 'items', null), null, 'not into its own child');
  assert.equal(moveNode(d, a.id, page(d).id, 'content', 2), a.id, 'to the end of its own list');
  assert.deepEqual(page(d).aggs.content.map((n) => n.id), [box.id, a.id]);
  const copy = duplicateNode(d, box.id);
  assert.notEqual(copy, box.id);
  assert.notEqual(findNode(d.root, copy).node.aggs.items[0].id, b.id, 'the copy has new ids');
  assert.equal(removeNode(d, b.id), box.id, 'the parent is selected when the last child goes');
  assert.equal(box.aggs.items, undefined, 'an emptied aggregation is dropped');
  assert.equal(removeNode(d, 'root'), null);
});

test('a drop lands in the control when it takes it, else next to it, else higher up', () => {
  const d = createDesign();
  const text = page(d).aggs.content[0];
  assert.deepEqual(dropTarget(d, page(d).id, 'Button'), { parentId: page(d).id, agg: 'content', index: null });
  assert.deepEqual(dropTarget(d, text.id, 'Button'), { parentId: page(d).id, agg: 'content', index: 1 });
  assert.equal(dropTarget(d, text.id, 'Column'), null, 'a part does not go into a page');
  const tbl = createNode('Table');
  insertNode(d, tbl, page(d).id);
  assert.equal(dropTarget(d, tbl.aggs.columns[0].id, 'Column').agg, 'columns');
  assert.equal(dropTarget(d, tbl.id, 'OverflowToolbar').agg, 'headerToolbar');
  assert.deepEqual(dropTarget(d, 'root', 'Page'), { parentId: 'root', agg: 'content', index: null });
});

test('a drop that goes higher up lands next to the branch it was dropped on, not in the header of the page', () => {
  const d = createDesign();
  const tbl = createNode('Table');
  insertNode(d, tbl, page(d).id);
  insertNode(d, createNode('Text'), page(d).id);
  const header = tbl.aggs.columns[0].aggs.header[0];
  // the text of a column header is selected, a click inserts a Button
  assert.deepEqual(dropTarget(d, header.id, 'Button'), { parentId: page(d).id, agg: 'content', index: 2 });
  assert.deepEqual(dropTarget(d, header.id, 'Column'), { parentId: tbl.id, agg: 'columns', index: 1 });
  // and where the branch's aggregation does not take it, one that does
  const bar = createNode('OverflowToolbar');
  insertNode(d, bar, page(d).id, 'footer');
  assert.deepEqual(dropTarget(d, bar.id, 'Table').agg, 'content');
});

test('the children of a control the catalogue does not know: a stored design keeps them, and a drop goes beside them', async () => {
  const { fromXml } = await import('../src/xml.js');
  const d = fromXml('<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc" xmlns:html="http://www.w3.org/1999/xhtml"><Page><html:div><Text text="a"/></html:div></Page></mvc:View>', createDesign());
  const before = toXml(d);
  // what the editor does at every start with the design in the browser
  normalizeDesign(d);
  assert.equal(toXml(d), before);
  const div = page(d).aggs.content[0];
  for (const on of [div.id, div.aggs[''][0].id]) {
    const t = dropTarget(d, on, 'Button');
    assert.equal(t.parentId, div.id);
    insertNode(d, createNode('Button'), t.parentId, t.agg, t.index);
  }
  assert.deepEqual(div.aggs[''].map((n) => n.type), ['Text', 'Button', 'Button']);
});

test('the row context of a template is the table its list repeats', () => {
  const d = createDesign();
  d.attributes = [table('t', ['A', 'B'], [{ A: '1', B: '2' }])];
  const tbl = createNode('Table');
  insertNode(d, tbl, page(d).id);
  bindListToTable(d, tbl.id, 'items', 't');
  assert.equal(tbl.aggs.columns.length, 2);
  const cell = tbl.aggs.items[0].aggs.cells[0];
  assert.equal(rowContext(d, cell.id).name, 't');
  assert.equal(rowContext(d, tbl.id), null);
  assert.deepEqual(errors(d), []);
  unbindList(d, tbl.id, 'items');
  assert.ok(errors(d).some((t) => t.includes('outside a bound list')));
});

test('a list bound by hand - with a sorter - repeats its rows too; the column of a grid table does not', () => {
  const d = createDesign();
  d.attributes = [table('t_i', ['T'], [{ T: 'a' }])];
  const list = createNode('List');
  insertNode(d, list, page(d).id);
  bindListToTable(d, list.id, 'items', 't_i');
  const item = list.aggs.items[0];
  for (const v of ["{path:'/T_I', sorter:{path:'T'}}", "{ sorter: { path: 'X' }, path: '/T_I' }", '{/T_I}']) {
    list.props.items = { m: 'x', v };
    assert.equal(rowContext(d, item.id).name, 't_i', v);
    assert.deepEqual(errors(d), []);
  }
  list.aggs.items = [];
  assert.match(errors(d)[0], /needs exactly one template/);
  const grid = createNode('table:Table');
  d.root.aggs.content = [grid];
  bindListToTable(d, grid.id, 'rows', 't_i');
  const col = grid.aggs.columns[0];
  assert.equal(rowContext(d, col.aggs.template[0].id).name, 't_i');
  assert.equal(rowContext(d, col.id), null);
  col.props.label = { m: 'f', v: 'T' };
  assert.match(errors(d)[0], /table:Column.label uses field T outside a bound list/);
});

test('binding any list of the catalogue to a table gives it one template of the row\'s fields', async () => {
  const { CONTROLS } = await import('../src/catalog.js');
  const { bindableAggs, hasOwnTemplate } = await import('../src/model.js');
  for (const type of Object.keys(CONTROLS).filter((t) => bindableAggs({ type: t }).length)) {
    const d = createDesign();
    d.attributes = [table('t', ['KEY', 'TEXT'], [{ KEY: 'A', TEXT: 'a' }])];
    const list = createNode(type);
    const [agg] = bindableAggs(list);
    insertNode(d, list, page(d).id);
    bindListToTable(d, list.id, agg, 't');
    assert.deepEqual(validate(d).filter((i) => i.level !== 'info'), [], type);
    assert.match(toXml(d), /\{KEY\}/, type);
    assert.equal(hasOwnTemplate(list, agg, d), false, `${type}: bound anew without asking`);
  }
});

test('attributes: usage, rename and the preview model', () => {
  const d = createDesign();
  d.attributes = [{ name: 'name', type: 'string', value: 'x' }, { name: 'n', type: 'int', value: '' }, { name: 'ok', type: 'bool', value: 'X' }];
  const input = createNode('Input');
  input.props.value = { m: 'b', v: 'name' };
  input.events.change = 'CHANGED';
  insertNode(d, input, page(d).id);
  assert.equal(attributeUsage(d, 'name'), 1);
  renameAttribute(d, 'name', 'title');
  assert.equal(input.props.value.v, 'title');
  assert.deepEqual(previewModel(d), { NAME: 'x', N: 0, OK: true });
  assert.deepEqual(collectEvents(d), ['CHANGED']);
});

test('an attribute named in an expression is used, and renamed with it', () => {
  const d = createDesign();
  d.attributes = [{ name: 'name', type: 'string', value: '' }, { name: 'names', type: 'string', value: '' }];
  const text = createNode('Text');
  text.props.text = { m: 'x', v: '{= ${/NAME} || ${/NAMES} }' };
  insertNode(d, text, page(d).id);
  assert.equal(attributeUsage(d, 'name'), 1);
  renameAttribute(d, 'name', 'title');
  assert.equal(text.props.text.v, '{= ${/TITLE} || ${/NAMES} }');
});

test('a renamed field is renamed in the bindings and the expressions of its rows, and nowhere else', async () => {
  const { renameField } = await import('../src/model.js');
  const d = createDesign();
  d.attributes = [table('t', ['STATUS', 'STATUS2'], [{ STATUS: 'a', STATUS2: 'b' }]), table('other', ['STATUS'], [{ STATUS: 'c' }])];
  const [lt, lo] = ['t', 'other'].map((name) => {
    const list = createNode('List');
    insertNode(d, list, page(d).id);
    bindListToTable(d, list.id, 'items', name);
    return list.aggs.items[0];
  });
  const expression = "STATUS {= ${STATUS} === 'STATUS' } {STATUS2} {path: 'STATUS', formatter: '.f'} {parts: ['STATUS2', 'STATUS']} {/STATUS}";
  lt.props.info = { m: 'x', v: expression };
  lo.props.info = { m: 'x', v: expression };
  renameField(d, 0, [], 0, 'STATE');
  assert.equal(lt.props.title.v, 'STATE');
  assert.equal(lt.props.info.v, "STATUS {= ${STATE} === 'STATUS' } {STATUS2} {path: 'STATE', formatter: '.f'} {parts: ['STATUS2', 'STATE']} {/STATUS}");
  assert.equal(lo.props.title.v, 'STATUS');
  assert.equal(lo.props.info.v, expression);
  assert.deepEqual(d.attributes[0].rows, [{ STATUS2: 'b', STATE: 'a' }]);
});

test('an expression that names an attribute the class has not is said', () => {
  const d = createDesign();
  d.attributes = [{ name: 'name', type: 'string', value: '' }];
  const text = createNode('Text');
  text.props.text = { m: 'x', v: "{= ${/NAME} + ${/GONE} + ${/GONE} + ${device>/system/phone} + ${/ProductSet} + ${/name} + '/NO' }" };
  insertNode(d, text, page(d).id);
  assert.deepEqual(validate(d).filter((i) => i.prop === 'text').map((i) => i.text), ['GONE', 'name'].map((x) => `Text.text names /${x}, which is not an attribute - it stays empty`));
});

test('an expression that names a field its rows have not is said', () => {
  const d = createDesign();
  d.attributes = [{ name: 't_rows', type: 'table', fields: [{ name: 'PRICE', type: 'int' }], rows: [] }];
  const list = createNode('List');
  insertNode(d, list, page(d).id);
  bindListToTable(d, list.id, 'items', 't_rows');
  const [item] = list.aggs.items;
  item.props.info = { m: 'x', v: "{= ${PRICE} > 5 ? ${GONE} : '{' }" };
  assert.deepEqual(validate(d).filter((i) => i.prop === 'info').map((i) => i.text), ['StandardListItem.info names GONE, and t_rows has no such field - it stays empty']);
  item.props.info.v = "{path:'PRICE'} {PRICE}";
  assert.deepEqual(validate(d).filter((i) => i.prop === 'info'), []);
});

test('an attribute may not take the name of a method of the class', () => {
  const d = createDesign();
  d.attributes = [{ name: 'on_event', type: 'string', value: '' }];
  assert.ok(errors(d).some((e) => /on_event/.test(e)));
});

test('a design from a file gets attributes of the shape the panels rely on', () => {
  const d = normalizeDesign({ version: 1, root: { aggs: { content: [] } }, attributes: [{ name: 't_x', type: 'table' }, null, { name: 'a', type: 'nonsense' }] });
  assert.deepEqual(d.attributes, [{ name: 't_x', type: 'table', fields: [], rows: [] }, { name: 'a', type: 'string' }]);
  assert.doesNotThrow(() => validate(d));
});

test('the validation names what breaks the class', () => {
  const d = createDesign();
  d.className = 'MY_APP';
  d.attributes = [{ name: 'Bad Name', type: 'string', value: '' }, { name: 'client', type: 'string', value: '' }, table('t', [], [])];
  const text = page(d).aggs.content[0];
  text.props.text = { m: 'b', v: 'nothing' };
  text.events.press = 'lower';
  const e = errors(d);
  assert.ok(e.some((t) => t.startsWith('Class name')));
  assert.ok(e.some((t) => t.includes('Bad Name')));
  assert.ok(e.some((t) => t.includes('taken by the generated class')));
  assert.ok(e.some((t) => t.includes('has no fields')));
  assert.ok(e.some((t) => t.includes('not an attribute')));
  assert.ok(e.some((t) => t.includes('Text.press')));
});

test('B8: a decimal with 3 decimals and a time without seconds are flagged, the canvas shows what the class sends', () => {
  const d = createDesign();
  d.attributes = [{ name: 'amount', type: 'decimal', value: '1.234' }, { name: 'at', type: 'time', value: '12:30' }, { name: 'day', type: 'date', value: '1.1.2026' }, { name: 'n', type: 'int', value: '1e3' }];
  const w = validate(d).filter((i) => i.level === 'warning').map((i) => i.text);
  assert.ok(w.some((t) => t.includes('amount') && t.includes('rounds')));
  assert.ok(w.some((t) => t.includes('at:') && t.includes('hh:mm:ss')));
  assert.ok(w.some((t) => t.includes('day:')));
  assert.ok(w.some((t) => t.includes('n:')));
  assert.deepEqual(previewModel(d), { AMOUNT: 1.23, AT: '12:30:00', DAY: '', N: 1 });
});

test('B10: a design from a file gets ids the canvas can find', () => {
  const d = createDesign();
  const text = page(d).aggs.content[0];
  text.id = 'weird id';
  page(d).aggs.content.push({ id: text.id === 'weird id' ? page(d).id : 'x', type: 'Button' });
  normalizeDesign(d);
  assert.match(text.id, /^n[0-9a-z]+$/);
  const ids = [];
  const walkIds = (n) => { ids.push(n.id); Object.values(n.aggs).flat().forEach(walkIds); };
  walkIds(d.root);
  assert.equal(new Set(ids).size, ids.length, 'all ids unique');
  assert.deepEqual(page(d).aggs.content[1].props, {});
  assert.throws(() => normalizeDesign({ version: 99, root: {} }), /version 99/);
  assert.throws(() => normalizeDesign('x'), /not a designer file/);
});

test('a design of an older version is migrated, a newer one refused', () => {
  const d = createDesign();
  d.version = 99;
  assert.throws(() => normalizeDesign(d), /version 99/);
  d.version = 0;
  assert.throws(() => normalizeDesign(d), /no migration/);
});

test('a static value UI5 cannot take is said: a size or an enum fails the view, of a number it reads the start', () => {
  const d = createDesign();
  const form = createNode('form:SimpleForm');
  form.props.columnsM = { m: 's', v: 'abc' };
  form.props.width = { m: 's', v: '1.5' };
  insertNode(d, form, page(d).id);
  const issues = validate(d);
  assert.ok(issues.some((i) => i.level === 'error' && /columnsM: "abc" is not a whole number/.test(i.text)));
  assert.ok(issues.some((i) => i.level === 'error' && /width: "1.5" is not a CSS size/.test(i.text)));
  form.props.columnsM.v = '3.0';
  assert.equal(validate(d).find((i) => /columnsM/.test(i.text)).level, 'warning');
  form.props.columnsM.v = '2';
  form.props.width.v = 'calc(100% - 2rem)';
  assert.ok(!validate(d).some((i) => /columnsM|width/.test(i.text)));
  // texts with a form of their own
  const one = (type, prop, v) => {
    d.root.aggs.content = [createNode(type)];
    d.root.aggs.content[0].props[prop] = { m: 's', v };
    return errors(d).length;
  };
  assert.deepEqual(['XL3 L4 M6 S12', 'l4 m6', 'foo', 'L13'].map((v) => one('l:Grid', 'defaultSpan', v)), [0, 0, 1, 1]);
  assert.deepEqual(['gold,red', 'gold', 'gold, red'].map((v) => one('ColorPalette', 'colors', v)), [0, 1, 1]);
  assert.deepEqual(['Error', 'Indication03', 'Good'].map((v) => one('ObjectStatus', 'state', v)), [0, 0, 1]);
});

test('the checks walk a large view a few times, not once per control and attribute', () => {
  const d = createDesign();
  const fields = Array.from({ length: 60 }, (_, i) => ({ name: `F${i}`, type: 'string' }));
  d.attributes = Array.from({ length: 30 }, (_, i) => ({ name: `v_${i}`, type: 'string', value: '' }));
  d.attributes.push({ name: 't_rows', type: 'table', fields, rows: [{}] });
  const list = createNode('Table');
  d.root.aggs.content = [list];
  bindListToTable(d, list.id, 'items', 't_rows');
  // every walk of the tree starts by reading the root's aggregations
  let walks = 0;
  const { aggs } = d.root;
  Object.defineProperty(d.root, 'aggs', { get: () => { walks += 1; return aggs; } });
  const issues = validate(d);
  assert.equal(issues.filter((i) => i.fix?.kind === 'removeAttribute').length, 30);
  assert.ok(walks < 20, `${walks} walks`);
});

test('the rows of a grid table come from its binding: nothing is dropped into them', () => {
  const d = createDesign();
  const grid = createNode('table:Table');
  insertNode(d, grid, page(d).id);
  assert.equal(aggAccepts(grid, 'rows', 'Button'), false);
  const t = dropTarget(d, grid.id, 'Button');
  assert.ok(!(t.parentId === grid.id && t.agg === 'rows'));
});

test('a new Wizard has the three steps UI5 wants at least', () => {
  assert.equal(createNode('Wizard').aggs.steps.length, 3);
});

test('a class name is dotted names, each part a name', async () => {
  const { parseClassName } = await import('../src/catalog.js');
  assert.equal(parseClassName('sap.m.'), null);
  assert.equal(parseClassName('sap..Button'), null);
  assert.equal(parseClassName('Button'), null);
  assert.deepEqual(parseClassName('sap.m.Button'), { lib: 'sap.m', name: 'Button', module: 'sap/m/Button' });
});

test('a control the UI5 runtime describes becomes a catalogue entry', async () => {
  const { runtimeDef, registerControl, getControl, parseClassName, RUNTIME } = await import('../src/catalog.js');
  const { prefixFor, typeFor } = await import('../src/model.js');
  assert.deepEqual(parseClassName('sap.suite.ui.microchart.RadialMicroChart'), { lib: 'sap.suite.ui.microchart', name: 'RadialMicroChart', module: 'sap/suite/ui/microchart/RadialMicroChart' });
  assert.deepEqual(parseClassName('sap/m/Wizard'), { lib: 'sap.m', name: 'Wizard', module: 'sap/m/Wizard' });
  assert.equal(parseClassName('Wizard'), null);
  const d = createDesign();
  assert.equal(typeFor(d, 'sap.m', 'Wizard'), 'Wizard');
  assert.equal(typeFor(d, 'sap.ui.layout', 'Grid'), 'l:Grid');
  assert.equal(typeFor(d, 'sap.suite.ui.microchart', 'RadialMicroChart'), 'microchart:RadialMicroChart');
  assert.equal(prefixFor(d, 'sap.suite.ui.microchart'), 'microchart', 'remembered, not renamed');
  assert.equal(prefixFor(d, 'my.own.form'), 'form_', 'form is taken by the catalogue');
  assert.deepEqual(d.namespaces, { microchart: 'sap.suite.ui.microchart', form_: 'my.own.form' });
  const def = runtimeDef({
    className: 'sap.suite.ui.microchart.RadialMicroChart',
    props: { percentage: { type: 'float' }, valueColor: { type: 'sap.m.ValueColor', values: ['Neutral', 'Good'] }, size: { type: 'sap.m.Size', values: ['XS', 'S'] }, width: { type: 'sap.ui.core.CSSSize' }, iconSrc: { type: 'sap.ui.core.URI' }, stuff: { type: 'object' }, odd: { type: 'int[]' } },
    aggs: { tooltip: { multiple: false }, customData: { multiple: true }, content: { multiple: true }, header: { multiple: false } },
    defaultAgg: 'content',
    events: ['press', 'modelContextChange'],
  });
  assert.deepEqual(def.props.percentage, { type: 'float' });
  assert.deepEqual(def.props.valueColor, { type: 'enum', values: ['Neutral', 'Good'] });
  assert.deepEqual(def.props.width, { type: 'cssSize' });
  assert.deepEqual(def.props.iconSrc, { type: 'icon' });
  assert.equal(def.props.stuff, undefined);
  assert.equal(def.props.odd.loose, true);
  assert.deepEqual(def.aggs, { content: {}, header: { single: true } });
  assert.equal(def.defaultAgg, 'content');
  assert.deepEqual(def.events, ['press']);
  registerControl('microchart:RadialMicroChart', def);
  assert.equal(getControl('microchart:RadialMicroChart'), def);
  const node = createNode('microchart:RadialMicroChart');
  insertNode(d, node, page(d).id);
  insertNode(d, createNode('Text'), node.id);
  assert.deepEqual(Object.keys(node.aggs), ['content']);
  assert.ok(toXml(d).includes('xmlns:microchart="sap.suite.ui.microchart"'));
  assert.ok(toXml(d).includes('<microchart:RadialMicroChart>'));
  assert.ok(generateClass(d).includes('n = `RadialMicroChart` ns = `microchart`'));
  assert.ok(validate(d).some((i) => i.level === 'info' && i.text.includes('not checked against UI5 1.71')));
  delete RUNTIME['microchart:RadialMicroChart'];
});

test('a table field of a table: nested types, nested rows, a list in a list, a tree', async () => {
  const { tableTypes, childrenField } = await import('../src/model.js');
  const { builderXml } = await import('./builder.mjs');
  const { viewChain } = await import('../src/abap.js');
  const d = createDesign();
  d.attributes = [{
    name: 't_tree', type: 'table',
    fields: [{ name: 'TEXT', type: 'string' }, { name: 'NODES', type: 'table', fields: [{ name: 'TEXT', type: 'string' }, { name: 'DONE', type: 'bool' }] }],
    rows: [{ TEXT: 'Root', NODES: [{ TEXT: 'Child', DONE: true }] }, { TEXT: 'Leaf' }],
  }];
  assert.deepEqual(tableTypes(d.attributes[0]).map((t) => t.name), ['ty_s_tree_nodes', 'ty_s_tree']);
  assert.equal(childrenField(d.attributes[0]), 'NODES');
  const src = generateClass(d);
  assert.match(src, /BEGIN OF ty_s_tree_nodes,\n\s+text TYPE string,\n\s+done TYPE abap_bool,/);
  assert.match(src, /nodes TYPE STANDARD TABLE OF ty_s_tree_nodes WITH EMPTY KEY,/);
  assert.match(src, /nodes = VALUE #\(\n\s+\( text = `Child` done = abap_true \) \) \)/);
  assert.deepEqual(previewModel(d), { T_TREE: [{ TEXT: 'Root', NODES: [{ TEXT: 'Child', DONE: true }] }, { TEXT: 'Leaf', NODES: [] }] });
  // the tree binds the rows and names the field its children come from
  const tree = createNode('Tree');
  insertNode(d, tree, page(d).id);
  assert.ok(errors(d).some((t) => t.includes('Tree: its items have to be bound')));
  bindListToTable(d, tree.id, 'items', 't_tree');
  assert.deepEqual(tree.props.items, { m: 'b', v: 't_tree', arr: 'NODES' });
  assert.deepEqual(tree.aggs.items[0].props.title, { m: 'f', v: 'TEXT' });
  assert.ok(toXml(d).includes(`items="{path:'/T_TREE',parameters:{arrayNames:['NODES']}}"`));
  assert.ok(generateClass(d).includes("v = |\\{path:'{ client->_bind_path( t_tree ) }',parameters:\\{arrayNames:['NODES']\\}\\}|"));
  // a list inside the row repeats the table field
  const list = createNode('List');
  insertNode(d, list, page(d).id);
  bindListToTable(d, list.id, 'items', 't_tree');
  const item = createNode('CustomListItem');
  list.aggs.items = [item];
  const inner = createNode('List');
  insertNode(d, inner, item.id);
  bindListToTable(d, inner.id, 'items', 'NODES', true, true);
  assert.deepEqual(inner.props.items, { m: 'f', v: 'NODES' });
  assert.equal(rowContext(d, inner.aggs.items[0].id).name, 'NODES');
  assert.deepEqual(inner.aggs.items[0].props.title, { m: 'f', v: 'TEXT' });
  assert.deepEqual(errors(d), []);
  assert.equal(builderXml(viewChain(d).join('\n')), toXml(d).replace(/>\s+</g, '><'));
  // a property bound to the table field, a list bound to a scalar field: errors
  inner.aggs.items[0].props.title = { m: 'f', v: 'DONE' };
  item.props.type = { m: 'f', v: 'NODES' };
  assert.ok(errors(d).some((t) => t.includes('table field NODES - a property')));
  inner.props.items = { m: 'f', v: 'TEXT' };
  assert.ok(errors(d).some((t) => t.includes('field TEXT, which is not a table')));
});

test('the canvas shows what abap2UI5 sends: midnight is no time, .5 and 1e3 are numbers, -0 is 0', async () => {
  const { generateClass } = await import('../src/abap.js');
  const d = createDesign();
  d.attributes = [
    { name: 'at', type: 'time', value: '00:00:00' }, { name: 'half', type: 'decimal', value: '.5' },
    { name: 'big', type: 'decimal', value: '1e3' }, { name: 'zero', type: 'int', value: '-0' },
  ];
  assert.deepEqual(previewModel(d), { AT: '', HALF: 0.5, BIG: 1000, ZERO: 0 });
  assert.ok(Object.is(previewModel(d).ZERO, 0));
  const src = generateClass(d);
  assert.match(src, /half = '0\.50'\./);
  assert.match(src, /big = '1000\.00'\./);
  assert.ok(!/\bat = /.test(src), 'midnight is the initial time');
  assert.ok(validate(d).some((i) => i.level === 'warning' && /at: midnight/.test(i.text)));
});

test('a date or a time in another shape is on the canvas what the class makes of it', async () => {
  const { abapValue } = await import('../src/abap.js');
  const shown = (type, value) => previewModel({ attributes: [{ name: 'a', type, value }] }).A;
  const cases = [['date', '01.02.2024', ''], ['date', '2024-1-2', ''], ['date', '20240102', '2024-01-02'], ['date', '2024-01-02', '2024-01-02'],
    ['time', '8:30', ''], ['time', '0830', '08:30:00'], ['time', '083015', '08:30:15'], ['time', '000000', '']];
  for (const [type, v, sent] of cases) {
    assert.equal(shown(type, v), sent, v);
    assert.equal(abapValue(type, v) === null, sent === '', v);
  }
});

test('a number too large for its type is warned about, and a decimal is never written with an exponent', async () => {
  const { generateClass } = await import('../src/abap.js');
  const { checkValue } = await import('../src/model.js');
  const d = createDesign();
  d.attributes = [
    { name: 'amt', type: 'decimal', value: '1e21' }, { name: 'neg', type: 'decimal', value: '-2.5e22' },
    { name: 'q', type: 'decimal', value: '123456789012345678' },
    { name: 'n', type: 'int', value: '99999999999' }, { name: 'lo', type: 'int', value: '-2147483649' },
    { name: 'wide', type: 'int', value: '123456789012345678901234' },
  ];
  const src = generateClass(d);
  assert.ok(!/'-?\d+(\.\d+)?e[+-]?\d+'/i.test(src), 'no exponent in a literal');
  assert.match(src, /amt\s+= '1000000000000000000000\.00'\./);
  assert.match(src, /neg\s+= '-25000000000000000000000\.00'\./);
  assert.match(src, /wide\s+= 123456789012345678901234\./, 'an int is written as typed');
  const warnings = validate(d).filter((i) => i.level === 'warning').map((i) => i.text);
  for (const name of ['q', 'n', 'lo', 'wide']) assert.ok(warnings.some((t) => t.startsWith(`${name}: `)), name);
  assert.match(checkValue('int', '2147483648'), /outside the range of type i/);
  assert.equal(checkValue('int', '2147483647'), null);
  assert.equal(checkValue('int', '-2147483648'), null);
  assert.match(checkValue('decimal', '1e29'), /too large for p LENGTH 16 DECIMALS 2/);
  assert.equal(checkValue('decimal', '100000000000000'), null);
  assert.match(checkValue('decimal', '99999999999999.99'), /sends it as a text/);
});

test('a control copied into another design brings its namespace: the paste declares it, an undeclared prefix is an error', async () => {
  const { typeFor, nodeNamespaces, adoptNamespaces, clone } = await import('../src/model.js');
  const CD = 'http://schemas.sap.com/sapui5/extension/sap.ui.core.CustomData/1';
  const a = createDesign();
  const chart = createNode(typeFor(a, 'sap.suite.ui.microchart', 'RadialMicroChart'));
  a.namespaces.app = CD;
  chart.props['app:foo'] = { m: 's', v: 'bar' };
  insertNode(a, chart, page(a).id);
  const ns = nodeNamespaces(a, [chart]);
  assert.deepEqual(ns, { microchart: 'sap.suite.ui.microchart', app: CD });
  // a node without its namespaces: the prefix names nothing, and validate( ) says so
  const bare = createDesign();
  insertNode(bare, clone(chart), page(bare).id);
  assert.ok(!toXml(bare).includes('xmlns:microchart'));
  assert.deepEqual(errors(bare).filter((t) => /names no namespace/.test(t)).map((t) => t.split(' names')[0]), ['microchart:RadialMicroChart: the prefix microchart', 'microchart:RadialMicroChart: the prefix app']);
  // with them: declared under this design's prefixes - here `microchart`
  // and `app` stand for something else already
  const b = createDesign();
  b.namespaces = { microchart: 'my.other.lib', app: 'urn:other' };
  const [pasted] = adoptNamespaces(b, [clone(chart)], ns);
  insertNode(b, pasted, page(b).id);
  assert.equal(pasted.type, 'microchart_:RadialMicroChart');
  assert.deepEqual(Object.keys(pasted.props), ['app_:foo']);
  assert.equal(b.namespaces.microchart_, 'sap.suite.ui.microchart');
  assert.equal(b.namespaces.app_, CD);
  assert.deepEqual(errors(b), []);
  const xml = toXml(b);
  assert.ok(xml.includes('xmlns:microchart_="sap.suite.ui.microchart"') && xml.includes(`xmlns:app_="${CD}"`));
  assert.ok(xml.includes('<microchart_:RadialMicroChart app_:foo="bar"/>'));
  // into a design that has them under the same prefixes: nothing changes
  const c = createDesign();
  const [same] = adoptNamespaces(c, [clone(chart)], ns);
  assert.equal(same.type, chart.type);
  assert.deepEqual(c.namespaces, { microchart: 'sap.suite.ui.microchart', app: CD });
});

test('a table of table fields only binds to a template of static text, not to a table field', () => {
  const d = createDesign();
  d.attributes = [{ name: 't_groups', type: 'table', fields: [{ name: 'KIDS', type: 'table', fields: [{ name: 'TEXT', type: 'string' }] }], rows: [] }];
  for (const type of ['List', 'Table', 'table:Table', 'Select']) {
    const l = createNode(type);
    insertNode(d, l, page(d).id);
    bindListToTable(d, l.id, type === 'table:Table' ? 'rows' : 'items', 't_groups');
  }
  assert.deepEqual(errors(d), []);
});

test('columns built by hand are a template of their own: binding the table again asks first', async () => {
  const { hasOwnTemplate } = await import('../src/model.js');
  const d = createDesign();
  d.attributes = [table('t_a', ['X'], [])];
  for (const [type, agg] of [['table:Table', 'rows'], ['Table', 'items'], ['List', 'items']]) {
    const l = createNode(type);
    insertNode(d, l, page(d).id);
    assert.equal(hasOwnTemplate(l, agg, d), false, `${type}: the catalogue's start`);
    bindListToTable(d, l.id, agg, 't_a');
    assert.equal(hasOwnTemplate(l, agg, d), false, `${type}: what the binding generated`);
    if (type === 'List') l.aggs.items[0].props.icon = { m: 's', v: 'sap-icon://add' };
    else l.aggs.columns[0].props.width = { m: 's', v: '5rem' };
    assert.equal(hasOwnTemplate(l, agg, d), true, `${type}: edited by hand`);
  }
});

test('controls side by side wrap into a new container, in their order and in their place', async () => {
  const { wrapNodes } = await import('../src/model.js');
  const d = createDesign();
  const p = page(d);
  const a = createNode('Button');
  const b = createNode('Text');
  const c = createNode('Input');
  for (const n of [a, b, c]) insertNode(d, n, p.id);
  const before = p.aggs.content.length;
  const id = wrapNodes(d, [c.id, a.id], 'HBox');
  const box = findNode(d.root, id);
  assert.equal(box.node.type, 'HBox');
  assert.deepEqual(box.node.aggs.items.map((n) => n.id), [a.id, c.id], 'in the order of the view, not of the clicks');
  assert.equal(p.aggs.content.length, before - 1);
  assert.equal(p.aggs.content.indexOf(box.node), before - 3, 'where the first of them was');
  assert.equal(findNode(d.root, b.id).parent.id, p.id);
});

test('a wrap refuses what does not sit side by side, or what the wrapper does not take', async () => {
  const { wrapNodes } = await import('../src/model.js');
  const d = createDesign();
  const p = page(d);
  const box = createNode('VBox');
  insertNode(d, box, p.id);
  const inner = createNode('Button');
  insertNode(d, inner, box.id);
  const outer = createNode('Button');
  insertNode(d, outer, p.id);
  assert.throws(() => wrapNodes(d, [inner.id, outer.id], 'HBox'), /side by side/);
  const bar = createNode('IconTabBar');
  insertNode(d, bar, p.id);
  const tab = Object.values(bar.aggs).flat().find((n) => n.type === 'IconTabFilter');
  assert.throws(() => wrapNodes(d, [tab.id], 'VBox'), /takes no/, 'a tab is a part of its bar, no VBox takes it');
  assert.ok(findNode(d.root, tab.id), 'a refused wrap leaves the design as it was - commit( ) rolls back what it did');
});

test('moveItem swaps an entry with its neighbour, and refuses the ends', async () => {
  const { moveItem } = await import('../src/model.js');
  const list = ['a', 'b', 'c'];
  assert.equal(moveItem(list, 0, -1), false);
  assert.equal(moveItem(list, 2, 1), false);
  assert.equal(moveItem(list, 1, -1), true);
  assert.deepEqual(list, ['b', 'a', 'c']);
});

test('the order of the attributes is the order of their declarations', async () => {
  const { moveItem } = await import('../src/model.js');
  const d = createDesign();
  d.attributes = [{ name: 'first', type: 'string', value: '' }, { name: 'second', type: 'string', value: '' }];
  moveItem(d.attributes, 1, -1);
  const src = generateClass(d);
  assert.ok(src.indexOf('DATA second') < src.indexOf('DATA first'));
});

test('sample rows pasted from a spreadsheet or CSV', async () => {
  const { parseSampleRows } = await import('../src/model.js');
  const fields = [{ name: 'TITLE', type: 'string' }, { name: 'DONE', type: 'bool' }, { name: 'KIDS', type: 'table', fields: [] }];
  // a spreadsheet: tabs, a header that names a field the table has not
  let r = parseSampleRows('Title\tDone\tCity name\nFirst\tX\tBerlin\nSecond\t\tParis\n', fields, true);
  assert.deepEqual(r.added, [{ name: 'CITY_NAME', type: 'string' }]);
  assert.deepEqual(r.rows, [{ TITLE: 'First', DONE: true, CITY_NAME: 'Berlin' }, { TITLE: 'Second', DONE: false, CITY_NAME: 'Paris' }]);
  // CSV without a header: the scalar fields in their order, the rest counted
  r = parseSampleRows('"A, quoted";true;extra\r\nB;0\r\n', fields, false);
  assert.deepEqual(r.rows, [{ TITLE: 'A, quoted', DONE: true }, { TITLE: 'B', DONE: false }]);
  assert.equal(r.ignored, 1);
  assert.deepEqual(r.added, []);
  // a header that names a table field leaves that column out
  r = parseSampleRows('KIDS,TITLE\nx,y', fields, true);
  assert.deepEqual(r.rows, [{ TITLE: 'y' }]);
  assert.deepEqual(parseSampleRows('  \n', fields, true).rows, []);
});

test('a check that can be fixed says how - and the fix is data, not code', () => {
  const d = createDesign();
  d.attributes = [{ name: 'unused', type: 'string', value: '' }];
  const input = createNode('Input');
  input.props.value = { m: 'b', v: 'missing_name' };
  insertNode(d, input, page(d).id);
  const tree = createNode('Tree');
  insertNode(d, tree, page(d).id);
  const issues = validate(d);
  const fix = (re) => issues.find((i) => re.test(i.text))?.fix;
  assert.deepEqual(fix(/is bound to missing_name/), { kind: 'createAttribute', name: 'missing_name', type: 'string', label: 'Create missing_name' });
  assert.equal(issues.find((i) => /is bound to missing_name/.test(i.text)).prop, 'value');
  assert.equal(fix(/unused is public/).kind, 'removeAttribute');
  // an empty enumeration would be the next problem
  input.props.valueState = { m: 'b', v: 'missing_state' };
  assert.equal(validate(d).find((i) => /is bound to missing_state/.test(i.text)).fix.value, 'None');
  assert.equal(fix(/Tree: its items/).kind, 'nodesTable');
  assert.doesNotThrow(() => JSON.stringify(issues));
});

test('several nodes move together, in the order of the view, before the node at the index', async () => {
  const { moveNodes } = await import('../src/model.js');
  const d = createDesign();
  const p = page(d);
  p.aggs.content = [];
  const [a, b, c, e] = ['Button', 'Text', 'Input', 'Title'].map((t) => { const n = createNode(t); insertNode(d, n, p.id); return n; });
  const box = createNode('VBox');
  insertNode(d, box, p.id);
  // c and a, clicked in that order, into the VBox
  assert.equal(moveNodes(d, [c.id, a.id], box.id, 'items', null), c.id);
  assert.deepEqual(box.aggs.items.map((n) => n.id), [a.id, c.id]);
  assert.deepEqual(p.aggs.content.map((n) => n.id), [b.id, e.id, box.id]);
  // back, before e - an index of the list as it is before the move
  assert.equal(moveNodes(d, [a.id, c.id], p.id, 'content', 1), c.id);
  assert.deepEqual(p.aggs.content.map((n) => n.id), [b.id, a.id, c.id, e.id, box.id]);
  // never into one of the moved
  assert.equal(moveNodes(d, [box.id, b.id], box.id, 'items', null), null);
});

test('several nodes of one list change places there, also where the catalogue would not put them', async () => {
  const { moveNodes } = await import('../src/model.js');
  const d = createDesign();
  const list = createNode('List');
  insertNode(d, list, page(d).id);
  // as an import brings it: items of a library the catalogue does not know
  list.aggs.items = ['a', 'b', 'c'].map((t) => ({ ...createNode('Text', { props: { text: t } }), type: 'my:Item' }));
  const [a, b, c] = list.aggs.items;
  moveNodes(d, [a.id, b.id], list.id, 'items', null);
  assert.deepEqual(list.aggs.items, [c, a, b]);
  assert.throws(() => moveNodes(d, [page(d).aggs.content[0].id], list.id, 'items', null));
});

test('"Build a template" is offered only where it replaces nothing built by hand and has a table to build from', () => {
  const d = createDesign();
  d.attributes = [table('t_items', ['TITLE'], [])];
  const t = createNode('Table');
  insertNode(d, t, page(d).id);
  bindListToTable(d, t.id, 'items', 't_items');
  const fixOf = () => validate(d).find((i) => /exactly one template/.test(i.text))?.fix;
  t.aggs.items = [];
  assert.equal(fixOf(), undefined, 'the columns of the table are its own');
  delete t.aggs.columns;
  assert.equal(fixOf().label, 'Build a template');
  t.props.items.v = 'missing';
  assert.equal(fixOf(), undefined, 'no table to build from');
});

test('a design from outside is brought into shape, and one with a node that has no type is refused', () => {
  // a node without a type: nothing can render it, and stored it would be
  // rendered at every start
  assert.throws(() => normalizeDesign({ version: 1, root: { aggs: { content: [{ props: {} }] } } }), /not a designer file/);
  assert.throws(() => normalizeDesign({ version: 1, root: { aggs: { content: [{ type: 'Page', aggs: { content: ['Text'] } }] } } }), /not a designer file/);
  assert.throws(() => normalizeDesign({ version: 1, root: { aggs: { content: [{ type: 7 }] } } }), /not a designer file/);
  const d = normalizeDesign({
    version: 1,
    root: {
      aggs: {
        content: [{
          type: 'Page',
          props: { title: 'a bare text', showHeader: true, busy: null, class: { m: '?', v: 'x' }, text: { m: 'b', v: 7 } },
          events: { press: 'GO', tap: 5 },
          aggs: { content: { type: 'Text' }, footer: [{ type: 'Text', props: 'none' }] },
        }],
      },
    },
    namespaces: ['not a record'],
    abap: { source: 'CLASS x.', chain: { start: 5, end: 1, indent: 4 } },
  });
  const p = page(d);
  assert.deepEqual(p.props, { title: { m: 's', v: 'a bare text' }, showHeader: { m: 's', v: true }, text: { m: 'b', v: '7' } });
  assert.deepEqual(p.events, { press: 'GO' });
  assert.deepEqual(Object.keys(p.aggs), ['footer'], 'an aggregation is a list of nodes');
  assert.deepEqual(p.aggs.footer[0].props, {});
  assert.equal(d.namespaces, undefined);
  assert.equal(d.abap, undefined, 'a chain that does not lie in the source: the design is one drawn here');
  // and the class and the view of what is left can be written
  assert.match(generateClass(d), /\)->ele\( `Page`/);
  assert.match(toXml(d), /<Page/);
});

test('two fields of a table whose paths spell one row type, and an attribute with the name of a row type, are problems', () => {
  const d = createDesign();
  const sub = (name, inner) => ({ name, type: 'table', fields: [{ name: inner, type: 'table', fields: [{ name: 'X', type: 'string' }] }] });
  d.attributes = [{ name: 't_x', type: 'table', fields: [sub('A', 'B_C'), sub('A_B', 'C')], rows: [] }];
  assert.equal(typeName(d.attributes[0], ['A', 'B_C']), typeName(d.attributes[0], ['A_B', 'C']));
  assert.deepEqual(errors(d), ['Table t_x: t_x-A-B_C and t_x-A_B-C share the row type ty_s_x_a_b_c - rename one of the fields']);
  d.attributes = [table('t_rows', ['A'], []), { name: 'ty_s_rows', type: 'string', value: '' }];
  assert.deepEqual(errors(d), ['Attribute ty_s_rows has the name of the row type of t_rows - rename one']);
  d.attributes = [table('t_rows', ['A'], []), table('rows', ['A'], [])];
  assert.deepEqual(errors(d), ['Tables t_rows and rows share the row type ty_s_rows - rename one']);
});

test('an enumeration bound to an empty sample value is a problem: UI5 fails the view on it', () => {
  const d = createDesign();
  d.attributes = [table('t_items', ['TITLE', 'STATE'], [{ TITLE: 'a', STATE: 'Success' }]), { name: 'state', type: 'string', value: 'Active' }];
  const list = createNode('List');
  insertNode(d, list, page(d).id);
  bindListToTable(d, list.id, 'items', 't_items');
  const item = list.aggs.items[0];
  item.props.infoState = { m: 'f', v: 'STATE' };
  item.props.type = { m: 'b', v: 'state' };
  assert.deepEqual(errors(d), []);
  // "+ Row" in the Data tab: a row that sets nothing
  d.attributes[0].rows.push({});
  d.attributes[0].rows.push({ TITLE: 'c', STATE: '' });
  assert.deepEqual(errors(d), ['StandardListItem.infoState: 2 rows of t_items leave STATE empty - UI5 fails the view on an empty infoState; it takes None, Error, Warning, Success, Information']);
  assert.equal(validate(d).find((i) => /infoState/.test(i.text)).node, item.id);
  d.attributes[0].rows.length = 1;
  d.attributes[1].value = '';
  assert.match(errors(d)[0], /^StandardListItem\.type is bound to state, which is empty - UI5 fails the view on an empty type; it takes /);
});

test('a bound value is held to the property as UI5 does: each of these failed the view without a word', () => {
  const d = createDesign();
  const list = createNode('List');
  insertNode(d, list, page(d).id);
  const check = (prop, value, type, v) => {
    d.attributes = [{ name: 't_i', type: 'table', fields: [{ name: 'T', type: 'string' }, { name: 'V', type }], rows: [{ T: 'a', V: v }] }, { name: 'v', type, value: v }];
    bindListToTable(d, list.id, 'items', 't_i');
    const item = list.aggs.items[0];
    item.type = 'ObjectListItem';
    delete item.props.description;
    item.aggs.attributes = [];
    item.props[prop] = value;
    return errors(d).map((t) => t.replace(/ is not (one of|a CSS).*?( - UI5|$)/, ' ...$2'));
  };
  const V = { m: 'f', v: 'V' };
  assert.deepEqual(check('numberState', V, 'string', 'Good'), ['ObjectListItem.numberState: 1 row of t_i sets V: "Good" ... - UI5 fails the view on it']);
  assert.deepEqual(check('numberState', { m: 'b', v: 'v' }, 'string', 'Good'), ['ObjectListItem.numberState is bound to v: "Good" ... - UI5 fails the view on it']);
  assert.deepEqual(check('numberState', V, 'int', '0'), ['ObjectListItem.numberState is enum, field V is int - UI5 fails the view on it']);
  assert.deepEqual(check('selected', V, 'string', 'X'), ['ObjectListItem.selected is boolean, field V is string - UI5 fails the view on it']);
  assert.deepEqual(check('icon', V, 'int', '1'), ['ObjectListItem.icon is icon, field V is int - UI5 fails the view on it']);
  assert.deepEqual(check('number', V, 'int', '1'), []);
  assert.deepEqual(check('numberState', V, 'string', 'Success'), []);
  const text = page(d).aggs.content[0];
  const bound = (prop, type, value) => {
    d.attributes[1] = { name: 'v', type, value };
    text.props = { [prop]: { m: 'b', v: 'v' } };
    return validate(d).filter((i) => i.node === text.id).map((i) => i.level);
  };
  assert.deepEqual(bound('width', 'string', '10'), ['error']);
  assert.deepEqual(bound('width', 'string', ''), []);
  assert.deepEqual(bound('maxLines', 'decimal', '2.5'), ['error']);
  assert.deepEqual(bound('maxLines', 'decimal', '2'), ['warning']);
  // a list of keys: a text bound to it is one key, and an array the user
  // selects never gets into it - so no fix offers that binding
  text.type = 'MultiComboBox';
  text.props = {};
  assert.equal(validate(d).find((i) => i.node === text.id).fix, undefined);
  assert.deepEqual(bound('selectedKeys', 'string', 'A,B'), ['warning']);
});

test('the children of a tree without the field are no empty values: UI5 takes its default', () => {
  const d = createDesign();
  d.attributes = [{ name: 't_n', type: 'table', fields: [{ name: 'T', type: 'string' }, { name: 'S', type: 'string' }, { name: 'NODES', type: 'table', fields: [{ name: 'T', type: 'string' }] }], rows: [{ T: 'a', S: 'Active', NODES: [{ T: 'b' }] }] }];
  const tree = createNode('Tree');
  insertNode(d, tree, page(d).id);
  bindListToTable(d, tree.id, 'items', 't_n');
  tree.aggs.items[0].props.type = { m: 'f', v: 'S' };
  assert.deepEqual(errors(d), []);
  d.attributes[0].fields[2].fields.push({ name: 'S', type: 'string' });
  assert.match(errors(d)[0], /1 row of t_n leaves S empty/);
});

test('a stored design with rows of another shape is put right, not left to throw', async () => {
  const { normalizeDesign, previewModel, createDesign } = await import('../src/model.js');
  const d = createDesign();
  d.attributes = [
    { name: 't_rows', type: 'table', fields: [{ name: 'NAME', type: 'string' }, { name: 'KIDS', type: 'table', fields: [{ name: 'X', type: 'string' }] }], rows: [{ NAME: { a: 1 }, KIDS: 'none' }, { NAME: 'b', KIDS: [{ X: '1', }, null, 'x'] }, 'row', { NAME: 'c' }] },
    { name: 'title', type: 'string', value: { no: 'text' } },
  ];
  normalizeDesign(d);
  assert.deepEqual(d.attributes[0].rows, [{ NAME: '', KIDS: [] }, { NAME: 'b', KIDS: [{ X: '1' }] }, { NAME: 'c', KIDS: [] }]);
  assert.equal(d.attributes[1].value, '');
  assert.deepEqual(previewModel(d).T_ROWS[1].KIDS, [{ X: '1' }]);
});

test('a decimal on the canvas is the number the class holds: rounded on its digits, half away from zero', async () => {
  const { previewModel, createDesign, checkAttributeName } = await import('../src/model.js');
  const d = createDesign();
  const values = { '1.005': 1.01, '-1.005': -1.01, '2.675': 2.68, '-0.125': -0.13, '0.125': 0.13, '1.004': 1, '12.5': 12.5, '7': 7, '.125': 0.13, '1e2': 100, '-0.001': 0, '': 0, abc: 0 };
  d.attributes = Object.keys(values).map((value, i) => ({ name: `dec${i}`, type: 'decimal', value }));
  const model = previewModel(d);
  assert.deepEqual(Object.keys(values).map((v, i) => [v, model[`DEC${i}`]]), Object.entries(values));
  assert.ok(Object.is(model.DEC10, 0), 'no -0');
  // more than 15 significant digits: abap2UI5 sends the text, which a
  // number property does not take
  d.attributes = ['99999999999999.99', '99999999999999.50', '-123456789012345678.5', '1e21'].map((value, i) => ({ name: `dec${i}`, type: 'decimal', value }));
  assert.deepEqual(Object.values(previewModel(d)), ['99999999999999.99', 99999999999999.5, '-123456789012345678.50', 1e21]);
  const slider = createNode('Slider');
  slider.props.value = { m: 'b', v: 'dec0' };
  d.root.aggs.content = [slider];
  assert.match(errors(d)[0], /^Slider\.value is float, dec0 is decimal, and a decimal of more than 15 digits/);
  // the constants the class compares a flag with are not names for an attribute
  assert.match(checkAttributeName('abap_true'), /taken/);
  assert.match(checkAttributeName('abap_false'), /taken/);
});

test('pasted rows: a quoted cell keeps its line break and its separator, whatever separates the cells', async () => {
  const { parseSampleRows } = await import('../src/model.js');
  const fields = [{ name: 'NAME', type: 'string' }, { name: 'QTY', type: 'int' }];
  assert.deepEqual(parseSampleRows('NAME\tQTY\n"line1\nline2"\t1\nplain\t2\n', fields, true).rows, [{ NAME: 'line1\nline2', QTY: '1' }, { NAME: 'plain', QTY: '2' }]);
  assert.deepEqual(parseSampleRows('NAME\tQTY\n"say ""hi"""\t1', fields, true).rows, [{ NAME: 'say "hi"', QTY: '1' }]);
  assert.deepEqual(parseSampleRows('NAME;QTY\r\n"a;b\r\nc";1\r\n\r\nd;2', fields, true).rows, [{ NAME: 'a;b\nc', QTY: '1' }, { NAME: 'd', QTY: '2' }]);
  // a quote nothing closes is a character: the rows after it stay rows
  assert.deepEqual(parseSampleRows('"open\t1\nnext\t2', fields, false).rows, [{ NAME: '"open', QTY: '1' }, { NAME: 'next', QTY: '2' }]);
  // and a quote inside a cell never opens one
  assert.deepEqual(parseSampleRows('5" nail,3', fields, false).rows, [{ NAME: '5" nail', QTY: '3' }]);
});

test('a name the view cannot write is no name of a design', () => {
  const d = normalizeDesign({
    version: 1, className: { a: 1 }, description: ['x'], namespaces: { 'a b': 'x.y', ok: 'my.lib', bad: 7 },
    root: { aggs: { content: [{
      type: 'Button', id: 'n1',
      props: { text: 'Save', id: 'mine', 'a b': 'x', 'x" onload="y': 'z', 'ok:data': '1' },
      events: { press: 'SAVE', 'pr ess': 'B' },
      aggs: { 'de pendents': [{ type: 'Text' }] },
    }] } },
  });
  assert.equal(d.className, 'ZCL_MY_APP');
  assert.equal(d.description, '');
  assert.deepEqual(d.namespaces, { ok: 'my.lib' });
  const [n] = d.root.aggs.content;
  assert.deepEqual(Object.keys(n.props), ['text', 'ok:data']);
  assert.deepEqual(n.events, { press: 'SAVE' });
  assert.deepEqual(n.aggs, {});
  // one id per control in the canvas's view
  assert.equal(toXml(d, { preview: true }).match(/<Button[^>]*>/)[0].match(/ id="/g).length, 1);
  for (const type of ['But ton', 'Button onload="x"', 'a:b:c', '1Button', '']) {
    assert.throws(() => normalizeDesign({ version: 1, root: { aggs: { content: [{ type }] } } }), /not a designer file/, type);
  }
});

test('the canvas\'s view stays XML whatever an event or a text says', () => {
  const d = normalizeDesign({ version: 1, root: { aggs: { content: [{ type: 'Button', props: { text: 'a\uFFFEb\uFFFFc\uD83Dd\u{1F600}' }, events: { press: 'A\' x="<' } }] } } });
  const xml = toXml(d, { preview: true });
  assert.match(xml, /text="abcd\u{1F600}"/u);
  assert.match(xml, /press="\.onEvent\('A\\' x=&quot;&lt;'\)"/);
});
