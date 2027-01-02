// The edits on the selection (src/ui/actions.js) and the clipboard's cut
// and paste (src/ui/edit.js): Try uses the view, and nothing edits the
// selection there - whoever calls. Decided once, in editsSelection( ).
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.location ??= new URL('http://127.0.0.1:8080/index.html');
// the page, as far as these functions reach it: the status line and the toast
const status = { textContent: '', title: '' };
const toastBox = { replaceChildren() {}, append() {}, setAttribute() {}, classList: { add() {}, remove() {} } };
globalThis.document ??= {
  getElementById: (id) => (id === 'statusText' ? status : null),
  querySelector: (sel) => (sel === '#toast' ? toastBox : null),
  querySelectorAll: () => [],
  addEventListener() {},
  body: { dataset: {} },
};
globalThis.window ??= { addEventListener() {} };
// the browser's store, which every edit writes to
const stored = new Map();
globalThis.localStorage ??= { getItem: (k) => (stored.has(k) ? stored.get(k) : null), setItem: (k, v) => { stored.set(k, String(v)); }, removeItem: (k) => { stored.delete(k); } };

const { state, select } = await import('../src/ui/store.js');
const { walk, findNode, createDesign, createNode, validate } = await import('../src/model.js');
const { getControl } = await import('../src/catalog.js');
const { STARTERS } = await import('../src/starters.js');
const actions = await import('../src/ui/actions.js');
const { TRY_HINT, tryMode, editsSelection, deleteSelection, duplicateSelection, moveSelection, wrapSelection } = actions;

const fresh = () => {
  state.design = STARTERS.find((s) => s.id === 'form').make();
  state.mode = 'design';
  status.textContent = '';
  const buttons = [];
  walk(state.design.root, (n) => { if (n.type === 'Button') buttons.push(n.id); return true; });
  select(buttons[0]);
  return buttons;
};
const snapshot = () => JSON.stringify(state.design);

test('in Edit the selection is edited', () => {
  const buttons = fresh();
  assert.equal(tryMode(), false);
  assert.equal(editsSelection(), true);
  deleteSelection();
  assert.equal(findNode(state.design.root, buttons[0]), null);
});

test('in Try no edit of src/ui/actions.js changes the design, and each says why', () => {
  const buttons = fresh();
  state.mode = 'interact';
  assert.equal(tryMode(), true);
  const before = snapshot();
  const rev = state.rev;
  const edits = {
    deleteSelection: () => deleteSelection(),
    'deleteSelection(ids)': () => deleteSelection([buttons[0]]),
    duplicateSelection: () => duplicateSelection(),
    'duplicateSelection(ids)': () => duplicateSelection([buttons[0]]),
    'moveSelection(-1)': () => moveSelection(-1),
    'moveSelection(1, ids)': () => moveSelection(1, [buttons[0]]),
    wrapSelection: () => wrapSelection('VBox'),
    'wrapSelection(type, ids)': () => wrapSelection('Panel', [buttons[0]]),
  };
  for (const [name, run] of Object.entries(edits)) {
    status.textContent = '';
    run();
    assert.equal(snapshot(), before, name);
    assert.equal(state.rev, rev, name);
    assert.equal(state.selected, buttons[0], name);
    assert.equal(status.textContent, TRY_HINT, name);
  }
});

