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

test('starts with a design that renders and a class that is ready', async ({ designer: page }) => {
  await expect(preview(page).getByText('Customer data')).toBeVisible();
  await expect(page.locator('#code')).toContainText('CLASS zcl_my_form DEFINITION PUBLIC.');
  await expect(page.locator('#issueCount')).toBeHidden();
  await expect(page.locator('#fileMenu')).toBeHidden();
  await expect(page.locator('#exportMenu')).toBeHidden();
});

test('a control dragged from the controls onto the canvas lands in the view', async ({ designer: page }) => {
  const before = (await nodeIds(page, 'Button')).length;
  const pageId = (await nodeIds(page, 'Page'))[0];
  // the drop lands on the editor's shield over the sandboxed canvas, which
  // hands the canvas the point (force: the shield is what is hit there)
  await page.locator('.ins-item[data-type="Button"]').dragTo(preview(page).locator(`[id$="--${pageId}-cont"]`), { force: true });
  await expect(page.locator('#dropShield')).toBeHidden();
  await expect.poll(async () => (await nodeIds(page, 'Button')).length).toBe(before + 1);
  await expect(selectedType(page)).toHaveText('Button');
  await waitRendered(page);
});

test('a control dragged onto the outline goes where it is dropped', async ({ designer: page }) => {
  await page.getByRole('tab', { name: 'Outline' }).click();
  await page.getByRole('tab', { name: 'Controls' }).click();
  // drag from the controls tab needs the outline visible: drop through a programmatic event instead
  const formId = (await nodeIds(page, 'form:SimpleForm'))[0];
  await page.evaluate((id) => window.designer.handleDrop('dsg:new:CheckBox', id), formId);
  await page.getByRole('tab', { name: 'Outline' }).click();
  const checkbox = page.locator('#layers .lrow', { hasText: 'CheckBox' });
  await expect(checkbox).toBeVisible();
  // and moved by drag within the outline: onto the Page
  await checkbox.dragTo(page.locator('#layers .lrow', { hasText: /^▾?Page/ }).first());
  const parent = await page.evaluate(() => {
    let hit = null;
    const walk = (n) => { for (const l of Object.values(n.aggs || {})) for (const c of l) { if (c.type === 'CheckBox') hit = n.type; walk(c); } };
    walk(window.designer.state.design.root);
    return hit;
  });
  expect(parent).toBe('Page');
});

test('clicking a control on the canvas selects it in the outline and in the code', async ({ designer: page }) => {
  await preview(page).getByText('City', { exact: true }).click();
  await expect(selectedType(page)).toHaveText('Label');
  await expect(page.locator('#code .ln.hi').first()).toContainText('tag( `Label`');
  await expect(page.locator('#crumbs .cur')).toHaveText('Label');
});

test('clicking a line of the class selects its control', async ({ designer: page }) => {
  await page.locator('#code .ln', { hasText: 'n = `SimpleForm` ns = `form`' }).click();
  await expect(selectedType(page)).toHaveText('SimpleForm');
  await expect(page.locator('#crumbs .cur')).toHaveText('SimpleForm');
});

test('an edit writes only its own lines of the class anew, and the pane shows the class', async ({ designer: page }) => {
  const pane = () => page.evaluate(() => [...document.querySelectorAll('#code .ln')].map((l) => (l.textContent === ' ' ? '' : l.textContent)).join('\n'));
  const source = () => page.evaluate(() => window.designer.generateClassSource(window.designer.state.design).replace(/\n$/, ''));
  const edit = (fn) => page.evaluate(async (body) => {
    window.designer.commit((d) => { new Function('d', body)(d); }); // eslint-disable-line no-new-func
    await new Promise((r) => { requestAnimationFrame(() => setTimeout(r, 0)); });
  }, fn);
  const kept = () => page.evaluate(() => [...document.querySelectorAll('#code .ln')].filter((l) => l.kept).length);
  await page.evaluate(() => { for (const l of document.querySelectorAll('#code .ln')) l.kept = true; });
  const lines = await page.locator('#code .ln').count();
  await edit('d.root.aggs.content[0].props.title.v = "Another title"');
  await expect(page.locator('#code')).toContainText('v = `Another title`');
  expect(await kept()).toBe(lines - 1);
  expect(await pane()).toBe(await source());
  // a line more, the other tab and back: the whole pane
  await edit('d.root.aggs.content[0].props.showNavButton = { m: "s", v: "true" }');
  expect(await pane()).toBe(await source());
  await page.click('[data-code="xml"]');
  await page.click('[data-code="abap"]');
  expect(await pane()).toBe(await source());
});

test('Shift+click on a line of the class adds its control to the selection', async ({ designer: page }) => {
  const ids = await page.evaluate(() => [...new Set([...document.querySelectorAll('#code [data-node]')].map((el) => el.dataset.node))]);
  await page.locator(`#code [data-node="${ids[2]}"]`).first().click();
  await page.locator(`#code [data-node="${ids[4]}"]`).first().click({ modifiers: ['Shift'] });
  expect(await page.evaluate(() => [...window.designer.state.also, window.designer.state.selected])).toEqual([ids[2], ids[4]]);
  expect(await page.evaluate(() => String(getSelection()))).toBe('');
});

test('the toolbar on the selected control deletes it', async ({ designer: page }) => {
  const before = (await nodeIds(page, 'Switch')).length;
  await preview(page).locator('[id*="--n"][role="switch"]').first().click();
  await expect(selectedType(page)).toHaveText('Switch');
  await preview(page).locator('#dsg-tools [data-action="del"]').click();
  await expect.poll(async () => (await nodeIds(page, 'Switch')).length).toBe(before - 1);
});

test('a property edited in the properties shows on the canvas and in the class', async ({ designer: page }) => {
  await page.locator('.ins-item[data-type="Button"]').click();
  const text = prop(page, 'text').locator('.val input');
  await text.fill('Approve order');
  await expect(preview(page).getByText('Approve order')).toBeVisible();
  await expect(page.locator('#code')).toContainText('v = `Approve order`');
  await expect(text).toBeFocused();
});

