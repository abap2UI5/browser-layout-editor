// index.html against the modules it loads ahead of time:
// - the <link rel="modulepreload"> list is the import graph of src/app.js,
//   no module more and none less - a module added to the editor is fetched
//   late until it is listed, one that left is fetched for nothing;
// - the inline script that starts the canvas before the modules are there
//   computes the address previewUrl( ) of src/ui/preview-url.js computes,
//   and takes from a link's ?ui5= only what needs no allow-list;
// - the font preload names the file the @font-face of styles.css loads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { PHONE } from '../src/ui/phone.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');

// every module src/app.js imports, directly or not
function importGraph(entry) {
  const seen = new Set();
  const todo = [resolve(ROOT, entry)];
  while (todo.length) {
    const file = todo.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const src = readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of src.matchAll(/^\s*(?:import|export)\b[^'";]*?\bfrom\s*['"]([^'"\n]+)['"]|^\s*import\s*['"]([^'"\n]+)['"]|\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/gm)) {
      const spec = m[1] || m[2] || m[3];
      assert.match(spec, /^\.{1,2}\//, `${relative(ROOT, file)} imports ${spec}: the editor has no build step, a module is a relative path`);
      todo.push(resolve(dirname(file), spec));
    }
  }
  return [...seen].map((f) => relative(ROOT, f).split('\\').join('/')).sort();
}

test('the modulepreload list is the import graph of src/app.js', () => {
  const graph = importGraph('src/app.js');
  assert.ok(graph.length > 20 && graph.includes('src/ui/store.js') && graph.includes('src/family.js'), 'the walk found the modules');
  const listed = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]);
  assert.equal(new Set(listed).size, listed.length, 'no module twice');
  assert.deepEqual([...listed].sort(), graph,
    'index.html lists every module of the editor in <link rel="modulepreload">, and only those - add or remove the line');
  assert.match(html, /<script type="module" src="src\/app\.js"><\/script>/);
});

test('the font preload names the Inter the stylesheet loads, fetched the same way', () => {
  const css = readFileSync(join(ROOT, 'styles.css'), 'utf8');
  const face = /@font-face\s*\{[^}]*font-style:\s*normal[^}]*url\("([^"]+)"\)/.exec(css);
  assert.ok(face, 'styles.css has the upright Inter');
  const link = /<link rel="preload" href="([^"]+)" as="font" type="font\/woff2" crossorigin>/.exec(html);
  assert.ok(link, 'index.html preloads a font, with crossorigin - a font is always fetched in CORS mode, without it the preload is a second download');
  assert.equal(link[1], face[1]);
});

// ---- the canvas started early

const inline = /<script id="earlyPreview">([\s\S]*?)<\/script>/.exec(html);

// the inline script, run on a page with that address, storage and system
function early({ search = '', prefs, appearance, systemDark = false, noStorage = false }) {
  const store = new Map();
  if (prefs !== undefined) store.set('abap2ui5-designer:prefs', typeof prefs === 'string' ? prefs : JSON.stringify(prefs));
  if (appearance) store.set('abap2ui5:theme', appearance);
  const frame = { src: null };
  const links = [];
  const window = {};
  const context = {
    window,
    location: new URL(`http://127.0.0.1:8080/index.html${search}`),
    localStorage: { getItem: (k) => { if (noStorage) throw new Error('storage is off'); return store.get(k) ?? null; } },
    matchMedia: () => ({ matches: systemDark }),
    document: {
      getElementById: (id) => (id === 'preview' ? frame : null),
      createElement: () => ({}),
      head: { appendChild: (l) => links.push(l) },
    },
    URLSearchParams,
    JSON,
  };
  vm.runInNewContext(inline[1], context);
  return { url: frame.src, early: window.dsgEarlyPreview ?? null, links, store };
}

// the editor's modules on the same page
const media = { matches: false, addEventListener() {} };
globalThis.matchMedia = () => media;
globalThis.location ??= new URL('http://127.0.0.1:8080/index.html');
const { state, loadPrefs } = await import('../src/ui/store.js');
const { applyAppearance } = await import('../src/ui/appearance.js');
const { previewUrl } = await import('../src/ui/preview-url.js');
const { THEME_KEY } = await import('../src/family.js');

