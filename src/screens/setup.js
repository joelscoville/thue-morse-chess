// New game: pick the opponent and options, then start. Nothing happens until
// "start" is pressed.

import { h, choice } from '../ui/dom.js';
import { topBar } from '../ui/layout.js';
import { go, back } from '../router.js';
import { getPrefs, setPrefs, newGame, unfinishedGame } from '../store.js';
import { CLOCK_ROWS, clockFor } from '../clock.js';

// Ways to show the board when two people share one device.
export const VIEWS = [
  ['turn', 'to mover', 'the board turns so whoever moves is at the bottom.'],
  ['mirror', 'face to face', 'for a phone lying flat between you: the far player’s pieces and info face them.'],
  ['fixed', 'fixed', 'white stays at the bottom.'],
];

// Bot strengths, described by what playing them is like (how each one plays
// is in LEVELS in search.js).
const LEVELS = [
  ['easy', 'easy', 'plays solidly but keeps the game going: good for getting to grips with the variant.'],
  ['normal', 'normal', 'keeps things balanced and sometimes misses a double-move attack.'],
  ['hard', 'hard', 'plays to win and rarely misses a double-move attack.'],
  ['expert', 'expert', 'the strongest: searches several turns ahead.'],
];

export default function setup() {
  const saved = getPrefs().setup;

  const opponent = choice('opponent', [['bot', 'the bot'], ['friend', 'a friend']], saved.opponent, refresh);
  const you = choice('you play', [['w', 'white'], ['b', 'black'], ['random', 'random']], saved.you);
  const level = choice('bot strength', LEVELS.map(([v, label]) => [v, label]), saved.level, refresh);
  const levelNote = h('p.note');
  const botOptions = h('div.setup-group', {}, you.el, level.el, levelNote);
  const view = choice('board view', VIEWS.map(([v, label]) => [v, label]), saved.view, refresh);
  const viewNote = h('p.note');
  const clock = choice('clock', CLOCK_ROWS, saved.clock ?? 'none', refresh);
  const clockNote = h('p.note');
  const friendOptions = h('div.setup-group', {}, view.el, viewNote, clock.el, clockNote);

  const unfinished = unfinishedGame();
  const keepNote = unfinished
    ? h('p.note', {}, 'your unfinished game stays in past games.')
    : null;

  function refresh() {
    const vsBot = opponent.value() === 'bot';
    botOptions.hidden = !vsBot;
    friendOptions.hidden = vsBot;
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
    const picked = { opponent: opponent.value(), you: you.value(), level: level.value(), view: view.value(), clock: clock.value() };
    setPrefs({ setup: picked });
    const yourSide = picked.you === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : picked.you;
    const game = newGame({
      opponent: picked.opponent,
      botSide: yourSide === 'w' ? 'b' : 'w',
      level: picked.level,
      view: picked.view,
      clock: picked.opponent === 'friend' ? clockFor(picked.clock) : null,
    });
    // Replace this screen in history: going back from the game should not
    // land on a setup form that has already been used.
    go('play/' + game.id, { replace: true });
  }

  const el = h('section.screen.setup', {},
    topBar({ title: 'new game', onBack: () => back('') }),
    h('div.screen-body.scroll', {}, opponent.el, botOptions, friendOptions),
    h('footer.screen-foot', {},
      keepNote,
      h('button.btn.primary.wide', { type: 'button', onclick: start }, 'start')));
  return { el };
}