test('binding a property to a new attribute and naming an event reach the class', async ({ designer: page }) => {
  await page.locator('.ins-item[data-type="Input"]').click();
  await prop(page, 'value').locator('select.kind').selectOption('b');
  await prop(page, 'value').getByRole('button', { name: 'New attribute' }).click();
  await page.locator('#inspector .event', { has: page.locator('label', { hasText: /^submit$/ }) }).locator('input').fill('check_input');
  const abap = await abapOf(page);
  expect(abap).toMatch(/DATA input_value +TYPE string\./);
  expect(abap).toContain('v = client->_bind( input_value )');
  expect(abap).toContain('v = client->_event( `CHECK_INPUT` )');
  expect(abap).toContain('WHEN `CHECK_INPUT`.');
  await page.getByRole('tab', { name: 'Data' }).click();
  await expect(page.locator('#dataPanel .aname').last()).toHaveValue('input_value');
});

test('a list bound to a new table repeats its template per row', async ({ designer: page }) => {
  await page.locator('.ins-item[data-type="List"]').click();
  await page.locator('#inspector').getByRole('button', { name: '+ Table' }).click();
  await expect(preview(page).getByText('Second')).toBeVisible();
  expect(await abapOf(page)).toContain('v = client->_bind( t_items )');
});

test('a building block goes where it belongs', async ({ designer: page }) => {
  await page.evaluate(() => window.designer.commit((d) => { const p = d.root.aggs.content[0]; delete p.aggs.footer; }));
  await page.locator('.ins-item[data-pattern="actions"]').click();
  const footer = await page.evaluate(() => (window.designer.state.design.root.aggs.content[0].aggs.footer || []).map((n) => n.type));
  expect(footer).toEqual(['OverflowToolbar']);
});

test('a second labeled field goes after the first, not between its label and its input', async ({ designer: page }) => {
  await page.evaluate(() => {
    const d = window.designer.state.design;
    window.designer.select(d.root.aggs.content[0].aggs.content.find((n) => n.type === 'form:SimpleForm').id);
  });
  const fields = () => page.evaluate(() => window.designer.state.design.root.aggs.content[0].aggs.content.find((n) => n.type === 'form:SimpleForm').aggs.content.map((n) => n.type));
  const before = await fields();
  for (let i = 0; i < 3; i++) await page.locator('.ins-item[data-pattern="field"]').click();
  expect((await fields()).slice(before.length)).toEqual(['Label', 'Input', 'Label', 'Input', 'Label', 'Input']);
});

test('the command palette inserts a control', async ({ designer: page }) => {
  const before = (await nodeIds(page, 'RatingIndicator')).length;
  await page.keyboard.press('Control+K');
  await page.locator('#cmdkInput').fill('insert rating');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await nodeIds(page, 'RatingIndicator')).length).toBe(before + 1);
});

test('undo and redo', async ({ designer: page }) => {
  const before = (await nodeIds(page, 'Title')).length;
  await page.locator('.ins-item[data-type="Title"]').click();
  await expect.poll(async () => (await nodeIds(page, 'Title')).length).toBe(before + 1);
  await page.locator('#btnUndo').click();
  await expect.poll(async () => (await nodeIds(page, 'Title')).length).toBe(before);
  await page.locator('#btnRedo').click();
  await expect.poll(async () => (await nodeIds(page, 'Title')).length).toBe(before + 1);
});

test('the abapGit ZIP downloads with the class in it', async ({ designer: page }) => {
  await page.locator('#btnExport').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#btnZip').click()]);
  expect(download.suggestedFilename()).toBe('zcl_my_form.zip');
  const chunks = await (await download.createReadStream()).toArray();
  const text = Buffer.concat(chunks).toString('latin1');
  for (const f of ['.abapgit.xml', 'src/package.devc.xml', 'src/zcl_my_form.clas.abap', 'src/zcl_my_form.clas.xml']) expect(text).toContain(f);
  expect(text).toContain('CLASS zcl_my_form DEFINITION PUBLIC.');
});

test('a UI5 XML view imports into an editable design', async ({ designer: page }) => {
  await page.locator('#btnFile').click();
  await page.locator('#btnImport').click();
  await page.locator('#dlg textarea').fill(`<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc" xmlns:core="sap.ui.core">
    <Page title="Imported">
      <Button text="Go" press=".onGo"/>
      <Text text="{/SOME/PATH}"/>
      <core:Icon src="sap-icon://accept"/>
    </Page>
  </mvc:View>`);
  await page.locator('#dlg').getByRole('button', { name: 'Import' }).click();
  // the summary: what was dropped
  await expect(page.locator('#dlg')).toContainText('1 event handler(s) dropped');
  await page.locator('#dlg').getByRole('button', { name: 'OK' }).click();
  await expect(preview(page).getByText('Go')).toBeVisible();
  const abap = await abapOf(page);
  expect(abap).toContain(')->tag( `Button`');
  expect(abap).toContain('v = `{/SOME/PATH}`');
  expect(abap).not.toContain('onGo');
});

test('an imported binding without an attribute can become one', async ({ designer: page }) => {
  await page.locator('#btnFile').click();
  await page.locator('#btnImport').click();
  await page.locator('#dlg textarea').fill(`<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc">
    <Page title="Imported"><Input value="{/NAME}"/><Input value="{/STREET}"/><List items="{/T_ORDERS}"/></Page>
  </mvc:View>`);
  await page.locator('#dlg').getByRole('button', { name: 'Import' }).click();
  await expect(page.locator('#dlg')).toContainText('{/STREET}, {/T_ORDERS}');
  await page.locator('#dlg').getByRole('button', { name: /Create 2 attribute/ }).click();
  const abap = await abapOf(page);
  expect(abap).toContain('v = client->_bind( name )');
  expect(abap).toContain('v = client->_bind( street )');
  expect(abap).toContain('v = client->_bind( t_orders )');
  expect(abap).toMatch(/DATA t_orders +TYPE STANDARD TABLE OF ty_s_orders/);
  await expect(page.locator('#panel-data')).toBeVisible();
});

