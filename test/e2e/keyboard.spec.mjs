// Browser tests of the focus and of what Try answers: the keys go to what
// the user last touched, a menu and a dialog give the focus back, and no
// message says a design was replaced that was not.
import { test, expect, waitRendered } from './fixtures.mjs';

const preview = (page) => page.frameLocator('#preview');
const selectedType = (page) => page.evaluate(() => {
  const { state } = window.designer;
  let type = null;
  const walk = (n) => { if (n.id === state.selected) type = n.type; for (const l of Object.values(n.aggs || {})) l.forEach(walk); };
  walk(state.design.root);
  return type;
});
const count = (page, type) => page.evaluate((t) => JSON.stringify(window.designer.state.design.root).split(`"type":"${t}"`).length - 1, type);
const focusedRow = (page) => page.evaluate(() => document.activeElement?.closest?.('#layers .lrow')?.dataset.id || null);
const selected = (page) => page.evaluate(() => window.designer.state.selected);
const button = (page, text) => preview(page).locator(`button:has-text("${text}")`).first();

test('the outline keeps the focus: after a click, a move, a delete and its menu', async ({ designer: page }) => {
  await page.click('.rail-btn[data-panel="layers"]');
  await page.locator('#layers .lrow', { hasText: 'Button' }).first().click();
  expect(await focusedRow(page)).toBe(await selected(page));
  await page.keyboard.press('ArrowUp');
  const above = await selected(page);
  expect(await focusedRow(page)).toBe(above);
  await page.keyboard.press('ArrowDown');
  expect(await selectedType(page)).toBe('Button');
  await page.keyboard.press('Shift+F10');
  await expect(page.locator('.menu.ctx')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu.ctx')).toHaveCount(0);
  expect(await focusedRow(page)).toBe(await selected(page));
  const before = await count(page, 'Button');
  await page.keyboard.press('Delete');
  await expect.poll(() => count(page, 'Button')).toBe(before - 1);
  await expect.poll(async () => await focusedRow(page) === await selected(page)).toBe(true);
});

test('the outline by keyboard: a filter, a collapsed branch, a letter again, Shift for several', async ({ designer: page }) => {
  await page.click('.rail-btn[data-panel="layers"]');
  const tabbable = page.locator('#layers .lrow[tabindex="0"]');
  const buttons = await page.evaluate(() => {
    const { state } = window.designer;
    const out = [];
    const walk = (n) => { if (n.type === 'Button') out.push(n.id); for (const l of Object.values(n.aggs || {})) l.forEach(walk); };
    walk(state.design.root);
    return out;
  });
  // the selected control is filtered out: what holds it takes the keys
  await page.locator(`#layers .lrow[data-id="${buttons[0]}"]`).click();
  await page.fill('#layersFilter', 'simpleform');
  await expect(page.locator(`#layers .lrow[data-id="${buttons[0]}"]`)).toHaveCount(0);
  await expect(tabbable).toHaveCount(1);
  await page.keyboard.press('Tab');
  await expect(tabbable).toBeFocused();
  await page.fill('#layersFilter', '');
  // a branch collapsed above the selected control: the same, and Right opens it
  await page.locator(`#layers .lrow[data-id="${buttons[0]}"]`).click();
  const top = await page.evaluate(() => window.designer.state.design.root.aggs.content[0].id);
  await page.locator(`#layers .lrow[data-id="${top}"] .caret`).click();
  expect(await focusedRow(page)).toBe(top);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator(`#layers .lrow[data-id="${buttons[0]}"]`)).toBeVisible();
  // the same letter twice, quickly, is the next one and no word
  await page.locator(`#layers .lrow[data-id="${buttons[0]}"]`).click();
  await page.keyboard.press('b');
  expect(await selected(page)).toBe(buttons[1]);
  await page.keyboard.press('b');
  expect(await selected(page)).not.toBe(buttons[1]);
  // Shift+arrow takes the next row in, and back out
  const all = () => page.evaluate(() => [...window.designer.state.also, window.designer.state.selected]);
  await page.locator(`#layers .lrow[data-id="${buttons[0]}"]`).click();
  await page.keyboard.press('Shift+ArrowDown');
  expect(await all()).toEqual(buttons.slice(0, 2));
  expect(await focusedRow(page)).toBe(buttons[1]);
  await page.keyboard.press('Shift+ArrowUp');
  expect(await all()).toEqual([buttons[0]]);
});

