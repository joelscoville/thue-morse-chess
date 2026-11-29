import { h } from '../ui/dom.js';
import { go } from '../router.js';
import { getPrefs, listGames, unfinishedGame } from '../store.js';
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

export default function home() {
  if (!getPrefs().introSeen) {
    go('learn', { replace: true });
    return null;
  }
  const unfinished = unfinishedGame();
  const saved = listGames().length;

  const item = (label, detail, onclick, primary = false) =>
    h('button.menu-item', { type: 'button', onclick, class: primary ? 'primary' : '' },
      h('span.menu-label', {}, label),
      detail ? h('span.menu-detail', {}, detail) : null);

  const el = h('section.screen.home', {},
    h('div.hero', {},
      sequenceArt(),
      h('h1.title', {}, 'thue–morse', h('br'), 'chess'),
      h('p.tagline', {}, 'chess with a fair turn order. take the king to win.')),
    h('nav.menu', { 'aria-label': 'Main menu' },
      unfinished && item('continue', continueDetail(unfinished), () => go('play/' + unfinished.id), true),
      item('new game', null, () => go('new'), !unfinished),
      item('how to play', null, () => go('learn')),
      saved ? item('past games', String(saved), () => go('games')) : null));
  return { el };
}

// "vs bot · hard · move 7", with the variant on a line of its own above.
function continueDetail(game) {
  const { title, subtitle } = gameTitle(game);
  const move = ' · move ' + (game.moves.length + 1);
  return subtitle ? [title, h('br'), subtitle + move] : title + move;
}

// The first 32 turns of the game as a strip of white and black squares:
// the Thue–Morse sequence the game is named after.
function sequenceArt() {
  const cells = Array.from({ length: 32 }, (_, n) =>
    h('span.seq-cell', { class: sideAt(n), style: { animationDelay: n * 25 + 'ms' } }));
  return h('div.seq-art', { 'aria-hidden': 'true' }, cells);
}
