// Screens live at hash routes (#/, #/play/<id>, ...), so the phone's back
// gesture and the browser's back button move between them like an app.
//
// Each history entry records how many in-app screens are behind it, so the
// on-screen back arrow can use real history when there is some, and jump to a
// sensible parent when the page was opened directly on a deep link.

import { h } from './ui/dom.js';

const routes = {};
let current = null;
let root = null;

export function defineRoutes(table, mountPoint) {
  Object.assign(routes, table);
  root = mountPoint;
  window.addEventListener('popstate', render);
  history.replaceState({ depth: 0, ...history.state }, '', location.hash || '#/');
  render();
}

const depth = () => history.state?.depth || 0;

export function go(path, { replace = false, fromState } = {}) {
  const url = '#/' + path;
  if (fromState !== undefined) history.replaceState({ ...history.state, screen: fromState }, '');
  if (replace) history.replaceState({ depth: depth() }, '', url);
  else history.pushState({ depth: depth() + 1 }, '', url);
  render();
}

export function back(parent = '') {
  if (depth() > 0) history.back();
  else go(parent, { replace: true });
}

const failed = () => ({
  el: h('section.screen.failed', {},
    h('h1.screen-title', {}, 'this screen couldn’t open'),
    h('button.btn.primary', { type: 'button', onclick: () => go('', { replace: true }) }, 'home')),
});

function render() {
  const [name = '', arg] = location.hash.replace(/^#\/?/, '').split('/');
  const screen = routes[name] || routes[''];
  const previous = current;
  current = null;
  previous?.leave?.();
  let next;
  try {
    next = screen(arg ? decodeURIComponent(arg) : undefined, history.state?.screen);
  } catch (err) {
    // A screen that can't be shown (say, a saved game that no longer loads)
    // gets a way home, not a blank page.
    console.error(err);
    next = failed();
  }
  if (!next) return; // the screen redirected with go(), which rendered already
  current = next;
  root.replaceChildren(next.el);
  next.enter?.();
  // Focus the heading on arrival, or restore a control on return.
  if (previous) {
    const heading = next.el.querySelector('h1');
    if (heading) heading.tabIndex = -1;
    (next.focus || heading)?.focus({ preventScroll: true });
  }
}