test('an imported property the palette does not know shows in the properties and can go', async ({ designer: page }) => {
  await page.evaluate(() => window.designer.commit((d) => { d.root.aggs.content[0].aggs.content[0].props.class = { m: 's', v: 'sapUiSmallMargin' }; }));
  const formId = (await nodeIds(page, 'form:SimpleForm'))[0];
  await page.evaluate((id) => window.designer.select(id), formId);
  const row = prop(page, 'class');
  await expect(row.locator('.val input')).toHaveValue('sapUiSmallMargin');
  expect(await abapOf(page)).toContain('n = `class`');
  await page.locator('#inspector').getByRole('button', { name: 'Remove class' }).click();
  expect(await abapOf(page)).not.toContain('n = `class`');
});

test('a new design from a template', async ({ designer: page }) => {
  await page.locator('#btnFile').click();
  await page.locator('#btnNew').click();
  await page.locator('#dlg .starter', { hasText: 'Table with search' }).click();
  await waitRendered(page);
  await expect(preview(page).getByText('Notebook')).toBeVisible();
  expect(await abapOf(page)).toContain('CLASS zcl_my_table DEFINITION PUBLIC.');
});

test('a drop on the canvas lands before, into or after the control under the pointer', async ({ designer: page }) => {
  const formId = (await nodeIds(page, 'form:SimpleForm'))[0];
  const order = () => page.evaluate(() => window.designer.state.design.root.aggs.content[0].aggs.content.map((n) => n.type));
  await page.evaluate((id) => window.designer.handleDrop('dsg:new:Button', id, null, 'before'), formId);
  expect(await order()).toEqual(['Button', 'form:SimpleForm']);
  await page.evaluate((id) => window.designer.handleDrop('dsg:new:Title', id, null, 'after'), formId);
  expect(await order()).toEqual(['Button', 'form:SimpleForm', 'Title']);
  await page.evaluate((id) => window.designer.handleDrop('dsg:new:Text', id, null, 'inside'), formId);
  expect(await order()).toEqual(['Button', 'form:SimpleForm', 'Title']);
  const inForm = await page.evaluate((id) => { let hit; const walk = (n) => { if (n.id === id) hit = n; Object.values(n.aggs).flat().forEach(walk); }; walk(window.designer.state.design.root); return hit.aggs.content.at(-1).type; }, formId);
  expect(inForm).toBe('Text');
});

test('copy and paste, by key and across the outline', async ({ designer: page }) => {
  const before = (await nodeIds(page, 'Switch')).length;
  await preview(page).locator('[id*="--n"][role="switch"]').first().click();
  await expect(selectedType(page)).toHaveText('Switch');
  await page.keyboard.press('Control+C');
  await page.keyboard.press('Control+V');
  await expect.poll(async () => (await nodeIds(page, 'Switch')).length).toBe(before + 1);
  await page.keyboard.press('Control+X');
  await expect.poll(async () => (await nodeIds(page, 'Switch')).length).toBe(before);
  await page.getByRole('tab', { name: 'Outline' }).click();
  await page.locator('#layers .lrow.sel').focus();
  await page.keyboard.press('ArrowUp');
  await expect(selectedType(page)).not.toHaveText('Switch');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Control+V');
  await expect.poll(async () => (await nodeIds(page, 'Switch')).length).toBe(before + 1);
});

test('a link the clipboard refuses is shown selected, not the code', async ({ designer: page }) => {
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('denied')); });
  await page.locator('#btnExport').click();
  await page.locator('#btnShare').click();
  const link = page.locator('#dlg input');
  await expect(link).toHaveValue(/#d=/);
  await expect(link).toBeFocused();
  expect(await link.evaluate((el) => el.selectionStart === 0 && el.selectionEnd === el.value.length)).toBe(true);
  expect(await page.evaluate(() => String(getSelection()))).not.toContain('CLASS');
});

test('the class the clipboard refuses is selected as the export writes it, no blank at the end of an empty line', async ({ designer: page }) => {
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('denied')); });
  await page.locator('#btnExport').click();
  await page.locator('#btnCopy').click();
  await expect(page.locator('#toast')).toContainText('Ctrl+C');
  const [picked, source] = await page.evaluate(() => [String(getSelection()), window.designer.generateClassSource(window.designer.state.design)]);
  expect(picked.replace(/\n$/, '')).toBe(source.replace(/\n$/, ''));
});

test('a shared link carries the design, Recent brings the replaced one back', async ({ designer: page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => window.designer.commit((d) => { d.className = 'ZCL_SHARED'; }));
  await page.locator('#btnExport').click();
  await page.locator('#btnShare').click();
  // the link is packed and copied after the click returns: read the
  // clipboard until the link is in it
  const copied = () => page.evaluate(() => navigator.clipboard.readText());
  await expect.poll(copied).toContain('#d=');
  const url = await copied();
  await page.evaluate(() => window.designer.commit((d) => { d.className = 'ZCL_BEFORE'; }));
  // a second tab opens the link: it finds ZCL_BEFORE in the browser store,
  // the link replaces it, Recent brings it back
  const tab = await context.newPage();
  await tab.goto(url);
  await expect(tab.locator('#className')).toHaveValue('ZCL_SHARED');
  expect(tab.url()).not.toContain('#d=');
  await tab.locator('#btnFile').click();
  await tab.locator('#btnRecent').click();
  await tab.locator('#dlg .starter', { hasText: 'ZCL_BEFORE' }).click();
  await expect(tab.locator('#className')).toHaveValue('ZCL_BEFORE');
  await tab.close();
});