function byModules({ search = '', prefs, appearance, systemDark = false, noStorage = false }) {
  const store = new Map();
  if (prefs !== undefined) store.set('abap2ui5-designer:prefs', typeof prefs === 'string' ? prefs : JSON.stringify(prefs));
  if (appearance) store.set(THEME_KEY, appearance);
  const was = { location: globalThis.location, localStorage: globalThis.localStorage, document: globalThis.document };
  globalThis.location = new URL(`http://127.0.0.1:8080/index.html${search}`);
  globalThis.localStorage = {
    getItem: (k) => { if (noStorage) throw new Error('storage is off'); return store.get(k) ?? null; },
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  globalThis.document = { documentElement: { dataset: {} }, querySelector: () => ({}) };
  media.matches = systemDark;
  try {
    for (const k of Object.keys(state.prefs)) delete state.prefs[k];
    Object.assign(state.prefs, { device: '100%', theme: 'auto', ui5: '', view: 'split' });
    delete state.refusedUi5;
    loadPrefs();
    applyAppearance();
    return { url: previewUrl(), refused: state.refusedUi5 };
  } finally {
    Object.assign(globalThis, was);
  }
}

const VISITS = [
  {},
  { systemDark: true },
  { appearance: 'dark' },
  { appearance: 'light', systemDark: true },
  { appearance: 'nonsense', systemDark: true },
  { prefs: { theme: 'sap_horizon', zoom: 1 } }, // the default before Auto: becomes Auto
  { prefs: { theme: 'sap_horizon', themeAuto: 1 }, systemDark: true }, // picked: stays
  { prefs: { theme: 'sap_fiori_3_dark', themeAuto: 1 } },
  { prefs: { theme: '', ui5: '1.120' }, appearance: 'dark' },
  { prefs: { ui5: '1.71.80', themeAuto: 1 } },
  { prefs: { ui5: 'https://ui5.example.com/own/', themeAuto: 1 } }, // typed into the UI5 field: the user's
  { prefs: { ui5: 'local:171' } },
  { prefs: '{not json' },
  { prefs: 'null' },
  { noStorage: true, systemDark: true },
  { search: '?ui5=1.71.80' },
  { search: '?ui5=1.71.80', prefs: { ui5: '1.120', theme: 'sap_belize', themeAuto: 1 } },
  { search: '?ui5=', prefs: { ui5: '1.120' } },
  { search: '?ui5=local' },
  { search: '?ui5=local:171', appearance: 'dark' },
  { search: '?ui5=1.96&src=https%3A%2F%2Fraw.githubusercontent.com%2Fa%2Fb%2Fc.abap' },
];

test('the stylesheet and the modules mean the same screens by a phone', () => {
  const css = readFileSync(join(ROOT, 'styles.css'), 'utf8');
  const queries = [...css.matchAll(/@media ([^{]*max-width: 820px[^{]*?)\s*\{/g)].map((m) => m[1]);
  assert.ok(queries.length, 'styles.css has a phone layout');
  for (const q of queries) assert.equal(q, PHONE);
});

test('the text on the red and orange signals is readable, light and dark', () => {
  const css = readFileSync(join(ROOT, 'styles.css'), 'utf8');
  const tokens = (selector) => Object.fromEntries([...css.slice(css.indexOf(`${selector} {`)).split('}')[0].matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
  const light = tokens(':root');
  const colour = (value, palette) => { const v = /var\((--[\w-]+)\)/.exec(value); return v ? palette[v[1]] : value.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3'); };
  const luminance = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((l, x, i) => l + x * [0.2126, 0.7152, 0.0722][i], 0);
  for (const selector of ['.toast.error', '.rail .dot']) {
    const rule = css.slice(css.indexOf(`${selector} {`)).split('}')[0];
    const [bg, fg] = ['background', 'color'].map((p) => new RegExp(`[{;]\\s*${p}:\\s*([^;]+);`).exec(rule)?.[1] ?? '#fff');
    for (const [name, palette] of [['light', light], ['dark', { ...light, ...tokens(':root[data-theme="dark"]') }]]) {
      const [a, b] = [colour(bg, palette), colour(fg, palette)].map(luminance).sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      assert.ok(ratio >= 4.5, `${selector} reads ${ratio.toFixed(2)}:1 in ${name}`);
    }
  }
});

test('the canvas started by index.html has the address the modules compute', () => {
  assert.ok(inline, 'index.html has the inline script <script id="earlyPreview">');
  assert.ok(html.indexOf('<iframe id="preview"') < html.indexOf('<script id="earlyPreview">'), 'the frame is there before the script runs');
  assert.ok(html.indexOf('<script id="earlyPreview">') < html.indexOf('<script type="module"'), 'and it runs before the modules');
  for (const visit of VISITS) {
    const e = early(visit);
    const m = byModules(visit);
    assert.equal(e.url, m.url, `visit ${JSON.stringify(visit)}`);
    assert.equal(e.early, m.url, 'and tells the modules what it started');
    assert.equal(m.refused, undefined);
  }
});

test('a ?ui5= that needs the allow-list is left to the modules: the inline script starts nothing', () => {
  // a URL from a link - also a trusted one, also one dressed as a path -
  // is judged by isLinkableUi5( ) alone; the list is not written twice
  for (const v of ['https://evil.example/ui5', '//evil.example/ui5', '/\\evil.example/ui5', 'https://ui5.sap.com/1.71.80/', '/ui5/mine/', './ui5/',
    'javascript:alert(1)', '1.71.80/../../x', 'local:../x', ' 1.71.80', '1.71.80"><script>']) {
    const e = early({ search: `?ui5=${encodeURIComponent(v)}`, prefs: { ui5: '1.120' } });
    assert.equal(e.url, null, JSON.stringify(v));
    assert.equal(e.early, null, JSON.stringify(v));
    assert.equal(e.links.length, 0, JSON.stringify(v));
  }
});

test('the connection to the OpenUI5 CDN is opened early only when the canvas boots from it', () => {
  const cdn = (visit) => early(visit).links.filter((l) => l.rel === 'preconnect').map((l) => [l.href, l.crossOrigin]);
  assert.deepEqual(cdn({}), [['https://sdk.openui5.org', 'anonymous']]);
  assert.deepEqual(cdn({ search: '?ui5=1.71.80' }), [['https://sdk.openui5.org', 'anonymous']]);
  assert.deepEqual(cdn({ prefs: { ui5: 'https://ui5.example.com/own/' } }), []);
  assert.deepEqual(cdn({ search: '?ui5=local' }), []);
  assert.deepEqual(cdn({ prefs: { ui5: '/ui5/mine/' } }), []);
});

test('the inline script never writes: the preferences are the modules to keep', () => {
  assert.doesNotMatch(inline[1], /setItem|removeItem/);
});
