// Standard algebraic notation (Nf3, exd5, O-O, e8=Q, Qh5+, Rd1#).

import { legalMoves, squareName, isInCheck, other, VARIANTS } from './engine.js';

export const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
export const SIDE_NAMES = { w: 'white', b: 'black' };

// `before` is the state the move was played in, `after` the state it led to.
export function san(before, m, after) {
  let text;
  if (m.castle) {
    text = m.castle.wing === 'k' ? 'O-O' : 'O-O-O';
  } else if (m.drop) {
    text = m.drop.toUpperCase() + '@' + squareName(m.to); // crazyhouse: N@f3
  } else {
    const type = m.piece[1];
    const capture = m.captured ? 'x' : '';
    const dest = squareName(m.to);
    const fromName = squareName(m.from);
    if (type === 'p') {
      text = (capture ? fromName[0] : '') + capture + dest + (m.promo ? '=Q' : '');
    } else {
      // Name the starting file (or rank) when another piece of the same kind
      // could also go to this square.
      const rivals = legalMoves(before).filter((o) => o.piece === m.piece && o.to === m.to && o.from !== m.from && !o.drop); // a piece in hand isn't a rival
      let which = '';
      if (rivals.length) {
        const fileShared = rivals.some((o) => (o.from & 7) === (m.from & 7));
        const rankShared = rivals.some((o) => o.from >> 3 === m.from >> 3);
        which = !fileShared ? fromName[0] : !rankShared ? fromName[1] : fromName;
      }
      text = type.toUpperCase() + which + capture + dest;
    }
  }
  if (after.reason === 'checkmate') return text + '#';
  if (!after.winner && isInCheck(after.board, other(m.piece[0]))) return text + '+';
  return text;
}

// How a game ended, e.g. "took the king", "on time", "stalemate". Given
// `you` (your side, in a game against the bot), it is said from your side,
// so "you lost · your king was taken" rather than "you lost · took the king".
export function howItEnded(result, you = null) {
  const yours = you && result.winner === you;
  if (you && result.winner !== 'draw') {
    const mine = {
      'king captured': ['you took the king', 'your king was taken'],
      resignation: [null, 'you resigned'],
      hill: ['your king reached the centre', 'the bot’s king reached the centre'],
      race: ['your king reached the 8th rank', 'the bot’s king reached the 8th rank'],
      horde: [null, 'all your pieces were taken'],
    }[result.reason]?.[yours ? 0 : 1];
    if (mine) return mine;
  }
  return {
    checkmate: 'checkmate',
    'king captured': 'took the king',
    resignation: 'resignation',
    time: 'on time',
    hill: 'king reached the centre',
    race: 'king reached the 8th rank',
    'race draw': 'both kings reached the 8th rank',
    horde: 'took every white piece',
  }[result.reason] || result.reason;
}

// A move for a list that shows the moved piece as an icon: "Nf3" -> "f3",
// and a drop "N@f3" -> "@f3".
export const withoutPieceLetter = (text) => text.replace(/^[KQRBN]|^P(?=@)/, '');

// Who won and how, e.g. "white won · took the king".
export function resultText(result) {
  if (!result) return '';
  if (!result.winner) return 'unfinished';
  return (result.winner === 'draw' ? 'draw' : SIDE_NAMES[result.winner] + ' won') + ' · ' + howItEnded(result);
}

// A game's rules from its record: { variant, start } for initialState and replay.
export const gameSetup = (game) => ({ variant: game.variant || 'standard', start: game.start ?? null });

// "crazyhouse", "fog of war · 960", "chess960", or null for standard chess.
// With `number`, which of the 960 setups: "fog of war · 960 #412".
export function variantLabel(game, { number = false } = {}) {
  const v = VARIANTS[game.variant] && game.variant !== 'standard' ? VARIANTS[game.variant].name : null;
  const c960 = game.start != null ? (v ? '960' : 'chess960') + (number ? ' #' + game.start : '') : null;
  return [v, c960].filter(Boolean).join(' · ') || null;
}
