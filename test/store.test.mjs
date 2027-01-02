// ?ui5= from a link (isLinkableUi5( ) in src/ui/store.js) takes only this
// server, localhost and SAP's CDNs - judged by where the browser resolves
// the value, so a "path" that names another host is refused.
// ?playground= (isLinkablePlayground( )) takes only the family's origin,
// this server and localhost - for the visit, never remembered; a link's
// ?ui5= neither. A design link (#d=) that does not unpack says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.location ??= new URL('http://127.0.0.1:8080/index.html');
const { isLinkableUi5, isLinkablePlayground, loadPrefs, savePrefs, canvasUi5, designToLink, designFromLink, DAMAGED_LINK, readPrefs, state, commit, undo, replaceDesign, flushPersist, loadDesign, recentDesigns, libraryDesigns, saveToLibrary } = await import('../src/ui/store.js');
const { STARTERS } = await import('../src/starters.js');
const { toBase64Url, deflate } = await import('../src/handoff.js');

test('a link may name a version, local, a path on this server or a trusted host', () => {
  for (const v of ['1.71.80', 'local', 'local:1.71.80', '/ui5/mine/resources', './ui5/', '../ui5',
    'https://ui5.sap.com/1.71.80/', 'https://sdk.openui5.org/1.120.0', 'http://localhost:9999/ui5/', 'http://127.0.0.1:9999/ui5/']) {
    assert.equal(isLinkableUi5(v), true, v);
  }
});

test('a link may not name another host, also not dressed as a path', () => {
  for (const v of ['https://evil.example/ui5', '//evil.example/ui5', '/\\evil.example/ui5', '\\\\evil.example/ui5',
    '\\/evil.example/ui5', ' //evil.example/ui5', '/\t/evil.example/ui5', 'javascript:alert(1)']) {
    assert.equal(isLinkableUi5(v), false, JSON.stringify(v));
  }
});

test('a link may point Open in at the family, this server or localhost', () => {
  for (const v of ['https://abap2ui5.github.io/browser-playground/', 'https://abap2ui5.github.io/other-deployment/',
    'http://127.0.0.1:8080/pg/', 'http://localhost:4173/', 'http://[::1]:8080/', '/browser-playground/', './pg/']) {
    assert.equal(isLinkablePlayground(v), true, v);
  }
});

test('a link may not send the class to another host, also not dressed as a path', () => {
  for (const v of ['https://evil.example/', 'http://abap2ui5.github.io/browser-playground/', 'https://abap2ui5.github.io.evil.example/',
    'https://user:pw@abap2ui5.github.io/', '//evil.example/', '/\\evil.example/', ' //evil.example/', 'javascript:alert(1)',
    'data:text/html,x', '', 'https://evil.example/#https://abap2ui5.github.io/']) {
    assert.equal(isLinkablePlayground(v), false, JSON.stringify(v));
  }
});

test('?playground= from a link holds for the visit and is never written to the preferences', () => {
  const store = new Map([['abap2ui5-designer:prefs', JSON.stringify({ playground: 'https://evil.example/' })]]);
  const was = { location: globalThis.location, localStorage: globalThis.localStorage };
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  try {
    // a remembered one, from an editor before, is forgotten
    globalThis.location = new URL('http://127.0.0.1:8080/index.html');
    loadPrefs();
    assert.equal(state.prefs.playground, undefined);
    assert.equal(state.playground, undefined);
    globalThis.location = new URL('http://127.0.0.1:8080/index.html?playground=https%3A%2F%2Fabap2ui5.github.io%2Fpg-test%2F');
    loadPrefs();
    assert.equal(state.playground, 'https://abap2ui5.github.io/pg-test/');
    assert.equal(state.prefs.playground, undefined);
    for (const v of store.values()) assert.doesNotMatch(v, /pg-test|evil/);
    delete state.playground;
    globalThis.location = new URL('http://127.0.0.1:8080/index.html?playground=https%3A%2F%2Fevil.example%2F');
    loadPrefs();
    assert.equal(state.playground, undefined);
    assert.equal(state.refusedPlayground, 'https://evil.example/');
  } finally {
    globalThis.location = was.location;
    globalThis.localStorage = was.localStorage;
  }
});