test('a control inserted into a collapsed branch shows in the outline', async ({ designer: page }) => {
  await page.click('.rail-btn[data-panel="layers"]');
  const top = page.locator('#layers .lrow[data-id]').nth(1);
  await top.click();
  await page.keyboard.press('ArrowLeft');
  await expect(top).toHaveAttribute('aria-expanded', 'false');
  await page.evaluate(() => window.designer.addControl('Button'));
  await expect.poll(() => selectedType(page)).toBe('Button');
  await expect(page.locator('#layers .lrow.sel')).toBeVisible();
});

test('a branch collapsed far from the selection stays where it was clicked', async ({ designer: page }) => {
  await page.evaluate(() => {
    for (let i = 0; i < 40; i++) window.designer.addControl('VBox', 'root');
    window.designer.addControl('Button');
    window.designer.select(window.designer.state.design.root.aggs.content[0].id);
  });
  await page.click('.rail-btn[data-panel="layers"]');
  const caret = page.locator('#layers .lrow[aria-expanded="true"] .caret').last();
  await caret.scrollIntoViewIfNeeded();
  const scroll = () => page.evaluate(() => document.querySelector('#layers').scrollTop);
  expect(await scroll()).toBeGreaterThan(200);
  await caret.click();
  expect(await scroll()).toBeGreaterThan(200);
});

test('a control picked on the canvas takes the keys from a field and from the tabs of the drawer', async ({ designer: page }) => {
  await page.click('.rail-btn[data-panel="insert"]');
  await page.fill('#insertSearch', 'butto');
  await button(page, 'Cancel').click();
  await expect.poll(() => selectedType(page)).toBe('Button');
  const before = await count(page, 'Button');
  await page.keyboard.press('Delete');
  await expect.poll(() => count(page, 'Button')).toBe(before - 1);
  await expect(page.locator('#insertSearch')).toHaveValue('butto');
  // the tabs walk by arrows, but Ctrl+arrow moves the control
  await page.click('.rail-btn[data-panel="layers"]');
  await page.keyboard.press('Control+ArrowDown');
  await expect(page.locator('.rail-btn[data-panel="layers"]')).toHaveClass(/active/);
});

test('a right-click on the canvas takes the keys from a field as well, a click the mark from the code', async ({ designer: page }) => {
  await page.fill('#insertSearch', 'butto');
  await button(page, 'Cancel').click({ button: 'right' });
  await expect(page.locator('.menu.ctx')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#insertSearch')).not.toBeFocused();
  // Ctrl+C copies the control picked, not the code marked before
  await page.locator('#code .ln').first().evaluate((el) => getSelection().selectAllChildren(el));
  await button(page, 'Save').click();
  await expect.poll(() => page.evaluate(() => getSelection().toString())).toBe('');
  await page.keyboard.press('Control+c');
  expect(await page.evaluate(() => window.designer.state.clipboard)).toContain('Save');
  // nor after a click on a row of the outline
  await page.click('.rail-btn[data-panel="layers"]');
  await page.locator('#code .ln').first().evaluate((el) => getSelection().selectAllChildren(el));
  await page.locator('#layers .lrow', { hasText: 'Cancel' }).first().click();
  await page.keyboard.press('Control+c');
  expect(await page.evaluate(() => window.designer.state.clipboard)).toContain('Cancel');
});

const press = (page, init) => page.evaluate((i) => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...i });
  (document.activeElement || document.body).dispatchEvent(e);
  return e.defaultPrevented;
}, init);

test('AltGr is no shortcut, a Cyrillic keyboard has them all, and a dialog keeps Ctrl+S from the browser', async ({ designer: page }) => {
  await button(page, 'Save').click();
  await expect.poll(() => selectedType(page)).toBe('Button');
  const before = await count(page, 'Button');
  await press(page, { key: 'd', code: 'KeyD', ctrlKey: true, altKey: true });
  await press(page, { key: 'k', code: 'KeyK', ctrlKey: true, altKey: true });
  expect(await count(page, 'Button')).toBe(before);
  await expect(page.locator('#cmdk')).toBeHidden();
  await press(page, { key: 'в', code: 'KeyD', ctrlKey: true });
  expect(await count(page, 'Button')).toBe(before + 1);
  await press(page, { key: 'я', code: 'KeyZ', ctrlKey: true });
  expect(await count(page, 'Button')).toBe(before);
  // Cmd on a Mac; and a letter of a Latin layout counts, not its key
  await press(page, { key: 'd', code: 'KeyE', metaKey: true });
  expect(await count(page, 'Button')).toBe(before + 1);
  await page.keyboard.press('Control+k');
  await expect(page.locator('#cmdk')).toBeVisible();
  expect(await press(page, { key: 's', code: 'KeyS', ctrlKey: true })).toBe(true);
  expect(await press(page, { key: 'k', code: 'KeyK', ctrlKey: true, repeat: true })).toBe(true);
});

