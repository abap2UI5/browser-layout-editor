// Browser tests of the editor's working aids: undo that keeps the
// selection, quick fixes from the Problems, several controls at once, the
// outline filter, the data tab's order and pasted rows, the defaults of
// the canvas's UI5, the events of Try mode, the designs of this browser.
import { test, expect, waitRendered, abapOf } from './fixtures.mjs';

const preview = (page) => page.frameLocator('#preview');
const nodeIds = (page, type) => page.evaluate((t) => {
  const out = [];
  const walk = (n) => { if (n.type === t) out.push(n.id); for (const l of Object.values(n.aggs || {})) l.forEach(walk); };
  walk(window.designer.state.design.root);
  return out;
}, type);
const selectedType = (page) => page.locator('#inspector .insp-title b');
const prop = (page, name) => page.locator(`#inspector .prop[data-prop="${name}"]`);
const selected = (page) => page.evaluate(() => window.designer.state.selected);

test('undo brings back the control that was selected, redo the one after', async ({ designer: page }) => {
  const sw = (await nodeIds(page, 'Switch'))[0];
  await page.evaluate((id) => window.designer.select(id), sw);
  await page.keyboard.press('Delete');
  await expect.poll(() => nodeIds(page, 'Switch')).toEqual([]);
  expect(await selected(page)).not.toBe(sw);
  await page.keyboard.press('Control+Z');
  await expect.poll(() => selected(page)).toBe(sw);
  await expect(selectedType(page)).toHaveText('Switch');
});

test('Ctrl+arrow moves the selection among its siblings, also from the outline', async ({ designer: page }) => {
  const order = () => page.evaluate(() => {
    const form = window.designer.state.design.root.aggs.content[0].aggs.content.find((n) => n.type === 'form:SimpleForm');
    return form.aggs.content.map((n) => n.id);
  });
  const before = await order();
  await page.evaluate((id) => window.designer.select(id), before[0]);
  await page.getByRole('tab', { name: 'Outline' }).click();
  await page.locator('#layers .lrow.sel').focus();
  await page.keyboard.press('Control+ArrowDown');
  const after = await order();
  expect(after[1]).toBe(before[0]);
  expect(await selected(page)).toBe(before[0]);
});