test('any UI5 control by class name: the canvas describes it, the properties know its types', async ({ designer: page }) => {
  await page.locator('#insertByName').fill('sap.m.Avatar');
  await page.locator('#insertByName').press('Enter');
  await expect(selectedType(page)).toHaveText('Avatar');
  await expect(page.locator('#inspector .insp-desc')).toContainText('sap.m.Avatar - from the UI5 runtime');
  // an enum from the runtime is a dropdown
  await expect(prop(page, 'displaySize').locator('.val select')).toBeVisible();
  await prop(page, 'displaySize').locator('.val select').selectOption('L');
  await prop(page, 'initials').locator('.val input').fill('AB');
  const abap = await abapOf(page);
  expect(abap).toContain(')->tag( `Avatar`');
  expect(abap).toContain('v = `AB`');
  await expect(preview(page).locator('.sapFAvatar, .sapMAvatar').first()).toBeVisible();
  // it stays in the palette for the next insert, and Problems says it is unchecked
  await expect(page.locator('.ins-item.runtime[data-type="Avatar"]')).toBeVisible();
  await page.getByRole('tab', { name: 'Problems' }).click();
  await expect(page.locator('#issuesPanel')).toContainText('not checked against UI5 1.71');
});

test('a tree gets its nodes from a table with a table field, in one click', async ({ designer: page }) => {
  await page.locator('.ins-item[data-type="Tree"]').click();
  await expect(selectedType(page)).toHaveText('Tree');
  await page.locator('#toast .toast-action', { hasText: 'Create nodes table' }).click();
  await expect(preview(page).getByText('First', { exact: true })).toBeVisible();
  const abap = await abapOf(page);
  expect(abap).toContain("parameters:\\{arrayNames:['NODES']\\}");
  expect(abap).toContain('nodes TYPE STANDARD TABLE OF ty_s_nodes_nodes WITH EMPTY KEY');
  expect(abap).toContain('( text = `First child` )');
  // the Data tab edits the nested rows
  await page.getByRole('tab', { name: 'Data' }).click();
  const card = page.locator('#dataPanel .attr', { has: page.locator('.subfields') });
  await expect(card.locator('input.aname')).toHaveValue('t_nodes');
  await expect(card.locator('.subfields input').first()).toHaveValue('TEXT');
  await card.locator('button', { hasText: '+ NODES row' }).first().click();
  await card.locator('.nested-rows input[type=text]').nth(2).fill('Third child');
  expect(await abapOf(page)).toContain('( text = `Third child` )');
  await page.getByRole('tab', { name: 'Problems' }).click();
  await expect(page.locator('#issuesPanel')).not.toContainText('✕');
});

test('a MultiInput gets a token per row of a table, in one click', async ({ designer: page }) => {
  await page.locator('.ins-item[data-type="MultiInput"]').click();
  await expect(selectedType(page)).toHaveText('MultiInput');
  await page.locator('#toast .toast-action', { hasText: 'Create table attribute' }).click();
  // a token per row, with the row's text - not the starting token three times
  await expect(preview(page).locator('.sapMToken')).toHaveCount(3);
  await expect(preview(page).locator('.sapMToken').nth(1)).toContainText('B');
  expect(await abapOf(page)).not.toContain('Token A');
});

test('a list inside a bound list repeats a table field of the row', async ({ designer: page }) => {
  await page.locator('.ins-item[data-type="Tree"]').click();
  await page.locator('#toast .toast-action').click();
  // a list bound to t_nodes, a list in its row bound to NODES
  await page.locator('.ins-item[data-type="List"]').click();
  await page.locator('#inspector').getByRole('combobox', { name: 'Bind items to a table' }).selectOption('t_nodes');
  const listId = (await nodeIds(page, 'List')).at(-1);
  await page.evaluate((id) => window.designer.commit((d) => {
    const walk = (n) => { if (n.id === id) { n.aggs.items = [{ id: 'nx1', type: 'CustomListItem', props: {}, events: {}, aggs: { content: [{ id: 'nx2', type: 'List', props: {}, events: {}, aggs: {} }] } }]; } Object.values(n.aggs).flat().forEach(walk); };
    walk(d.root);
  }), listId);
  await page.evaluate(() => window.designer.select('nx2'));
  const rows = page.locator('#inspector').getByRole('combobox', { name: 'Bind items to a table' });
  await expect(rows.locator('optgroup')).toHaveAttribute('label', /table fields of the row/);
  await rows.selectOption('#NODES');
  const abap = await abapOf(page);
  expect(abap).toMatch(/n = `items` +v = `\{NODES\}`/);
  await expect(preview(page).getByText('Second child')).toBeVisible();
});

test('the canvas is sandboxed: script in a core:HTML of a design cannot reach the storage of the tools', async ({ designer: page }) => {
  // a class opened from a link may carry markup that runs: it runs in the
  // canvas's opaque origin, never on the origin the four tools share
  const probe = "try { localStorage.setItem('dsg-probe', '1'); this.parentNode.title = 'stored' } catch (e) { this.parentNode.title = 'blocked' }";
  await page.evaluate((onerror) => window.designer.commit((d) => {
    d.root.aggs.content[0].aggs.content.push({
      id: 'nhtml1', type: 'core:HTML', events: {}, aggs: {},
      props: { content: { m: 's', v: `<div class="dsg-probe"><img src="data:," onerror="${onerror}"></div>` } },
    });
  }), probe);
  await expect(preview(page).locator('.dsg-probe')).toHaveAttribute('title', 'blocked');
  expect(await page.evaluate(() => localStorage.getItem('dsg-probe'))).toBeNull();
  expect(await preview(page).locator('html').evaluate(() => window.origin)).toBe('null');
  await expect(page.locator('#previewStatus')).toBeHidden();
});

test('a view UI5 cannot render says why on the canvas, and the next edit renders again', async ({ designer: page }) => {
  const before = await page.evaluate(() => Number(document.body.dataset.renders || 0));
  await page.evaluate(() => window.designer.commit((d) => {
    d.root.aggs.content[0].aggs.content.push({ id: 'nbroken1', type: 'NoSuchControl', props: {}, events: {}, aggs: {} });
  }));
  await expect(page.locator('#previewStatus')).toContainText('does not render');
  await expect(page.locator('#previewStatus')).toContainText('NoSuchControl');
  await expect(page.locator('#previewStatus')).toHaveClass(/error/);
  // the way back: undo, and the canvas renders again - no render stays stuck
  await page.locator('#btnUndo').click();
  await expect.poll(() => page.evaluate(() => Number(document.body.dataset.renders || 0))).toBeGreaterThan(before + 1);
  await expect(page.locator('#previewStatus')).toBeHidden();
  await expect(preview(page).getByText('Customer data')).toBeVisible();
});

