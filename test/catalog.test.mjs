// The catalogue against the metadata of UI5 1.71 - the oldest release
// abap2UI5 supports. test/ui5-1.71.json is read from a real 1.71.80
// runtime by tools/ui5-metadata.mjs; every property, enum value,
// aggregation, default aggregation and event the palette offers has to be
// there, or a generated view breaks on an old system.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONTROLS, CATEGORIES, accepts } from '../src/catalog.js';
import { STARTERS } from '../src/starters.js';
import { walk } from '../src/model.js';

const ui5 = JSON.parse(readFileSync(new URL('./ui5-1.71.json', import.meta.url), 'utf8'));
const TYPE_OF = { string: ['string'], boolean: ['boolean'], int: ['int'], float: ['float', 'int'], cssSize: ['sap.ui.core.CSSSize'], icon: ['sap.ui.core.URI', 'string'], uri: ['sap.ui.core.URI'] };

test('the metadata is that of UI5 1.71', () => assert.match(ui5.version, /^1\.71\./));

for (const [key, c] of Object.entries(CONTROLS)) {
  test(`${key} exists in UI5 1.71 as the catalogue describes it`, () => {
    const md = ui5.controls[key];
    assert.ok(md, `${key} is not a control in ${ui5.version}`);
    assert.ok(CATEGORIES.includes(c.category), `${key}: unknown category ${c.category}`);
    for (const [p, def] of Object.entries(c.props || {})) {
      if (def.altAgg) {
        const agg = md.aggs[p];
        assert.ok(agg && !agg.multiple, `${key}.${p} is not a single aggregation in ${ui5.version}`);
        continue;
      }
      const real = md.props[p];
      assert.ok(real, `${key}.${p} is not a property in ${ui5.version}`);
      if (def.type === 'enum' && def.loose && real.type === 'string') continue; // typed as string, the values are UI5's
      if (def.loose) continue; // a UI5 type of its own, written as text
      if (def.type === 'enum') {
        assert.ok(real.values, `${key}.${p} is ${real.type}, not an enum`);
        for (const v of def.values) assert.ok(real.values.includes(v), `${key}.${p}: ${v} is not a value of ${real.type} in ${ui5.version}`);
      } else {
        assert.ok(TYPE_OF[def.type].includes(real.type), `${key}.${p} is ${real.type}, the catalogue says ${def.type}`);
      }
    }
    for (const e of c.events || []) assert.ok(md.events.includes(e), `${key}: no event ${e} in ${ui5.version}`);
    for (const [a, def] of Object.entries(c.aggs || {})) {
      const real = md.aggs[a];
      assert.ok(real, `${key}: no aggregation ${a} in ${ui5.version}`);
      assert.equal(!!def.single, !real.multiple, `${key}.${a}: single is ${!!def.single}, UI5 says multiple=${real.multiple}`);
    }
    // the view writes a control's default aggregation without its wrapper
    // tag, so the catalogue's default has to be UI5's
    if (c.defaultAgg) assert.equal(c.defaultAgg, md.defaultAgg, `${key}: default aggregation is ${md.defaultAgg} in ${ui5.version}, not ${c.defaultAgg}`);
    else if (md.defaultAgg && c.aggs) assert.ok(!c.aggs[md.defaultAgg], `${key}: ${md.defaultAgg} is UI5's default aggregation - declare it as defaultAgg`);
    if (c.dropAgg) assert.ok(c.aggs[c.dropAgg], `${key}: dropAgg ${c.dropAgg} is not one of its aggregations`);
    for (const p of Object.keys((c.init && c.init.props) || {})) assert.ok(c.props[p], `${key}: init sets ${p}, which the catalogue does not list`);
  });
}

// An aggregation UI5 types - a Button, a Column - refuses anything else
// when the view loads, so the catalogue has to say what it takes
test('an open aggregation is one UI5 takes any control in', () => {
  for (const [key, c] of Object.entries(CONTROLS)) {
    for (const [a, def] of Object.entries(c.aggs || {})) {
      const { type } = ui5.controls[key].aggs[a];
      if (!def.allow) assert.ok(['sap.ui.core.Control', 'sap.ui.core.Element'].includes(type), `${key}.${a} takes only ${type}: list what fits under allow`);
      for (const p of def.parts || []) assert.equal(CONTROLS[p]?.category, 'Parts', `${key}.${a}: ${p} is no part`);
    }
  }
});