test('the tabs of the drawer go by arrow key', async ({ designer: page }) => {
  await page.getByRole('tab', { name: 'Controls' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Outline' })).toBeFocused();
  await expect(page.locator('#panel-layers')).toBeVisible();
  await page.keyboard.press('End');
  await expect(page.locator('#panel-issues')).toBeVisible();
});

test('a check with a fix: one click creates the attribute a binding names', async ({ designer: page }) => {
  await page.evaluate(() => window.designer.commit((d) => {
    const input = d.root.aggs.content[0].aggs.content.find((n) => n.type === 'form:SimpleForm').aggs.content.find((n) => n.type === 'Input');
    input.props.value = { m: 'b', v: 'customer_city' };
  }));
  await page.getByRole('tab', { name: 'Problems' }).click();
  const line = page.locator('#issuesPanel .issue', { hasText: 'customer_city, which is not an attribute' });
  await expect(line).toBeVisible();
  // a click on the line shows the property it is about
  await line.locator('.itext').click();
  await expect(selectedType(page)).toHaveText('Input');
  await expect(prop(page, 'value').locator('select').first()).toBeFocused();
  await line.getByRole('button', { name: 'Create customer_city' }).click();
  await expect(line).toBeHidden();
  expect(await abapOf(page)).toMatch(/DATA customer_city +TYPE string\./);
});

test('the Problems go by the keys: Enter on a line goes to its control, a fix keeps the focus in the list', async ({ designer: page }) => {
  const input = await page.evaluate(() => {
    const { commit, state } = window.designer;
    commit((d) => {
      const content = d.root.aggs.content[0].aggs.content;
      for (const id of ['nin1', 'nin2']) content.push({ id, type: 'Input', props: { value: { m: 'b', v: `missing_${id}` } }, events: {}, aggs: {} });
    });
    return state.design.root.aggs.content[0].aggs.content.at(-1).id;
  });
  await page.getByRole('tab', { name: 'Problems' }).click();
  const line = page.locator('#issuesPanel .issue', { hasText: 'missing_nin2' });
  await line.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => selected(page)).toBe(input);
  const fixes = page.locator('#issuesPanel .fix', { hasText: 'Create missing_' });
  await fixes.first().focus();
  await page.keyboard.press('Enter');
  await expect(fixes).toHaveCount(1);
  await expect(fixes.first()).toBeFocused();
});

test('an export with errors asks in the editor, and can show the problems instead', async ({ designer: page }) => {
  await page.evaluate(() => window.designer.commit((d) => { d.className = '1BAD'; }));
  await page.locator('#btnExport').click();
  await page.locator('#btnZip').click();
  const dlg = page.locator('#dlg');
  await expect(dlg).toContainText('the class may not activate');
  await dlg.getByRole('button', { name: 'Show the problems' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.locator('#panel-issues')).toBeVisible();
});

test('an edit that fails says so until it is closed', async ({ designer: page }) => {
  await page.evaluate(() => window.designer.commit(() => { throw new Error('Nothing works today'); }));
  const t = page.locator('#toast.error');
  await expect(t).toContainText('Nothing works today');
  await page.waitForTimeout(3000);
  await expect(t).toBeVisible();
  await t.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('#toast')).not.toHaveClass(/show/);
});

test('an event name the design has already is offered again', async ({ designer: page }) => {
  await page.locator('.ins-item[data-type="Button"]').click();
  await page.locator('#inspector .event input').first().fill('SAVE_ALL');
  await page.locator('.ins-item[data-type="Button"]').click();
  await expect(page.locator('#inspector datalist#eventNames option[value="SAVE_ALL"]')).toBeAttached();
  await expect(page.locator('#inspector .event input').first()).toHaveAttribute('list', 'eventNames');
});

test('an event is named after the text as it is now, by a name the class can have', async ({ designer: page }) => {
  await page.evaluate((id) => window.designer.select(id), (await nodeIds(page, 'Button'))[1]);
  const press = page.getByLabel('Event press');
  const suggested = async (text) => {
    await press.fill('');
    await prop(page, 'text').locator('.val input').fill(text);
    await press.focus();
    await page.keyboard.press('Enter');
    return press.inputValue();
  };
  expect(await suggested('Send order')).toBe('SEND_ORDER');
  expect(await suggested('1. Check, 2. send')).toBe('CHECK_2_SEND');
  const long = await suggested('I have read and understood the terms and conditions of this shop');
  expect(long).toMatch(/^I_HAVE_READ[A-Z_]*[A-Z]$/);
  expect(long.length).toBeLessThanOrEqual(30);
  // a name that cannot be one is marked when the panel is drawn anew, too
  await press.fill('1X');
  await expect(press).toHaveClass(/invalid/);
  await prop(page, 'enabled').locator('.val select').selectOption('false');
  await expect(prop(page, 'enabled')).toHaveClass(/set/);
  await expect(press).toHaveClass(/invalid/);
  await expect(press).toHaveAttribute('title', /starting with a letter/);
});

test('what is pressed in the properties never leaves the keys to the canvas', async ({ designer: page }) => {
  const input = (await nodeIds(page, 'Input'))[0];
  // a control the catalogue does not know takes any property
  await page.evaluate((i) => window.designer.commit((d) => {
    const walk = (n) => (n.id === i ? n : Object.values(n.aggs || {}).flat().map(walk).find(Boolean));
    walk(d.root).type = 'Unheard';
    return i;
  }), input);
  const name = page.getByLabel('Property name');
  await name.fill('myText');
  await name.press('Enter');
  const value = prop(page, 'myText').locator('.val input');
  await expect(value).toBeFocused();
  await page.keyboard.press('Backspace');
  await prop(page, 'myText').locator('.kind').selectOption('b');
  await prop(page, 'myText').getByRole('button', { name: 'New attribute' }).click();
  await expect(prop(page, 'myText').locator('.val select')).toBeFocused();
  await page.getByRole('button', { name: 'Remove myText' }).click();
  await expect(prop(page, 'myText')).toHaveCount(0);
  await page.keyboard.press('Delete');
  expect(await nodeIds(page, 'Unheard')).toEqual([input]);
});

test('a group of the properties the user closed stays closed after an edit', async ({ designer: page }) => {
  await page.evaluate((id) => window.designer.select(id), (await nodeIds(page, 'Button'))[0]);
  const group = page.locator('#inspector details', { has: page.getByRole('heading', { name: 'Appearance' }) });
  await group.locator('summary').click();
  await prop(page, 'enabled').locator('.val select').selectOption('false');
  await expect(prop(page, 'enabled')).toHaveClass(/set/);
  await expect(group).not.toHaveAttribute('open');
  // what the filter finds is never behind a closed group
  await page.getByLabel('Filter properties').fill('width');
  await expect(prop(page, 'width')).toBeVisible();
  await page.getByLabel('Filter properties').fill('');
  await expect(group).not.toHaveAttribute('open');
  await group.locator('summary').click();
  await expect(prop(page, 'width')).toBeVisible();
});

test('an input method composes into the property filter and into an event name', async ({ designer: page }) => {
  await page.evaluate((id) => window.designer.select(id), (await nodeIds(page, 'Button'))[1]);
  const cdp = await page.context().newCDPSession(page);
  // a word as an input method - every keyboard of Android - writes it
  const compose = async (word) => {
    for (let i = 1; i <= word.length; i++) await cdp.send('Input.imeSetComposition', { text: word.slice(0, i), selectionStart: i, selectionEnd: i });
    await cdp.send('Input.insertText', { text: word });
  };
  const filter = page.getByLabel('Filter properties');
  await filter.focus();
  await compose('wid');
  await expect(filter).toHaveValue('wid');
  await expect(prop(page, 'width')).toBeVisible();
  await expect(prop(page, 'text')).toHaveCount(0);
  await filter.fill('');
  const press = page.getByLabel('Event press');
  await press.fill('');
  await press.focus();
  await compose('save');
  await expect(press).toHaveValue('SAVE');
  // one letter that becomes two: the caret goes behind both
  await press.fill('');
  await page.keyboard.type('straße');
  await expect(press).toHaveValue('STRASSE');
});

test('set only, ticked by key, keeps the focus: Delete does not delete the control', async ({ designer: page }) => {
  const button = (await nodeIds(page, 'Button'))[0];
  await page.evaluate((id) => window.designer.select(id), button);
  const only = page.getByLabel('set only');
  await only.focus();
  await page.keyboard.press('Space');
  await expect(prop(page, 'width')).toHaveCount(0);
  await expect(only).toBeFocused();
  await page.keyboard.press('Delete');
  expect(await nodeIds(page, 'Button')).toContain(button);
});

test('the properties show the default of the canvas\'s UI5', async ({ designer: page }) => {
  await page.locator('.ins-item[data-type="Button"]').click();
  await expect(prop(page, 'type').locator('.val select option').first()).toHaveText('— default (Default) —');
  await expect(prop(page, 'enabled').locator('.val select option').first()).toHaveText('— default (true) —');
});

test('a property switched to another kind of value keeps what it said', async ({ designer: page }) => {
  const button = (await nodeIds(page, 'Button'))[0];
  await page.evaluate((id) => window.designer.select(id), button);
  const text = () => page.evaluate((id) => {
    const walk = (n) => { if (n.id === id) return n; for (const l of Object.values(n.aggs || {})) for (const c of l) { const r = walk(c); if (r) return r; } return null; };
    return walk(window.designer.state.design.root).props.text;
  }, button);
  const kind = prop(page, 'text').locator('.kind');
  const field = prop(page, 'text').locator('.val input');
  // what was typed just now, not what the panel was drawn with
  await field.fill('Send order');
  await kind.selectOption('x');
  expect(await text()).toEqual({ m: 'x', v: 'Send order' });
  await prop(page, 'text').getByLabel('text: expression').fill('{= ${/NAME} ? 1 : 2 }');
  await kind.selectOption('b');
  await expect(prop(page, 'text').locator('.val select')).toHaveValue('name');
  await kind.selectOption('s');
  await expect(field).toHaveValue('Send order');
  await kind.selectOption('x');
  await expect(field).toHaveValue('{= ${/NAME} ? 1 : 2 }');
  // a path becomes the binding it names
  await field.fill('{/CITY}');
  await kind.selectOption('b');
  await expect(prop(page, 'text').locator('.val select')).toHaveValue('city');
  // a new attribute starts with the text
  await prop(page, 'text').getByRole('button', { name: 'New attribute' }).click();
  expect(await text()).toEqual({ m: 'b', v: 'button_text' });
  expect(await page.evaluate(() => window.designer.state.design.attributes.find((a) => a.name === 'button_text').value)).toBe('Send order');
  // a binding that was there from the start: the text it shows
  await page.evaluate((id) => window.designer.select(id), (await nodeIds(page, 'Input'))[0]);
  await prop(page, 'value').locator('.kind').selectOption('s');
  await expect(prop(page, 'value').locator('.val input')).toHaveValue('Jane Doe');
});

test('a select of the properties shows what is set, also what it does not offer', async ({ designer: page }) => {
  const shown = (select) => select.evaluate((s) => s.selectedOptions[0]?.textContent);
  const button = (await nodeIds(page, 'Button'))[0];
  const setProps = (id, props) => page.evaluate(([i, p]) => window.designer.commit((d) => {
    const walk = (n) => (n.id === i ? n : Object.values(n.aggs || {}).flat().map(walk).find(Boolean));
    Object.assign(walk(d.root).props, p);
    return i;
  }), [id, props]);
  // an enum value of a file, a binding to nothing yet, one to a flag
  await setProps(button, { type: { m: 's', v: 'Emphasizd' }, text: { m: 'b', v: '' } });
  const type = prop(page, 'type').locator('.val select');
  await expect.poll(() => shown(type)).toBe('Emphasizd (not valid)');
  await type.selectOption('');
  await expect.poll(() => shown(type)).toBe('— default (Default) —');
  await expect.poll(() => shown(prop(page, 'text').locator('.val select'))).toBe('— choose —');
  await prop(page, 'text').locator('.val select').selectOption('name');
  await page.evaluate(() => window.designer.commit((d) => { d.attributes.push({ name: 'flag', type: 'bool', value: true }); }));
  await setProps(button, { text: { m: 'b', v: 'flag' } });
  await expect.poll(() => shown(prop(page, 'text').locator('.val select'))).toBe('flag : bool');
  // rows from an expression, or from a table that is gone: not static items
  await page.evaluate(() => window.designer.addControl('List'));
  const list = (await nodeIds(page, 'List'))[0];
  const rows = page.getByLabel('Bind items to a table');
  await setProps(list, { items: { m: 'x', v: "{path:'/T_X'}" } });
  await expect.poll(() => shown(rows)).toBe("ƒx {path:'/T_X'}");
  await setProps(list, { items: { m: 'b', v: 't_gone' } });
  await expect.poll(() => shown(rows)).toBe('t_gone (missing)');
  await rows.selectOption('');
  await expect.poll(() => shown(rows)).toBe('— no table attribute yet —');
});

test('the outline filter shows the matches and the way to them', async ({ designer: page }) => {
  await page.getByRole('tab', { name: 'Outline' }).click();
  await page.locator('#layersFilter').fill('switch');
  await expect(page.locator('#layers .lrow[data-id]', { hasText: 'Switch' })).toHaveCount((await nodeIds(page, 'Switch')).length);
  await expect(page.locator('#layers .lrow[data-id]', { hasText: /^.?Label/ })).toHaveCount(0);
  await expect(page.locator('#layers .lrow[data-id]', { hasText: 'Page' }).first()).toBeVisible();
  await page.locator('#layersFilter').fill('nothing-is-called-so');
  await expect(page.locator('#layers')).toContainText('No control matches.');
});

test('several controls: Ctrl+click in the outline, wrap them, delete them', async ({ designer: page }) => {
  const labels = await page.evaluate(() => {
    const form = window.designer.state.design.root.aggs.content[0].aggs.content.find((n) => n.type === 'form:SimpleForm');
    return form.aggs.content.slice(0, 2).map((n) => n.id);
  });
  await page.getByRole('tab', { name: 'Outline' }).click();
  await page.locator(`#layers .lrow[data-id="${labels[0]}"]`).click();
  await page.locator(`#layers .lrow[data-id="${labels[1]}"]`).click({ modifiers: ['Control'] });
  await expect(page.locator('#layers .lrow.sel')).toHaveCount(2);
  await expect(page.locator('#inspector .multi-bar')).toContainText('2 controls selected');
  await expect(preview(page).locator('.dsg-also')).toHaveCount(1);
  await page.locator('#inspector .multi-bar select').selectOption('HBox');
  const box = await page.evaluate(() => {
    const hit = window.designer.state.design;
    const walk = (n) => { if (n.type === 'HBox') return n; for (const l of Object.values(n.aggs || {})) for (const c of l) { const r = walk(c); if (r) return r; } return null; };
    const b = walk(hit.root);
    return b && b.aggs.items.map((n) => n.id);
  });
  expect(box).toEqual(labels);
  await waitRendered(page);
  // and two again, deleted with one key
  await page.locator(`#layers .lrow[data-id="${labels[0]}"]`).click();
  await page.locator(`#layers .lrow[data-id="${labels[1]}"]`).click({ modifiers: ['Shift'] });
  await page.keyboard.press('Delete');
  await expect.poll(() => page.evaluate((ids) => ids.filter((id) => document.querySelector(`#layers .lrow[data-id="${id}"]`)).length, labels)).toBe(0);
});

test('several controls copied go into the clipboard together', async ({ designer: page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const sw = await nodeIds(page, 'Switch');
  const before = (await nodeIds(page, 'Label')).length;
  const ids = await page.evaluate(() => {
    const form = window.designer.state.design.root.aggs.content[0].aggs.content.find((n) => n.type === 'form:SimpleForm');
    return form.aggs.content.filter((n) => n.type === 'Label').slice(0, 2).map((n) => n.id);
  });
  await page.evaluate((x) => { window.designer.select(x[0]); window.designer.select(x[1], { extend: true }); }, ids);
  await page.locator('body').click({ position: { x: 5, y: 300 } }).catch(() => {});
  await page.evaluate(() => window.designer.copySelection(false));
  await page.evaluate(() => window.designer.pasteSelection());
  await expect.poll(async () => (await nodeIds(page, 'Label')).length).toBe(before + 2);
  expect((await nodeIds(page, 'Switch')).length).toBe(sw.length);
});

test('attributes change their order, rows come pasted from a spreadsheet', async ({ designer: page }) => {
  await page.getByRole('tab', { name: 'Data' }).click();
  const cards = page.locator('#dataPanel .attr');
  const before = await cards.count();
  await page.locator('#dataPanel').getByRole('button', { name: '+ Table' }).click();
  // the new card is drawn after the click returns: read its name only then
  await expect(cards).toHaveCount(before + 1);
  const card = cards.last();
  const name = await card.locator('.aname').inputValue();
  await card.getByRole('button', { name: 'Move attribute up' }).click();
  await expect(page.locator('#dataPanel .attr').nth(-2).locator('.aname')).toHaveValue(name);
  await page.locator('#dataPanel .attr').nth(-2).getByRole('button', { name: 'Paste rows…' }).click();
  await page.locator('#dlg textarea').fill('Text\tCity\nAnna\tBerlin\nBen\tParis');
  await page.locator('#dlg').getByRole('button', { name: 'Paste' }).click();
  const at = await page.evaluate((n) => window.designer.state.design.attributes.find((a) => a.name === n), name);
  expect(at.fields.map((f) => f.name)).toEqual(['TEXT', 'CITY']);
  expect(at.rows).toEqual([{ TEXT: 'Anna', CITY: 'Berlin' }, { TEXT: 'Ben', CITY: 'Paris' }]);
});

test('the Data tab keeps the keys: after a rename, a move and a deletion, and a press right after a rename counts', async ({ designer: page }) => {
  await page.getByRole('tab', { name: 'Data' }).click();
  const cards = page.locator('#dataPanel .attr');
  const before = await cards.count();
  const add = page.locator('#dataPanel').getByRole('button', { name: '+ Table' });
  await add.click();
  await expect(cards).toHaveCount(before + 1);
  await expect(add).toBeFocused();
  const card = cards.last();
  const at = () => page.evaluate(() => window.designer.state.design.attributes.at(-1));
  // a press takes longer than a frame: the panel is not drawn anew under it
  await card.locator('.aname').fill('t_orders');
  const row = card.getByRole('button', { name: '+ Row', exact: true });
  await row.click({ delay: 120 });
  await expect(card.locator('.rows tr')).toHaveCount(3);
  await expect(row).toBeFocused();
  expect((await at()).name).toBe('t_orders');
  // Tab goes on from the field that was left
  await card.getByLabel('Field name').fill('city');
  await page.keyboard.press('Tab');
  await expect(card.locator('th').first()).toHaveText('CITY');
  await expect(card.getByLabel('Field type')).toBeFocused();
  // the same name in other letters, and a name taken back
  const name = card.locator('.aname');
  await name.fill('1x');
  await name.press('Enter');
  await expect(name).toHaveClass(/invalid/);
  await name.fill('T_ORDERS');
  await name.press('Enter');
  await expect(name).toHaveValue('t_orders');
  await expect(name).not.toHaveClass(/invalid/);
  // the arrow goes with the attribute
  await card.getByRole('button', { name: 'Move attribute up' }).press('Enter');
  const moved = cards.nth(-2);
  await expect(moved.locator('.aname')).toHaveValue('t_orders');
  await expect(moved.getByRole('button', { name: 'Move attribute up' })).toBeFocused();
  await moved.getByRole('button', { name: 'Delete row' }).last().press('Enter');
  await expect(moved.locator('.rows tr')).toHaveCount(2);
  await expect(moved.getByRole('button', { name: 'Delete row' })).toBeFocused();
});

test('another type keeps the values it can show, a renamed field is renamed in the expressions of its rows', async ({ designer: page }) => {
  await page.evaluate(() => window.designer.commit((d) => {
    d.attributes.push({ name: 'total', type: 'int', value: '42' },
      { name: 't_rows', type: 'table', fields: [{ name: 'PRICE', type: 'string' }], rows: [{ PRICE: '12.50' }, { PRICE: 'on request' }] });
    const text = { id: 'nexpr', type: 'Text', props: { text: { m: 'x', v: "{= ${PRICE} ? 'PRICE' : '' }" } }, events: {}, aggs: {} };
    const item = { id: 'nitem', type: 'CustomListItem', props: {}, events: {}, aggs: { content: [text] } };
    d.root.aggs.content[0].aggs.content.push({ id: 'nlist', type: 'List', props: { items: { m: 'b', v: 't_rows' } }, events: {}, aggs: { items: [item] } });
  }));
  await page.getByRole('tab', { name: 'Data' }).click();
  const cards = page.locator('#dataPanel .attr');
  await cards.nth(-2).getByLabel('Attribute type').selectOption('string');
  await expect(cards.nth(-2).getByLabel('Value')).toHaveValue('42');
  await cards.last().getByLabel('Field type').selectOption('decimal');
  const field = cards.last().getByLabel('Field name');
  await field.fill('COST');
  await field.press('Enter');
  await expect(cards.last().locator('th').first()).toHaveText('COST');
  const d = await page.evaluate(() => window.designer.state.design);
  expect(d.attributes.at(-1).rows).toEqual([{ COST: '12.50' }, { COST: '' }]);
  expect(JSON.stringify(d.root)).toContain("{= ${COST} ? 'PRICE' : '' }");
});

test('Try mode lists the events and what the user changed', async ({ designer: page }) => {
  await page.locator('.ins-item[data-type="Button"]').click();
  await page.locator('#inspector .event input').first().fill('GO');
  await waitRendered(page);
  await page.locator('[data-mode="interact"]').click();
  await preview(page).getByRole('button', { name: 'Button' }).last().click();
  await expect(page.locator('#eventLog')).toBeVisible();
  await expect(page.locator('#eventLog')).toContainText('GO');
  await page.locator('[data-mode="design"]').click();
  await expect(page.locator('#eventLog')).toBeHidden();
});

test('a design saved in this browser opens again from the list', async ({ designer: page }) => {
  await page.evaluate(() => window.designer.commit((d) => { d.className = 'ZCL_KEPT'; }));
  await page.locator('#btnFile').click();
  await page.locator('#btnSaveBrowser').click();
  await page.evaluate(() => window.designer.commit((d) => { d.className = 'ZCL_OTHER'; }));
  await page.locator('#btnFile').click();
  await page.locator('#btnRecent').click();
  await page.locator('#dlg .starter', { hasText: 'ZCL_KEPT' }).click();
  await expect(page.locator('#className')).toHaveValue('ZCL_KEPT');
});

test('the context menu of the outline wraps, the one of the canvas deletes', async ({ designer: page }) => {
  const sw = (await nodeIds(page, 'Switch'))[0];
  await page.getByRole('tab', { name: 'Outline' }).click();
  await page.evaluate((id) => window.designer.select(id), sw);
  await page.locator(`#layers .lrow[data-id="${sw}"]`).click({ button: 'right' });
  const menu = page.locator('.menu.ctx');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await menu.getByRole('menuitem', { name: 'Panel' }).click();
  await expect(menu).toBeHidden();
  expect(await page.evaluate((id) => {
    const walk = (n, parent) => { if (n.id === id) return parent && parent.type; for (const l of Object.values(n.aggs || {})) for (const c of l) { const r = walk(c, n); if (r) return r; } return null; };
    return walk(window.designer.state.design.root, null);
  }, sw)).toBe('Panel');
  await waitRendered(page);
  await preview(page).locator('[id*="--n"][role="switch"]').first().click({ button: 'right' });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Delete' }).click();
  await expect.poll(() => nodeIds(page, 'Switch')).toEqual([]);
  // and by key: Shift+F10 opens it at the selection, Escape closes it
  await page.locator('#layers .lrow.sel').focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

test('selected rows of the outline drag together', async ({ designer: page }) => {
  const ids = await page.evaluate(() => {
    const form = window.designer.state.design.root.aggs.content[0].aggs.content.find((n) => n.type === 'form:SimpleForm');
    return form.aggs.content.slice(0, 2).map((n) => n.id);
  });
  await page.evaluate(() => window.designer.addControl('VBox', 'root'));
  const box = (await nodeIds(page, 'VBox')).at(-1);
  await page.getByRole('tab', { name: 'Outline' }).click();
  await page.evaluate((x) => { window.designer.select(x[0]); window.designer.select(x[1], { extend: true }); }, ids);
  await page.locator(`#layers .lrow[data-id="${ids[1]}"]`).dragTo(page.locator(`#layers .lrow[data-id="${box}"]`));
  await expect.poll(() => page.evaluate((id) => {
    const walk = (n) => { if (n.id === id) return n; for (const l of Object.values(n.aggs || {})) for (const c of l) { const r = walk(c); if (r) return r; } return null; };
    return (walk(window.designer.state.design.root).aggs.items || []).map((n) => n.id);
  }, box)).toEqual(ids);
});

test('the controls inserted last come first, the properties of one go onto another', async ({ designer: page }) => {
  await page.locator('.ins-item[data-type="Button"]').click();
  await page.locator('.ins-item[data-type="Title"]').click();
  await expect(page.locator('.ins-group.recent .ins-item')).toHaveText([/Title/, /Button/]);
  // a Button with a type, its properties onto a new Button
  await page.locator('.ins-group.recent [data-recent="Button"]').click();
  await prop(page, 'type').locator('.val select').selectOption('Emphasized');
  await page.keyboard.press('Control+K');
  await page.locator('#cmdkInput').fill('copy properties');
  await page.keyboard.press('Enter');
  await page.locator('.ins-group.recent [data-recent="Button"]').click();
  await page.keyboard.press('Control+K');
  await page.locator('#cmdkInput').fill('paste properties');
  await page.keyboard.press('Enter');
  await expect(prop(page, 'type').locator('.val select')).toHaveValue('Emphasized');
});

test('an empty container has room on the canvas to drop into', async ({ designer: page }) => {
  await page.evaluate(() => window.designer.addControl('VBox', 'root'));
  const box = (await nodeIds(page, 'VBox')).at(-1);
  const el = preview(page).locator(`[id$="--${box}"]`);
  await expect(el).toHaveClass(/dsg-empty/);
  expect((await el.boundingBox()).height).toBeGreaterThan(30);
  await page.locator('[data-mode="interact"]').click();
  await expect(el).not.toHaveClass(/dsg-empty/);
});

test('a design saved by another tab is announced, and can be loaded', async ({ designer: page, context }) => {
  const other = await context.newPage();
  await other.goto(page.url());
  await waitRendered(other);
  await other.evaluate(() => window.designer.commit((d) => { d.className = 'ZCL_FROM_THE_OTHER_TAB'; }));
  await expect(page.locator('#toast')).toContainText('Another tab of the editor');
  await page.locator('#toast').getByRole('button', { name: 'Load theirs' }).click();
  await expect(page.locator('#className')).toHaveValue('ZCL_FROM_THE_OTHER_TAB');
  await other.close();
});

test('an opened class shows what the export changes in it', async ({ designer: page }) => {
  await expect(page.locator('#btnDiff')).toBeHidden();
  const original = await abapOf(page);
  await page.locator('#btnFile').click();
  await page.locator('#btnOpenClass').click();
  await page.locator('#dlg textarea').fill(original);
  await page.locator('#dlg').getByRole('button', { name: 'Open', exact: true }).click();
  await page.locator('#dlg').getByRole('button', { name: 'OK' }).click();
  await page.locator('#btnDiff').click();
  await expect(page.locator('#code')).toContainText('Every line stays as it was');
  await page.evaluate(() => window.designer.commit((d) => { d.root.aggs.content[0].props.title = { m: 's', v: 'Changed title' }; }));
  await expect(page.locator('#codeInfo')).toContainText('+1 −1');
  await expect(page.locator('#code .ln.add')).toContainText('Changed title');
  await expect(page.locator('#code .ln.del')).toHaveCount(1);
});

test('a double-click on the canvas edits the text of a control there', async ({ designer: page }) => {
  await page.locator('.ins-item[data-type="Button"]').click();
  const id = await selected(page);
  await waitRendered(page);
  await preview(page).locator(`[id$="--${id}"]`).dblclick();
  const field = page.locator('.inline-edit');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Button');
  await field.fill('Ship it');
  await page.keyboard.press('Enter');
  await expect(field).toHaveCount(0);
  await expect(preview(page).getByText('Ship it')).toBeVisible();
  // Escape takes the edit back
  await preview(page).locator(`[id$="--${id}"]`).dblclick();
  await page.locator('.inline-edit').fill('Not this');
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate((x) => {
    const walk = (n) => { if (n.id === x) return n; for (const l of Object.values(n.aggs || {})) for (const c of l) { const r = walk(c); if (r) return r; } return null; };
    return walk(window.designer.state.design.root).props.text.v;
  }, id)).toBe('Ship it');
});

test('a text of several lines keeps them, edited in the properties and on the canvas', async ({ designer: page }) => {
  // a line break, as an opened class or an imported view may have it
  const id = (await nodeIds(page, 'Button'))[0];
  await page.evaluate((i) => window.designer.commit((d) => {
    const walk = (n) => (n.id === i ? n : Object.values(n.aggs || {}).flat().map(walk).find(Boolean));
    walk(d.root).props.text = { m: 's', v: 'one\ntwo' };
    return i;
  }), id);
  const text = () => page.evaluate((i) => {
    const walk = (n) => (n.id === i ? n : Object.values(n.aggs || {}).flat().map(walk).find(Boolean));
    return walk(window.designer.state.design.root).props.text.v;
  }, id);
  const field = prop(page, 'text').getByLabel('text', { exact: true });
  await expect(field).toHaveValue('one\ntwo');
  await field.press('ControlOrMeta+End');
  await page.keyboard.type('!');
  expect(await text()).toBe('one\ntwo!');
  const control = preview(page).locator(`[id$="--${id}"]`).first();
  await expect(control).toContainText('two!');
  await control.dblclick();
  const inline = page.locator('.inline-edit');
  await expect(inline).toHaveValue('one\ntwo!');
  await inline.press('ControlOrMeta+End');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('three');
  await page.keyboard.press('Enter');
  await expect(inline).toHaveCount(0);
  expect(await text()).toBe('one\ntwo!\nthree');
});

test('the field over the canvas leaves an input method its Enter, and the editor its Ctrl+S', async ({ designer: page }) => {
  const id = (await nodeIds(page, 'Button'))[0];
  await preview(page).locator(`[id$="--${id}"]`).first().dblclick();
  const inline = page.locator('.inline-edit');
  await expect(inline).toBeFocused();
  // the Enter that takes the word the input method offers
  await inline.evaluate((el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })));
  await expect(inline).toHaveCount(1);
  await page.keyboard.type('Order');
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => (localStorage.getItem('abap2ui5-designer:library') || '').includes('Order'))).toBe(true);
});

