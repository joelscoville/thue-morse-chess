import { h } from './dom.js';

// 24×24 stroke icons.
const ICONS = {
  back: 'M15 5l-7 7 7 7',
  undo: 'M9 7H4V2M4.5 7A8 8 0 1 1 4 13',
  flip: 'M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  first: 'M6 5v14M18 5l-8 7 8 7',
  prev: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  last: 'M18 5v14M6 5l8 7-8 7',
  play: 'M7 4l13 8-13 8z',
  pause: 'M8 5v14M16 5v14',
  close: 'M6 6l12 12M18 6L6 18',
  pen: 'M4 20l4.5-1L19 8.5 15.5 5 5 15.5zM13.5 7l3.5 3.5',
};

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

// `subtitle`, if given, is a smaller second line under the title.
export function topBar({ title, subtitle = null, onBack, actions = [] }) {
  return h('header.topbar', {},
    onBack ? h('button.icon-btn', { type: 'button', onclick: onBack, 'aria-label': 'Back' }, icon('back')) : h('span.icon-spacer'),
    subtitle
      ? h('h1.screen-title.two-line', {}, h('span.title-main', {}, title), h('span.title-sub', {}, subtitle))
      : h('h1.screen-title', {}, title),
    h('div.topbar-actions', {}, actions));
}

// A scrolling box whose edges fade where there is more to scroll to, so a
// line cut off at the edge reads as "more this way". Returns the box.
export function scrollFades(box) {
  const update = () => {
    box.classList.toggle('fade-top', box.scrollTop > 1);
    box.classList.toggle('fade-bottom', box.scrollTop + box.clientHeight < box.scrollHeight - 1);
  };
  box.addEventListener('scroll', update, { passive: true });
  // The box resizes with the window; its contents, when parts are shown or hidden.
  const sizes = new ResizeObserver(update);
  sizes.observe(box);
  for (const child of box.children) sizes.observe(child);
  return box;
}

// A toolbar button: icon above a short label, like an app tab bar.
export function toolButton(iconName, label, onclick, extra = {}) {
  return h('button.tool', { type: 'button', onclick, ...extra }, typeof iconName === 'string' ? icon(iconName) : iconName, h('span', {}, label));
}

// A short message over the board that fades on its own.
export function toaster() {
  const el = h('div.toast', { role: 'status', 'aria-live': 'polite' });
  let timer = 0;
  return {
    el,
    // upsideDown: for the player across the table in face-to-face view.
    show(text, { upsideDown = false } = {}) {
      el.textContent = text;
      el.classList.toggle('upside-down', upsideDown);
      el.classList.add('show');
      clearTimeout(timer);
      timer = setTimeout(() => el.classList.remove('show'), 2400);
    },
  };
}
