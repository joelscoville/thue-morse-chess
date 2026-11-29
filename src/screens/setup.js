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

// A tile: a name over a picture. `pressed` for a choice or an on/off switch.
const tile = (name, art, pressed, onclick) =>
  h('button.tile', { type: 'button', 'aria-pressed': String(pressed), onclick }, h('span.tile-name', {}, name), art);

// The variants as tiles (as many to a row as fit), which combine: chess960
// goes on top of any variant that allows it, so "crazyhouse + chess960". The
// engine plays one rules variant at a time, so picking one turns off the
// others, and picking anything turns off what it can't go with; picking a
// chosen variant again turns it off ("standard" is none). Each tile shows
// its starting board; chess960's shows the chosen variant from a shuffled
// back rank (each game draws its own). Returns { el, variant(), c960() };
// onChange() after every pick.
function variantPicker(saved, onChange) {
  let variant = VARIANTS[saved.variant] ? saved.variant : 'standard';
  let c960 = saved.start === '960' && !!VARIANTS[variant].allows960;
  const shuffle = (STANDARD_960 + 1 + Math.floor(Math.random() * 959)) % 960;

  const tiles = Object.entries(VARIANTS).map(([v, rules]) => ({
    v,
    el: tile(rules.name, h('span.tile-art', {}, variantPicture(v, null)), false, () => {
      variant = v === variant ? 'standard' : v;
      if (!VARIANTS[variant].allows960) c960 = false;
      update();
    }),
  }));
  const art960 = h('span.tile-art');
  const tile960 = tile('chess960', art960, false, () => {
    c960 = !c960;
    if (c960 && !VARIANTS[variant].allows960) variant = 'standard';
    update();
  });
  const picked = h('p.variant-pick', { 'aria-live': 'polite' });

  let drawn = null;
  function update(notify = true) {
    tiles.forEach((t) => t.el.setAttribute('aria-pressed', String(t.v === variant)));
    tile960.setAttribute('aria-pressed', String(c960));
    const under = VARIANTS[variant].allows960 ? variant : 'standard';
    if (drawn !== under) art960.replaceChildren(variantPicture((drawn = under), shuffle));
    picked.textContent = variant === 'standard' && c960 ? 'chess960'
      : VARIANTS[variant].name + (c960 ? ' + chess960' : '');
    if (notify) onChange?.();
  }
  const el = h('fieldset.choices.tiles', {},
    h('legend', {}, 'variant'),
    h('div.tile-grid', {}, tiles.map((t) => t.el), tile960),
    picked);
  update(false);
  return { el, variant: () => variant, c960: () => c960 };
}

export default function setup() {
  const saved = getPrefs().setup;

  const variant = variantPicker(saved, () => refresh());
  const variantNote = h('p.note');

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
    // A line for each part of the mix.
    variantNote.textContent = [
      v !== 'standard' || !variant.c960() ? VARIANT_NOTES[v] : null,
      variant.c960() ? C960_NOTE : null,
      v === 'fog' && !vsBot ? FOG_FRIEND_NOTE : null,
    ].filter(Boolean).join(' ');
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
      variant: variant.variant(), start: variant.c960() ? '960' : 'usual',
    };
    setPrefs({ setup: picked });
    const yourSide = picked.you === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : picked.you;
    const game = newGame({
      variant: picked.variant,
      start: variant.c960() ? Math.floor(Math.random() * 960) : null,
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
      h('div.setup-group.setup-variant', {}, variant.el, variantNote),
      h('div.setup-group.setup-options', {}, opponent.el, botOptions, friendOptions))),
    h('footer.screen-foot', {},
      keepNote,
      h('button.btn.primary.wide', { type: 'button', onclick: start }, 'start')));
  return { el };
}
