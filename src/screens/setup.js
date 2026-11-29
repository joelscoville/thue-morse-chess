// New game: pick the variant, the opponent and options, then start. Nothing
// happens until "start" is pressed.

import { h, choice } from '../ui/dom.js';
import { topBar, scrollFades } from '../ui/layout.js';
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

// Variants, played on top of the Thue–Morse turn order: what each changes, in
// a line. (The finer points show up in the game when they matter.)
const VARIANT_NOTES = {
  standard: 'thue–morse turns; everything else as in how to play.',
  crazyhouse: 'pieces you capture join your side: drop one on an empty square instead of moving.',
  koth: 'also win by ending your turn with your king on a centre square.',
  fog: 'you only see what your pieces can reach. no check: just take the king.',
  horde: 'white has 36 pawns and no king. black wins by taking them all.',
  racing: 'no pawns, no checks. first king to the top rank wins.',
};
const C960_NOTE = 'the back rank is shuffled, the same for both sides. castle by moving the king onto a rook.';
const FOG_FRIEND_NOTE = 'pass the device between turns.';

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

// The variants as a grid of tiles, each with its starting board. Works like
// choice() in dom.js: { el, value() }, onChange(value) on a pick.
function variantTiles(value, onChange) {
  let current = VARIANTS[value] ? value : 'standard';
  const tiles = Object.entries(VARIANTS).map(([v, rules]) => {
    const art = h('span.tile-art');
    const el = h('button.tile', {
      type: 'button',
      'aria-pressed': String(v === current),
      onclick: () => {
        current = v;
        tiles.forEach((t) => t.el.setAttribute('aria-pressed', String(t.v === v)));
        onChange(v);
      },
    }, h('span.tile-name', {}, rules.name), art);
    return { v, el, art };
  });
  return {
    el: h('fieldset.choices.tiles', {}, h('legend', {}, 'variant'), h('div.tile-grid', {}, tiles.map((t) => t.el))),
    value: () => current,
    // Each tile's board, from back rank `shuffle` where the variant allows one.
    draw(shuffle) {
      for (const t of tiles) t.art.replaceChildren(variantPicture(t.v, shuffle));
    },
  };
}

export default function setup() {
  const saved = getPrefs().setup;

  const variant = variantTiles(saved.variant, refresh);
  const startPos = choice('back rank', [['usual', 'usual'], ['960', 'chess960']], saved.start, refresh);
  const variantNote = h('p.note');
  const startNote = h('p.note', {}, C960_NOTE);
  const startGroup = h('div.setup-group', {}, startPos.el, startNote);
  // The shuffle the tiles show while chess960 is chosen (each game draws its own).
  const shuffle = (STANDARD_960 + 1 + Math.floor(Math.random() * 959)) % 960;
  let drawnWith;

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

  const is960 = () => VARIANTS[variant.value()].allows960 && startPos.value() === '960';

  function refresh() {
    const vsBot = opponent.value() === 'bot';
    const v = variant.value();
    const pictureShuffle = startPos.value() === '960' ? shuffle : null;
    if (pictureShuffle !== drawnWith) variant.draw((drawnWith = pictureShuffle));
    variantNote.textContent = VARIANT_NOTES[v] + (v === 'fog' && !vsBot ? ' ' + FOG_FRIEND_NOTE : '');
    startGroup.hidden = !VARIANTS[v].allows960;
    startNote.hidden = !is960();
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

  function start() {
    const picked = {
      opponent: opponent.value(), you: you.value(), level: level.value(), view: view.value(), clock: clock.value(),
      variant: variant.value(), start: startPos.value(),
    };
    setPrefs({ setup: picked });
    const yourSide = picked.you === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : picked.you;
    const game = newGame({
      variant: picked.variant,
      start: is960() ? Math.floor(Math.random() * 960) : null,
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

  const el = h('section.screen.setup', {},
    topBar({ title: 'new game', onBack: () => back('') }),
    scrollFades(h('div.screen-body.scroll', {},
      h('div.setup-group.setup-variant', {}, variant.el, variantNote, startGroup),
      h('div.setup-group.setup-options', {}, opponent.el, botOptions, friendOptions))),
    h('footer.screen-foot', {},
      keepNote,
      h('button.btn.primary.wide', { type: 'button', onclick: start }, 'start')));
  return { el };
}
