// UI5 XML view -> design (src/xml.js): what comes in as a binding, what is
// dropped and reported, where a child without a wrapper tag lands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromXml, importReport, parseXml, toXml } from '../src/xml.js';
import { createDesign, validate } from '../src/model.js';

const VIEW = (body) => `<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc" xmlns:core="sap.ui.core">${body}</mvc:View>`;
const base = () => {
  const d = createDesign();
  d.attributes = [
    { name: 'name', type: 'string', value: '' },
    { name: 't_rows', type: 'table', fields: [{ name: 'TITLE', type: 'string' }], rows: [] },
  ];
  return d;
};
const first = (d) => d.root.aggs.content[0];

test('B6: {/NAME} becomes a binding of the attribute, {FIELD} a field of the bound rows', () => {
  const d = fromXml(VIEW(`<Page><Input value="{/NAME}"/><List items="{/T_ROWS}"><items><StandardListItem title="{TITLE}" description="{OTHER}"/></items></List><Text text="{= \${/NAME} }"/></Page>`), base());
  const [input, list, text] = first(d).aggs.content;
  assert.deepEqual(input.props.value, { m: 'b', v: 'name' });
  assert.deepEqual(list.props.items, { m: 'b', v: 't_rows' });
  assert.deepEqual(list.aggs.items[0].props.title, { m: 'f', v: 'TITLE' });
  assert.equal(list.aggs.items[0].props.description.m, 'x', 'a field the table does not have stays an expression');
  assert.equal(text.props.text.m, 'x');
  assert.deepEqual(validate(d).filter((i) => i.level === 'error'), []);
  const r = importReport();
  assert.deepEqual(r.unresolved, []);
  assert.equal(r.expressions, 2);
});

test('the columns of a grid table hold the templates of its rows: {FIELD} there is a field', () => {
  const d = fromXml('<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc" xmlns:table="sap.ui.table"><table:Table rows="{/T_ROWS}"><table:columns><table:Column><table:template><Text text="{TITLE}"/></table:template></table:Column></table:columns></table:Table></mvc:View>', base());
  assert.deepEqual(first(d).aggs.columns[0].aggs.template[0].props.text, { m: 'f', v: 'TITLE' });
  assert.equal(importReport().expressions, 0);
});

test('a brace after an escaped backslash is a binding, an escaped brace is text', () => {
  const d = fromXml(VIEW(String.raw`<Page><Text text="C:\\{/NAME}"/><Text text="C:\\\{x\}"/></Page>`), base());
  const [bound, text] = first(d).aggs.content;
  assert.deepEqual(bound.props.text, { m: 'x', v: String.raw`C:\\{/NAME}` });
  assert.deepEqual(text.props.text, { m: 's', v: String.raw`C:\{x}` });
  assert.ok(toXml(d).includes(String.raw`<Text text="C:\\{/NAME}"/>`) && toXml(d).includes(String.raw`<Text text="C:\\\{x\}"/>`), toXml(d));
});

test('a binding that names no attribute is reported, a table where a scalar is expected too', () => {
  const d = fromXml(VIEW(`<Page><Input value="{/CITY}"/><Input value="{/T_ROWS}"/><List items="{/NAME}"/><List items="{/T_OTHER}"/></Page>`), base());
  const inputs = first(d).aggs.content;
  assert.equal(inputs[0].props.value.m, 'x');
  assert.equal(inputs[1].props.value.m, 'x', 'a table is not a value');
  assert.equal(inputs[2].props.items.m, 'x', 'a string has no rows');
  assert.deepEqual(importReport().unresolved, [{ path: 'CITY', agg: false }, { path: 'T_ROWS', agg: false }, { path: 'NAME', agg: true }, { path: 'T_OTHER', agg: true }]);
});

test('handlers, ids and core:require are dropped and counted, unknown controls listed', () => {
  const d = fromXml(VIEW(`<Page id="p" core:require="{x:'y'}"><Button id="b" press=".onGo" text="Go"/><Input change="onChange" class="sapUiSmallMargin"/><Shell><content><Text text="in"/></content></Shell></Page>`), base());
  const [button, input, shell] = first(d).aggs.content;
  assert.deepEqual(Object.keys(button.props), ['text']);
  assert.deepEqual(input.props.class, { m: 's', v: 'sapUiSmallMargin' }, 'an unknown property is kept');
  assert.equal(shell.aggs.content[0].type, 'Text');
  const r = importReport();
  assert.deepEqual(r.handlers, ['Button.press', 'Input.change']);
  assert.equal(r.ids, 2);
  assert.deepEqual(r.unknown, ['Shell']);
  assert.ok(toXml(d).includes('class="sapUiSmallMargin"'));
});

