// Rules of Thue–Morse chess.
//
// It is normal chess with one change: the turn order. Ply n belongs to White
// when n has an even number of 1-bits, otherwise to Black:
//
//   W B B W B W W B B W W B W B B W ...
//
// Split the plies into aligned pairs and each pair holds one White move and one
// Black move, so neither side gets ahead. The cost is that a side sometimes
// moves twice in a row, and the rules below follow from that:
//
//  - On the first of two moves your king may be left in check; the second must
//    get it out. Legality is judged when your run of moves ends.
//  - With two moves you can give check and then take the king. Taking the king
//    wins.
//  - When your run ends, the kings must be more than KING_GAP squares apart, so
//    a double move can't walk a king over and take the other.
//  - Checkmate wins, stalemate draws. Castling can't go out of, through or into
//    check. Pawns always promote to a queen. MAX_PLIES moves in total is a draw.
//
// Board: an array of 64 squares, index 0 = a8, 7 = h8, 56 = a1, 63 = h1.
// A piece is a two-letter string: colour ('w'|'b') then type ('p','n','b','r','q','k').

export const MAX_PLIES = 300;
export const KING_GAP = 2;

const BACK_RANK = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
const KNIGHT_STEPS = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KING_STEPS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const ROOK_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const BISHOP_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const QUEEN_DIRS = [...ROOK_DIRS, ...BISHOP_DIRS];
// Squares whose rook carries a castling right: [square, colour, wing]
const ROOK_HOMES = [[0, 'b', 'q'], [7, 'b', 'k'], [56, 'w', 'q'], [63, 'w', 'k']];

// ---------- Turn order ----------

export function popcount(n) {
  let count = 0;
  for (; n > 0; n >>>= 1) count += n & 1;
  return count;
}

export function sideAt(ply) {
  return popcount(ply) % 2 === 0 ? 'w' : 'b';
}

// The turns from `ply` on, grouped into runs (a side's one or two moves in a
// row): [{ side, from, length }], up to `count` moves in all. A run that would
// only partly fit is left out. If `ply` is the second move of a double, the
// first run has one move left.
export function upcomingRuns(ply, count) {
  const runs = [];
  let p = ply;
  while (true) {
    const length = sideAt(p + 1) === sideAt(p) ? 2 : 1;
    if (p + length - ply > count) return runs;
    runs.push({ side: sideAt(p), from: p, length });
    p += length;
  }
}

// 1 or 2 when the side to move at `ply` is on the first or second of two moves
// in a row, 0 for a single move. The sequence never repeats a side three times.
export function runPosition(ply) {
  const side = sideAt(ply);
  if (sideAt(ply + 1) === side) return 1;
  if (ply > 0 && sideAt(ply - 1) === side) return 2;
  return 0;
}

export const other = (side) => (side === 'w' ? 'b' : 'w');

// ---------- Squares ----------

export function square(name) {
  return (8 - Number(name[1])) * 8 + (name.charCodeAt(0) - 97);
}

export function squareName(sq) {
  return 'abcdefgh'[sq & 7] + (8 - (sq >> 3));
}

const onBoard = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;

// ---------- Attacks ----------

// Is `target` attacked by a piece of colour `by`?
export function isAttacked(board, target, by) {
  const r = target >> 3, c = target & 7;
  // A white pawn attacks upwards, so it stands one row below its target.
  const pawnRow = by === 'w' ? r + 1 : r - 1;
  for (const dc of [-1, 1]) {
    if (onBoard(pawnRow, c + dc) && board[pawnRow * 8 + c + dc] === by + 'p') return true;
  }
  for (const [dr, dc] of KNIGHT_STEPS) {
    if (onBoard(r + dr, c + dc) && board[(r + dr) * 8 + c + dc] === by + 'n') return true;
  }
  for (const [dr, dc] of KING_STEPS) {
    if (onBoard(r + dr, c + dc) && board[(r + dr) * 8 + c + dc] === by + 'k') return true;
  }
  for (const [dr, dc] of QUEEN_DIRS) {
    const slider = dr === 0 || dc === 0 ? 'r' : 'b';
    for (let nr = r + dr, nc = c + dc; onBoard(nr, nc); nr += dr, nc += dc) {
      const p = board[nr * 8 + nc];
      if (!p) continue;
      if (p[0] === by && (p[1] === 'q' || p[1] === slider)) return true;
      break;
    }
  }
  return false;
}

export function kingSquare(board, side) {
  return board.indexOf(side + 'k');
}

export function isInCheck(board, side) {
  const k = kingSquare(board, side);
  return k >= 0 && isAttacked(board, k, other(side));
}