test('every edit this module exports asks editsSelection( )', async () => {
  // a new edit is written here, and is held to Try with the others
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/ui/actions.js', import.meta.url), 'utf8');
  const bodies = [...src.matchAll(/export function (\w+)\(.*\) \{\n([\s\S]*?)\n\}/g)].map((m) => [m[1], m[2]]);
  const commits = bodies.filter(([, body]) => /\bcommit\(/.test(body));
  assert.deepEqual(commits.map(([name]) => name).sort(), ['deleteSelection', 'duplicateSelection', 'moveSelection', 'wrapSelection']);
  for (const [name, body] of commits) assert.match(body.split('\n')[0], /if \(!editsSelection\(\)\) return;/, name);
});

test('in Try the clipboard cuts and pastes nothing, and copies as ever', async () => {
  const { copySelection, pasteSelection, pasteProperties, copyProperties } = await import('../src/ui/edit.js');
  const buttons = fresh();
  copyProperties();
  assert.ok(state.propClipboard);
  state.mode = 'interact';
  const before = snapshot();
  for (const [name, run] of Object.entries({ cut: () => copySelection(true), paste: () => pasteSelection(), pasteProperties: () => pasteProperties() })) {
    status.textContent = '';
    await run();
    assert.equal(snapshot(), before, name);
    assert.equal(status.textContent, TRY_HINT, name);
  }
  // a copy changes nothing, and is no edit
  state.clipboard = null;
  copySelection(false);
  assert.match(state.clipboard, new RegExp(buttons[0]));
  assert.equal(snapshot(), before);
});

// one page with the controls given, each selected by its id
const pageWith = (...nodes) => {
  fresh();
  state.design = createDesign();
  state.design.root.aggs.content[0].aggs.content = nodes;
  state.rev += 1;
  select('root');
  return state.design.root.aggs.content[0];
};

test('pasted properties leave out a value the other control does not take', async () => {
  const { pasteProperties, copyProperties } = await import('../src/ui/edit.js');
  const button = createNode('Button', { props: { text: 'Save', type: 'Emphasized', enabled: 'false' } });
  const input = createNode('Input', { props: { type: 'Number' } });
  pageWith(button, input);
  select(button.id);
  copyProperties();
  select(input.id);
  pasteProperties();
  assert.deepEqual(input.props, { type: { m: 's', v: 'Number' }, enabled: { m: 's', v: 'false' } });
});

test('a control dragged to where nothing takes it says so', async () => {
  const { handleDrop } = await import('../src/ui/edit.js');
  const tbl = createNode('Table');
  const page = pageWith(tbl);
  const before = snapshot();
  handleDrop(`dsg:move:${tbl.aggs.columns[0].id}`, page.id, null, 'inside');
  assert.equal(snapshot(), before);
  assert.equal(status.textContent, 'It cannot go there');
});

test('a selection dragged with a control and one inside it goes where the outer one fits', async () => {
  const { handleDrop } = await import('../src/ui/edit.js');
  const bar = createNode('OverflowToolbar');
  const panel = createNode('Panel', { aggs: { headerToolbar: [bar] } });
  const inner = panel.aggs.headerToolbar[0];
  const tbl = createNode('Table');
  const page = pageWith(panel, tbl);
  // the toolbar was clicked first - the table would take it, never the panel
  handleDrop(`dsg:move:${inner.id},${panel.id}`, tbl.id, null, 'inside');
  assert.deepEqual(page.aggs.content.map((n) => n.type), ['Table', 'Panel']);
  assert.equal(panel.aggs.headerToolbar[0], inner);
});

test('a new table attribute does not share its row type with one that is there', async () => {
  const { newTableAttribute } = await import('../src/ui/edit.js');
  pageWith();
  state.design.attributes = [{ name: 'items', type: 'table', fields: [{ name: 'A', type: 'string' }], rows: [] }];
  assert.equal(newTableAttribute(state.design), 't_items2');
  assert.deepEqual(validate(state.design).filter((i) => i.level === 'error'), []);
});

test('a new attribute takes the value of its property, and a name whatever the control is called', async () => {
  const { newAttributeFor } = await import('../src/ui/edit.js');
  const box = createNode('CheckBox');
  // as a file may hold it: a flag, not a text
  box.props.selected = { m: 's', v: true };
  const own = { ...createNode('Text'), type: 'my:_Inner' };
  pageWith(box, own);
  assert.equal(newAttributeFor(state.design, own.id, 'text', { type: 'string' }), 'inner_text');
  assert.equal(newAttributeFor(state.design, box.id, 'selected', { type: 'boolean' }), 'check_box_selected');
  assert.equal(state.design.attributes[1].value, true);
  // an enumeration never starts empty: UI5 fails the view on that
  const button = createNode('Button');
  state.design.root.aggs.content[0].aggs.content.push(button);
  newAttributeFor(state.design, button.id, 'type', getControl('Button').props.type);
  assert.deepEqual(validate(state.design).filter((i) => i.node === button.id && i.level === 'error'), []);
});

// Try changes no design at all (changesDesign( ) in src/ui/store.js): the
// four places the design is written refuse there, whoever calls - the
// inspector, the Data tab, the File menu, undo and redo - with the same line.
test('in Try nothing writes the design: commit, replaceDesign, undo and redo refuse', async () => {
  const { commit, replaceDesign, undo, redo } = await import('../src/ui/store.js');
  fresh();
  commit((d) => { d.description = 'one step to undo'; });
  const before = snapshot();
  const undoSteps = state.undo.length;
  state.mode = 'interact';
  status.textContent = '';
  commit((d) => { d.className = 'ZCL_CHANGED_IN_TRY'; });
  assert.equal(snapshot(), before);
  assert.equal(status.textContent, TRY_HINT);
  replaceDesign(STARTERS.find((s) => s.id !== 'form').make());
  assert.equal(snapshot(), before);
  undo();
  assert.equal(snapshot(), before);
  assert.equal(state.undo.length, undoSteps);
  redo();
  assert.equal(snapshot(), before);
  // and in Edit again, they all write
  state.mode = 'design';
  undo();
  assert.notEqual(snapshot(), before);
  redo();
  assert.equal(snapshot(), before);
  commit((d) => { d.className = 'ZCL_CHANGED_IN_EDIT'; });
  assert.equal(state.design.className, 'ZCL_CHANGED_IN_EDIT');
});
