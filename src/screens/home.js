import { h } from '../ui/dom.js';
import { go } from '../router.js';
import { getPrefs, listGames, unfinishedGame } from '../store.js';
import { sideAt } from '../engine.js';
import { clockLabel } from '../clock.js';

// Who plays whom, for menus and lists.
export function describeGame(game) {
  if (game.opponent === 'friend') return 'two players' + (game.clock ? ' · ' + clockLabel(game.clock) : '');
  return 'vs bot · ' + game.level;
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
      unfinished && item('continue', describeGame(unfinished) + ' · move ' + (unfinished.moves.length + 1),
        () => go('play/' + unfinished.id), true),
      item('new game', null, () => go('new'), !unfinished),
      item('how to play', null, () => go('learn')),
      saved ? item('past games', String(saved), () => go('games')) : null));
  return { el };
}

// The first 32 turns of the game as a strip of white and black squares:
// the Thue–Morse sequence the game is named after.
function sequenceArt() {
  const cells = Array.from({ length: 32 }, (_, n) =>
    h('span.seq-cell', { class: sideAt(n), style: { animationDelay: n * 25 + 'ms' } }));
  return h('div.seq-art', { 'aria-hidden': 'true' }, cells);
}