function kingsTooClose(board) {
  const w = kingSquare(board, 'w'), b = kingSquare(board, 'b');
  if (w < 0 || b < 0) return false;
  return Math.max(Math.abs((w >> 3) - (b >> 3)), Math.abs((w & 7) - (b & 7))) <= KING_GAP;
}

// ---------- States ----------

// A state is { board, ply, castle, ep, winner, reason, last }.
//   castle: { w: { k, q }, b: { k, q } } rights still available
//   ep:     { sq, pawn, side } after a two-square pawn push, else null
//   winner: null while playing, then 'w', 'b' or 'draw', with `reason`
//   last:   the move that led here

export function fromBoard(board, ply = 0, castle = null, ep = null) {
  return settle({
    board: board.slice(),
    ply,
    castle: castle || { w: { k: false, q: false }, b: { k: false, q: false } },
    ep,
    winner: null,
    reason: null,
    last: null,
  });
}

export function initialState() {
  const board = new Array(64).fill(null);
  BACK_RANK.forEach((type, c) => {
    board[c] = 'b' + type;
    board[8 + c] = 'bp';
    board[48 + c] = 'wp';
    board[56 + c] = 'w' + type;
  });
  return fromBoard(board, 0, { w: { k: true, q: true }, b: { k: true, q: true } });
}

// After a move: if the side to move has no legal move, the game is over.
function settle(state) {
  if (state.winner) return state;
  const side = sideAt(state.ply);
  const moves = legalMoves(state);
  if (moves.length === 0) {
    return isInCheck(state.board, side)
      ? { ...state, winner: other(side), reason: 'checkmate' }
      : { ...state, winner: 'draw', reason: 'stalemate' };
  }
  // Mate or stalemate on the last allowed move still counts, so the limit
  // is only applied when there are moves left.
  if (state.ply >= MAX_PLIES) return { ...state, winner: 'draw', reason: 'move limit' };
  state.moves = moves; // cached for legalMoves()
  return state;
}

// ---------- Move generation ----------

function makeMoveObj(from, to, piece, captured = null) {
  return { from, to, piece, captured, capSq: to, promo: null, ep: false, double: false, castle: null };
}

function pawnMoves(state, side, from, out) {
  const { board, ep } = state;
  const piece = board[from];
  const r = from >> 3, c = from & 7;
  const dir = side === 'w' ? -1 : 1;
  const r1 = r + dir;
  if (r1 < 0 || r1 > 7) return;

  const push = (to, captured, double) => {
    const m = makeMoveObj(from, to, piece, captured);
    if (to >> 3 === 0 || to >> 3 === 7) m.promo = 'q';
    m.double = double;
    out.push(m);
  };

  const one = r1 * 8 + c;
  if (!board[one]) {
    push(one, null, false);
    const two = one + dir * 8;
    if (r === (side === 'w' ? 6 : 1) && !board[two]) push(two, null, true);
  }
  for (const dc of [-1, 1]) {
    if (!onBoard(r1, c + dc)) continue;
    const to = r1 * 8 + c + dc;
    const target = board[to];
    if (target && target[0] !== side) push(to, target, false);
    else if (!target && ep && ep.side !== side && ep.sq === to) {
      const m = makeMoveObj(from, to, piece, board[ep.pawn]);
      m.ep = true;
      m.capSq = ep.pawn;
      out.push(m);
    }
  }
}

function stepMoves(board, side, from, steps, out) {
  const r = from >> 3, c = from & 7;
  for (const [dr, dc] of steps) {
    if (!onBoard(r + dr, c + dc)) continue;
    const to = (r + dr) * 8 + c + dc;
    if (board[to]?.[0] === side) continue;
    out.push(makeMoveObj(from, to, board[from], board[to]));
  }
}

function slideMoves(board, side, from, dirs, out) {
  const r = from >> 3, c = from & 7;
  for (const [dr, dc] of dirs) {
    for (let nr = r + dr, nc = c + dc; onBoard(nr, nc); nr += dr, nc += dc) {
      const to = nr * 8 + nc;
      if (board[to]) {
        if (board[to][0] !== side) out.push(makeMoveObj(from, to, board[from], board[to]));
        break;
      }
      out.push(makeMoveObj(from, to, board[from]));
    }
  }
}