test('a handler without a dot is one too where the catalogue does not know the event, custom data never is', () => {
  const d = fromXml('<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc" xmlns:app="http://schemas.sap.com/sapui5/extension/sap.ui.core.CustomData/1"><Table updateFinished="onUpdateFinished" app:action="onSave" app:ext=".pdf"/><Shell press="Util.handlePress($event)" title="once"/></mvc:View>', base());
  const [table, shell] = d.root.aggs.content;
  assert.deepEqual(Object.keys(table.props), ['app:action', 'app:ext']);
  assert.deepEqual(Object.keys(shell.props), ['title']);
  assert.deepEqual(importReport().handlers, ['Table.updateFinished', 'Shell.press']);
});

test('the XML the editor exports brings its events back', () => {
  const d = fromXml(VIEW(`<Page><Button text="Go" press=".onEvent('GO')"/></Page>`), base());
  assert.deepEqual(first(d).aggs.content[0].events, { press: 'GO' });
  assert.deepEqual(importReport().handlers, []);
  assert.equal(toXml(fromXml(toXml(d), base())), toXml(d));
});

test('CDATA is text, a prefixed attribute is kept with its namespace, what has no place is reported', async () => {
  const { generateClass, viewChain } = await import('../src/abap.js');
  const { builderXml } = await import('./builder.mjs');
  const CD = 'http://schemas.sap.com/sapui5/extension/sap.ui.core.CustomData/1';
  const d = fromXml(`<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc" xmlns:core="sap.ui.core" xmlns:app="${CD}"><Page><Text app:foo="bar"><![CDATA[Hello <b> & ]]></Text><Button core:require="{x:'y'}" text="Go"/><Label text="set">ignored</Label></Page></mvc:View>`, base());
  const [text, button] = first(d).aggs.content;
  assert.deepEqual(text.props, { 'app:foo': { m: 's', v: 'bar' }, text: { m: 's', v: 'Hello <b> &' } });
  assert.deepEqual(Object.keys(button.props), ['text']);
  assert.deepEqual(importReport().attributes, ['Button.core:require', 'Label text content']);
  const xml = toXml(d);
  assert.ok(xml.includes(`xmlns:app="${CD}"`), 'the View declares the namespace of the attribute');
  assert.ok(xml.includes('<Text app:foo="bar" text="Hello &lt;b&gt; &amp;"/>'));
  assert.deepEqual(validate(d).filter((i) => i.level === 'error'), []);
  assert.match(generateClass(d), /n = `app:foo`\s+v = `bar`/);
  assert.equal(builderXml(viewChain(d).join('\n')), xml.replace(/>\s+</g, '><'));
  // under another prefix in the source, the same namespace keeps one prefix
  const again = fromXml(`<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc" xmlns:cd="${CD}"><Text cd:k="v"/></mvc:View>`, base());
  assert.deepEqual(Object.keys(first(again).props), ['cd:k']);
  assert.equal(again.namespaces.cd, CD);
  // a prefix nothing declares is no attribute either
  fromXml(VIEW('<Text x:k="v"/>'), base());
  assert.deepEqual(importReport().attributes, ['Text.x:k']);
});