test('an abap2UI5 class opens as a design and exports as the same class', async ({ designer: page }) => {
  const original = await abapOf(page);
  await page.locator('#btnFile').click();
  await page.locator('#btnOpenClass').click();
  await page.locator('#dlg textarea').fill(original);
  await page.locator('#dlg').getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('#dlg')).toContainText('Opened ZCL_MY_FORM');
  await page.locator('#dlg').getByRole('button', { name: 'OK' }).click();
  await expect(preview(page).getByText('Customer data')).toBeVisible();
  await expect(page.locator('#codeInfo')).toContainText('imported class');
  const back = await page.evaluate(() => window.designer.generateClassSource(window.designer.state.design));
  expect(back).toBe(original);
  await waitRendered(page);
});

test('?src= opens a class from a URL, with a report of what the editor keeps as ABAP', async ({ page, ui5 }) => {
  await page.addInitScript(() => { try { localStorage.clear(); } catch { /* fresh context */ } });
  await page.goto(`/index.html?ui5=${encodeURIComponent(ui5)}&src=/test/fixtures/z2ui5_cl_smp_app_493.clas.abap`);
  await expect(page.locator('#dlg')).toContainText('Opened Z2UI5_CL_SMP_APP_493');
  await expect(page.locator('#dlg')).toContainText('Kept as ABAP');
  await expect(page.locator('#dlg')).toContainText('Page.navButtonPress = client->_event_nav_app_leave( )');
  await page.locator('#dlg').getByRole('button', { name: 'OK' }).click();
  await waitRendered(page);
  await expect(preview(page).getByRole('heading', { name: 'Hello World', exact: true })).toBeVisible();
  expect(page.url()).not.toContain('src=');
  const abap = await page.evaluate(() => window.designer.generateClassSource(window.designer.state.design));
  expect(abap).toContain('" @keywords hello world');
  expect(abap).toContain(')->a( n = `navButtonPress` v = client->_event_nav_app_leave( )');
  expect(abap).toContain('      client->view_display( view->stringify( ) ).');
});