test('Enter and Escape of an input method are its own, not the editor\'s', async ({ designer: page }) => {
  const enter = { key: 'Enter', code: 'Enter', isComposing: true };
  const undo = () => page.evaluate(() => window.designer.state.undo.length);
  await page.fill('#insertSearch', 'button');
  await press(page, enter);
  expect(await undo()).toBe(0);
  await page.keyboard.press('Control+k');
  await press(page, enter);
  await expect(page.locator('#cmdk')).toBeVisible();
  await page.keyboard.press('Escape');
  await button(page, 'Save').dblclick();
  await expect(page.locator('.inline-edit')).toBeFocused();
  await press(page, enter);
  await press(page, { ...enter, key: 'Escape', code: 'Escape' });
  await expect(page.locator('.inline-edit')).toBeVisible();
});

test('the control search puts the name first, and a control inserted by key keeps the focus', async ({ designer: page }) => {
  // not the block "Save and cancel", whose text tells of buttons
  for (const [q, type] of [['button', 'Button'], ['input', 'Input'], ['table', 'Table']]) {
    await page.fill('#insertSearch', q);
    await expect(page.locator('#insertList .ins-item').first().locator('.in')).toHaveText(type);
  }
  await page.fill('#insertSearch', 'hbox');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect.poll(() => selectedType(page)).toBe('HBox');
  await expect(page.locator('.ins-item[data-type="HBox"]')).toBeFocused();
});

test('a control inserted from a field of the properties keeps the focus there, and the keys act on it', async ({ designer: page }) => {
  await button(page, 'Save').click();
  await page.locator('#inspector .prop[data-prop="text"] input').focus();
  await page.keyboard.press('Control+k');
  await page.keyboard.type('insert RatingIndicator');
  await page.keyboard.press('Enter');
  await expect.poll(() => selectedType(page)).toBe('RatingIndicator');
  await expect(page.locator('#inspector')).toBeFocused();
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.querySelector('#inspector').contains(document.activeElement))).toBe(true);
  await page.locator('#inspector').focus();
  await page.keyboard.press('Delete');
  await expect.poll(() => count(page, 'RatingIndicator')).toBe(0);
});

test('Ctrl+Z takes back a choice of a select while it has the focus', async ({ designer: page }) => {
  await button(page, 'Save').click();
  const type = page.locator('#inspector .prop[data-prop="type"] .val select').last();
  const was = await type.inputValue();
  await type.selectOption('Reject');
  await type.focus();
  await page.keyboard.press('Control+z');
  await expect(type).toHaveValue(was);
});

test('undo brings back the whole selection', async ({ designer: page }) => {
  const ids = await page.evaluate(() => {
    const { state } = window.designer;
    const out = [];
    const walk = (n) => { if (n.type === 'Button') out.push(n.id); for (const l of Object.values(n.aggs || {})) l.forEach(walk); };
    walk(state.design.root);
    return out.slice(0, 2);
  });
  await page.evaluate(([a, b]) => { window.designer.select(a); window.designer.select(b, { extend: true }); }, ids);
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Control+d');
  await page.keyboard.press('Control+z');
  expect(await page.evaluate(() => [...window.designer.state.also, window.designer.state.selected])).toEqual(ids);
});

test('the File menu walks by the arrow keys, and a dialog gives the focus back to its button', async ({ designer: page }) => {
  await page.locator('#btnFile').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#fileMenu')).toBeVisible();
  await expect(page.locator('#btnNew')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  expect(await page.evaluate(() => document.activeElement === [...document.querySelectorAll('#fileMenu button')].pop())).toBe(true);
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(page.locator('#dlg')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Start from a template' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#btnFile')).toBeFocused();
});