test('on a phone the field over a control at the right edge is on screen', async ({ designer: page }) => {
  await page.evaluate(() => window.designer.commit((d) => {
    d.root.aggs.content[0].aggs.content = Array.from({ length: 8 }, (_, i) => ({ id: `nq${i}`, type: 'Button', props: { text: { m: 's', v: `Go ${i}` } }, events: {}, aggs: {} }));
  }));
  await page.setViewportSize({ width: 390, height: 800 });
  const buttons = preview(page).locator('[id*="--nq"]:is(button)');
  await expect(buttons).toHaveCount(8);
  await page.evaluate(() => new Promise((ok) => { requestAnimationFrame(() => requestAnimationFrame(ok)); }));
  const boxes = (await Promise.all((await buttons.all()).map((b) => b.boundingBox()))).filter(Boolean);
  const right = boxes.reduce((a, b) => (b.x > a.x ? b : a));
  expect(right.x).toBeGreaterThan(200);
  await page.mouse.dblclick(right.x + right.width / 2, right.y + right.height / 2);
  const field = await page.locator('.inline-edit').boundingBox();
  expect(field.x + field.width).toBeLessThanOrEqual(390);
});

test('the editor is light, dark or as the system, and keeps the choice for every abap2UI5 tool', async ({ designer: page }) => {
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme || '');
  const btn = page.locator('#btnTheme');
  expect(await theme()).toBe('');
  await expect(btn).toHaveText('◐');
  await expect(btn).toHaveAttribute('title', 'Appearance: as the system - click for light');
  await btn.click();
  expect(await theme()).toBe('light');
  await expect(btn).toHaveText('☀');
  await btn.click();
  expect(await theme()).toBe('dark');
  await expect(btn).toHaveText('☾');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(30, 32, 36)');
  // one key for the four tools, nothing in the editor's own preferences
  expect(await page.evaluate(() => localStorage.getItem('abap2ui5:theme'))).toBe('dark');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('abap2ui5-designer:prefs') || '{}').appearance)).toBeUndefined();
  await btn.click();
  expect(await theme()).toBe('');
  expect(await page.evaluate(() => localStorage.getItem('abap2ui5:theme'))).toBeNull();
  // the switch is the last control of the bar, Full screen right before it
  expect(await page.evaluate(() => [...document.querySelectorAll('.appbar .bar-actions > *')].slice(-2).map((e) => e.id))).toEqual(['btnFullscreen', 'btnTheme']);
});