test('Open in Playground opens the playground with the class in the link', async ({ designer: page }) => {
  const original = await page.evaluate(() => window.designer.generateClassSource(window.designer.state.design));
  // the playground itself is not part of this test: its page is answered here
  await page.context().route('https://abap2ui5.github.io/browser-playground/**', (route) => route.fulfill({ body: '<!doctype html><title>playground</title>', contentType: 'text/html' }));
  await page.locator('#btnExport').click();
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#exportMenu [data-open-in="playground"]').click()]);
  await popup.waitForLoadState();
  const url = new URL(popup.url());
  expect(`${url.origin}${url.pathname}`).toBe('https://abap2ui5.github.io/browser-playground/');
  const files = await popup.evaluate(async (fragment) => {
    const bytes = Uint8Array.from(atob(fragment.slice(1).replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
    const text = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    return JSON.parse(text);
  }, url.hash.slice(1));
  expect(files).toEqual([{ name: 'zcl_my_form.clas.abap', source: original }]);
});

test('the class is written for ABAP 7.02 when chosen, and saved with the design', async ({ designer: page }) => {
  await expect(page.locator('#abapRelease')).toHaveValue('v750');
  await page.locator('#abapRelease').selectOption('v702');
  await expect(page.locator('#code')).toContainText('DATA view TYPE REF TO z2ui5_cl_ui5_view_builder.');
  await expect(page.locator('#code')).toContainText('IF client->check_on_init( ) = abap_true.');
  expect(await abapOf(page)).not.toMatch(/DATA\(|VALUE #\(/);
  expect(await page.evaluate(() => window.designer.state.design.release)).toBe('702');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#abapRelease')).toHaveValue('v750');
  await expect(page.locator('#code')).toContainText('DATA(view) = z2ui5_cl_ui5_view_builder=>factory(');
});

test('the canvas boots UI5 from a URL of your own', async ({ page }) => {
  // the bootstrap the preview writes - no UI5 is loaded, from anywhere
  // (answered rather than refused for the host of its own the field takes
  // below: a refused bootstrap is said at once on the UI5 field - "did not
  // load" - and the field's check below raced that report; an empty script
  // boots nothing and reports nothing)
  await page.route((url) => url.pathname.endsWith('/sap-ui-core.js'), (route) => (new URL(route.request().url()).hostname === 'ui5.example.com'
    ? route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* no UI5 here */' })
    : route.abort()));
  const src = async (ui5) => {
    await page.goto(`/preview.html?ui5=${encodeURIComponent(ui5)}`, { waitUntil: 'domcontentloaded' });
    return page.locator('#sap-ui-bootstrap').getAttribute('src');
  };
  // a host of its own is refused when the page is opened by a link -
  // its scripts would run on this origin; the editor's field below may
  expect(await src('https://ui5.example.com/1.71.80/')).toBe('https://sdk.openui5.org/resources/sap-ui-core.js');
  expect(await src('http://localhost:9999/ui5/')).toBe('http://localhost:9999/ui5/resources/sap-ui-core.js');
  expect(await src('https://ui5.sap.com/1.71.80/')).toBe('https://ui5.sap.com/1.71.80/resources/sap-ui-core.js');
  expect(await src('/ui5/mine/resources')).toBe('/ui5/mine/resources/sap-ui-core.js');
  expect(await src('./ui5/resources/sap-ui-core.js')).toBe('./ui5/resources/sap-ui-core.js');
  expect(await src('1.71.80')).toBe('https://sdk.openui5.org/1.71.80/resources/sap-ui-core.js');
  // a "path" that the browser resolves to another host is refused too
  expect(await src('//ui5.example.com/1.71.80/')).toBe('https://sdk.openui5.org/resources/sap-ui-core.js');
  expect(await src('/\\ui5.example.com/1.71.80/')).toBe('https://sdk.openui5.org/resources/sap-ui-core.js');
  expect(await src('/"><b>')).toBe('https://sdk.openui5.org/%2F%22%3E%3Cb%3E/resources/sap-ui-core.js');
  // the editor's field takes the URL and hands it to the canvas
  await page.goto('/index.html');
  await page.locator('#ui5version').fill('https://ui5.example.com/1.71.80');
  await page.locator('#ui5version').dispatchEvent('change');
  await expect(page.locator('#ui5version')).not.toHaveClass(/invalid/);
  await expect(page.locator('#preview')).toHaveAttribute('src', /ui5=https%3A%2F%2Fui5\.example\.com%2F1\.71\.80/);
  // framed by the editor, the canvas takes the typed host
  await expect(page.frameLocator('#preview').locator('#sap-ui-bootstrap')).toHaveAttribute('src', 'https://ui5.example.com/1.71.80/resources/sap-ui-core.js');
  // the same host in a link to the editor is not taken, and says so -
  // in a browser that has not been told it in the field before
  await page.evaluate(() => { try { localStorage.clear(); } catch { /* fresh */ } });
  await page.goto(`/index.html?ui5=${encodeURIComponent('https://ui5.example.com/1.71.80')}`);
  await expect(page.locator('body')).toContainText('not loaded from a link');
  await expect(page.locator('#preview')).not.toHaveAttribute('src', /ui5\.example\.com/);
});

test('a saved design opens again - its JSON is not read as an ABAP class', async ({ designer: page }) => {
  const json = await page.evaluate(() => {
    const d = JSON.parse(JSON.stringify(window.designer.state.design));
    d.className = 'ZCL_REOPENED';
    return JSON.stringify(d, null, 1);
  });
  await page.locator('#btnFile').click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#btnOpen').click();
  await (await chooser).setFiles({ name: 'zcl_reopened.design.json', mimeType: 'application/json', buffer: Buffer.from(json) });
  await expect(page.locator('#className')).toHaveValue('ZCL_REOPENED');
  await expect(page.locator('#code')).toContainText('CLASS zcl_reopened DEFINITION PUBLIC.');
});

test('a class in the code page of the PC keeps its umlauts', async ({ designer: page }) => {
  const source = await page.evaluate(() => window.designer.generateClassSource(window.designer.state.design));
  const text = source.replace('  METHOD ', '  " Größe für Müller\n  METHOD ');
  for (const buffer of [Buffer.from(text, 'latin1'), Buffer.from(text), Buffer.from(`\ufeff${text}`, 'utf16le')]) {
    await page.locator('#fileInput').evaluate((el) => { el.value = ''; });
    await page.locator('#btnFile').click();
    await page.locator('#btnOpen').click();
    await page.locator('#fileInput').setInputFiles({ name: 'zcl_my_form.clas.abap', mimeType: 'text/plain', buffer });
    await expect(page.locator('#dlgTitle')).toContainText('Opened');
    await page.locator('#dlg').getByRole('button', { name: 'OK' }).click();
    expect(await page.evaluate(() => window.designer.generateClassSource(window.designer.state.design))).toContain('" Größe für Müller\n');
    await page.evaluate(() => window.designer.undo());
  }
});

test('a view that does not parse leaves the import dialog open with its text', async ({ designer: page }) => {
  await page.locator('#btnFile').click();
  await page.locator('#btnImport').click();
  const broken = '<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc"><Page></mvc:View>';
  await page.locator('#dlg textarea').fill(broken);
  await page.locator('#dlg').getByRole('button', { name: 'Import' }).click();
  await expect(page.locator('#toast')).toContainText('XML');
  await expect(page.locator('#dlg textarea')).toBeVisible();
  await expect(page.locator('#dlg textarea')).toHaveValue(broken);
});

test('tabbing into an event names nothing, a click takes the suggestion', async ({ designer: page }) => {
  const before = await nodeIds(page, 'Button');
  const pageId = (await nodeIds(page, 'Page'))[0];
  await page.evaluate((id) => window.designer.handleDrop('dsg:new:Button', id), pageId);
  const buttonId = (await nodeIds(page, 'Button')).find((id) => !before.includes(id));
  const events = () => page.evaluate((id) => {
    let hit = null;
    const walk = (n) => { if (n.id === id) hit = n.events; for (const l of Object.values(n.aggs || {})) l.forEach(walk); };
    walk(window.designer.state.design.root);
    return hit;
  }, buttonId);
  expect(await events()).toEqual({});
  await page.evaluate((id) => window.designer.select(id), buttonId);
  const ev = page.locator('#inspector input[aria-label="Event press"]');
  await ev.focus();
  await expect(ev).toHaveValue('');
  expect(await events()).toEqual({});
  await ev.click();
  await expect(ev).not.toHaveValue('');
  expect(Object.keys(await events())).toEqual(['press']);
});

test('after a view that failed, the next new view renders at once - no id of the old one in its way', async ({ designer: page }) => {
  for (const round of [1, 2, 3]) {
    await page.evaluate(() => window.designer.commit((d) => {
      d.root.aggs.content[0].aggs.content.push({ id: 'nbroken1', type: 'NoSuchControl', props: {}, events: {}, aggs: {} });
    }));
    await expect(page.locator('#previewStatus')).toContainText('does not render');
    // not back to the view on screen: a new one, with a new title
    await page.evaluate((r) => window.designer.commit((d) => {
      const p = d.root.aggs.content[0];
      p.aggs.content = p.aggs.content.filter((n) => n.id !== 'nbroken1');
      p.props.title = { m: 's', v: `Round ${r}` };
    }), round);
    await expect(preview(page).getByText(`Round ${round}`)).toBeVisible();
    await expect(page.locator('#previewStatus')).toBeHidden();
  }
});

test('the release is one select with the four entries of every abap2UI5 tool, remembered for all of them', async ({ designer: page }) => {
  const select = page.locator('#abapRelease');
  expect(await select.locator('option').allTextContents()).toEqual(['ABAP 7.02 - 7.31', 'ABAP 7.40', 'ABAP 7.50+ / S/4HANA', 'ABAP Cloud']);
  await select.selectOption('Cloud');
  expect(await page.evaluate(() => localStorage.getItem('abap2ui5:abap-release'))).toBe('Cloud');
  // ABAP Cloud is a 7.40+ class
  expect(await page.evaluate(() => window.designer.state.design.release)).toBeUndefined();
  await select.selectOption('v702');
  expect(await page.evaluate(() => localStorage.getItem('abap2ui5:abap-release'))).toBe('v702');
  // a new design is written for the release remembered
  await page.locator('#btnFile').click();
  await page.locator('#btnNew').click();
  await page.locator('#dlg .starter').first().click();
  expect(await page.evaluate(() => window.designer.state.design.release)).toBe('702');
  await expect(select).toHaveValue('v702');
});

test('the Export menu carries the entries of every abap2UI5 tool, and hands the class to the others', async ({ designer: page }) => {
  await page.locator('#btnExport').click();
  const items = await page.locator('#exportMenu button').allTextContents();
  expect(items).toEqual(['Download for abapGit (.zip)', 'Copy ABAP', 'Copy share link', 'Playground', 'AI App Builder', 'AI Agent', 'VS Code', 'Download ABAP (.clas.abap)', 'Copy XML view']);
  await expect(page.locator('#exportMenu .menu-head')).toHaveText('Open in');
  const original = await page.evaluate(() => window.designer.generateClassSource(window.designer.state.design));
  await page.context().route('https://abap2ui5.github.io/browser-playground/**', (route) => route.fulfill({ body: '<!doctype html><title>tool</title>', contentType: 'text/html' }));
  for (const [id, path] of [['ai', '/browser-playground/ai/'], ['pilot', '/browser-playground/pilot/']]) {
    if (!(await page.locator('#exportMenu').isVisible())) await page.locator('#btnExport').click();
    const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator(`#exportMenu [data-open-in="${id}"]`).click()]);
    await popup.waitForLoadState();
    const url = new URL(popup.url());
    expect(`${url.origin}${url.pathname}`).toBe(`https://abap2ui5.github.io${path}`);
    const files = await popup.evaluate(async (fragment) => {
      const bytes = Uint8Array.from(atob(fragment.slice(1).replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
      return JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text());
    }, url.hash.slice(1));
    expect(url.hash.slice(1, 2)).toBe('2');
    expect(files).toEqual([{ name: 'zcl_my_form.clas.abap', source: original }]);
    await popup.close();
  }
});

test('the project menu lists all sections, this one marked', async ({ designer: page }) => {
  await page.locator('#btnTools').click();
  const links = page.locator('#toolMenu a');
  await expect(page.locator('#toolMenu a[target="_self"]')).toHaveCount(10);
  expect(await links.locator('b').allTextContents()).toEqual(['Home', 'For developers', 'For managers', 'For architects', 'Samples', 'Addons & Tools', 'Playground', 'Layout Editor', 'AI App Builder', 'AI Agent']);
  await expect(links.nth(7)).toHaveAttribute('aria-current', 'page');
  expect(await links.nth(8).getAttribute('href')).toBe('https://abap2ui5.github.io/browser-playground/ai/');
});

test('Ctrl+S keeps the design as a draft in this browser, never a download', async ({ designer: page }) => {
  await page.evaluate(() => window.designer.commit((d) => { d.className = 'ZCL_DRAFT'; }));
  let downloaded = false;
  page.on('download', () => { downloaded = true; });
  await page.keyboard.press('Control+s');
  await expect(page.locator('#toast')).toContainText('ZCL_DRAFT kept as a draft in this browser');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('abap2ui5-designer:library')).map((r) => r.className))).toEqual(['ZCL_DRAFT']);
  await page.locator('#toast .toast-action', { hasText: 'Drafts' }).click();
  await expect(page.locator('#dlg')).toContainText('Drafts - kept in this browser');
  expect(downloaded).toBe(false);
});

