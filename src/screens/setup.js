// New game: pick the variant, the opponent and options, then start. Nothing
// happens until "start" is pressed.

import { h, choice } from '../ui/dom.js';
import { topBar, scrollFades, icon as iconEl } from '../ui/layout.js';
import { miniBoard } from '../ui/board.js';
import { go, back } from '../router.js';
import { getPrefs, setPrefs, newGame, unfinishedGame } from '../store.js';
import { CLOCK_ROWS, clockFor } from '../clock.js';
import { VARIANTS, HILL, STANDARD_960, initialState, visibleSquares } from '../engine.js';

// Ways to show the board when two people share one device.
export const VIEWS = [
  ['turn', 'to mover', 'whoever moves is at the bottom.'],
  ['mirror', 'face to face', 'for a phone lying flat between you: each side faces its player.'],
  ['fixed', 'fixed', 'white stays at the bottom.'],
];

// Bot strengths, described by what playing them is like (how each one plays
// is in LEVELS in search.js).
const LEVELS = [
  ['easy', 'easy', 'defends, but lets your mistakes go.'],
  ['normal', 'normal', 'defends and punishes mistakes.'],
  ['hard', 'hard', 'plays to win: finds forced wins.'],
  ['expert', 'expert', 'the strongest: looks furthest ahead.'],
];

// A variant's starting position (from Chess960 back rank `shuffle`, if given),
// with what sets it apart marked: fog as White sees it, the hill, the 8th rank.
function variantPicture(variant, shuffle) {
  const rules = VARIANTS[variant];
  const { board } = initialState({ variant, start: rules.allows960 ? shuffle : null });
  const seen = rules.fog ? visibleSquares(board, 'w') : null;
  return miniBoard({
    pieces: board,
    hidden: seen ? new Set(board.map((_, sq) => sq).filter((sq) => !seen[sq])) : null,
    goals: rules.hill ? new Set(HILL) : rules.race ? new Set([0, 1, 2, 3, 4, 5, 6, 7]) : null,
  });
}

const RESHUFFLE_MS = 2600;

// What can be played, one entry each: every variant, and right after it the
// same variant from a Chess960 back rank where it allows one ("crazyhouse +
// chess960"). New variants, or new mixes, are new entries.
const ENTRIES = Object.entries(VARIANTS).flatMap(([variant, rules]) => [
  { variant, c960: false, name: rules.name },
  ...(rules.allows960 ? [{ variant, c960: true, name: variant === 'standard' ? 'chess960' : rules.name + ' + chess960' }] : []),
]);

