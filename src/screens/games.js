// Past games. Finished games open in review; an unfinished one opens to play on.

import { h } from '../ui/dom.js';
import { topBar, scrollFades } from '../ui/layout.js';
import { go, back } from '../router.js';
import { listGames } from '../store.js';
import { resultText, howItEnded } from '../notation.js';
import { other } from '../engine.js';
import { gameTitle } from './home.js';

const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function outcome(game) {
  if (!game.result) return { mark: '…', text: 'in progress' };
  const { winner } = game.result;
  if (game.opponent === 'bot' && winner !== 'draw') {
    const won = winner !== game.botSide;
    return { mark: won ? 'W' : 'L', text: (won ? 'you won' : 'you lost') + ' · ' + howItEnded(game.result, other(game.botSide)) };
  }
  return { mark: winner === 'draw' ? '½' : winner === 'w' ? '1–0' : '0–1', text: resultText(game.result) };
}

export default function games() {
  const rows = listGames().map((game) => {
    const { mark, text } = outcome(game);
    return h('li', {}, h('button.game-row', {
      type: 'button',
      onclick: () => go((game.result ? 'review/' : 'play/') + game.id),
    },
    h('span.game-mark', {}, mark),
    // The variant on the first line (when it isn't standard chess), then who played.
    h('span.game-main', {}, h('span.game-title', {}, gameTitle(game).title),
      gameTitle(game).subtitle ? h('span.game-meta', {}, gameTitle(game).subtitle) : null,
      h('span.game-meta', {}, text)),
    h('span.game-side', {}, h('span', {}, game.moves.length + (game.moves.length === 1 ? ' move' : ' moves')), h('span', {}, dateFormat.format(game.started)))));
  });

  const el = h('section.screen.games', {},
    topBar({ title: 'past games', onBack: () => back('') }),
    scrollFades(h('div.screen-body.scroll', {},
      rows.length ? h('ul.game-list', {}, rows) : h('p.note', {}, 'no games yet.'))));
  return { el };
}