test('another abap2UI5 tool\'s choice of appearance arrives here, and the old ones are carried over', async ({ page, context }) => {
  // what the editor and the playground kept before the setting was shared
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('abap2ui5-designer:prefs', JSON.stringify({ appearance: 'dark' }));
    localStorage.setItem('abap2ui5-playground:theme', 'light');
  });
  await page.goto('/index.html');
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme || '')).toBe('dark');
  expect(await page.evaluate(() => localStorage.getItem('abap2ui5:theme'))).toBe('dark');
  expect(await page.evaluate(() => localStorage.getItem('abap2ui5-playground:theme'))).toBeNull();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('abap2ui5-designer:prefs')).appearance)).toBeUndefined();
  // the playground, in another tab of the same origin, switches to light
  const other = await context.newPage();
  await other.goto('/preview.html', { waitUntil: 'domcontentloaded' });
  await other.evaluate(() => localStorage.setItem('abap2ui5:theme', 'light'));
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme || '')).toBe('light');
  await expect(page.locator('#btnTheme')).toHaveText('☀');
  await other.close();
});

test('a wrap that cannot be done says why, never that it was done', async ({ designer: page }) => {
  await page.evaluate(() => { window.designer.addControl('VBox', 'root'); });
  const outer = (await nodeIds(page, 'VBox')).at(-1);
  await page.evaluate((id) => window.designer.addControl('VBox', id), outer);
  const inner = (await nodeIds(page, 'VBox')).at(-1);
  // a VBox inside another and a Switch elsewhere: not side by side
  const sw = (await nodeIds(page, 'Switch'))[0];
  await page.evaluate((x) => { window.designer.select(x[0]); window.designer.select(x[1], { extend: true }); }, [inner, sw]);
  await page.keyboard.press('Control+K');
  await page.locator('#cmdkInput').fill('wrap in panel');
  await page.keyboard.press('Enter');
  await expect(page.locator('#toast.error')).toContainText('side by side');
  await expect(page.locator('#toast')).not.toContainText('Wrapped');
});