// The entries as tiles; pick one. On a phone they are a carousel, one row
// to swipe through (with a mouse: arrows, or drag it); on a wide screen a grid
// of as many to a row as fit, in a box that scrolls once there are more than
// fit. Either way the list never runs on down the page. Each tile shows its
// starting board; a chess960 entry, while chosen, reshuffles its back rank
// every few seconds (each game draws its own).
function variantPicker(saved, onChange) {
  const randomShuffle = () => (STANDARD_960 + 1 + Math.floor(Math.random() * 959)) % 960;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const savedC960 = saved.start === '960' && !!VARIANTS[saved.variant]?.allows960;
  let chosen = ENTRIES.find((e) => e.variant === saved.variant && e.c960 === savedC960) || ENTRIES[0];
  let reshuffler = 0;

  const tiles = ENTRIES.map((entry) => {
    const art = h('span.tile-art', {}, variantPicture(entry.variant, entry.c960 ? randomShuffle() : null));
    const el = h('button.tile', { type: 'button', onclick() {
      if (dragged) return; // the end of a drag, not a tap
      chosen = entry;
      update();
      show(true);
    } }, h('span.tile-name', {}, entry.name), art);
    return { entry, el, art };
  });

  function update(notify = true) {
    tiles.forEach((t) => t.el.setAttribute('aria-pressed', String(t.entry === chosen)));
    clearInterval(reshuffler);
    const t = tiles.find((x) => x.entry === chosen);
    if (chosen.c960 && !still.matches) {
      reshuffler = setInterval(() => t.art.replaceChildren(variantPicture(chosen.variant, randomShuffle())), RESHUFFLE_MS);
    }
    markOutOfView();
    if (notify) onChange?.();
  }
  const grid = scrollFades(h('div.tile-grid.scroll', {}, tiles.map((t) => t.el)));
  const count = h('span.tile-count', { 'aria-hidden': 'true' });
  const step = (by, name, icon) => h('button.icon-btn.tile-step', {
    type: 'button', 'aria-label': name, onclick: () => {
      const next = tiles[currentIndex() + by];
      if (next) centre(next.el, smooth());
    },
  }, iconEl(icon));
  const nav = h('div.tile-nav', {}, step(-1, 'scroll left', 'prev'), count, step(1, 'scroll right', 'next'));

  const smooth = () => (still.matches ? 'auto' : 'smooth');
  function centre(tile, behavior) {
    grid.scrollTo({ left: tile.offsetLeft - (grid.clientWidth - tile.offsetWidth) / 2, behavior });
  }
  // The chosen tile in view: centred in the carousel, or scrolled to in the grid.
  function show(animate = false) {
    const t = tiles.find((x) => x.entry === chosen).el;
    const behavior = animate ? smooth() : 'auto';
    if (grid.scrollWidth > grid.clientWidth) {
      centre(t, behavior);
    } else if (t.offsetTop < grid.scrollTop || t.offsetTop + t.offsetHeight > grid.scrollTop + grid.clientHeight) {
      grid.scrollTo({ top: t.offsetTop - 8, behavior });
    }
  }
  function currentIndex() {
    // Carousel tiles have equal widths and gaps. Measure the span between
    // the first and last centres to keep the counter steady for long lists.
    const first = tiles[0].el;
    const last = tiles.at(-1).el;
    const span = last.offsetLeft - first.offsetLeft;
    if (span <= 0 || grid.scrollWidth <= grid.clientWidth) return 0;
    const offset = grid.scrollLeft + (grid.clientWidth - first.offsetWidth) / 2 - first.offsetLeft;
    return Math.max(0, Math.min(tiles.length - 1, Math.round(offset / span * (tiles.length - 1))));
  }
  function where() {
    count.textContent = `${currentIndex() + 1} / ${tiles.length}`;
    markOutOfView();
  }
  // Whether the chosen tile is scrolled (mostly) out of the box: then the
  // wide layout names it under the grid (style.css), which it otherwise
  // leaves out as a repeat of the filled-in tile.
  function markOutOfView() {
    const t = tiles.find((x) => x.entry === chosen)?.el;
    if (!t) return;
    const x = t.offsetLeft + t.offsetWidth / 2 - grid.scrollLeft, y = t.offsetTop + t.offsetHeight / 2 - grid.scrollTop;
    grid.classList.toggle('chosen-out', x < 0 || x > grid.clientWidth || y < 0 || y > grid.clientHeight);
  }
  grid.addEventListener('scroll', where, { passive: true });
  // A resize can move the chosen tile out of (or into) the box without a scroll.
  const resized = typeof ResizeObserver === 'function' ? new ResizeObserver(where) : null;
  resized?.observe(grid);

  // A mouse can drag the row sideways (a finger already can).
  let drag = null, dragged = false;
  grid.addEventListener('pointerdown', (e) => {
    dragged = false;
    if (e.pointerType !== 'mouse' || e.button !== 0 || grid.scrollWidth <= grid.clientWidth) return;
    drag = { x: e.clientX, left: grid.scrollLeft };
  });
  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', onDragEnd);
  window.addEventListener('pointercancel', onDragEnd);
  function onDragMove(e) {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (Math.abs(dx) > 5) { dragged = true; grid.classList.add('dragging'); }
    if (dragged) grid.scrollLeft = drag.left - dx;
  }
  function onDragEnd() {
    if (!drag) return;
    drag = null;
    grid.classList.remove('dragging');
    setTimeout(() => { dragged = false; }); // after the click that ends the drag
  }

  const el = h('fieldset.choices.tiles', {}, h('legend', {}, 'variant'), grid, nav);
  update(false);
  return {
    el,
    variant: () => chosen.variant,
    c960: () => chosen.c960,
    name: () => chosen.name,
    scroll: () => ({ left: grid.scrollLeft, top: grid.scrollTop }),
    show(scroll) {
      if (scroll) grid.scrollTo(scroll);
      else show();
      where();
    },
    stop() {
      clearInterval(reshuffler);
      resized?.disconnect();
      window.removeEventListener('pointermove', onDragMove);
      window.removeEventListener('pointerup', onDragEnd);
      window.removeEventListener('pointercancel', onDragEnd);
    },
  };
}

