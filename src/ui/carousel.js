// A row of cards to swipe through; the card in the middle is the choice.
// Tapping a card (or the arrows, with a mouse) brings it to the middle, and
// with the keyboard the cards are radio buttons: arrows move the choice.
//
// items: [{ value, title, art, description }]: art is a node drawn under the
// title; description, a node with the card's longer description for screen
// readers (the caller may change its text).
// The card in the middle is marked as it passes; onChange(value) is called
// once the cards come to rest, so what it updates doesn't jump about mid-swipe.
// Returns { el, value() }.

import { h } from './dom.js';
import { icon } from './layout.js';

let ids = 0;
const SETTLE_MS = 120;

export function carousel({ label, items, value, onChange }) {
  const id = 'carousel-' + ++ids;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let index = -1;
  let reported = null; // the value onChange last gave
  // A card being scrolled to on purpose: the choice stays on it while the
  // cards in between pass the middle, until the scroll settles or the user
  // takes over with a swipe.
  let pinned = null;
  let settle = 0;

  const cards = items.map((item, i) => h('button.card', {
    type: 'button',
    role: 'radio',
    'aria-label': item.title,
    'aria-describedby': item.description ? `${id}-${i}` : null,
    onclick: () => pick(i),
  },
    h('span.card-title', {}, item.title), item.art, h('span.card-mark', { 'aria-hidden': 'true' }, '✓ selected'),
    item.description ? h('span.visually-hidden', { id: `${id}-${i}` }, item.description) : null));

  const track = h('div.carousel-track', { role: 'radiogroup', 'aria-labelledby': id + '-label', onkeydown: onKey }, cards);
  const count = h('span.carousel-count', { 'aria-hidden': 'true' });
  const thumb = h('span.carousel-thumb');
  const step = (by, name) => h('button.icon-btn.carousel-step', {
    type: 'button', 'aria-label': name, tabindex: '-1', onclick: () => pick(index + by),
  }, icon(by < 0 ? 'prev' : 'next'));

  const el = h('div.carousel', { style: { '--count': items.length } },
    h('div.carousel-head', {},
      h('span.carousel-label', { id: id + '-label' }, label),
      step(-1, 'previous'), count, step(1, 'next')),
    track,
    h('div.carousel-bar', { 'aria-hidden': 'true' }, thumb));

  // Mark card i as the choice.
  function show(i) {
    if (i === index) return;
    index = i;
    cards.forEach((c, k) => {
      c.setAttribute('aria-checked', String(k === i));
      c.tabIndex = k === i ? 0 : -1;
    });
    count.textContent = `${i + 1} / ${items.length}`;
    thumb.style.transform = `translateX(${i * 100}%)`;
  }

  // The cards are at rest: the one in the middle is the choice. Focus that
  // was on a card follows it, rather than staying on one swiped out of sight.
  function settled() {
    pinned = null;
    show(nearest());
    if (track.contains(document.activeElement) && document.activeElement !== cards[index]) {
      cards[index].focus({ preventScroll: true });
    }
    if (items[index].value !== reported) {
      reported = items[index].value;
      onChange?.(reported);
    }
  }

  const centreOf = (c) => c.offsetLeft + c.offsetWidth / 2;
  function scrollTo(i, smooth) {
    track.scrollTo({ left: centreOf(cards[i]) - track.clientWidth / 2, behavior: smooth && !reducedMotion.matches ? 'smooth' : 'auto' });
  }
  function nearest() {
    const mid = track.scrollLeft + track.clientWidth / 2;
    let best = 0;
    cards.forEach((c, k) => { if (Math.abs(centreOf(c) - mid) < Math.abs(centreOf(cards[best]) - mid)) best = k; });
    return best;
  }

  function pick(i) {
    i = Math.max(0, Math.min(items.length - 1, i));
    show(i);
    if (i === nearest()) {
      settled();
      return;
    }
    pinned = i;
    scrollTo(i, true);
  }

  track.addEventListener('scroll', () => {
    if (pinned === null) show(nearest());
    clearTimeout(settle);
    settle = setTimeout(settled, SETTLE_MS);
  }, { passive: true });
  // A swipe across the cards takes over from a scroll started by pick() (a
  // vertical wheel over them, scrolling the page, doesn't).
  track.addEventListener('touchstart', () => { pinned = null; }, { passive: true });
  track.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) pinned = null;
  }, { passive: true });

  function onKey(e) {
    const to = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    pick(to);
    cards[index].focus({ preventScroll: true });
  }

  // Centre the choice once the track has a width, and again when the width
  // changes (rotating the phone); not for height changes, which a phone's
  // toolbars make in the middle of a swipe.
  let width = 0;
  new ResizeObserver(() => {
    if (track.clientWidth === width) return;
    width = track.clientWidth;
    scrollTo(index, false);
  }).observe(track);

  show(Math.max(0, items.findIndex((item) => item.value === value)));
  reported = items[index].value;
  return { el, value: () => items[index].value };
}
