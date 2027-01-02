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

test('the command palette says which entry Enter runs', async ({ designer: page }) => {
  await page.keyboard.press('Control+k');
  const field = page.getByRole('combobox', { name: 'Command' });
  await expect(field).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const id = await field.getAttribute('aria-activedescendant');
  await expect(page.locator(`[id="${id}"]`)).toHaveAttribute('aria-selected', 'true');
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
