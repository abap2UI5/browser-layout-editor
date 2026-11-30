// The code pane's XML highlighting and the device and zoom of the canvas -
// the parts of the editor's UI that are plain functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.location ??= new URL('http://127.0.0.1:8080/index.html');
const { highlightXmlLine } = await import('../src/ui/code.js');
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