test('?ui5= from a link holds for the visit and is never written to the preferences', () => {
  const store = new Map([['abap2ui5-designer:prefs', JSON.stringify({ ui5: '1.120', themeAuto: 1 })]]);
  const was = { location: globalThis.location, localStorage: globalThis.localStorage };
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  try {
    globalThis.location = new URL('http://127.0.0.1:8080/index.html?ui5=1.71.80');
    loadPrefs();
    assert.equal(canvasUi5(), '1.71.80');
    assert.equal(state.prefs.ui5, '1.120');
    // whatever writes the preferences next (the view, a width, the zoom)
    savePrefs();
    assert.equal(JSON.parse(store.get('abap2ui5-designer:prefs')).ui5, '1.120');
    assert.doesNotMatch(store.get('abap2ui5-designer:prefs'), /1\.71\.80/);
    // ?ui5= with nothing: the latest, for this visit
    globalThis.location = new URL('http://127.0.0.1:8080/index.html?ui5=');
    loadPrefs();
    assert.equal(canvasUi5(), '');
    assert.equal(state.prefs.ui5, '1.120');
    // the next visit without the parameter: the UI5 chosen in the field
    globalThis.location = new URL('http://127.0.0.1:8080/index.html');
    loadPrefs();
    assert.equal(canvasUi5(), '1.120');
    // a host of its own in a link is refused, the chosen one stays
    globalThis.location = new URL('http://127.0.0.1:8080/index.html?ui5=https%3A%2F%2Fevil.example%2Fui5');
    loadPrefs();
    assert.equal(canvasUi5(), '1.120');
    assert.equal(state.refusedUi5, 'https://evil.example/ui5');
  } finally {
    delete state.refusedUi5;
    delete state.linkUi5;
    globalThis.location = was.location;
    globalThis.localStorage = was.localStorage;
  }
});

test('a design link that was cut off or changed says it is damaged', async () => {
  const design = STARTERS.find((s) => s.id === 'form').make();
  const link = await designToLink(design);
  const hash = link.slice(link.indexOf('#'));
  assert.equal((await designFromLink(hash)).className, design.className);
  // no design link at all: not this function's
  for (const h of ['', '#', '#playground=abc', '#x=1']) assert.equal(await designFromLink(h), null, h);
  for (const h of [hash.slice(0, -40), hash.slice(0, 40), `${hash}%`, '#d=', '#d=%%%', '#d=not base64', '#d=AAAA', `#d=${hash.slice(8)}`]) {
    await assert.rejects(designFromLink(h), (err) => err.message === DAMAGED_LINK && !/fetch/i.test(err.message), h.slice(0, 30));
  }
});

test('a design link that unpacks to gigabytes, or to more controls than a browser shows, is refused', async () => {
  const hash = async (json) => `#d=${toBase64Url(await deflate(json))}`;
  const head = '{"version":1,"root":{"type":"mvc:View"';
  await assert.rejects(designFromLink(await hash(`${head}},"description":"${'x'.repeat(21e6)}"}`)), { message: DAMAGED_LINK });
  const many = (n) => `${head},"aggs":{"content":[${Array(n).fill('{"type":"Button"}').join(',')}]}}}`;
  await assert.rejects(designFromLink(await hash(many(60000))), /60001 controls/);
  assert.equal((await designFromLink(await hash(many(2000)))).root.aggs.content.length, 2000);
});

// The browser store with a quota, in characters, for what follows; the
// design that is open is the form, as at a first start
function withStore(fn) {
  const store = new Map();
  const quota = { max: Infinity };
  const was = { localStorage: globalThis.localStorage, document: globalThis.document, setTimeout: globalThis.setTimeout };
  // a toast's 20 seconds must not keep the test run waiting
  globalThis.setTimeout = (...args) => was.setTimeout(...args).unref();
  globalThis.document = { getElementById: () => null, querySelector: (q) => (/^dialog/.test(q) ? null : { replaceChildren() {}, classList: { add() {}, remove() {} }, setAttribute() {} }), createElement: () => ({ append() {}, setAttribute() {}, addEventListener() {} }), createTextNode: (t) => t };
  globalThis.Node ??= class {};
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      let size = k.length + v.length;
      for (const [key, value] of store) if (key !== k) size += key.length + value.length;
      if (size > quota.max) throw new Error('quota');
      store.set(k, v);
    },
    removeItem: (k) => store.delete(k),
  };
  try {
    state.design = loadDesign();
    state.undo = []; state.redo = []; state.lastMergeKey = null; state.rev += 1;
    const describe = (description) => { commit((d) => { d.description = description; }); flushPersist(); };
    const open = () => JSON.parse(store.get(DESIGN_KEY)).description;
    const used = () => [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
    fn({ store, quota, used, describe, open, recent: () => recentDesigns().map((r) => r.description) });
  } finally { Object.assign(globalThis, was); }
}
const DESIGN_KEY = 'abap2ui5-designer:design';
const template = (id) => STARTERS.find((s) => s.id === id).make();

