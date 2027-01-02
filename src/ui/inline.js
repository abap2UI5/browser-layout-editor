// Editing the text of a control where it is: a double-click on the canvas
// opens a field over the control for its text (title, header text, …);
// every keystroke is an edit, Enter or a click elsewhere keeps it, Escape
// takes it back (Shift+Enter: a line of a text that has several). A text bound to an attribute shows that attribute's
// value: the field edits the value (the Data tab's), not the binding.
import { getControl } from '../catalog.js';
import { findNode } from '../model.js';
import { state, commit, undo } from './store.js';
import { $, h, textField, toast, displayType, composing } from './dom.js';
import { frameToPage } from './preview.js';

// the properties that are a control's text, the first it has wins
const TEXT_PROPS = ['text', 'title', 'headerText', 'label', 'placeholder', 'value', 'number', 'intro'];

// the text the control shows: the first of them the node sets (an Input
// with a value shows the value, not its placeholder), else the first the
// control has
export function inlineProp(node) {
  const c = getControl(node.type);
  if (!c || !c.props) return null;
  const has = TEXT_PROPS.filter((p) => c.props[p] && c.props[p].type === 'string');
  return has.find((p) => node.props && node.props[p] && node.props[p].v !== undefined && node.props[p].v !== '') || has[0] || null;
}

let field = null;

export function closeInlineEdit() { close(); }
if (typeof window !== 'undefined') window.addEventListener('resize', () => close());

function close() {
  if (!field) return;
  const f = field;
  field = null;
  f.remove();
}

// `rect`: the control's box in the frame's coordinates
export function openInlineEdit(id, rect) {
  close();
  const hit = findNode(state.design.root, id);
  if (!hit || id === 'root') return;
  const p = inlineProp(hit.node);
  if (!p) { toast(`${displayType(hit.node.type)} has no text to edit here - see Properties`); return; }
  const cur = hit.node.props[p];
  // bound to a text attribute of the class: what the canvas shows there
  // is the attribute's value, and that is what is edited
  const attr = cur && cur.m === 'b' ? state.design.attributes.find((a) => a.name === cur.v) : null;
  const bound = attr && attr.type === 'string' ? attr.name : null;
  if (cur && cur.m !== 's' && !bound) {
    toast(attr ? `${displayType(hit.node.type)}.${p} shows ${attr.name} (${attr.type}) - change its value under Data` : `${displayType(hit.node.type)}.${p} is bound - change it in Properties`);
    return;
  }
  const start = bound ? String(attr.value ?? '') : cur ? cur.v : '';
  const frame = $('#preview').getBoundingClientRect();
  const at = frameToPage(Math.max(0, rect.left), Math.max(0, rect.top));
  let edited = false;
  const input = textField({
    class: 'inline-edit',
    value: start,
    spellcheck: 'true',
    'aria-label': bound ? `Value of ${bound}` : `${displayType(hit.node.type)} ${p}`,
    title: bound ? `The value of ${bound}, which ${displayType(hit.node.type)}.${p} is bound to` : null,
    oninput: (e) => {
      const v = e.target.value;
      // only an edit that changed the design is one Escape takes back
      const rev = state.rev;
      commit((d) => {
        if (bound) { const a = d.attributes.find((x) => x.name === bound); if (a) a.value = v; return; }
        const n = findNode(d.root, id).node;
        if (v !== '') n.props[p] = { m: 's', v }; else delete n.props[p];
      }, { mergeKey: `inline:${id}:${p}`, keepFocus: true });
      if (state.rev !== rev) edited = true;
    },
    onkeydown: (e) => {
      // the keys of an input method that composes a word are its own
      if (composing(e)) return;
      // Ctrl+S and Ctrl+K are the editor's here too, never the browser's
      if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
      if (e.key === 'Enter' && !(e.shiftKey && input.tagName === 'TEXTAREA')) { e.preventDefault(); close(); }
      // Escape: the text as it was - the edit is one undo step, taken back
      else if (e.key === 'Escape') { e.preventDefault(); const back = edited; close(); if (back) undo(); }
    },
    onblur: () => close(),
  });
  const width = Math.max(140, Math.min(rect.width * at.z, frame.right - at.x));
  // wider than a small control at the right edge of a phone: on screen
  input.style.left = `${Math.max(0, Math.min(at.x, window.innerWidth - width - 4))}px`;
  input.style.top = `${at.y}px`;
  input.style.width = `${width}px`;
  input.style.height = `${Math.max(28, Math.min(rect.height * at.z, 44), input.rows ? input.rows * 20 + 12 : 0)}px`;
  document.body.append(input);
  field = input;
  input.focus();
  input.select();
}