test('a list line without content is no empty container on the canvas', async ({ designer: page }) => {
  await page.locator('.ins-item[data-type="List"]').click();
  const list = await selected(page);
  await page.evaluate((id) => window.designer.addControl('ObjectListItem', id), list);
  const item = (await nodeIds(page, 'ObjectListItem')).at(-1);
  await waitRendered(page);
  await expect(preview(page).locator(`[id$="--${item}"]`).first()).not.toHaveClass(/dsg-empty/);
});

test('the canvas zooms out, and a double-click still edits the control under the pointer', async ({ designer: page }) => {
  await page.locator('.ins-item[data-type="Button"]').click();
  const id = await selected(page);
  await page.locator('#zoom').selectOption('0.5');
  // scaled from its top left corner, never by `zoom` (src/ui/device.js)
  await expect(page.locator('#preview')).toHaveCSS('transform', 'matrix(0.5, 0, 0, 0.5, 0, 0)');
  await expect(page.locator('#preview')).toHaveCSS('zoom', '1');
  await waitRendered(page);
  // where the button is on the editor's page: the frame's box, and the
  // button's box in the frame, scaled (Playwright's own boxes do not know
  // the scale of a frame)
  // (the frame is sandboxed: the button's box is asked inside it)
  const r = await page.locator('#preview').evaluate((f) => { const b = f.getBoundingClientRect(); return { left: b.left, top: b.top }; });
  const b = await page.frameLocator('#preview').locator(`[id$="--${id}"]`).first().evaluate((el) => {
    const x = el.getBoundingClientRect();
    return { left: x.left, top: x.top, width: x.width, height: x.height };
  });
  const at = { x: r.left + b.left * 0.5, y: r.top + b.top * 0.5, w: b.width * 0.5, h: b.height * 0.5 };
  await page.mouse.dblclick(at.x + at.w / 2, at.y + at.h / 2);
  const field = await page.locator('.inline-edit').boundingBox();
  expect(Math.abs(field.x - at.x)).toBeLessThan(4);
  expect(Math.abs(field.y - at.y)).toBeLessThan(4);
  await page.keyboard.press('Escape');
  await page.locator('#zoom').selectOption('1');
  await expect(page.locator('#preview')).toHaveCSS('transform', 'none');
});

