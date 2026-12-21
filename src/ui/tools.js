// Project links and tools, from PROJECTS and TOOLS in src/family.js: the menu behind the
// tool's name in the bar, and the "Open in" section of the Export menu. The
// list is the playground's, byte for byte - nothing about the tools is
// written here.
import { PROJECTS, TOOLS, PLAYGROUND_ROOT, toolUrl } from '../family.js';
import { $, h } from './dom.js';

const HERE = 'layout';

export function fillToolMenu() {
  const menu = $('#toolMenu');
  menu.replaceChildren(
    ...PROJECTS.map((t) => {
      const href = !t.id ? t.href : t.id === HERE ? './' : toolUrl(t.id, PLAYGROUND_ROOT);
      const a = h('a', { href, 'data-tool': t.id }, projectIcon(t.icon), h('b', { text: t.name }));
      if (t.id && t.id !== HERE) {
        a.target = '_blank';
        a.rel = 'noopener';
      }
      if (t.id === HERE) {
        a.setAttribute('aria-current', 'page');
        // the tool on screen: going to it again would only reload the editor
        a.addEventListener('click', (e) => e.preventDefault());
      }
      return a;
    }));
}

// `open(id)`: hands the class to the tool `id` (src/ui/files.js)
export function fillOpenIn(open) {
  $('#openInList').replaceChildren(...TOOLS.filter((t) => t.id !== HERE).map((t) => h('button', {
    role: 'menuitem',
    'data-open-in': t.id,
    title: t.blurb,
    onclick: () => open(t.id),
  }, t.name)));
}

/** @param {string} d */
function projectIcon(d) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}
