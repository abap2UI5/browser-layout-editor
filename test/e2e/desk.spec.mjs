// Browser tests of the desk at every width and of the canvas as a device:
// the three columns down to the phone's breakpoint, the bar's status, the
// zoom and the device widths (the view whole, a pointer that still lands),
// a UI5 or a theme the canvas cannot load, and the canvas started before
// the editor's modules are there.
import { test, expect, waitRendered } from './fixtures.mjs';

const preview = (page) => page.frameLocator('#preview');
const box = (page, sel) => page.locator(sel).evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; });
const nodeIds = (page, type) => page.evaluate((t) => {
  const out = [];
  const walk = (n) => { if (n.type === t) out.push(n.id); for (const l of Object.values(n.aggs || {})) l.forEach(walk); };
  walk(window.designer.state.design.root);
  return out;
}, type);
const selected = (page) => page.evaluate(() => window.designer.state.selected);
const canvasSize = (page) => preview(page).locator('html').evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
// where a control of the canvas is on the editor's page: the frame's box,
// and the control's box inside it, scaled (the frame is sandboxed, so the
// box is asked inside it; Playwright's own boxes do not know a frame's
// transform)
// (a form wraps its labels and fields in elements named after them: the
// control is the one that is not a wrapper)
const control = (page, id) => preview(page).locator(`[id$="--${id}"]:not([id*="-wrapperfor-"])`).first();
async function onPage(page, id) {
  // UI5 lays the view out again after the canvas changed its size: the
  // control is where it stays once two looks agree
  const look = () => control(page, id).evaluate((el) => { const r = el.getBoundingClientRect(); return `${r.left},${r.top},${r.width},${r.height}`; });
  await expect(async () => {
    const before = await look();
    await page.waitForTimeout(150);
    expect(await look()).toBe(before);
  }).toPass();
  const f = await page.locator('#preview').evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, scale: r.width / el.offsetWidth }; });
  const b = await control(page, id).evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; });
  return { x: f.left + b.left * f.scale, y: f.top + b.top * f.scale, cx: f.left + (b.left + b.width / 2) * f.scale, cy: f.top + (b.top + b.height / 2) * f.scale, scale: f.scale };
}

test('between the phone and 900px the desk keeps its three columns and its height', async ({ designer: page }) => {
  for (const width of [821, 900, 1024]) {
    await page.setViewportSize({ width, height: 700 });
    // nothing to scroll: the page is the window
    expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([width, 700]);
    const drawer = await box(page, '#drawer');
    const stage = await box(page, '.stage');
    const inspector = await box(page, '#inspector');
    // side by side, in that order, each with room to work in
    expect(drawer.right).toBeLessThanOrEqual(stage.left);
    expect(stage.right).toBeLessThanOrEqual(inspector.left);
    expect(inspector.right).toBeLessThanOrEqual(width);
    expect(Math.abs(drawer.top - inspector.top)).toBeLessThan(2);
    expect(drawer.width).toBeGreaterThanOrEqual(200);
    expect(stage.width).toBeGreaterThanOrEqual(260);
    expect(inspector.width).toBeGreaterThanOrEqual(240);
    await expect(page.locator('#phoneTabs')).toBeHidden();
    await expect(page.locator('#deviceFrame')).toBeVisible();
  }
});