test('? opens the help, with the keyboard shortcuts', async ({ designer: page }) => {
  await page.locator('#crumbs').click();
  await page.keyboard.press('?');
  await expect(page.locator('#dlg header')).toHaveText('Layout Editor - help');
  await expect(page.locator('#dlg')).toContainText('Keyboard shortcuts');
  await expect(page.locator('#dlg table.keys')).toContainText('Ctrl+K');
  await page.keyboard.press('Escape');
  await expect(page.locator('#dlg')).toBeHidden();
});

test('the keyboard finds its way: a letter in the outline, Enter in the control search', async ({ designer: page }) => {
  await page.getByRole('tab', { name: 'Outline' }).click();
  await page.locator('#layers .lrow.sel').focus();
  await page.keyboard.press('s');
  await expect(selectedType(page)).toHaveText(/^S/);
  await page.getByRole('tab', { name: 'Controls' }).click();
  const before = (await nodeIds(page, 'RatingIndicator')).length;
  await page.locator('#insertSearch').fill('rating');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await nodeIds(page, 'RatingIndicator')).length).toBe(before + 1);
  await page.locator('#insertSearch').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#insertList .ins-item').first()).toBeFocused();
});

test('the command palette puts what starts with the words first', async ({ designer: page }) => {
  await page.keyboard.press('Control+K');
  await page.locator('#cmdkInput').fill('button');
  await expect(page.locator('.cmdk-item').first()).toContainText('Button');
  await expect(page.locator('.cmdk-item').first().locator('.ck')).toHaveText(/insert|go to/);
});

test('the outline marks controls that raise events, the code tab copies what it shows', async ({ designer: page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.locator('.ins-item[data-type="Button"]').click();
  const id = await selected(page);
  await page.locator('#inspector .event input').first().fill('GO');
  await page.getByRole('tab', { name: 'Outline' }).click();
  await expect(page.locator(`#layers .lrow[data-id="${id}"] .evt`)).toHaveAttribute('title', 'raises GO');
  await page.locator('[data-code="xml"]').click();
  await page.locator('#btnCopyCode').click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('<mvc:View');
});

test('the XML view tab shows the view, tags and values coloured', async ({ designer: page }) => {
  await page.locator('[data-code="xml"]').click();
  const code = page.locator('#code');
  await expect(code).toContainText('<Page title="Customer">');
  expect(await code.innerText()).not.toContain('="tag"');
  expect(await code.innerText()).toBe(await page.evaluate(() => window.designer.toXml(window.designer.state.design)));
  await expect(code.locator('.ln').nth(1).locator('.tag')).toHaveText('Page');
  await expect(code.locator('.ln').nth(1).locator('.str')).toHaveText('="Customer"');
});

test('a problem with a fix keeps its text readable, the fix under it', async ({ designer: page }) => {
  await page.evaluate(() => window.designer.commit((d) => { d.attributes.push({ name: 'nobody_binds_this_one', type: 'string', value: '' }); }));
  await page.getByRole('tab', { name: 'Problems' }).click();
  const issue = page.locator('.issue', { hasText: 'nobody_binds_this_one' });
  const text = await issue.locator('.itext').boundingBox();
  const fix = await issue.locator('.fix').boundingBox();
  expect(text.width).toBeGreaterThan(150);
  // not over the text: beside it, or under it
  expect(fix.x >= text.x + text.width || fix.y >= text.y + text.height).toBe(true);
});

test('an attribute name has the width of the Data tab', async ({ designer: page }) => {
  await page.getByRole('tab', { name: 'Data' }).click();
  for (const name of await page.locator('.attr-head .aname').all()) {
    expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth), await name.inputValue()).toBe(true);
  }
  expect((await page.locator('.attr-head .aname').first().boundingBox()).width).toBeGreaterThan(150);
});

