// Screens live at hash routes (#/, #/play/<id>, ...), so the phone's back
// gesture and the browser's back button move between them like an app.
//
// Each history entry records how many in-app screens are behind it, so the
// on-screen back arrow can use real history when there is some, and jump to a
// sensible parent when the page was opened directly on a deep link.

const routes = {};
let current = null;
let root = null;

export function defineRoutes(table, mountPoint) {
  Object.assign(routes, table);
  root = mountPoint;
  window.addEventListener('popstate', render);
  history.replaceState({ depth: 0 }, '', location.hash || '#/');
  render();
}

const depth = () => history.state?.depth || 0;

export function go(path, { replace = false } = {}) {
  const url = '#/' + path;
  if (replace) history.replaceState({ depth: depth() }, '', url);
  else history.pushState({ depth: depth() + 1 }, '', url);
  render();
}

export function back(parent = '') {
  if (depth() > 0) history.back();
  else go(parent, { replace: true });
}

function render() {
  const [name = '', arg] = location.hash.replace(/^#\/?/, '').split('/');
  const screen = routes[name] || routes[''];
  const previous = current;
  current = null;
  previous?.leave?.();
  const next = screen(arg ? decodeURIComponent(arg) : undefined);
  if (!next) return; // the screen redirected with go(), which rendered already
  current = next;
  root.replaceChildren(next.el);
  next.enter?.();
  // After moving between screens, start keyboard and screen-reader users at
  // the new screen's heading (the button they pressed is gone).
  if (previous) {
    const heading = next.el.querySelector('h1');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }
}
