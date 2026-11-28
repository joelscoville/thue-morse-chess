// Standard algebraic notation (Nf3, exd5, O-O, e8=Q, Qh5+, Rd1#).

import { legalMoves, squareName, isInCheck, other } from './engine.js';

export const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
export const SIDE_NAMES = { w: 'white', b: 'black' };

// `before` is the state the move was played in, `after` the state it led to.
export function san(before, m, after) {
  let text;
  if (m.castle) {
    text = m.to > m.from ? 'O-O' : 'O-O-O';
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
      const rivals = legalMoves(before).filter((o) => o.piece === m.piece && o.to === m.to && o.from !== m.from);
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
  if (you && result.reason === 'king captured') return yours ? 'you took the king' : 'your king was taken';
  if (you && result.reason === 'resignation' && !yours) return 'you resigned';
  return { checkmate: 'checkmate', 'king captured': 'took the king', resignation: 'resignation', time: 'on time' }[result.reason] || result.reason;
}

// Who won and how, e.g. "white won · took the king".
// A move for a list that shows the moved piece as an icon: "Nf3" -> "f3".
export const withoutPieceLetter = (text) => text.replace(/^[KQRBN]/, '');

export function resultText(result) {
  if (!result) return '';
  if (!result.winner) return 'unfinished';
  return (result.winner === 'draw' ? 'draw' : SIDE_NAMES[result.winner] + ' won') + ' · ' + howItEnded(result);
}