test('a table field\'s name has the width of its card in the Data tab, also a field of a field', async ({ designer: page }) => {
  await page.evaluate(() => window.designer.commit((d) => {
    d.attributes.push({ name: 't_orders', type: 'table', fields: [
      { name: 'DESCRIPTION_LONG', type: 'string' },
      { name: 'DELIVERY_DATE', type: 'date' },
      { name: 'ITEMS', type: 'table', fields: [{ name: 'MATERIAL_NUMBER', type: 'string' }] },
    ], rows: [] });
  }));
  await page.getByRole('tab', { name: 'Data' }).click();
  const card = page.locator('#dataPanel .attr', { has: page.locator('.subfields') });
  const names = card.locator('.frow input[aria-label="Field name"]');
  await expect(names).toHaveCount(4);
  for (const name of await names.all()) {
    expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth), await name.inputValue()).toBe(true);
  }
  expect((await names.first().boundingBox()).width).toBeGreaterThan(150);
  // its type, the arrows and the ✕ on the line under it, inside the card
  const row = card.locator('.frow').first();
  const [name, type, del, box] = await Promise.all([row.locator('input').boundingBox(), row.locator('select').boundingBox(), row.locator('button.danger').boundingBox(), card.boundingBox()]);
  expect(type.y).toBeGreaterThanOrEqual(name.y + name.height);
  expect(Math.abs((type.y + type.height / 2) - (del.y + del.height / 2))).toBeLessThan(3);
  expect(type.width).toBeGreaterThan(60);
  expect(del.x + del.width).toBeLessThanOrEqual(box.x + box.width);
});

test('a link that was cut off says it is damaged, also one that is no base64', async ({ designer: page }) => {
  const link = await page.evaluate(async () => {
    const { designToLink } = await import('./src/ui/store.js');
    return designToLink(window.designer.state.design);
  });
  const hash = link.slice(link.indexOf('#'));
  for (const damaged of [hash.slice(0, -40), '#d=%%%', '#d=']) {
    await page.evaluate((h) => { location.hash = h; }, damaged);
    await expect(page.locator('#toast')).toContainText('The link is damaged');
    await expect(page.locator('#toast')).not.toContainText('Failed to fetch');
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('');
    await page.locator('#toast .toast-close').click();
  }
  await page.evaluate((h) => { location.hash = h; }, hash);
  await expect(page.locator('#toast')).toContainText('from the link');
});

test('Try shows no selection on the canvas, and no key edits one', async ({ designer: page }) => {
  const button = (await nodeIds(page, 'Button'))[0];
  await page.evaluate((id) => window.designer.select(id), button);
  await expect(preview(page).locator('.dsg-sel')).toHaveCount(1);
  await page.locator('[data-mode="interact"]').click();
  await expect(preview(page).locator('.dsg-sel')).toHaveCount(0);
  await expect(preview(page).locator('#dsg-tools')).toBeHidden();
  await page.locator('#crumbs').click({ position: { x: 300, y: 8 } });
  for (const key of ['Delete', 'Backspace', 'Control+d', 'Control+x', 'Control+ArrowUp']) await page.keyboard.press(key);
  expect(await nodeIds(page, 'Button')).toHaveLength(2);
  expect(await selected(page)).toBe(button);
  await expect(page.locator('#statusText')).toContainText('switch to Edit');
  // back in Edit the selection shows again, and Delete deletes it
  await page.locator('[data-mode="design"]').click();
  await expect(preview(page).locator('.dsg-sel')).toHaveCount(1);
  await page.locator('#crumbs').click({ position: { x: 300, y: 8 } });
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await nodeIds(page, 'Button')).length).toBe(1);
});

test('in Try no route edits the selection: the palette, the context menu, the canvas toolbar', async ({ designer: page }) => {
  const buttons = await nodeIds(page, 'Button');
  const button = buttons[0];
  const design = () => page.evaluate(() => JSON.stringify(window.designer.state.design));
  await page.evaluate((id) => window.designer.select(id), button);
  // something to paste, of both kinds
  await page.evaluate(() => window.designer.copySelection(false));
  await page.keyboard.press('Control+k');
  await page.locator('#cmdkInput').fill('copy properties');
  await page.keyboard.press('Enter');
  const titles = async (q) => {
    await page.keyboard.press('Control+k');
    await page.locator('#cmdkInput').fill(q);
    const list = await page.locator('#cmdkList .cmdk-item .ck + span').allTextContents();
    await page.keyboard.press('Escape');
    return list;
  };
  const EDITS = ['Delete selection', 'Duplicate selection', 'Cut selection', 'Move selection up', 'Move selection down', 'Paste', 'Paste properties onto selection', 'Wrap selection in VBox', 'Wrap selection in Panel'];
  // Edit offers them all
  for (const t of EDITS) expect(await titles(t), t).toContain(t);
  expect(await titles('Switch to Edit')).not.toContain('Switch to Edit');

  await page.locator('[data-mode="interact"]').click();
  const before = await design();
  // the palette: the edits are gone, what changes nothing stays, and the
  // words one looks for lead back to Edit
  for (const t of EDITS) expect(await titles(t), t).not.toContain(t);
  for (const t of ['Copy selection', 'Copy properties', 'Select parent']) expect(await titles(t), t).toContain(t);
  // and undo with them: Try changes no design, not even back (the test below)
  expect(await titles('Undo')).not.toContain('Undo');
  expect(await titles('delete')).toContain('Switch to Edit');

  // the context menu of the outline: the edits disabled, and why
  await page.getByRole('tab', { name: 'Outline' }).click();
  await page.locator(`#layers .lrow[data-id="${button}"]`).click({ button: 'right' });
  const menu = page.locator('.menu.ctx');
  await expect(menu).toContainText('switch to Edit');
  const entry = (text) => menu.locator('button').filter({ has: page.locator(`span:text-is("${text}")`) });
  for (const name of ['Move up', 'Move down', 'Cut', 'Paste', 'Duplicate', 'Paste properties', 'VBox', 'HBox', 'FlexBox', 'Panel', 'Delete']) {
    await expect(entry(name), name).toBeDisabled();
  }
  await expect(entry('Copy')).toBeEnabled();
  await expect(entry('Copy properties')).toBeEnabled();
  // the keys of the menu walk what can be pressed
  await expect(menu.locator('button:focus')).toBeEnabled();
  await page.keyboard.press('End');
  await expect(menu.locator('button:focus')).toHaveText('Copy properties');
  // a disabled entry takes no click
  await entry('Delete').click({ force: true });
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  expect(await design()).toBe(before);

  // the canvas toolbar's messages, should the canvas ever send one in Try,
  // and whatever else calls the edits: refused where they are written,
  // with the line the keys get
  for (const action of ['del', 'dup', 'up', 'down']) {
    await page.evaluate(() => { document.querySelector('#statusText').textContent = ''; });
    await preview(page).locator('html').evaluate((el, m) => window.parent.postMessage(m, '*'), { source: 'dsg-preview', type: 'action', action, id: button });
    await expect(page.locator('#statusText'), action).toHaveText('Try uses the view - switch to Edit to change the design');
    expect(await design(), action).toBe(before);
  }
  await page.evaluate(() => { document.querySelector('#statusText').textContent = ''; });
  await page.evaluate(() => window.designer.pasteSelection());
  await expect(page.locator('#statusText')).toHaveText('Try uses the view - switch to Edit to change the design');
  await page.evaluate(() => window.designer.copySelection(true));
  expect(await design()).toBe(before);
  expect(await selected(page)).toBe(button);

  // the palette's way back: Edit, where the same message deletes
  await page.keyboard.press('Control+k');
  await page.locator('#cmdkInput').fill('Switch to Edit');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-mode="design"]')).toHaveClass(/active/);
  await preview(page).locator('html').evaluate((el, m) => window.parent.postMessage(m, '*'), { source: 'dsg-preview', type: 'action', action: 'del', id: button });
  await expect.poll(async () => (await nodeIds(page, 'Button')).length).toBe(buttons.length - 1);
});

