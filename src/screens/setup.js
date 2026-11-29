// New game: pick the opponent and options, then start. Nothing happens until
// "start" is pressed.

import { h, choice } from '../ui/dom.js';
import { topBar } from '../ui/layout.js';
import { go, back } from '../router.js';
import { getPrefs, setPrefs, newGame, unfinishedGame } from '../store.js';
import { CLOCK_ROWS, clockFor } from '../clock.js';
import { VARIANTS } from '../engine.js';

// Ways to show the board when two people share one device.
export const VIEWS = [
  ['turn', 'to mover', 'the board turns so whoever moves is at the bottom.'],
  ['mirror', 'face to face', 'for a phone lying flat between you: the far player’s pieces and info face them.'],
  ['fixed', 'fixed', 'white stays at the bottom.'],
];

// Bot strengths, described by what playing them is like (how each one plays
// is in LEVELS in search.js).
const LEVELS = [
  ['easy', 'easy', 'defends well but lets your mistakes go: good for getting to grips with the variant.'],
  ['normal', 'normal', 'defends as well as easy and punishes mistakes, but doesn’t chase a forced win.'],
  ['hard', 'hard', 'plays to win: finds forced wins a few moves ahead.'],
  ['expert', 'expert', 'the strongest: searches as far ahead as it can in its time.'],
];

// Variants, played on top of the Thue–Morse turn order, as rows of a grid.
// Each note says what changes (and how it meets double moves).
const VARIANT_ROWS = [
  [['standard', 'standard'], ['crazyhouse', 'crazyhouse']],
  [['koth', 'king of the hill'], ['fog', 'fog of war']],
  [['horde', 'horde'], ['racing', 'racing kings']],
];
const VARIANT_NOTES = {
  standard: 'the rules from how to play.',
  crazyhouse: 'pieces you capture join your side: drop one on an empty square instead of moving. a piece dropped on the first of two moves can’t move on the second.',
  koth: 'also win by ending your turn with your king on one of the four centre squares.',
  fog: 'you only see the squares your pieces can reach. there is no check: any move is allowed, and taking the king wins.',
  horde: 'white has 36 pawns and no king, and wins by taking the king; black wins by taking every white piece. pawns on the first rank can move two squares.',
  racing: 'no pawns and no checks: race your king to the 8th rank. get there on the first move of a pair, and the other side has one move to get there too and draw.',
};
const STARTS = [['usual', 'usual'], ['960', 'chess960']];

export default function setup() {
  const saved = getPrefs().setup;

  const variant = choice('variant', VARIANT_ROWS, saved.variant, refresh);
  const variantNote = h('p.note');
  const startPos = choice('starting position', STARTS, saved.start, refresh);
  const startNote = h('p.note', {}, 'the back rank is shuffled, the same for both sides (one of 960 setups). castle by moving the king onto its rook.');
  const startGroup = h('div.setup-group', {}, startPos.el, startNote);
  const variantGroup = h('div.setup-group', {}, variant.el, variantNote, startGroup);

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

  const unfinished = unfinishedGame();
  const keepNote = unfinished
    ? h('p.note', {}, 'your unfinished game stays in past games.')
    : null;

  function refresh() {
    const vsBot = opponent.value() === 'bot';
    const v = variant.value();
    variantNote.textContent = VARIANT_NOTES[v] + (v === 'fog' && !vsBot ? ' pass the device between turns.' : '');
    startGroup.hidden = !VARIANTS[v].allows960;
    startNote.hidden = startPos.value() !== '960';
    botOptions.hidden = !vsBot;
    friendOptions.hidden = vsBot;
    // Fog of war between two players always turns the board to the mover.
    viewGroup.hidden = v === 'fog';
    viewNote.textContent = VIEWS.find(([v]) => v === view.value())[2];
    levelNote.textContent = LEVELS.find(([v]) => v === level.value())[2];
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
    const c960 = VARIANTS[picked.variant].allows960 && picked.start === '960';
    const game = newGame({
      variant: picked.variant,
      start: c960 ? Math.floor(Math.random() * 960) : null,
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
    h('div.screen-body.scroll', {}, variantGroup, opponent.el, botOptions, friendOptions),
    h('footer.screen-foot', {},
      keepNote,
      h('button.btn.primary.wide', { type: 'button', onclick: start }, 'start')));
  return { el };
}