test('a menu closes when the focus or a click goes elsewhere, and by Escape from a disabled entry', async ({ designer: page }) => {
  const file = page.locator('#btnFile');
  const menu = page.locator('#fileMenu');
  const closed = async () => {
    await expect(menu).toBeHidden();
    await expect(file).toHaveAttribute('aria-expanded', 'false');
  };
  // out at its end, by Tab
  await file.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press('Tab');
  await closed();
  // the canvas takes the click, in Edit and in Try
  await file.click();
  await button(page, 'Save').click();
  await closed();
  await page.click('[data-mode="interact"]');
  await file.click();
  await expect(menu).toBeVisible();
  await button(page, 'Save').click();
  await closed();
  // New is disabled in Try: a click on it takes the focus from the menu
  await page.click('[data-mode="design"]');
  await button(page, 'Save').click();
  await expect.poll(() => selectedType(page)).toBe('Button');
  await page.click('[data-mode="interact"]');
  await file.click();
  await page.locator('#btnNew').click({ force: true });
  await page.keyboard.press('Escape');
  await closed();
  await expect(file).toBeFocused();
  expect(await selectedType(page)).toBe('Button');
});

test('the context menu: Tab closes it, and it fits a small window', async ({ designer: page }) => {
  await page.click('.rail-btn[data-panel="layers"]');
  await page.locator('#layers .lrow', { hasText: 'Button' }).first().click();
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('Tab');
  await expect(page.locator('.menu.ctx')).toHaveCount(0);
  expect(await focusedRow(page)).toBe(await selected(page));
  await page.setViewportSize({ width: 1200, height: 300 });
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('End');
  await expect(page.locator('.menu.ctx .danger')).toBeFocused();
  await expect(page.locator('.menu.ctx .danger')).toBeInViewport({ ratio: 1 });
});

test('the command palette says which entry Enter runs', async ({ designer: page }) => {
  await page.keyboard.press('Control+k');
  const field = page.getByRole('combobox', { name: 'Command' });
  await expect(field).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const id = await field.getAttribute('aria-activedescendant');
  await expect(page.locator(`[id="${id}"]`)).toHaveAttribute('aria-selected', 'true');
});

test('the command palette puts the very name first', async ({ designer: page }) => {
  await page.keyboard.press('Control+k');
  for (const [q, name] of [['label', 'Label'], ['icon', 'Icon'], ['menu', 'Menu']]) {
    await page.fill('#cmdkInput', q);
    await expect(page.locator('.cmdk-item').first().locator('span').nth(1)).toHaveText(name);
  }
});

test('a link opened in Try goes back to Edit and opens; a draft is not said to be open', async ({ designer: page }) => {
  await page.click('[data-mode="interact"]');
  // Ctrl+S is the draft's in Try as well; its toast offers the drafts
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Control+s');
  await page.locator('#toast .toast-action').click();
  await page.locator('#dlg .starter').first().click();
  await expect(page.locator('#toast')).toContainText('switch to Edit');
  await page.keyboard.press('Escape');
  const hash = await page.evaluate(async () => {
    const d = JSON.parse(JSON.stringify(window.designer.state.design));
    d.className = 'ZCL_FROM_LINK';
    const packed = await new Response(new Blob([JSON.stringify(d)]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
    return btoa(String.fromCharCode(...new Uint8Array(packed))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  });
  await page.evaluate((h) => { location.hash = `#d=${h}`; }, hash);
  await expect(page.locator('#className')).toHaveValue('ZCL_FROM_LINK');
  expect(await page.evaluate(() => window.designer.state.mode)).toBe('design');
});

test('the events of Try are the open design\'s, not the one before', async ({ designer: page }) => {
  await page.click('[data-mode="interact"]');
  await button(page, 'Save').click();
  await expect(page.locator('#eventLog .ev-line')).toHaveCount(1);
  await page.click('[data-mode="design"]');
  await page.click('#btnFile');
  await page.click('#btnNew');
  await page.locator('#dlg .starter').nth(1).click();
  await waitRendered(page);
  await page.click('[data-mode="interact"]');
  await expect(page.locator('#eventLog .ev-line')).toHaveCount(0);
});

test('the editor starts with preferences it cannot read', async ({ page, ui5 }) => {
  await page.addInitScript(() => {
    if (window.top !== window) return;
    try {
      localStorage.clear();
      localStorage.setItem('abap2ui5-designer:prefs', '{"recentTypes":{"a":1},"view":"nope","theme":{},"device":5}');
      localStorage.setItem('abap2ui5-designer:library', '{"a":1}');
    } catch { /* fresh context */ }
  });
  await page.goto(`/index.html?ui5=${encodeURIComponent(ui5)}`);
  await waitRendered(page);
  await expect(page.locator('#stageBody')).toHaveClass(/view-split/);
  await expect(page.locator('#theme')).toHaveValue('auto');
});