test('the status has room for what was done at 1440px, and its full text in the title', async ({ designer: page }) => {
  await page.evaluate(() => window.designer.commit((d) => { d.description = 'Customer form, saved'; }));
  const status = page.locator('#statusText');
  await expect(status).toHaveText('saved in this browser');
  expect(await status.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(status).toHaveAttribute('title', 'saved in this browser');
  // the bar stays one line
  expect((await box(page, '.appbar')).height).toBeLessThan(60);
});

test('the bar is one row from 1281px up, with room for the status, and wraps from 1280px down', async ({ designer: page }) => {
  await page.evaluate(() => window.designer.commit((d) => { d.description = 'Customer form, saved'; }));
  const status = page.locator('#statusText');
  await expect(status).toHaveText('saved in this browser');
  for (let width = 1281; width <= 1441; width += 20) {
    await page.setViewportSize({ width, height: 900 });
    expect((await box(page, '.appbar')).height, `${width}px`).toBeLessThan(60);
    // the short line is read in full, and nothing is pushed off the page
    expect(await status.evaluate((el) => el.scrollWidth <= el.clientWidth), `${width}px`).toBe(true);
    expect((await box(page, '#barStatus')).width, `${width}px`).toBeGreaterThanOrEqual(120);
    // and with room to spare: 14px were all there was at 1281px on the
    // machine this was written on, and the CI runner's fonts used them up
    const needs = await status.evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().width; });
    expect((await box(page, '#barStatus')).width - needs, `${width}px`).toBeGreaterThanOrEqual(40);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}px`).toBe(width);
    expect((await box(page, '#btnTheme')).right, `${width}px`).toBeLessThanOrEqual(width);
  }
  // below, the bar's right end takes a row of its own, as it did
  for (const width of [1240, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const bar = await box(page, '.appbar');
    expect(bar.height, `${width}px`).toBeGreaterThan(80);
    expect((await box(page, '.bar-actions')).top, `${width}px`).toBeGreaterThan((await box(page, '.classfield')).bottom - 4);
  }
});

test('the File menu stays on a phone\'s screen', async ({ designer: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.phone-more').click();
  for (const [button, menu] of [['[data-action="file"]', '#fileMenu'], ['#btnExport', '#exportMenu']]) {
    await page.locator(button).click();
    await expect(page.locator(menu)).toBeVisible();
    const m = await box(page, menu);
    expect(m.left).toBeGreaterThanOrEqual(0);
    expect(m.right).toBeLessThanOrEqual(390);
    if (menu === '#fileMenu') {
      await page.locator('#btnHelp').click();
      await expect(page.locator('#dlg')).toBeVisible();
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('.phone-sheet')).toBeHidden();
  }
});

test('the canvas at 50% shows the whole view at half its size, and the pointer still lands', async ({ designer: page }) => {
  const save = (await nodeIds(page, 'Button'))[0];
  const form = (await nodeIds(page, 'form:SimpleForm'))[0];
  for (const device of ['100%', '820px', '390px']) {
    await page.locator(`[data-device="${device}"]`).click();
    await page.locator('#zoom').selectOption('1');
    const full = await box(page, '#deviceFrame');
    await page.locator('#zoom').selectOption('0.5');
    const frame = await box(page, '#deviceFrame');
    const canvas = await box(page, '#preview');
    // the canvas fills the frame, no more: nothing of the view is cut off
    expect(Math.abs(canvas.width - frame.width)).toBeLessThan(1.5);
    expect(Math.abs(canvas.height - frame.height)).toBeLessThan(1.5);
    // and the view has the device's width, twice the height it has room
    // for at 100% (Tablet: 820px, however narrow the pane is)
    const view = await canvasSize(page);
    const scale = canvas.width / view.width;
    expect(scale).toBeLessThanOrEqual(0.5);
    if (device !== '100%') expect(view.width).toBe(parseInt(device, 10));
    else expect(Math.abs(view.width - full.width * 2)).toBeLessThan(2);
    expect(Math.abs(view.height * scale - frame.height)).toBeLessThan(2);
    // a click selects the control under the pointer
    await page.evaluate(() => window.designer.select('root'));
    let at = await onPage(page, save);
    await page.mouse.click(at.cx, at.cy);
    await expect.poll(() => selected(page)).toBe(save);
    // the context menu opens where the pointer is
    await page.mouse.click(at.cx, at.cy, { button: 'right' });
    const menu = await box(page, '.menu.ctx');
    expect(Math.abs(menu.left - at.cx)).toBeLessThan(4);
    await page.keyboard.press('Escape');
    // a double-click edits the text there
    at = await onPage(page, form);
    await page.mouse.dblclick(at.x + 30 * at.scale, at.y + 20 * at.scale);
    const field = page.locator('.inline-edit');
    await expect(field).toHaveValue('Customer data');
    const f = await field.boundingBox();
    expect(Math.abs(f.x - at.x)).toBeLessThan(4);
    expect(Math.abs(f.y - at.y)).toBeLessThan(4);
    await page.keyboard.press('Escape');
    // a drag over the canvas marks, and a drop takes, the control under
    // the point the editor's shield hands over
    const label = (await nodeIds(page, 'Label'))[1];
    at = await onPage(page, label);
    const fire = (type) => page.evaluate(([type, x, y]) => {
      if (type === 'dragstart') { document.dispatchEvent(new DragEvent('dragstart', { bubbles: true })); return; }
      const data = new DataTransfer();
      data.setData('text/plain', 'dsg:new:Button');
      document.querySelector('#dropShield').dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: data }));
    }, [type, at.cx, at.cy]);
    await fire('dragstart');
    await expect(page.locator('#dropShield')).toBeVisible();
    await fire('dragover');
    await expect(control(page, label)).toHaveClass(/dsg-drop/);
    await fire('drop');
    // next to the label it was dropped on
    await expect.poll(() => page.evaluate((id) => {
      const list = window.designer.state.design.root.aggs.content[0].aggs.content[0].aggs.content;
      const i = list.findIndex((n) => n.id === id);
      return list[i + 1] && list[i + 1].type;
    }, label)).toBe('Button');
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await nodeIds(page, 'Button')).length).toBe(2);
    await waitRendered(page);
  }
});

// a page with `content` ([type, props, aggs]; a prop is a text or a binding
// as the design holds it), as an edit of the open design
async function showPage(page, content, attributes = []) {
  const before = await page.evaluate(() => Number(document.body.dataset.renders || 0));
  await page.evaluate(async ([spec, attrs]) => {
    const { createNode } = await import('/src/model.js');
    const make = ([type, props = {}, aggs = {}]) => Object.assign(createNode(type), {
      props: Object.fromEntries(Object.entries(props).map(([k, v]) => [k, typeof v === 'object' ? v : { m: 's', v }])),
      aggs: Object.fromEntries(Object.entries(aggs).map(([k, l]) => [k, l.map(make)])),
    });
    window.designer.commit((d) => { d.attributes = attrs; d.root.aggs = { content: [make(['Page', { title: 'Test' }, { content: spec }])] }; });
  }, [content, attributes]);
  await expect.poll(() => page.evaluate(() => Number(document.body.dataset.renders || 0))).toBeGreaterThan(before);
  await waitRendered(page);
}
const toCanvas = (page, msg) => page.evaluate((m) => document.querySelector('#preview').contentWindow.postMessage({ target: 'dsg-preview', ...m }, '*'), msg);

test('@render in a bound table the row under the pointer is marked, selected and dropped on - not the first', async ({ designer: page }) => {
  const rows = Array.from({ length: 40 }, (_, i) => ({ NAME: `row ${i}` }));
  await showPage(page, [['Table', { items: { m: 'b', v: 't_rows' } }, {
    columns: [['Column']], items: [['ColumnListItem', {}, { cells: [['Text', { text: { m: 'f', v: 'NAME' } }]] }]],
  }]], [{ name: 't_rows', type: 'table', fields: [{ name: 'NAME', type: 'string' }], rows }]);
  const cell = preview(page).getByText('row 30', { exact: true });
  const top = () => cell.evaluate((el) => Math.round(el.getBoundingClientRect().top));
  await cell.scrollIntoViewIfNeeded();
  await cell.hover();
  await expect(preview(page).locator('.dsg-hover')).toHaveText('row 30');
  const before = await top();
  await cell.click();
  const [text] = await nodeIds(page, 'Text');
  await expect.poll(() => selected(page)).toBe(text);
  await expect(preview(page).locator('.dsg-sel')).toHaveText('row 30');
  // the editor's answer does not scroll to the first row
  await page.waitForTimeout(300);
  await expect(preview(page).locator('.dsg-sel')).toHaveText('row 30');
  expect(await top()).toBe(before);
  // a drag marks that row's cell, and where on it the pointer is
  const at = await cell.evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.left + 4, top: r.top, height: r.height }; });
  for (const [part, cls] of [[0.1, 'dsg-drop-before'], [0.5, 'dsg-drop'], [0.9, 'dsg-drop-after']]) {
    await toCanvas(page, { type: 'dragover', x: at.x, y: at.top + at.height * part });
    await expect(preview(page).locator(`.${cls}`)).toHaveText('row 30');
  }
});

test('@render an edit keeps the canvas where it is scrolled, a control added below is scrolled to, and the toolbar goes with its control', async ({ designer: page }) => {
  await showPage(page, [['VBox', {}, { items: Array.from({ length: 60 }, (_, i) => ['Input', { value: `${i}` }]) }], ['Button', { text: 'End' }]]);
  const inputs = await nodeIds(page, 'Input');
  const [end] = await nodeIds(page, 'Button');
  const tools = preview(page).locator('#dsg-tools');
  const select = (id) => page.evaluate((i) => window.designer.select(i), id);
  const top = (id) => control(page, id).evaluate((el) => Math.round(el.getBoundingClientRect().top));
  await select(end);
  await expect(control(page, end)).toBeInViewport();
  const before = await top(end);
  // typed over the canvas: the view renders with every letter, and neither
  // the control nor the field over it goes
  await control(page, end).dblclick();
  const field = page.locator('.inline-edit');
  await expect(field).toHaveValue('End');
  for (const text of ['End 1', 'End 12']) {
    await field.fill(text);
    await expect(control(page, end)).toContainText(text);
    await page.waitForTimeout(200);
    expect(Math.abs(await top(end) - before)).toBeLessThan(2);
    await expect(field).toBeVisible();
  }
  await page.keyboard.press('Enter');
  // the toolbar of a control scrolled off the canvas is not at its edge
  await select(inputs[0]);
  await expect(tools).toBeVisible();
  await control(page, end).scrollIntoViewIfNeeded();
  await expect(tools).toBeHidden();
  // the control a commit inserts and selects comes into view
  await control(page, inputs[0]).scrollIntoViewIfNeeded();
  await page.evaluate((id) => window.designer.addControl('CheckBox', id), end);
  await expect.poll(async () => (await nodeIds(page, 'CheckBox')).length).toBe(1);
  await expect(control(page, (await nodeIds(page, 'CheckBox'))[0])).toBeInViewport();
});

test('@render the frame stays when UI5 renders the control again, and a drag goes through the toolbar', async ({ designer: page }) => {
  await showPage(page, [['Input', { value: 'a' }], ['Title', { text: { m: 'b', v: 'v_title' } }]], [{ name: 'v_title', type: 'string', value: 'one' }]);
  const [title] = await nodeIds(page, 'Title');
  await page.evaluate((id) => window.designer.select(id), title);
  await expect(control(page, title)).toHaveClass(/dsg-sel/);
  // the same view with another model: UI5 writes the title's element anew
  await page.evaluate(() => window.designer.commit((d) => { d.attributes[0].value = 'two'; }));
  await expect(control(page, title)).toHaveText('two');
  await expect(control(page, title)).toHaveClass(/dsg-sel/);
  // the toolbar lies over the control above
  const tools = preview(page).locator('#dsg-tools');
  await expect(tools).toBeVisible();
  const at = await tools.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const input = document.querySelector('.sapMInput').getBoundingClientRect();
    return { x: Math.max(r.left, input.left) + 6, y: (Math.max(r.top, input.top) + Math.min(r.bottom, input.bottom)) / 2, over: r.top < input.bottom && r.bottom > input.top };
  });
  expect(at.over).toBe(true);
  await toCanvas(page, { type: 'dragover', x: at.x, y: at.y });
  await expect(preview(page).locator('.sapMInput[class*="dsg-drop"]')).toHaveCount(1);
});

test('@render what UI5 reports of a view is still said once the view is there, and each time it comes back', async ({ designer: page }) => {
  await showPage(page, [['Button', { text: 'Go' }]]);
  const status = page.locator('#previewStatus');
  await expect(status).toBeHidden();
  const type = (v) => page.evaluate((value) => window.designer.commit((d) => {
    const button = d.root.aggs.content[0].aggs.content[0];
    if (value) button.props.type = { m: 's', v: value }; else delete button.props.type;
  }), v);
  for (let i = 0; i < 2; i += 1) {
    await type('NoSuchType');
    await expect(status).toContainText("'NoSuchType' is not valid");
    await page.waitForTimeout(300);
    await expect(status).toContainText("'NoSuchType' is not valid");
    await type(null);
    await expect(status).toBeHidden();
  }
});

test('@render back in Edit the canvas shows the design\'s values, not what was typed in Try', async ({ designer: page }) => {
  await showPage(page, [['Input', { value: { m: 'b', v: 'v_name' } }]], [{ name: 'v_name', type: 'string', value: 'Ann' }]);
  const input = preview(page).locator('.sapMInput input');
  await page.locator('[data-mode="interact"]').click();
  await input.fill('Bob');
  await input.press('Enter');
  await page.locator('[data-mode="design"]').click();
  await expect(input).toHaveValue('Ann');
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('a tap in Edit selects the button and does not press it, in Try it presses', async ({ designer: page }) => {
    await showPage(page, [['Button', { text: 'Go' }]]);
    await page.evaluate(() => window.designer.commit((d) => { d.root.aggs.content[0].aggs.content[0].events = { press: 'GO' }; }));
    await waitRendered(page);
    await page.waitForTimeout(400);
    await page.evaluate(() => window.designer.select('root'));
    const [button] = await nodeIds(page, 'Button');
    const toast = preview(page).locator('.sapMMessageToast');
    await control(page, button).tap();
    await expect.poll(() => selected(page)).toBe(button);
    await page.waitForTimeout(600);
    // asked once: a toast goes away by itself
    expect(await toast.count()).toBe(0);
    await page.locator('[data-mode="interact"]').click();
    await control(page, button).tap();
    await expect(toast).toContainText('Event GO');
  });
});

test('Tablet is 820px to the view: fitted into a narrower pane, and the bar says so', async ({ designer: page }) => {
  const note = page.locator('#fitNote');
  await expect(note).toBeHidden();
  await page.locator('[data-device="820px"]').click();
  // Split at 1440px leaves the canvas less than 820px
  const pane = await box(page, '#canvasPane');
  expect(pane.width).toBeLessThan(820);
  expect((await canvasSize(page)).width).toBe(820);
  const frame = await box(page, '#deviceFrame');
  expect(frame.right).toBeLessThanOrEqual(pane.right);
  expect(frame.left).toBeGreaterThanOrEqual(pane.left);
  await expect(note).toBeVisible();
  await expect(note).toHaveText(`${Math.round(frame.width / 820 * 100)}% to fit`);
  await expect(note).toHaveAttribute('title', /820px/);
  // Desktop is the pane's width - not the same view as Tablet
  await page.locator('[data-device="100%"]').click();
  await expect(note).toBeHidden();
  expect((await canvasSize(page)).width).toBeLessThan(820);
  // with room for it, Tablet is shown as it is
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.locator('[data-view="canvas"]').click();
  await page.locator('[data-device="820px"]').click();
  await expect(note).toBeHidden();
  expect(Math.round((await box(page, '#deviceFrame')).width)).toBe(820);
  expect((await canvasSize(page)).width).toBe(820);
});

test('a UI5 that does not load is said at once, on the canvas and at the UI5 field', async ({ page, ui5 }) => {
  await page.addInitScript(() => {
    if (window.top !== window || sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('abap2ui5-designer:first-steps', 'closed');
  });
  await page.goto(`/index.html?ui5=${encodeURIComponent(ui5)}`);
  await waitRendered(page);
  const field = page.locator('#ui5version');
  // a URL with no UI5 behind it, as a version the CDN does not have
  await field.fill('/no-such-ui5/');
  await field.dispatchEvent('change');
  // well inside the 25 seconds the canvas waits for a UI5 that never starts
  await expect(page.locator('#previewStatus')).toContainText('UI5 /no-such-ui5/ did not load', { timeout: 10_000 });
  await expect(page.locator('#previewStatus')).toHaveClass(/error/);
  await expect(field).toHaveClass(/invalid/);
  await expect(field).toHaveAttribute('title', /did not load/);
  await expect(preview(page).locator('#dsg-loading')).toContainText('UI5 did not load from /no-such-ui5/resources/sap-ui-core.js');
  // stored, and the canvas started early on the next visit: said again
  await page.goto('/index.html');
  await expect(page.locator('#previewStatus')).toContainText('did not load', { timeout: 10_000 });
  await expect(page.locator('#ui5version')).toHaveClass(/invalid/);
});

test('a canvas loaded while the one before still starts renders, in the appearance chosen meanwhile', async ({ designer: page, ui5 }) => {
  await preview(page).locator('html').evaluate((el) => { el.dataset.gone = 'x'; });
  await page.evaluate((v) => {
    const field = document.querySelector('#ui5version');
    field.value = v;
    field.dispatchEvent(new Event('change'));
    // nothing of the canvas is there yet: the editor turns dark, and the
    // page that goes says it is ready at last
    document.documentElement.dataset.theme = 'dark';
    window.dispatchEvent(new MessageEvent('message', { source: document.querySelector('#preview').contentWindow, data: { source: 'dsg-preview', type: 'ready', version: '1.71.80', theme: 'sap_fiori_3', page: 'gone' } }));
  }, ui5.startsWith('local') ? '/ui5/local/' : ui5);
  await expect(preview(page).locator('html[data-gone]')).toHaveCount(0);
  await waitRendered(page);
  await expect.poll(() => preview(page).locator('html').evaluate(() => window.sap.ui.getCore().getConfiguration().getTheme())).toBe('sap_horizon_dark');
});

// what the Theme select offers, and what it says
const themes = (page) => page.locator('#theme option').evaluateAll((list) => Object.fromEntries(list.map((o) => [o.value, { off: o.disabled, text: o.textContent }])));

test('@render the Theme select offers the themes the canvas\'s UI5 has, before one is picked', async ({ designer: page }) => {
  const version = await preview(page).locator('html').evaluate(() => window.sap.ui.version);
  const minor = Number(version.split('.')[1]);
  const offered = await themes(page);
  const gone = (name) => ({ off: true, text: `${name} (not in UI5 ${version})` });
  // Horizon came with 1.102, Belize left with 1.136; Auto and Quartz are
  // on every UI5 the editor runs
  expect(offered.auto).toEqual({ off: false, text: 'Auto (as the editor)' });
  expect(offered.sap_fiori_3).toEqual({ off: false, text: 'Quartz Light' });
  expect(offered.sap_fiori_3_dark).toEqual({ off: false, text: 'Quartz Dark' });
  expect(offered.sap_horizon).toEqual(minor < 102 ? gone('Horizon') : { off: false, text: 'Horizon' });
  expect(offered.sap_horizon_dark).toEqual(minor < 102 ? gone('Horizon Dark') : { off: false, text: 'Horizon Dark' });
  expect(offered.sap_belize).toEqual(minor >= 136 ? gone('Belize') : { off: false, text: 'Belize' });
  await expect(page.locator('#theme')).toHaveValue('auto');
  // nothing was said: nothing was picked
  await expect(page.locator('#statusText')).not.toContainText('theme');
  // what is offered is there: the canvas takes it and keeps it
  const pick = minor >= 136 ? 'sap_fiori_3_dark' : 'sap_belize';
  await page.locator('#theme').selectOption(pick);
  await waitRendered(page);
  await expect.poll(() => preview(page).locator('html').evaluate(() => window.sap.ui.getCore().getConfiguration().getTheme())).toBe(pick);
  await expect(page.locator('#theme')).toHaveValue(pick);
  expect((await themes(page))[pick].off).toBe(false);
});

test('a version typed into the UI5 field says at once which themes it has', async ({ designer: page }) => {
  const version = await preview(page).locator('html').evaluate(() => window.sap.ui.version);
  test.skip(Number(version.split('.')[1]) < 136, `UI5 ${version} has Belize`);
  expect((await themes(page)).sap_belize.off).toBe(true);
  // the canvas with 1.71 never comes up here: the select knows without it
  await page.route(/\/preview\.html\?ui5=1\.71\.80/, (route) => route.abort());
  await page.locator('#ui5version').fill('1.71.80');
  await page.locator('#ui5version').press('Enter');
  await expect.poll(() => themes(page)).toMatchObject({
    sap_belize: { off: false, text: 'Belize' },
    sap_horizon: { off: true, text: 'Horizon (not in UI5 1.71.80)' },
    sap_horizon_dark: { off: true, text: 'Horizon Dark (not in UI5 1.71.80)' },
    sap_fiori_3: { off: false },
  });
  // "latest" is not known until the canvas says what it runs: all offered
  // while it loads, Belize withheld again once it is up
  await page.unroute(/\/preview\.html\?ui5=1\.71\.80/);
  await page.locator('#ui5version').fill('latest');
  await page.locator('#ui5version').press('Enter');
  await expect.poll(async () => (await themes(page)).sap_horizon.off).toBe(false);
  await waitRendered(page);
  await expect.poll(async () => (await themes(page)).sap_belize.off).toBe(true);
});

test('a theme the canvas\'s UI5 does not have falls back in the open', async ({ page, ui5 }) => {
  // The safety net under the list of themes by version: a theme picked on
  // an older UI5 and remembered, the canvas started with it before the
  // editor knew which UI5 it would be.
  await page.addInitScript(() => {
    if (window.top !== window || sessionStorage.getItem('dsg-test-once')) return;
    try {
      localStorage.clear();
      localStorage.setItem('abap2ui5-designer:first-steps', 'closed');
      localStorage.setItem('abap2ui5-designer:prefs', JSON.stringify({ device: '100%', theme: 'sap_belize', themeAuto: 1, ui5: '', view: 'split' }));
      sessionStorage.setItem('dsg-test-once', '1');
    } catch { /* fresh context */ }
  });
  await page.goto(`/index.html?ui5=${encodeURIComponent(ui5)}`);
  await waitRendered(page);
  const version = await preview(page).locator('html').evaluate(() => window.sap.ui.version);
  const minor = Number(version.split('.')[1]);
  // Belize left OpenUI5 with 1.136
  test.skip(minor < 136, `UI5 ${version} has Belize`);
  const theme = page.locator('#theme');
  await expect(page.locator('#statusText')).toContainText(`UI5 ${version} has no Belize theme`);
  await expect(theme).toHaveValue('auto');
  await expect(theme.locator('option[value="sap_belize"]')).toBeDisabled();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('abap2ui5-designer:prefs')).theme)).toBe('auto');
  expect(await preview(page).locator('html').evaluate(() => window.sap.ui.getCore().getConfiguration().getTheme())).toMatch(/^sap_horizon/);
});

test('@render the canvas boots with the layout and unified libraries, started before the editor listens', async ({ page, ui5 }) => {
  await page.addInitScript(() => {
    if (window.top !== window) return;
    try { localStorage.clear(); localStorage.setItem('abap2ui5-designer:first-steps', 'closed'); } catch { /* fresh context */ }
  });
  // the editor's modules come late: UI5 is ready, and has said so, before
  // anybody listens - the editor asks again and gets its answer
  let previews = 0;
  page.on('request', (r) => { if (/\/preview\.html/.test(r.url())) previews += 1; });
  await page.route(/\/src\/app\.js/, async (route) => {
    await page.frameLocator('#preview').locator('html').evaluate(() => new Promise((ok) => {
      const check = () => (window.sap && window.sap.ui && window.sap.ui.getCore && !document.getElementById('dsg-loading') ? ok() : setTimeout(check, 50));
      check();
    }));
    await route.continue();
  });
  await page.goto(`/index.html?ui5=${encodeURIComponent(ui5)}`);
  await waitRendered(page);
  expect(previews).toBe(1);
  expect(await page.evaluate(() => window.dsgEarlyPreview)).toBeNull();
  await expect(page.locator('#previewStatus')).toBeHidden();
  const libs = await page.frameLocator('#preview').locator('html').evaluate(() => Object.keys(window.sap.ui.getCore().getLoadedLibraries()));
  expect(libs).toEqual(expect.arrayContaining(['sap.m', 'sap.ui.layout', 'sap.ui.unified']));
});