test('a design in the browser store with a node that cannot be rendered does not keep the editor from starting', async ({ page, ui5 }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    if (window.top !== window || sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('abap2ui5-designer:first-steps', 'closed');
    // a node without a type, and a property that is no value
    localStorage.setItem('abap2ui5-designer:design', JSON.stringify({ version: 1, className: 'ZCL_BROKEN', root: { aggs: { content: [{ type: 'Page', props: { title: 7 }, aggs: { content: [{ props: {} }] } }] } } }));
  });
  await page.goto(`/index.html?ui5=${encodeURIComponent(ui5)}`);
  await waitRendered(page);
  // the form the editor starts with when the store holds nothing it can use
  await expect(page.locator('#className')).toHaveValue('ZCL_MY_FORM');
  await expect(page.locator('#code')).toContainText('CLASS zcl_my_form DEFINITION PUBLIC.');
  // and the editor is wired: a menu opens
  await page.locator('#btnFile').click();
  await expect(page.locator('#fileMenu')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a sample row that leaves an enumeration empty is a problem, named before the export', async ({ designer: page }) => {
  await page.locator('#btnFile').click();
  await page.locator('#btnNew').click();
  await page.locator('#dlg .starter', { hasText: 'Master-detail' }).click();
  await waitRendered(page);
  await expect(page.locator('#issueCount')).toBeHidden();
  // "+ Row" in the Data tab: a row that sets nothing, so the state the list
  // item's infoState is bound to is empty - no sap.ui.core.ValueState
  await page.locator('[data-panel="data"]').click();
  await page.locator('#dataPanel').getByRole('button', { name: '+ Row', exact: true }).first().click();
  await expect(page.locator('#issueCount')).toHaveText('1');
  await page.locator('[data-panel="issues"]').click();
  await expect(page.locator('#issuesPanel .issue.error')).toContainText('leaves STATE empty - UI5 fails the view on an empty infoState');
  // the line leads to the control
  await page.locator('#issuesPanel .issue.error').click();
  await expect(selectedType(page)).toHaveText('StandardListItem');
});

