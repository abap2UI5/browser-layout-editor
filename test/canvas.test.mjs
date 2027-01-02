// The code pane's XML highlighting and the device and zoom of the canvas -
// the parts of the editor's UI that are plain functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.location ??= new URL('http://127.0.0.1:8080/index.html');
const { highlightXmlLine, highlightAbapLine } = await import('../src/ui/code.js');
const { canvasLayout } = await import('../src/ui/device.js');
const { toXml } = await import('../src/xml.js');
const { STARTERS } = await import('../src/starters.js');

const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

test('an XML line is highlighted without a change to its text', () => {
  assert.equal(highlightXmlLine('  <Page title="Customer">'),
    '  &lt;<span class="tag">Page</span> title<span class="str">="Customer"</span>&gt;');
  assert.equal(highlightXmlLine('</form:SimpleForm>'), '&lt;/<span class="tag">form:SimpleForm</span>&gt;');
  // the markup the first colouring writes is not coloured again
  const line = '<Input value="{/NAME}" class="tag" placeholder="a &amp; b"/>';
  const html = highlightXmlLine(line);
  assert.equal(text(html), line);
  assert.equal(html.match(/<span class="tag">/g).length, 1);
  assert.equal(html.match(/<span class="str">/g).length, 3);
  assert.doesNotMatch(html, /<="tag"|<<span|span class=<span/);
});

test('every starter\'s view reads in the XML tab as toXml( ) wrote it', () => {
  for (const s of STARTERS) {
    for (const line of toXml(s.make()).split('\n')) assert.equal(text(highlightXmlLine(line)), line, `${s.id}: ${line}`);
  }
});

test('a comment at the end of a line of the class is a comment, its words and quotes too', () => {
  assert.equal(highlightAbapLine(`    x = 'a "b"'. " don't CASE <this>`),
    `    x = <span class="str">'a "b"'</span>. <span class="cmt">" don't CASE &lt;this&gt;</span>`);
  assert.equal(highlightAbapLine('    v = `"` DATA y.'), '    v = <span class="str">`"`</span> <span class="kw">DATA</span> y.');
  assert.equal(highlightAbapLine('" METHOD'), '<span class="cmt">" METHOD</span>');
});

test('the canvas has the device\'s width and is scaled into the pane', () => {
  // Desktop: the pane's width, the zoom alone
  assert.deepEqual(canvasLayout('100%', 1, 400), { px: 0, zoom: 1, scale: 1, fitted: false });
  assert.deepEqual(canvasLayout('100%', 0.5, 400), { px: 0, zoom: 0.5, scale: 0.5, fitted: false });
  // Phone fits: as chosen
  assert.deepEqual(canvasLayout('390px', 1, 400), { px: 390, zoom: 1, scale: 1, fitted: false });
  assert.deepEqual(canvasLayout('390px', 0.75, 400), { px: 390, zoom: 0.75, scale: 0.75, fitted: false });
  // Tablet in a pane of 410px: 820px to the view, shown at half - and
  // that is said; with the zoom at 50% it fits as chosen
  assert.deepEqual(canvasLayout('820px', 1, 410), { px: 820, zoom: 1, scale: 0.5, fitted: true });
  assert.deepEqual(canvasLayout('820px', 0.75, 410), { px: 820, zoom: 0.75, scale: 0.5, fitted: true });
  assert.deepEqual(canvasLayout('820px', 0.5, 410), { px: 820, zoom: 0.5, scale: 0.5, fitted: false });
  assert.deepEqual(canvasLayout('820px', 1, 1000), { px: 820, zoom: 1, scale: 1, fitted: false });
  // a zoom that is none is 100%
  for (const z of [undefined, null, 0, 'x', -1]) assert.equal(canvasLayout('100%', z, 400).scale, 1);
});

test('a theme is offered on the UI5 releases that have it', async () => {
  const { themeInUi5, quartzFor } = await import('../src/ui/canvas-theme.js');
  // Belize left with 1.136 (sap/ui/core/theming/ThemeHelper knows it in
  // 1.135.0 and no more in 1.136.0)
  for (const v of ['1.71', '1.71.80', '1.120.51', '1.135.0']) assert.equal(themeInUi5('sap_belize', v), true, v);
  for (const v of ['1.136', '1.136.0', '1.144.0', '1.154.0']) {
    for (const t of ['sap_belize', 'sap_belize_plus', 'sap_belize_hcb']) assert.equal(themeInUi5(t, v), false, `${t} ${v}`);
  }
  // Horizon came with 1.102, Quartz with 1.65
  for (const t of ['sap_horizon', 'sap_horizon_dark']) {
    assert.equal(themeInUi5(t, '1.101.0'), false, t);
    assert.equal(themeInUi5(t, '1.71.80'), false, t);
    assert.equal(themeInUi5(t, '1.102.0'), true, t);
    assert.equal(themeInUi5(t, '1.154.0'), true, t);
  }
  for (const t of ['sap_fiori_3', 'sap_fiori_3_dark']) {
    assert.equal(themeInUi5(t, '1.64.0'), false, t);
    for (const v of ['1.65.0', '1.71.80', '1.136.7', '1.154.0']) assert.equal(themeInUi5(t, v), true, `${t} ${v}`);
  }
  // Auto is no theme, and always there; so is a theme nobody listed
  for (const v of ['1.71.80', '1.154.0']) {
    assert.equal(themeInUi5('auto', v), true);
    assert.equal(themeInUi5('my_company_theme', v), true);
  }
  // a version not known yet - the latest, a UI5 by URL, a local tree -
  // has every theme until the canvas says what it runs
  for (const v of ['', undefined, null, 'latest', 'local', 'local:171', 'https://ui5.example/1.71.80/', '/ui5/mine']) {
    for (const t of ['sap_belize', 'sap_horizon', 'sap_fiori_3']) assert.equal(themeInUi5(t, v), true, `${t} ${v}`);
  }
  assert.equal(quartzFor('sap_horizon'), 'sap_fiori_3');
  assert.equal(quartzFor('sap_horizon_dark'), 'sap_fiori_3_dark');
  assert.equal(quartzFor('sap_belize'), 'sap_belize');
});
