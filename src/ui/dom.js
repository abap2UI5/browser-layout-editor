// DOM helpers the panels share: elements from a tag and attributes, the
// toast, a download, the modal dialog, and the labels of a design node.
import { splitType } from '../catalog.js';

export const $ = (sel) => document.querySelector(sel);


export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// the buttons of a switch (Design | Split | Code, Edit | Try, …): the one
// that holds, to the eye and to a screen reader
export function press(buttons, isOn) {
  for (const b of document.querySelectorAll(buttons)) {
    const on = isOn(b);
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  }
}

export function options(values, selected, labels = {}) {
  return values.map((v) => h('option', { value: v, selected: v === selected ? 'selected' : null, text: labels[v] ?? v }));
}

// A key that belongs to an input method (Japanese, Chinese, …) while it
// composes: its Enter takes the word, its Escape drops it - neither is the
// editor's. Safari ends the composition before that key, 229 tells it there.
export const composing = (e) => !!e.isComposing || e.keyCode === 229;

// the field for a text: one line, or several when the text has them - an
// <input> drops the line breaks, and the first letter typed would lose
// them in the design
export function textField(attrs) {
  const lines = String(attrs.value ?? '').split(/\r\n|[\r\n]/).length;
  return h(lines > 1 ? 'textarea' : 'input', lines > 1 ? { rows: Math.min(lines, 6), ...attrs } : attrs);
}

let toastTimer = null;
let toastEl = null;

// The toast's element, where it can be seen: an open dialog lies over
// everything else of the page and makes it inert, so what goes wrong in a
// dialog is said inside it - and goes back to the page with its end.
function toastBox() {
  const t = toastEl ||= $('#toast');
  const dlg = document.querySelector('dialog[open]');
  if (dlg && t.parentNode !== dlg) {
    dlg.append(t);
    dlg.addEventListener('close', () => { if (t.parentNode !== document.body) document.body.append(t); }, { once: true });
  }
  return t;
}

// The bar's status line (index.html, #statusText): what was last done, in
// one muted line - the place every abap2UI5 tool says it. A toast is the
// transient echo of it: everything a toast says lands here too.
export function setStatus(text) {
  const el = document.getElementById('statusText');
  if (!el) return;
  el.textContent = text || '';
  el.title = text || '';
}

// `action`: { label, run } - a button in the toast, which then stays
// longer
export function toast(text, action) {
  const t = toastBox();
  setStatus(text);
  t.replaceChildren(text);
  t.classList.remove('error');
  t.setAttribute('role', 'status');
  if (action) t.append(h('button', { class: 'toast-action', onclick: () => { t.classList.remove('show'); action.run(); } }, action.label));
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), action ? 6000 : 2200);
}

// what went wrong stays until it is read: closed by its button, or
// replaced by the next message
export function toastError(text) {
  const t = toastBox();
  setStatus(text);
  t.replaceChildren(h('span', { text }), h('button', { class: 'toast-close', 'aria-label': 'Close', title: 'Close', onclick: () => t.classList.remove('show') }, '✕'));
  t.classList.add('show', 'error');
  t.setAttribute('role', 'alert');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 20000);
}

export function download(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}


export function dialog(title, body, buttons) {
  const dlg = $('#dlg');
  dlg.replaceChildren(h('header', { id: 'dlgTitle', text: title }), h('div', { class: 'body' }, body),
    h('footer', {}, buttons.map((b) => h('button', { class: b.primary ? 'primary' : '', onclick: () => { if (b.action() !== false) dlg.close(); } }, b.text))));
  dlg.showModal();
}

// A question in the editor's own dialog instead of the browser's
// confirm( ): resolves with the `value` of the button pressed, or null
// when the dialog is closed (Escape) - buttons: [{ text, value, primary }]
export function choose(title, text, buttons) {
  return new Promise((resolve) => {
    const dlg = $('#dlg');
    let answer = null;
    const body = h('div', {}, (Array.isArray(text) ? text : [text]).map((t) => (t instanceof Node ? t : h('p', { text: t }))));
    dlg.replaceChildren(h('header', { id: 'dlgTitle', text: title }), h('div', { class: 'body' }, body),
      h('footer', {}, buttons.map((b) => h('button', { class: b.primary ? 'primary' : b.danger ? 'danger' : '', 'data-value': String(b.value), onclick: () => { answer = b.value; dlg.close(); } }, b.text))));
    dlg.addEventListener('close', () => resolve(answer), { once: true });
    // asked from inside a dialog: the question takes its place
    if (!dlg.open) dlg.showModal();
    const primary = dlg.querySelector('footer .primary');
    if (primary) primary.focus();
  });
}

export function rememberFocus(box) {
  const a = document.activeElement;
  if (!a || !box.contains(a) || !a.dataset.focus) return null;
  return { key: a.dataset.focus, start: a.selectionStart, end: a.selectionEnd };
}

export function restoreFocus(box, f) {
  if (!f) return;
  const el = box.querySelector(`[data-focus="${CSS.escape(f.key)}"]`);
  if (!el) return;
  el.focus();
  try { if (f.start != null) el.setSelectionRange(f.start, f.end); } catch { /* number/date inputs */ }
}

export function displayType(type) {
  return splitType(type).name;
}

export function nodeLabel(node) {
  const p = node.props || {};
  const show = p.text || p.title || p.headerText || p.placeholder || p.value || p.key;
  if (!show || show.v === undefined || show.v === '') return '';
  if (show.m === 's') return show.v;
  if (show.m === 'b') return `@${show.v}`;
  if (show.m === 'f') return `#${show.v}`;
  return show.v;
}
