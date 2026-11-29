import { h } from '../ui/dom.js';
import { go } from '../router.js';
import { ambientGame } from '../ui/ambient.js';
import { LESSONS } from './learn.js';
import { listGames, unfinishedGame } from '../store.js';
import { sideAt } from '../engine.js';
import { clockLabel } from '../clock.js';
import { variantLabel } from '../notation.js';

// Who plays whom: "vs bot · normal", "two players · 3 + 2".
export function describeOpponent(game) {
  return game.opponent === 'friend'
    ? 'two players' + (game.clock ? ' · ' + clockLabel(game.clock) : '')
    : 'vs bot · ' + game.level;
}

// Which variant (if not standard chess) and who plays whom, for menus and lists.
// `number` adds which Chess960 setup it was.
export function describeGame(game, { number = false } = {}) {
  const variant = variantLabel(game, { number });
  return variant ? variant + ' · ' + describeOpponent(game) : describeOpponent(game);
}

// A game screen's title: the variant above who plays whom, or for standard
// chess just who plays whom.
export function gameTitle(game) {
  const variant = variantLabel(game);
  return variant ? { title: variant, subtitle: describeOpponent(game) } : { title: describeOpponent(game) };
}

// The first thing anyone sees, so it says what the game is: the turn order
// (and how the sequence is made), what follows from it, and why it's fair.
// Behind it, faintly, a game plays itself.
export default function home() {
  const unfinished = unfinishedGame();
  const saved = listGames().length;
  const ambient = ambientGame();

  const item = (label, detail, onclick, primary = false) =>
    h('button.menu-item', { type: 'button', onclick, class: primary ? 'primary' : '' },
      h('span.menu-label', {}, label),
      detail ? h('span.menu-detail', {}, detail) : null);

  const point = (head, text) => h('li', {}, h('strong', {}, head), ' ', text);

  const el = h('section.screen.home', {},
    ambient.el,
    h('div.hero', {},
      h('h1.title', {}, 'thue–morse chess'),
      h('p.lede', {}, 'normal chess with one change: the turns follow the ', h('span.nowrap', {}, 'thue–morse'), ' sequence.'),
      sequenceArt(),
      h('ul.points', {},
        point('double moves.', 'sometimes a side moves twice in a row.'),
        point('take the king to win.', 'check with your first move, take the king with your second.'),
        point('fair.', 'in chess, moving first is an edge. here every pair of turns has one move each, so neither side gets ahead.'))),
    h('nav.menu', { 'aria-label': 'Main menu' },
      unfinished && item('continue', continueDetail(unfinished), () => go('play/' + unfinished.id), true),
      item('new game', null, () => go('new'), !unfinished),
      item('how to play', LESSONS.length + ' short lessons', () => go('learn')),
      saved ? item('past games', String(saved), () => go('games')) : null));
  return { el, enter: ambient.start, leave: ambient.stop };
}

// "vs bot · hard · move 7", with the variant on a line of its own above.
function continueDetail(game) {
  const { title, subtitle } = gameTitle(game);
  const move = ' · move ' + (game.moves.length + 1);
  return subtitle ? [title, h('br'), subtitle + move] : title + move;
}

// How the sequence is made, row by row: start with white; each row is the
// one above, then the same again with the colours swapped (marked).
function sequenceArt() {
  const rows = [1, 2, 4, 8, 16].map((length, r) =>
    h('div.tm-row', { style: { animationDelay: r * 300 + 'ms' } },
      Array.from({ length }, (_, n) =>
        h('span.tm-cell', { class: sideAt(n) + (r > 0 && n >= length / 2 ? ' swapped' : '') }))));
  return h('figure.tm-build', {},
    h('div.tm-rows', { role: 'img', 'aria-label': 'white, black, black, white, black, white, white, black, and so on' }, rows),
    h('figcaption.tm-caption', {}, 'start with white. then keep adding a copy with the colours swapped (underlined).'));
}