test('a character reference to no character fails as an XML error', () => {
  assert.throws(() => fromXml(VIEW('<Text text="&#99999999;"/>'), base()), /^Error: XML: &#99999999; is no character/);
  assert.throws(() => parseXml('<a b="&#x110000;"/>'), /XML: /);
  assert.equal(parseXml('<a b="&#x10FFFF;"/>').attrs.b, '\u{10FFFF}');
});

test('an attribute over several lines reads as XML reads it: a line break is a space, its character reference a line break', () => {
  const d = fromXml(VIEW(`<Page><Text text="Lorem ipsum\n\tdolor\r\nsit"/><Text text="a&#10;b&#9;c"/><List items="{\n  path: '/T_ROWS',\n  sorter: { path: 'TITLE' }\n}"/></Page>`), base());
  const [text, lines, list] = first(d).aggs.content;
  assert.equal(text.props.text.v, 'Lorem ipsum  dolor sit');
  assert.equal(lines.props.text.v, 'a\nb\tc');
  assert.equal(list.props.items.v, "{   path: '/T_ROWS',   sorter: { path: 'TITLE' } }");
});

test('B12: a child without a wrapper lands where a drop would', () => {
  const d = fromXml(VIEW(`<Page><IconTabBar><IconTabFilter text="A"/></IconTabBar><Bar><Title text="t"/></Bar></Page>`), base());
  const [tabs, bar] = first(d).aggs.content;
  assert.deepEqual(Object.keys(tabs.aggs), ['items']);
  assert.deepEqual(Object.keys(bar.aggs), ['contentMiddle']);
  assert.ok(toXml(d).includes('<items>'), 'written with its wrapper, as 1.71 needs it');
});

test('text content becomes the text property', () => {
  const d = fromXml(VIEW(`<Page><Text>Hello &amp; welcome</Text><Label text="set">ignored</Label></Page>`), base());
  const [text, label] = first(d).aggs.content;
  assert.deepEqual(text.props.text, { m: 's', v: 'Hello & welcome' });
  assert.equal(label.props.text.v, 'set');
  assert.equal(parseXml('<a> x <b/> y </a>').text, 'x y');
});

test('malformed views fail with a reason', () => {
  assert.throws(() => fromXml('<Page xmlns="sap.m"/>', base()), /not an mvc:View/);
  assert.throws(() => fromXml(VIEW('<Page><Text></Page>'), base()), /does not close/);
  assert.throws(() => fromXml(VIEW('<x:Thing/>'), base()), /not declared/);
});

test('an XML error names the line, as an editor counts it', () => {
  assert.throws(() => parseXml('<a>\n  <b>\n  </c>\n</a>'), /<\/c> in line 3 does not close <b> of line 2$/);
  assert.throws(() => parseXml('<a>\n  <b text=x/>\n</a>'), /malformed tag <b> in line 2$/);
  assert.throws(() => parseXml('<a>\n  <b>'), /<b> of line 2 is not closed$/);
  assert.throws(() => parseXml('<a/>\n</a>'), /<\/a> in line 2 closes nothing$/);
});

test('an element inside an element of its namespace is a child, not an aggregation: nested HTML stays', () => {
  const d = fromXml('<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc" xmlns:html="http://www.w3.org/1999/xhtml"><Page><html:div class="box"><html:span class="x"/><html:br/></html:div><content><Text text="in"/></content></Page></mvc:View>', base());
  const [div, text] = first(d).aggs.content;
  assert.equal(div.type, 'html:div');
  assert.deepEqual(Object.values(div.aggs).flat().map((n) => n.type), ['html:span', 'html:br']);
  // a control's aggregation still is one
  assert.equal(text.type, 'Text');
  const xml = toXml(d);
  assert.ok(xml.includes('<html:span class="x"/>') && xml.includes('<html:br/>'), xml);
});

test('a namespace declared as the default gets a prefix the view can declare', () => {
  const d = fromXml(VIEW('<Page><div xmlns="http://www.w3.org/1999/xhtml" class="box"><p/></div><RadialMicroChart xmlns="sap.suite.ui.microchart"/></Page>'), base());
  assert.deepEqual(d.namespaces, { xhtml: 'http://www.w3.org/1999/xhtml', microchart: 'sap.suite.ui.microchart' });
  const xml = toXml(d);
  assert.ok(xml.includes('<xhtml:div class="box">') && xml.includes('<microchart:RadialMicroChart/>'), xml);
  assert.equal(toXml(fromXml(xml, base())), xml, 'and the export reads back');
});

test('the content tag of the View is no control', () => {
  const d = fromXml('<View xmlns="sap.ui.core.mvc" xmlns:m="sap.m"><content><m:Page title="a"/></content></View>', base());
  assert.equal(first(d).type, 'Page');
  assert.deepEqual(importReport().unknown, []);
});

test('what the View itself carries and the editor has no place for is said, and a text that starts with a dot is text', () => {
  const d = fromXml('<mvc:View controllerName="my.app.Main" class="sapUiSizeCompact" displayBlock="true" height="100%" xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc"><Page><Text text=".NET developer"/><Button text="Go" press=".onGo"/><Shell title=".onTitle"/></Page></mvc:View>', base());
  const [text] = first(d).aggs.content;
  assert.deepEqual(text.props.text, { m: 's', v: '.NET developer' });
  const r = importReport();
  assert.deepEqual(r.attributes, ['View.controllerName', 'View.class']);
  // an event's handler, and a handler-shaped value on a control the catalogue does not know
  assert.deepEqual(r.handlers, ['Button.press', 'Shell.title']);
  assert.ok(toXml(d).includes('<Text text=".NET developer"/>'));
});