// Not out of, through or into check, even on the first of two moves.
function castleMoves(state, side, from, out) {
  const { board } = state;
  const rights = state.castle[side];
  const home = side === 'w' ? 60 : 4;
  const enemy = other(side);
  if (from !== home || isAttacked(board, home, enemy)) return;
  const safe = (...sqs) => sqs.every((s) => !board[s] && !isAttacked(board, s, enemy));

  if (rights.k && board[home + 3] === side + 'r' && safe(home + 1, home + 2)) {
    const m = makeMoveObj(from, home + 2, board[from]);
    m.castle = { rookFrom: home + 3, rookTo: home + 1 };
    out.push(m);
  }
  if (rights.q && board[home - 4] === side + 'r' && !board[home - 3] && safe(home - 1, home - 2)) {
    const m = makeMoveObj(from, home - 2, board[from]);
    m.castle = { rookFrom: home - 4, rookTo: home - 1 };
    out.push(m);
  }
}

function pseudoMoves(state, side) {
  const { board } = state;
  const out = [];
  for (let from = 0; from < 64; from++) {
    const piece = board[from];
    if (!piece || piece[0] !== side) continue;
    switch (piece[1]) {
      case 'p': pawnMoves(state, side, from, out); break;
      case 'n': stepMoves(board, side, from, KNIGHT_STEPS, out); break;
      case 'b': slideMoves(board, side, from, BISHOP_DIRS, out); break;
      case 'r': slideMoves(board, side, from, ROOK_DIRS, out); break;
      case 'q': slideMoves(board, side, from, QUEEN_DIRS, out); break;
      case 'k':
        stepMoves(board, side, from, KING_STEPS, out);
        castleMoves(state, side, from, out);
        break;
    }
  }
  return out;
}

// Legal = taking the king, or the mover moves again next ply, or the position
// at the end of the mover's run has its king safe and the kings apart.
export function legalMoves(state) {
  if (state.winner) return [];
  if (state.moves) return state.moves;
  const side = sideAt(state.ply);
  const movesAgain = sideAt(state.ply + 1) === side;
  return pseudoMoves(state, side).filter((m) => {
    if (m.captured?.[1] === 'k' || movesAgain) return true;
    const { board } = applyMove(state, m);
    return !isInCheck(board, side) && !kingsTooClose(board);
  });
}

// Why a move the piece could make is not allowed: 'check' (your king would be
// left in check), 'kings' (the kings would end too close), or null when the
// move is legal or isn't a move for that piece at all.
export function illegalReason(state, from, to) {
  if (state.winner || findMove(state, from, to)) return null;
  const side = sideAt(state.ply);
  const m = pseudoMoves(state, side).find((x) => x.from === from && x.to === to);
  if (!m) return null;
  const { board } = applyMove(state, m);
  if (isInCheck(board, side)) return 'check';
  if (kingsTooClose(board)) return 'kings';
  return null;
}

// ---------- Making moves ----------

function nextCastle(castle, m) {
  const next = { w: { ...castle.w }, b: { ...castle.b } };
  if (m.piece[1] === 'k') next[m.piece[0]] = { k: false, q: false };
  for (const [sq, side, wing] of ROOK_HOMES) {
    if (m.from === sq || m.to === sq) next[side][wing] = false;
  }
  return next;
}

// En passant is open to the opponent's next move, as in normal chess. If the
// pawn's owner moves again first, the chance carries over unless that move
// moved the pawn or blocked the square it skipped.
function nextEp(ep, m, board) {
  const side = m.piece[0];
  if (m.double) return { sq: (m.from + m.to) >> 1, pawn: m.to, side };
  if (ep && ep.side === side && board[ep.pawn] === side + 'p' && !board[ep.sq]) return ep;
  return null;
}

function applyMove(state, m) {
  const board = state.board.slice();
  const side = m.piece[0];
  board[m.from] = null;
  if (m.ep) board[m.capSq] = null;
  board[m.to] = m.promo ? side + m.promo : m.piece;
  if (m.castle) {
    board[m.castle.rookTo] = board[m.castle.rookFrom];
    board[m.castle.rookFrom] = null;
  }
  const kingTaken = m.captured?.[1] === 'k';
  return {
    board,
    ply: state.ply + 1,
    castle: nextCastle(state.castle, m),
    ep: nextEp(state.ep, m, board),
    winner: kingTaken ? side : null,
    reason: kingTaken ? 'king captured' : null,
    last: m,
  };
}

export function makeMove(state, m) {
  return settle(applyMove(state, m));
}

export function findMove(state, from, to) {
  return legalMoves(state).find((m) => m.from === from && m.to === to) || null;
}

// Rebuild the states of a game from its moves, given as [from, to] pairs.
export function replay(moves) {
  const states = [initialState()];
  for (const [from, to] of moves) {
    const m = findMove(states[states.length - 1], from, to);
    if (!m) throw new Error('illegal move in game record: ' + squareName(from) + squareName(to));
    states.push(makeMove(states[states.length - 1], m));
  }
  return states;
}