test('a design that replaces another gets a canvas of its own: nothing the old one started runs on', async ({ designer: page }) => {
  // what a design's own markup could leave behind in the canvas's window
  const mark = () => preview(page).locator('body').evaluate(() => { window.leftBehind = true; });
  const left = () => preview(page).locator('body').evaluate(() => window.leftBehind === true);
  await mark();
  // an edit keeps the canvas: it is the same design
  await page.evaluate(() => window.designer.commit((d) => { d.root.aggs.content[0].props.title = { m: 's', v: 'Edited' }; }));
  await expect(preview(page).getByText('Edited')).toBeVisible();
  expect(await left()).toBe(true);
  // and so do Undo and Redo of an edit
  await page.evaluate(() => window.designer.undo());
  await expect(preview(page).getByText('Edited')).toBeHidden();
  await page.evaluate(() => window.designer.redo());
  await expect(preview(page).getByText('Edited')).toBeVisible();
  expect(await left()).toBe(true);
  // another design: the canvas is loaded anew
  await page.locator('#btnFile').click();
  await page.locator('#btnNew').click();
  await page.locator('#dlg .starter', { hasText: 'Table with search' }).click();
  await expect(preview(page).getByText('Notebook')).toBeVisible({ timeout: 60_000 });
  expect(await left()).toBe(false);
  // and Undo, which brings the first design back, does not bring it into
  // the canvas the second one ran in
  await mark();
  await page.evaluate(() => window.designer.undo());
  await expect(preview(page).getByText('Edited')).toBeVisible({ timeout: 60_000 });
  expect(await left()).toBe(false);
});

test('a class that binds what the Data tab cannot hold keeps those bindings, and a copy of a control takes its ABAP along', async ({ designer: page }) => {
  const source = `CLASS zcl_keep DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
    DATA title TYPE string.
    DATA name2 LIKE title.
    DATA: BEGIN OF ms_head,
            name TYPE string,
          END OF ms_head.
  PROTECTED SECTION.
  PRIVATE SECTION.
ENDCLASS.

CLASS zcl_keep IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    DATA(view) = z2ui5_cl_ui5_view_builder=>factory(
        )->ele( n = \`View\` ns = \`mvc\`
            )->a( n = \`xmlns\` v = \`sap.m\`
            )->a( n = \`xmlns:mvc\` v = \`sap.ui.core.mvc\`
            )->ele( \`Page\`
                )->a( n = \`title\` v = client->_bind( title )
                )->tag( \`Input\`
                    )->a( n = \`value\` v = client->_bind( ms_head-name )
                )->tag( \`Input\`
                    )->a( n = \`value\` v = client->_bind( name2 ) ).
    client->view_display( view->stringify( ) ).
  ENDMETHOD.
ENDCLASS.
`;
  await page.locator('#btnFile').click();
  await page.locator('#btnOpenClass').click();
  await page.locator('#dlg textarea').fill(source);
  await page.locator('#dlg').getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('#dlg')).toContainText('Opened ZCL_KEEP');
  // the bindings of a structure's component and of an attribute the Data
  // tab has no type for stay the ABAP they are ...
  await expect(page.locator('#dlg')).toContainText('Kept as ABAP - 2 attribute(s)');
  await expect(page.locator('#dlg')).toContainText('ms_head (a structure)');
  await expect(page.locator('#dlg')).toContainText('name2 (LIKE title)');
  // ... and nothing offers to declare what the class declares
  await expect(page.locator('#dlg').getByRole('button', { name: /Create \d+ attribute/ })).toHaveCount(0);
  await page.locator('#dlg').getByRole('button', { name: 'OK' }).click();
  const written = () => page.evaluate(() => window.designer.generateClassSource(window.designer.state.design));
  const abap = await written();
  for (const call of ['client->_bind( title )', 'client->_bind( ms_head-name )', 'client->_bind( name2 )']) expect(abap).toContain(call);
  expect(abap).not.toMatch(/v = `\{\//);
  // copy and paste of the first input: its binding goes with it
  await page.evaluate(() => {
    const input = window.designer.state.design.root.aggs.content[0].aggs.content[0];
    window.designer.select(input.id);
    window.designer.copySelection();
  });
  await page.evaluate(() => window.designer.pasteSelection());
  await expect.poll(async () => (await written()).split('client->_bind( ms_head-name )').length - 1).toBe(2);
  // pasted into another class, the control comes without it: ms_head is the first class's
  await page.locator('#btnFile').click();
  await page.locator('#btnOpenClass').click();
  await page.locator('#dlg textarea').fill(source.replace(/zcl_keep/g, 'zcl_other').replace(/ms_head/g, 'ms_mine'));
  await page.locator('#dlg').getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('#dlg')).toContainText('Opened ZCL_OTHER');
  await page.locator('#dlg').getByRole('button', { name: 'OK' }).click();
  const inputs = () => page.evaluate(() => window.designer.state.design.root.aggs.content[0].aggs.content.length);
  expect(await inputs()).toBe(2);
  await page.evaluate(() => { window.designer.select(window.designer.state.design.root.aggs.content[0].id); });
  await page.evaluate(() => window.designer.pasteSelection());
  await expect.poll(inputs).toBe(3);
  expect(await written()).not.toContain('ms_head');
});

test('a field deleted on the Data tab takes its values with it', async ({ designer: page }) => {
  await page.evaluate(() => window.designer.commit((d) => {
    d.attributes.push({ name: 't_gone', type: 'table', fields: [{ name: 'A', type: 'string' }, { name: 'B', type: 'string' }], rows: [{ A: '1', B: '2' }, { A: '3', B: '4' }] });
  }));
  await page.locator('[data-panel="data"]').click();
  await page.locator('#dataPanel .attr').last().getByRole('button', { name: 'Delete field' }).nth(1).click();
  const at = await page.evaluate(() => window.designer.state.design.attributes.find((a) => a.name === 't_gone'));
  expect(at.fields).toEqual([{ name: 'A', type: 'string' }]);
  expect(at.rows).toEqual([{ A: '1' }, { A: '3' }]);
});
