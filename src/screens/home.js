import { h } from '../ui/dom.js';
import { go } from '../router.js';
import { ambientGame } from '../ui/ambient.js';
import { getPrefs, listGames, unfinishedGame } from '../store.js';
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

// The first thing anyone sees: the name, and in one line what it changes,
// put in terms of chess everyone knows. Someone new is pointed to the short
// guided intro first. Behind it all, faintly, a game plays itself.
export default function home() {
  const unfinished = unfinishedGame();
  const saved = listGames().length;
  const newcomer = !saved && !getPrefs().learnSeen;
  const ambient = ambientGame();

  const item = (label, detail, onclick, primary = false) =>
    h('button.menu-item', { type: 'button', onclick, class: primary ? 'primary' : '' },
      h('span.menu-label', {}, label),
      detail ? h('span.menu-detail', {}, detail) : null);
  const learn = item('how to play', 'a minute, hands on', () => go('learn'), newcomer);

  const el = h('section.screen.home', {},
    ambient.el,
    h('div.hero', {},
      h('h1.title', {}, 'thue–morse', h('br'), 'chess'),
      h('p.hook', {}, 'chess where white doesn’t always go first.')),
    h('nav.menu', { 'aria-label': 'Main menu' },
      newcomer && learn,
      unfinished && item('continue', continueDetail(unfinished), () => go('play/' + unfinished.id), true),
      item('new game', null, () => go('new'), !unfinished && !newcomer),
      !newcomer && learn,
      saved ? item('past games', String(saved), () => go('games')) : null));
  return { el, enter: ambient.start, leave: ambient.stop };
}

// "vs bot · hard · move 7", with the variant on a line of its own above.
function continueDetail(game) {
  const { title, subtitle } = gameTitle(game);
  const move = ' · move ' + (game.moves.length + 1);
  return subtitle ? [title, h('br'), subtitle + move] : title + move;
}