// Try is for using the view as its user would: nothing changes the design
// there (changesDesign( ) in src/ui/store.js) - not the panels, which are
// inert and say why, not the fields and the File menu's entries that would
// replace it, not undo, not a direct call. What the app itself changes -
// a value typed into a bound field - is the app's, and works.
test('Try is read-only: no panel, field, menu entry, key or call changes the design, and the app still takes input', async ({ designer: page }) => {
  const design = () => page.evaluate(() => JSON.stringify(window.designer.state.design));
  const HINT = 'Try uses the view - switch to Edit to change the design';
  // one step to undo, so undo has something it could take back
  await page.evaluate(() => window.designer.commit((d) => { d.description = 'before Try'; }));
  await expect(page.locator('#btnUndo')).toBeEnabled();
  await page.locator('[data-mode="interact"]').click();
  const before = await design();

  // the panels: inert, with the line that says why
  for (const sel of ['#inspector', '#dataPanel']) {
    if (sel === '#dataPanel') await page.getByRole('tab', { name: 'Data' }).click();
    expect(await page.locator(sel).evaluate((el) => el.inert), sel).toBe(true);
    expect(await page.locator(sel).evaluate((el) => getComputedStyle(el, '::before').content), sel).toContain('Read-only while you try the view');
  }
  await page.getByRole('tab', { name: 'Controls' }).click();
  expect(await page.locator('#panel-insert').evaluate((el) => el.inert)).toBe(true);
  // the fields that write the class, undo and redo, and the File menu's
  // entries that would replace the design - Save stays
  for (const id of ['className', 'description', 'abapRelease', 'btnUndo', 'btnRedo']) await expect(page.locator(`#${id}`), id).toBeDisabled();
  await page.locator('#btnFile').click();
  for (const id of ['btnNew', 'btnOpen', 'btnOpenClass', 'btnImport', 'btnRecent']) {
    await expect(page.locator(`#${id}`), id).toBeDisabled();
    await expect(page.locator(`#${id}`), id).toHaveAttribute('title', HINT);
  }
  for (const id of ['btnSave', 'btnSaveBrowser']) await expect(page.locator(`#${id}`), id).toBeEnabled();
  await page.keyboard.press('Escape');
  // the outline is read, not dragged
  await page.getByRole('tab', { name: 'Outline' }).click();
  expect(await page.locator('#layers .lrow[draggable="true"]').count()).toBe(0);
  // the palette offers no insert
  await page.keyboard.press('Control+k');
  await page.locator('#cmdkInput').fill('Button');
  await expect(page.locator('#cmdkList .cmdk-item', { hasText: 'insert' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // the keys and any direct call: refused where the design is written
  await page.locator('#crumbs').click({ position: { x: 300, y: 8 } });
  await page.keyboard.press('Control+z');
  await expect(page.locator('#statusText')).toHaveText(HINT);
  await page.evaluate(() => {
    const d = window.designer;
    d.commit((x) => { x.className = 'ZCL_IN_TRY'; });
    d.undo();
    d.redo();
  });
  expect(await design()).toBe(before);

  // the app takes input as its user would, and the design is not touched
  const field = preview(page).getByRole('textbox').first();
  await field.fill('Typed in Try');
  await expect(field).toHaveValue('Typed in Try');
  expect(await design()).toBe(before);

  // Edit: everything writes again
  await page.locator('[data-mode="design"]').click();
  expect(await page.locator('#inspector').evaluate((el) => el.inert)).toBe(false);
  await expect(page.locator('#className')).toBeEnabled();
  await page.locator('#className').fill('ZCL_AFTER_TRY');
  await expect.poll(() => page.evaluate(() => window.designer.state.design.className)).toBe('ZCL_AFTER_TRY');
  await page.locator('#btnUndo').click();
  await expect.poll(() => page.evaluate(() => window.designer.state.design.className)).not.toBe('ZCL_AFTER_TRY');
});

test('a double-click on a field bound to an attribute edits the value it shows', async ({ designer: page }) => {
  const input = (await nodeIds(page, 'Input'))[0];
  await preview(page).locator(`[id$="--${input}"]`).first().dblclick();
  const field = page.locator('.inline-edit');
  await expect(field).toHaveValue('Jane Doe');
  await expect(field).toHaveAttribute('aria-label', 'Value of name');
  await field.fill('John Roe');
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.designer.state.design.attributes.find((a) => a.name === 'name').value)).toBe('John Roe');
  // the binding stays, no placeholder is written
  const props = await page.evaluate((id) => {
    const walk = (n) => { if (n.id === id) return n; for (const l of Object.values(n.aggs || {})) for (const c of l) { const r = walk(c); if (r) return r; } return null; };
    return walk(window.designer.state.design.root).props;
  }, input);
  expect(props.value).toEqual({ m: 'b', v: 'name' });
  expect(props.placeholder).toBeUndefined();
  await expect(preview(page).locator(`[id$="--${input}"] input`).first()).toHaveValue('John Roe');
  await expect(page.locator('#code')).toContainText('John Roe');
});

test('the UI5 of a link holds for that visit, and is not remembered', async ({ page, ui5 }) => {
  await page.addInitScript(() => {
    if (window.top !== window || sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('abap2ui5-designer:first-steps', 'closed');
  });
  await page.goto(`/index.html?ui5=${encodeURIComponent(ui5)}`);
  await waitRendered(page);
  await expect(page.locator('#preview')).toHaveAttribute('src', new RegExp(`ui5=${encodeURIComponent(ui5).replace(/[.%]/g, '\\$&')}`));
  // the preferences are written (the view, the device) - without it
  await page.locator('[data-view="canvas"]').click();
  await page.locator('[data-device="390px"]').click();
  const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('abap2ui5-designer:prefs')));
  expect(prefs.view).toBe('canvas');
  expect(prefs.ui5).toBe('');
  // the next visit, without the link's parameter, is on the UI5 chosen
  // in the field - none here: the latest (no UI5 is loaded for the look)
  await page.route((url) => url.pathname.endsWith('/sap-ui-core.js'), (route) => route.abort());
  await page.goto('/index.html');
  await expect(page.locator('#preview')).toHaveAttribute('src', /^preview\.html\?theme=/);
  await expect(page.locator('#ui5version')).toHaveValue('');
});