test('every entry field of the palette can show what a check says about it', () => {
  for (const [key, c] of Object.entries(CONTROLS)) {
    if (c.category !== 'Input') continue;
    for (const p of ['required', 'valueState', 'valueStateText']) assert.ok(!ui5.controls[key].props[p] || c.props[p], `${key}.${p}`);
  }
});

// decorative is UI5's default, and leaves the alt text out: a new picture,
// without a source yet, took no room and had nothing to click
test('a new picture shows its alt text', () => {
  assert.deepEqual(CONTROLS.Image.init.props, { alt: 'Picture', decorative: 'false' });
});

// BlockLayoutCellRenderer applies the set only with a shade, and warns
test('the color set of a block layout cell comes with its shade', () => {
  const { props } = CONTROLS['l:BlockLayoutCell'];
  for (const p of ['backgroundColorSet', 'backgroundColorShade']) assert.deepEqual(props[p].values, ui5.controls['l:BlockLayoutCell'].props[p].values);
});

// UI5 documents it as not supported there: it is ignored, with a warning
test('a date range gets its format from displayFormat, the one UI5 reads', () => {
  const c = CONTROLS.DateRangeSelection;
  assert.ok(!c.props.valueFormat);
  assert.deepEqual(c.init.props, { displayFormat: 'yyyy-MM-dd' });
});

test('a form title goes into a form, and nowhere a control is asked for', () => {
  // sap.ui.core.Title is an element, not a control: a VBox with one fails
  const homes = Object.entries(CONTROLS).flatMap(([key, c]) => Object.keys(c.aggs || {}).filter((a) => accepts(key, a, 'core:Title')).map((a) => `${key}.${a}`));
  assert.deepEqual(homes, ['form:SimpleForm.content']);
  assert.ok(accepts('uxap:ObjectPageLayout', 'headerContent', 'ObjectAttribute'));
  assert.ok(!accepts('f:DynamicPageTitle', 'navigationActions', 'VBox'));
});

// each seen to throw in the renderer of 1.71.80 or 1.144.0: the whole view
// stays blank, without an error the canvas could show
test('a control UI5 cannot render in an open aggregation is not taken there', () => {
  for (const [parent, agg, child] of [
    ['f:DynamicPageTitle', 'heading', 'FormattedText'], ['uxap:ObjectPageDynamicHeaderTitle', 'heading', 'FormattedText'],
    ['Carousel', 'pages', 'ObjectMarker'], ['InputListItem', 'content', 'ObjectMarker'], ['InputListItem', 'content', 'Tokenizer'],
  ]) {
    assert.ok(!accepts(parent, agg, child), `${parent}.${agg} takes a ${child}`);
    assert.ok(accepts(parent, agg, 'Text'));
  }
  assert.ok(accepts('f:DynamicPageTitle', 'content', 'FormattedText'));
});

// UI5 names a field by the label in front of it in a form only; a search
// field names itself, a cell goes by its column
test('every field of a starter has a name, and every list its own title', () => {
  for (const s of STARTERS) {
    walk(s.make().root, (n, parent, agg) => {
      if (CONTROLS[n.type]?.input && CONTROLS[n.type].category === 'Input' && n.type !== 'SearchField' && agg !== 'cells') {
        assert.equal(parent.type, 'form:SimpleForm', `${s.id}: a ${n.type} outside a form has no name`);
        assert.equal(parent.aggs.content[parent.aggs.content.indexOf(n) - 1]?.type, 'Label', `${s.id}: a ${n.type} without a label`);
      }
      const sample = CONTROLS[n.type]?.init?.props?.headerText;
      if (sample) assert.notEqual(n.props.headerText?.v, sample, `${s.id}: a ${n.type} with the palette's sample title`);
      return true;
    });
  }
});
