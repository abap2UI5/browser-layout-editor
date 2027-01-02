// Below 820px the editor shows one pane at a time, as the other abap2UI5
// tools do on a phone (the playground's Code / App, the AI App Builder's
// Chat / App / Code): Controls (the drawer with its own tabs), Design (the
// canvas), Code (the class) and Properties. The pills are the same `.seg`
// as everywhere; the stylesheet hides the panes that are not chosen
// (`.workspace[data-pane]`), so nothing of the design or of the view
// setting changes - wider again, the editor is as it was. A phone held
// sideways is wider than that and has no height for the desk's bars: it
// gets the panes too (the same query as in styles.css).
import { $ } from './dom.js';

export const PHONE = '(max-width: 820px), (max-width: 1000px) and (max-height: 500px)';
export const PANES = [
  { id: 'drawer', name: 'Controls' },
  { id: 'canvas', name: 'Design' },
  { id: 'code', name: 'Code' },
  { id: 'inspector', name: 'Properties' },
];

const media = typeof matchMedia === 'function' ? matchMedia(PHONE) : null;
export const onPhone = () => !!(media && media.matches);

let shown = () => {};

export function showPane(id) {
  if (!PANES.some((p) => p.id === id)) return;
  $('#workspace').dataset.pane = id;
  for (const b of document.querySelectorAll('#phoneTabs [data-pane]')) {
    const on = b.dataset.pane === id;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  shown(id);
}

// `onShow(id)`: a pane came on screen (it may need rendering), whoever
// brought it there - the pills, the palette, a control inserted
export function wirePhoneTabs(onShow) {
  wirePhoneBar();
  const tabs = [...document.querySelectorAll('#phoneTabs [data-pane]')];
  for (const b of tabs) {
    b.addEventListener('click', () => showPane(b.dataset.pane));
  }
  // arrow keys from tab to tab, as a tablist does
  $('#phoneTabs').addEventListener('keydown', (e) => {
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const t = tabs[(next + tabs.length) % tabs.length];
    t.click();
    t.focus();
  });
  // a control inserted from the list: on a phone the design is where it
  // landed, so the Design pane comes forward (a click on the canvas never
  // changes the pane)
  $('#insertList').addEventListener('click', (e) => {
    if (onPhone() && e.target.closest('.ins-item')) showPane('canvas');
  });
  // a problem goes to its control: on a phone to the pane that shows it -
  // before the list takes the click and focuses the property there
  $('#issuesPanel').addEventListener('click', (e) => {
    if (onPhone() && e.target.closest('.issue.at') && !e.target.closest('.fix')) showPane('inspector');
  }, true);
  showPane($('#workspace').dataset.pane || 'canvas');
  shown = onShow;
}

function wirePhoneBar() {
  const { show, close, menu, actions } = phoneSheet(media, 'Layout Editor');
  const settings = $('#appSettings');
  const file = $('#fileMenu');
  const openSettings = () => show('App settings', settings);
  // Preserve the actual inputs (including suggestions, validation, undo and
  // preferences) and put them back in their exact slots at desktop width.
  const history = $('.history');
  const slots = [history, ...settings.querySelectorAll('label')].map((item) => {
    const node = item === history ? history : document.getElementById(item.dataset.field);
    const desktopLabel = node.labels?.[0];
    const slot = document.createComment(node.id || 'history');
    node.before(slot);
    return () => {
      if (desktopLabel) desktopLabel.htmlFor = onPhone() ? '' : node.id;
      if (!onPhone()) slot.after(node);
      else if (node === history) $('.stage-bar').prepend(history);
      else item.append(node);
    };
  });
  const arrange = () => {
    for (const move of slots) move();
    for (const id of ['btnTools', 'btnExport']) {
      const trigger = $('#' + id);
      trigger.setAttribute('aria-haspopup', onPhone() ? 'dialog' : 'menu');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.nextElementSibling.hidden = true;
    }
    file.hidden = true;
    $('#btnFile').setAttribute('aria-expanded', 'false');
  };
  media.addEventListener('change', arrange);
  arrange();
  menu($('#btnTools'), $('#toolMenu'), 'abap2UI5');
  menu($('#btnExport'), $('#exportMenu'), 'Export');
  $('#btnAppSettings').onclick = openSettings;
  $('.phone-more').onclick = () => {
    $('#sheet-class').textContent = $('#className').value;
    $('.sheet-theme').textContent = document.documentElement.dataset.theme || 'system';
    for (const action of actions.querySelectorAll('button')) {
      const source = document.getElementById(action.dataset.action);
      if (source) action.disabled = source.disabled;
    }
    show();
  };
  file.addEventListener('click', () => { if (onPhone()) close(); }, true);
  actions.addEventListener('click', (event) => {
    const action = event.target.closest('button')?.dataset.action;
    if (!action) return;
    if (action === 'settings') return openSettings();
    if (action === 'file') return show('File', file);
    close();
    document.getElementById(action === 'theme' ? 'btnTheme' : action).click();
  });
}
// The sheet borrows live menus so their handlers, disabled states and
// keyboard shortcuts stay in sync with the desktop toolbar.
function phoneSheet(media, title) {
  const sheet = /** @type {HTMLDialogElement} */ (document.querySelector('.phone-sheet'));
  const actions = /** @type {HTMLElement} */ (sheet.querySelector('.sheet-actions'));
  const content = /** @type {HTMLElement} */ (sheet.querySelector('.sheet-content'));
  const heading = /** @type {HTMLElement} */ (sheet.querySelector('h2'));
  let restore = () => {};
  const reset = () => {
    restore();
    restore = () => {};
  };
  const close = () => {
    sheet.close();
    reset();
  };
  function show(label = title, panel = actions, onClose = () => {}) {
    reset();
    heading.textContent = label;
    actions.hidden = panel !== actions;
    if (panel !== actions) {
      const slot = document.createComment('sheet panel');
      panel.replaceWith(slot);
      const hidden = panel.hidden;
      panel.hidden = false;
      content.append(panel);
      restore = () => {
        slot.replaceWith(panel);
        panel.hidden = hidden;
        onClose();
      };
    }
    if (!sheet.open) sheet.showModal();
    else sheet.querySelector('button')?.focus();
    sheet.scrollTop = 0;
  }
  function menu(trigger, panel, label) {
    trigger.addEventListener('click', (event) => {
      if (!media.matches) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      show(label, panel);
    }, true);
    panel.addEventListener('click', (event) => {
      if (sheet.open && event.target.closest('button,a')) close();
    });
  }
  sheet.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  sheet.addEventListener('click', (event) => {
    if (event.target === sheet || (event.target instanceof Element && event.target.closest('[data-action="close"]'))) close();
  });
  media.addEventListener('change', close);
  return { show, close, menu, actions };
}