test('looking through the templates does not push the user\'s designs out of Recent', () => withStore(({ describe, recent }) => {
  describe('my work');
  for (let i = 0; i < 9; i++) replaceDesign(template(i % 2 ? 'form' : 'table'), { template: true });
  assert.deepEqual(recent(), ['my work']);
  // one that was edited is the user's design
  describe('from a template');
  replaceDesign(template('form'), { template: true });
  assert.deepEqual(recent(), ['from a template', 'my work']);
}));

test('work on a design that Undo went back past is under Recent once an edit ends the redo', () => withStore(({ describe, recent }) => {
  describe('mine');
  replaceDesign(template('table'), { template: true });
  describe('half an hour');
  describe('an hour of work');
  for (let i = 0; i < 3; i++) undo();
  assert.equal(state.design.description, 'mine');
  // Redo still has it
  assert.deepEqual(recent(), ['mine']);
  describe('mine, edited on');
  assert.deepEqual(recent(), ['an hour of work', 'mine']);
  // within one design an edit after Undo is as ever
  describe('a step');
  undo();
  describe('another step');
  assert.deepEqual(recent(), ['an hour of work', 'mine']);
}));

test('the design of another tab this one overwrites is under Recent', () => withStore(({ store, describe, open, recent }) => {
  describe('mine');
  const other = template('table');
  const theirs = (description, d = other) => store.set(DESIGN_KEY, JSON.stringify({ ...d, description }));
  theirs('theirs');
  describe('mine, edited on');
  assert.equal(open(), 'mine, edited on');
  assert.deepEqual(recent(), ['theirs']);
  // edited in turn: one entry, the last state of theirs
  for (let i = 0; i < 4; i++) { theirs(`theirs ${i}`); describe(`mine ${i}`); }
  assert.deepEqual(recent(), ['theirs 3']);
  // what this tab wrote itself is nobody else's
  describe('mine at last');
  assert.deepEqual(recent(), ['theirs 3']);
  // a third tab's design is one of its own
  theirs('the third', template('table'));
  describe('mine after all');
  assert.deepEqual(recent(), ['the third', 'theirs 3']);
}));

test('a full store keeps the newest: the design that is open, then the one just replaced', () => withStore(({ quota, used, describe, open, recent }) => {
  for (let i = 0; i < 6; i++) { describe(`${i}${'x'.repeat(20000)}`); replaceDesign(template('form')); }
  assert.equal(recent().length, 6);
  // full, all but a little
  quota.max = used() + 1000;
  describe('y'.repeat(40000));
  assert.equal(open().length, 40000);
  const left = recent();
  assert.equal(left[0][0], '5');
  assert.ok(left.length && left.length < 6);
  replaceDesign(template('form'));
  assert.equal(recent()[0].length, 40000);
  // no room at all: nothing is given up for it
  const before = recent();
  describe('z'.repeat(900000));
  assert.deepEqual(recent(), before);
}));

test('a draft another design of that class name replaces is under Recent, an earlier state of its own is not', () => withStore(({ describe, recent }) => {
  describe('precious');
  assert.equal(saveToLibrary(state.design), '');
  const type = (description) => commit((d) => { d.description = description; }, { mergeKey: 'description' });
  type('precious, typed on');
  assert.equal(saveToLibrary(state.design), 'updated');
  type('precious, and on');
  assert.equal(saveToLibrary(state.design), 'updated');
  assert.deepEqual(recent(), []);
  // the template comes with the class name the draft has
  replaceDesign(template('form'), { template: true });
  localStorage.removeItem('abap2ui5-designer:recent');
  describe('another one');
  assert.equal(saveToLibrary(state.design), 'replaced');
  assert.deepEqual(libraryDesigns().map((r) => r.description), ['another one']);
  assert.deepEqual(recent(), ['precious, and on']);
}));

test('preferences nobody can read give way to the defaults', () => {
  assert.deepEqual(readPrefs('{"recentTypes":{"a":1},"view":"nope","theme":7,"zoom":"x","device":null,"ui5":[],"drawerW":"9","themeAuto":1}'), { themeAuto: 1 });
  const good = { recentTypes: ['Button'], view: 'code', theme: 'sap_horizon', zoom: 0.5, device: '390px', ui5: '1.120', drawerW: 300 };
  assert.deepEqual(readPrefs(JSON.stringify(good)), good);
  for (const broken of [null, '', '{', '[]', '7', 'null']) assert.deepEqual(readPrefs(broken), {}, String(broken));
});