export default function setup(_id, draft) {
  const saved = draft?.options ?? getPrefs().setup;

  const variant = variantPicker(saved, () => refresh());
  const variantName = h('strong', { id: 'selected-variant' });
  const guide = h('button.btn', { type: 'button', 'aria-describedby': 'selected-variant', onclick: openGuide }, 'show me how to play');

  const opponent = choice('opponent', [['bot', 'the bot'], ['friend', 'a friend']], saved.opponent, refresh);
  const you = choice('you play', [['w', 'white'], ['b', 'black'], ['random', 'random']], saved.you);
  const level = choice('bot strength', LEVELS.map(([v, label]) => [v, label]), saved.level, refresh);
  const levelNote = h('p.note');
  const botOptions = h('div.setup-group', {}, you.el, level.el, levelNote);
  const view = choice('board view', VIEWS.map(([v, label]) => [v, label]), saved.view, refresh);
  const viewNote = h('p.note');
  const viewGroup = h('div.setup-group', {}, view.el, viewNote);
  const clock = choice('clock', CLOCK_ROWS, saved.clock ?? 'none', refresh);
  const clockNote = h('p.note');
  const friendOptions = h('div.setup-group', {}, viewGroup, clock.el, clockNote);

  const keepNote = unfinishedGame() ? h('p.note', {}, 'your unfinished game stays in past games.') : null;

  function refresh() {
    const vsBot = opponent.value() === 'bot';
    const v = variant.variant();
    // The selected tile can be out of sight while browsing the carousel.
    variantName.textContent = variant.name();
    botOptions.hidden = !vsBot;
    friendOptions.hidden = vsBot;
    // Fog of war between two players always turns the board to the mover.
    viewGroup.hidden = v === 'fog';
    viewNote.textContent = VIEWS.find(([x]) => x === view.value())[2];
    levelNote.textContent = LEVELS.find(([x]) => x === level.value())[2];
    const c = clockFor(clock.value());
    // The button says the time; the one thing it can't say is how the
    // increment meets double moves.
    clockNote.hidden = !c?.inc;
    if (c?.inc) clockNote.textContent = `+${c.inc / 1000} s after every move, so twice for a double move.`;
  }
  refresh();

  function options() {
    return {
      opponent: opponent.value(), you: you.value(), level: level.value(), view: view.value(), clock: clock.value(),
      variant: variant.variant(), start: variant.c960() ? '960' : 'usual',
    };
  }

  function openGuide() {
    const id = variant.variant() + (variant.c960() ? '-960' : '');
    go('variant-guide/' + id, { fromState: {
      options: options(), tiles: variant.scroll(), bodyTop: body.scrollTop, screenTop: el.scrollTop,
    } });
  }

  function start() {
    const picked = options();
    setPrefs({ setup: picked });
    const yourSide = picked.you === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : picked.you;
    const game = newGame({
      variant: picked.variant,
      start: picked.start === '960' ? Math.floor(Math.random() * 960) : null,
      opponent: picked.opponent,
      botSide: yourSide === 'w' ? 'b' : 'w',
      level: picked.level,
      view: picked.variant === 'fog' ? 'turn' : picked.view,
      clock: picked.opponent === 'friend' ? clockFor(picked.clock) : null,
    });
    // Replace this screen in history: going back from the game should not
    // land on a setup form that has already been used.
    go('play/' + game.id, { replace: true });
  }

  const body = scrollFades(h('div.screen-body.scroll', {},
    h('div.setup-group.setup-variant', {}, variant.el, h('div.variant-guide', {}, variantName, guide)),
    h('div.setup-group.setup-options', {}, opponent.el, botOptions, friendOptions)));
  const el = h('section.screen.setup', {},
    topBar({ title: 'new game', onBack: () => back('') }), body,
    h('footer.screen-foot', {},
      keepNote,
      h('button.btn.primary.wide', { type: 'button', onclick: start }, 'start')));
  return {
    el, focus: draft ? guide : null,
    enter() {
      variant.show(draft?.tiles);
      if (draft) {
        body.scrollTop = draft.bodyTop;
        el.scrollTop = draft.screenTop;
      }
    },
    leave: variant.stop,
  };
}
