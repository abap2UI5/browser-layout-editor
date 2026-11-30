// The device and the zoom of the canvas. A device is the width the VIEW
// gets (Tablet 820px, Phone 390px, Desktop the pane's); the frame on screen
// is that width times the scale. The scale is the zoom chosen - and less,
// when the device is wider than the pane: Tablet on a laptop is still 820px
// to the view, shown smaller, and the bar says so (#fitNote).
//
// The canvas is scaled by a transform from its top left corner, with its
// own size set against it, never by `zoom`: browsers disagree on what a
// percentage inside a zoomed box is. A transform leaves the frame's own
// pixels alone, so a point translates by the one factor canvasScale( ).
import { state } from './store.js';
import { $ } from './dom.js';
import { onPhone } from './phone.js';

export const DEVICES = { '100%': 'Desktop', '820px': 'Tablet', '390px': 'Phone' };

// what the canvas gets for a pane `avail` pixels wide: the width of the
// view (0: the pane's) and the factor it is shown at
export function canvasLayout(device, zoom, avail) {
  const z = Number(zoom) > 0 ? Number(zoom) : 1;
  const px = /^\d+(\.\d+)?px$/.test(device || '') ? parseFloat(device) : 0;
  const scale = px && avail > 0 ? Math.min(z, avail / px) : z;
  return { px, zoom: z, scale, fitted: scale < z };
}

// editor pixels per pixel of the canvas, as it is on screen right now
export function canvasScale() {
  const f = $('#preview');
  const w = f ? f.offsetWidth : 0;
  return (w && f.getBoundingClientRect().width / w) || 1;
}

export function layoutCanvas() {
  const pane = $('#canvasPane');
  const frame = $('#deviceFrame');
  const f = $('#preview');
  if (!pane || !frame || !f) return;
  const cs = getComputedStyle(pane);
  const avail = pane.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  // not on screen (the Code view): laid out when it comes back
  if (!(avail > 0)) return;
  // below 820px the phone is the device, and the bar offers no other
  const phone = onPhone();
  const l = canvasLayout(phone ? '100%' : state.prefs.device, phone ? 1 : state.prefs.zoom, avail);
  frame.style.width = l.px ? `${Math.floor(l.px * l.scale)}px` : '';
  if (l.scale === 1) {
    f.style.transform = '';
    f.style.width = '';
    f.style.height = '';
  } else {
    f.style.transform = `scale(${l.scale})`;
    f.style.width = l.px ? `${l.px}px` : `${100 / l.scale}%`;
    f.style.height = `${100 / l.scale}%`;
  }
  const note = $('#fitNote');
  if (note) {
    const name = DEVICES[state.prefs.device] || state.prefs.device;
    note.hidden = !l.fitted;
    note.textContent = l.fitted ? `${Math.round(l.scale * 100)}% to fit` : '';
    note.title = l.fitted ? `${name} is ${l.px}px wide - wider than the canvas has room for, so it is shown at ${Math.round(l.scale * 100)}%. The view still gets ${l.px}px.` : '';
  }
}

// the pane changes its width (the window, a resizer, Split or Design, the
// phone's layout): the canvas is fitted again
export function wireCanvasLayout() {
  layoutCanvas();
  if (typeof ResizeObserver === 'function') new ResizeObserver(layoutCanvas).observe($('#canvasPane'));
  else window.addEventListener('resize', layoutCanvas);
}
