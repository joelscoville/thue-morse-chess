// Rules of Thue–Morse chess, and the variants played on top of it.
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
// Variants (VARIANTS below) change the rules on top of that turn order:
//
//  crazyhouse   A captured piece joins the capturer's side, "in hand", and
//               can be dropped on an empty square instead of a move (pawns not
//               on the first or last rank). A promoted piece goes back to
//               being a pawn when captured. A piece dropped on the first of
//               two moves can't move on the second: otherwise every double
//               move could drop a check and then take the king.
//  koth         King of the hill: you also win when your turn ends with your
//               king on d4, d5, e4 or e5 (at the end, since that is when a turn
//               is judged legal).
//  fog          Fog of war: each side sees only its own pieces and the squares
//               they could move to or capture on (see visibleSquares). There is
//               no check: any move is allowed, castling only needs empty
//               squares, and the kings may come close. Taking the king wins.
//               En passant only takes a pawn you can see.
//  horde        White has 36 pawns and no king; Black wins by taking them all.
//               White's pawns on the first rank may also move two squares.
//  racing       Racing kings: no pawns, and no move may put either king in
//               check, so neither can be taken. The first king to the 8th rank
//               wins. Getting there on the first move of a pair (whose second
//               move is the opponent's), the opponent can get there too with
//               that move and draw.
//
// Chess960 is a starting position rather than a rule (start960): the back
// rank is shuffled, the same for both sides. Castling then puts the king and
// rook where they go in normal chess, and is played by moving the king onto
// its own rook. It combines with standard, crazyhouse, koth and fog.
//
// Board: an array of 64 squares, index 0 = a8, 7 = h8, 56 = a1, 63 = h1.
// A piece is a two-letter string: colour ('w'|'b') then type ('p','n','b','r','q','k').

export const MAX_PLIES = 300;
export const KING_GAP = 2;

export const VARIANTS = {
  standard: { name: 'standard', allows960: true },
  crazyhouse: { name: 'crazyhouse', drops: true, allows960: true },
  koth: { name: 'king of the hill', hill: true, allows960: true },
  fog: { name: 'fog of war', fog: true, allows960: true },
  horde: { name: 'horde', horde: true },
  racing: { name: 'racing kings', race: true },
};
export const rulesOf = (state) => VARIANTS[state.variant] || VARIANTS.standard;

// The centre squares of king of the hill: d5, e5, d4, e4.
export const HILL = [27, 28, 35, 36];
// The standard back rank is position 518 of the 960.
export const STANDARD_960 = 518;

const BACK_RANK = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
const KNIGHT_STEPS = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KING_STEPS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const ROOK_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const BISHOP_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const QUEEN_DIRS = [...ROOK_DIRS, ...BISHOP_DIRS];

// Drops (crazyhouse) are moves whose `from` is DROP + the index of the piece
// type in HAND_TYPES, so a move is still a [from, to] pair of numbers.
export const DROP = 64;
export const HAND_TYPES = ['p', 'n', 'b', 'r', 'q'];
export const dropFrom = (type) => DROP + HAND_TYPES.indexOf(type);
export const isDrop = (from) => from >= DROP;
const emptyHand = () => ({ p: 0, n: 0, b: 0, r: 0, q: 0 });

// ---------- Turn order ----------

export function popcount(n) {
  let count = 0;
  for (; n > 0; n >>>= 1) count += n & 1;
  return count;
}

// For testing only: with alternating turns (W B W B ...) the rules become
// normal chess and its variants, so the engine and review can be checked
// against standard engines such as Fairy-Stockfish (the kings-apart rule,
// which only exists because of double moves, is off too). The app never sets it.
let alternate = false;
export function setAlternatingTurns(on) { alternate = !!on; }

export function sideAt(ply) {
  if (alternate) return ply % 2 === 0 ? 'w' : 'b';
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

// The geometry is independent of the board. Search checks these same targets
// repeatedly, so build the steps and sliding rays once.
const squares = Array.from({ length: 64 }, (_, sq) => sq);
const stepTargets = (sq, steps) => steps.flatMap(([dr, dc]) => {
  const r = (sq >> 3) + dr, c = (sq & 7) + dc;
  return onBoard(r, c) ? [r * 8 + c] : [];
});
const KNIGHT_TARGETS = squares.map((sq) => stepTargets(sq, KNIGHT_STEPS));
export const KING_TARGETS = squares.map((sq) => stepTargets(sq, KING_STEPS));
const PAWN_SOURCES = {
  w: squares.map((sq) => stepTargets(sq, [[1, -1], [1, 1]])),
  b: squares.map((sq) => stepTargets(sq, [[-1, -1], [-1, 1]])),
};
const SLIDER_RAYS = squares.map((sq) => QUEEN_DIRS.map(([dr, dc]) => {
  const ray = [];
  for (let r = (sq >> 3) + dr, c = (sq & 7) + dc; onBoard(r, c); r += dr, c += dc) ray.push(r * 8 + c);
  return ray;
}));

// Is `target` attacked by a piece of colour `by`?
export function isAttacked(board, target, by) {
  const pawn = by + 'p', knight = by + 'n', king = by + 'k';
  const rook = by + 'r', bishop = by + 'b', queen = by + 'q';
  for (const sq of PAWN_SOURCES[by][target]) if (board[sq] === pawn) return true;
  for (const sq of KNIGHT_TARGETS[target]) if (board[sq] === knight) return true;
  for (const sq of KING_TARGETS[target]) if (board[sq] === king) return true;
  const rays = SLIDER_RAYS[target];
  for (let i = 0; i < rays.length; i++) {
    const slider = i < ROOK_DIRS.length ? rook : bishop;
    for (const sq of rays[i]) {
      const piece = board[sq];
      if (!piece) continue;
      if (piece === queen || piece === slider) return true;
      break;
    }
  }
  return false;
}

// Every square a piece of colour `by` attacks, as 1s in a 64-entry array:
// one walk over that side's pieces, for when many squares are asked about.
export function attackMap(board, by) {
  const map = new Uint8Array(64);
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (!p || p[0] !== by) continue;
    const t = p[1];
    if (t === 'p') {
      const r = (sq >> 3) + (by === 'w' ? -1 : 1), c = sq & 7;
      if (r >= 0 && r < 8) { if (c > 0) map[r * 8 + c - 1] = 1; if (c < 7) map[r * 8 + c + 1] = 1; }
    } else if (t === 'n') for (const to of KNIGHT_TARGETS[sq]) map[to] = 1;
    else if (t === 'k') for (const to of KING_TARGETS[sq]) map[to] = 1;
    else {
      const rays = SLIDER_RAYS[sq];
      for (let i = t === 'b' ? ROOK_DIRS.length : 0; i < (t === 'r' ? ROOK_DIRS.length : rays.length); i++) {
        for (const to of rays[i]) { map[to] = 1; if (board[to]) break; }
      }
    }
  }
  return map;
}

// Empty squares from which a drop would check the king. Used for king danger
// and move ordering. Full move legality is still checked by the move generator.
export function checkingDropTargets(board, king, by, type) {
  if (king < 0) return [];
  if (type === 'n') return KNIGHT_TARGETS[king].filter((sq) => !board[sq]);
  if (type === 'p') return PAWN_SOURCES[by][king].filter((sq) => sq >= 8 && sq < 56 && !board[sq]);

  const targets = [];
  const start = type === 'b' ? ROOK_DIRS.length : 0;
  const end = type === 'r' ? ROOK_DIRS.length : QUEEN_DIRS.length;
  for (let i = start; i < end; i++) {
    for (const sq of SLIDER_RAYS[king][i]) {
      if (board[sq]) break;
      targets.push(sq);
    }
  }
  return targets;
}

// Pressure on the king's escape squares and the drop checks available against it.
// Rough: squares are tested with the king still in place, so one behind it on
// a rook or queen line doesn't count as attacked.
export function kingPressure(board, king, by, hand) {
  if (king < 0) return 0;
  let pressure = 0;
  for (const sq of KING_TARGETS[king]) {
    if (!board[sq] || board[sq][0] === by) {
      if (isAttacked(board, sq, by)) pressure += 12;
    }
  }
  for (const type of HAND_TYPES) {
    if (hand[type]) pressure += Math.min(3, checkingDropTargets(board, king, by, type).length) * 8;
  }
  return pressure;
}

export function kingSquare(board, side) {
  return board.indexOf(side + 'k');
}

export function isInCheck(board, side) {
  const k = kingSquare(board, side);
  return k >= 0 && isAttacked(board, k, other(side));
}

// How close (in king steps) the kings may not be when a turn ends. Alternating
// turns (testing only): normal chess's adjacency rule.
export const kingGap = () => (alternate ? 1 : KING_GAP);

function kingsTooClose(w, b) {
  if (w < 0 || b < 0) return false;
  return Math.max(Math.abs((w >> 3) - (b >> 3)), Math.abs((w & 7) - (b & 7))) <= kingGap();
}

// ---------- States ----------

// A state is { board, ply, castle, ep, winner, reason, last, variant, ... }.
//   castle:   { w: { k, q }, b: { k, q } }: for each side and wing, the square
//             of the rook it may still castle with, or null
//   ep:       { sq, pawn, side } after a two-square pawn push, else null
//   winner:   null while playing, then 'w', 'b' or 'draw', with `reason`
//   last:     the move that led here
//   variant:  a key of VARIANTS; c960: whether castling is played king-onto-rook
//   hands:    crazyhouse, { w: { p, n, b, r, q }, b: {...} } pieces in hand
//   promoted: crazyhouse, squares of pieces that were pawns
//   dropped:  crazyhouse, the square of a piece just dropped on the first of
//             two moves (it can't move on the second), else null
//   race:     racing kings, the side that reached the 8th rank on the first
//             move of a pair, while the other side has its reply

// Castling rights may be given as booleans (the usual rook squares) or squares.
const ROOK_HOME = { w: { k: 63, q: 56 }, b: { k: 7, q: 0 } };
function castleRights(castle) {
  const out = { w: { k: null, q: null }, b: { k: null, q: null } };
  if (!castle) return out;
  for (const side of ['w', 'b']) {
    for (const wing of ['k', 'q']) {
      const v = castle[side]?.[wing];
      out[side][wing] = v === true ? ROOK_HOME[side][wing] : typeof v === 'number' ? v : null;
    }
  }
  return out;
}

// A position from a board. `extra` sets the variant and its state (see above).
export function fromBoard(board, ply = 0, castle = null, ep = null, extra = {}) {
  const variant = VARIANTS[extra.variant] ? extra.variant : 'standard';
  const drops = VARIANTS[variant].drops;
  return settle({
    board: board.slice(),
    ply,
    castle: castleRights(castle),
    ep,
    winner: null,
    reason: null,
    last: null,
    variant,
    c960: !!extra.c960,
    hands: drops ? { w: { ...emptyHand(), ...extra.hands?.w }, b: { ...emptyHand(), ...extra.hands?.b } } : null,
    promoted: drops ? (extra.promoted || []).slice() : null,
    dropped: extra.dropped ?? null,
    race: extra.race ?? null,
  });
}

// The same position, but with `ply` to play (so another side may be to move)
// and optionally another board: for premoves and the fog-of-war bot's guess.
export function withPly(state, ply, board = state.board) {
  return fromBoard(board, ply, state.castle, null, {
    variant: state.variant, c960: state.c960, hands: state.hands, promoted: state.promoted,
  });
}

// The back rank of Chess960 position `n` (0..959; 518 is the usual one).
export function rank960(n) {
  const rank = new Array(8).fill(null);
  let q = n;
  rank[(q % 4) * 2 + 1] = 'b'; q = Math.floor(q / 4); // light-square bishop: b, d, f or h
  rank[(q % 4) * 2] = 'b'; q = Math.floor(q / 4); // dark-square bishop: a, c, e or g
  const empties = () => rank.map((p, i) => (p ? -1 : i)).filter((i) => i >= 0);
  rank[empties()[q % 6]] = 'q'; q = Math.floor(q / 6);
  const KNIGHTS = [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [1, 3], [1, 4], [2, 3], [2, 4], [3, 4]];
  const e = empties();
  for (const k of KNIGHTS[q]) rank[e[k]] = 'n';
  const [a, b, c] = empties(); // the king goes between the rooks
  rank[a] = 'r'; rank[b] = 'k'; rank[c] = 'r';
  return rank;
}

// The starting position. `setup` is { variant, start }: start is a Chess960
// number, or null for the usual back rank.
export function initialState(setup = {}) {
  const variant = VARIANTS[setup.variant] ? setup.variant : 'standard';
  const rules = VARIANTS[variant];
  const board = new Array(64).fill(null);
  if (rules.race) {
    // White on the right half, Black on the left, both on the first two ranks.
    'krbnNBRK'.split('').forEach((p, c) => { board[48 + c] = (p === p.toUpperCase() ? 'w' : 'b') + p.toLowerCase(); });
    'qrbnNBRQ'.split('').forEach((p, c) => { board[56 + c] = (p === p.toUpperCase() ? 'w' : 'b') + p.toLowerCase(); });
    return fromBoard(board, 0, null, null, { variant });
  }
  // A Chess960 game castles king-onto-rook even when it drew the usual setup (#518).
  const c960 = rules.allows960 && setup.start != null;
  const rank = c960 ? rank960(setup.start) : BACK_RANK;
  rank.forEach((type, c) => {
    board[c] = 'b' + type;
    board[8 + c] = 'bp';
    board[48 + c] = 'wp';
    board[56 + c] = 'w' + type;
  });
  if (rules.horde) {
    for (let sq = 32; sq < 64; sq++) board[sq] = 'wp';
    for (const c of [1, 2, 5, 6]) board[24 + c] = 'wp';
  }
  const king = rank.indexOf('k');
  const queenRook = rank.indexOf('r'), kingRook = rank.lastIndexOf('r');
  const castle = {
    w: rules.horde ? null : { k: 56 + kingRook, q: 56 + queenRook },
    b: { k: kingRook, q: queenRook },
  };
  if (!(queenRook < king && king < kingRook)) throw new Error('bad back rank');
  return fromBoard(board, 0, castle, null, { variant, c960 });
}

// After a move: if the side to move has no legal move, the game is over.
// (Only whether there is one is checked here; the list is made when asked for.)
export function settle(state) {
  if (state.winner) return state;
  const side = sideAt(state.ply);
  if (!hasLegalMove(state)) {
    // Racing kings: stuck while owing the reply, the side that got there wins.
    if (state.race) return { ...state, winner: state.race, reason: 'race' };
    return !rulesOf(state).fog && isInCheck(state.board, side)
      ? { ...state, winner: other(side), reason: 'checkmate' }
      : { ...state, winner: 'draw', reason: 'stalemate' };
  }
  // Mate or stalemate on the last allowed move still counts, so the limit
  // is only applied when there are moves left.
  if (state.ply >= MAX_PLIES) return { ...state, winner: 'draw', reason: 'move limit' };
  return state;
}

// ---------- Move generation ----------

function makeMoveObj(from, to, piece, captured = null) {
  return { from, to, piece, captured, capSq: to, promo: null, ep: false, double: false, castle: null, drop: null };
}

function pawnMoves(state, side, from, out, tactical) {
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
  if (!board[one] && (!tactical || r1 === 0 || r1 === 7)) {
    push(one, null, false);
    const two = one + dir * 8;
    // Horde: White's pawns on the first rank may move two squares as well.
    const start = r === (side === 'w' ? 6 : 1) || (side === 'w' && r === 7 && rulesOf(state).horde);
    if (start && !board[two]) push(two, null, true);
  }
  for (const dc of [-1, 1]) {
    if (!onBoard(r1, c + dc)) continue;
    const to = r1 * 8 + c + dc;
    const target = board[to];
    if (target && target[0] !== side) push(to, target, false);
    // (In fog of war only a pawn you can see: the move would give it away.)
    else if (!target && ep && ep.side !== side && ep.sq === to && (!rulesOf(state).fog || visibleSquares(board, side)[ep.pawn])) {
      const m = makeMoveObj(from, to, piece, board[ep.pawn]);
      m.ep = true;
      m.capSq = ep.pawn;
      out.push(m);
    }
  }
}

function stepMoves(board, side, from, steps, out, tactical) {
  const r = from >> 3, c = from & 7;
  for (const [dr, dc] of steps) {
    if (!onBoard(r + dr, c + dc)) continue;
    const to = (r + dr) * 8 + c + dc;
    if (board[to]?.[0] === side || (tactical && !board[to])) continue;
    out.push(makeMoveObj(from, to, board[from], board[to]));
  }
}

function slideMoves(board, side, from, dirs, out, tactical) {
  const r = from >> 3, c = from & 7;
  for (const [dr, dc] of dirs) {
    for (let nr = r + dr, nc = c + dc; onBoard(nr, nc); nr += dr, nc += dc) {
      const to = nr * 8 + nc;
      if (board[to]) {
        if (board[to][0] !== side) out.push(makeMoveObj(from, to, board[from], board[to]));
        break;
      }
      if (!tactical) out.push(makeMoveObj(from, to, board[from]));
    }
  }
}

// The king goes to the c or g file and the rook next to it on the inside, as in
// normal chess, from wherever they start (Chess960). Every square either of
// them crosses or lands on must be empty, apart from the two of them. Not out
// of, through or into check, even on the first of two moves (except in fog of
// war, where nobody can see check). Played as the king's two-square step, or in
// Chess960 as the king moving onto the rook (the step can be an ordinary king
// move there).
function castleMoves(state, side, from, out) {
  const { board } = state;
  const row = side === 'w' ? 7 : 0;
  if (from >> 3 !== row) return;
  const enemy = other(side);
  const rights = state.castle[side];
  if (rights.k == null && rights.q == null) return;
  const checks = !rulesOf(state).fog;
  if (checks && isAttacked(board, from, enemy)) return;
  for (const wing of ['k', 'q']) {
    const rookFrom = state.castle[side][wing];
    if (rookFrom == null || board[rookFrom] !== side + 'r') continue;
    const kingTo = row * 8 + (wing === 'k' ? 6 : 2);
    const rookTo = row * 8 + (wing === 'k' ? 5 : 3);
    const lo = Math.min(from, kingTo, rookFrom, rookTo), hi = Math.max(from, kingTo, rookFrom, rookTo);
    let ok = true;
    for (let s = lo; s <= hi && ok; s++) if (s !== from && s !== rookFrom && board[s]) ok = false;
    if (!ok) continue;
    if (checks) {
      const lifted = board.slice();
      lifted[from] = null;
      const step = kingTo > from ? 1 : -1;
      for (let s = from + step; s !== kingTo && from !== kingTo && ok; s += step) if (isAttacked(lifted, s, enemy)) ok = false;
      const after = lifted;
      after[rookFrom] = null;
      after[kingTo] = side + 'k';
      after[rookTo] = side + 'r';
      if (ok && isAttacked(after, kingTo, enemy)) ok = false;
      if (!ok) continue;
    }
    const m = makeMoveObj(from, state.c960 ? rookFrom : kingTo, board[from]);
    m.castle = { rookFrom, rookTo, kingTo, wing };
    out.push(m);
  }
}

function dropMoves(state, side, out, targets) {
  const hand = state.hands[side];
  for (const type of HAND_TYPES) {
    if (!hand[type]) continue;
    const piece = side + type;
    for (let to = 0; to < 64; to++) {
      if (state.board[to] || (targets && !targets[to])) continue;
      if (type === 'p' && (to >> 3 === 0 || to >> 3 === 7)) continue;
      const m = makeMoveObj(dropFrom(type), to, piece);
      m.drop = type;
      out.push(m);
    }
  }
}

function pieceMoves(state, side, from, out, tactical) {
  const { board } = state;
  const piece = board[from];
  if (!piece || piece[0] !== side || from === state.dropped) return;
  switch (piece[1]) {
    case 'p': pawnMoves(state, side, from, out, tactical); break;
    case 'n': stepMoves(board, side, from, KNIGHT_STEPS, out, tactical); break;
    case 'b': slideMoves(board, side, from, BISHOP_DIRS, out, tactical); break;
    case 'r': slideMoves(board, side, from, ROOK_DIRS, out, tactical); break;
    case 'q': slideMoves(board, side, from, QUEEN_DIRS, out, tactical); break;
    case 'k':
      stepMoves(board, side, from, KING_STEPS, out, tactical);
      if (!tactical) castleMoves(state, side, from, out);
      break;
  }
}

function pseudoMoves(state, side, tactical = false, dropTargets) {
  const out = [];
  for (let from = 0; from < 64; from++) pieceMoves(state, side, from, out, tactical);
  if (!tactical && state.hands) dropMoves(state, side, out, dropTargets);
  return out;
}

// A drop can evade check only by blocking a single sliding checker.
function dropEvasions(board, king, enemy) {
  const targets = new Uint8Array(64);
  const pawn = enemy + 'p', knight = enemy + 'n', enemyKing = enemy + 'k';
  for (const sq of PAWN_SOURCES[enemy][king]) if (board[sq] === pawn) return targets;
  for (const sq of KNIGHT_TARGETS[king]) if (board[sq] === knight) return targets;
  for (const sq of KING_TARGETS[king]) if (board[sq] === enemyKing) return targets;
  let checks = 0;
  const rays = SLIDER_RAYS[king];
  for (let i = 0; i < rays.length; i++) {
    const ray = rays[i];
    for (let j = 0; j < ray.length; j++) {
      const p = board[ray[j]];
      if (!p) continue;
      if (p[0] === enemy && (p[1] === 'q' || p[1] === (i < ROOK_DIRS.length ? 'r' : 'b'))) {
        if (++checks > 1) { targets.fill(0); return targets; }
        for (let k = 0; k < j; k++) targets[ray[k]] = 1;
      }
      break;
    }
  }
  return targets;
}

// Legal = taking the king, or the mover moves again next ply, or the position
// at the end of the mover's run has its king safe and the kings apart. Fog of
// war allows every move; racing kings allows no move that leaves a king in
// check, at any point.
function legalityTest(state) {
  const rules = rulesOf(state);
  const side = sideAt(state.ply);
  if (rules.fog) return () => true;
  if (rules.race) {
    return (m) => {
      const board = boardAfterMove(state, m);
      return !isInCheck(board, 'w') && !isInCheck(board, 'b');
    };
  }
  const movesAgain = sideAt(state.ply + 1) === side;
  if (movesAgain) return () => true;
  // Out of check, most moves can't put the king in check, so they needn't be
  // tried: a drop (it neither moves the king nor uncovers a line to it), and a
  // move by a piece that isn't on a line with its king (nothing to uncover).
  // Only king moves change how close the kings are, so this holds while they
  // are apart (the first of two moves may have brought them too close).
  const enemy = other(side);
  const king = kingSquare(state.board, side), enemyKing = kingSquare(state.board, enemy);
  const inCheck = king >= 0 && isAttacked(state.board, king, enemy);
  const safe = !inCheck && !kingsTooClose(king, enemyKing);
  const inLine = (sq) => {
    const dr = (sq >> 3) - (king >> 3), dc = (sq & 7) - (king & 7);
    return dr === 0 || dc === 0 || Math.abs(dr) === Math.abs(dc);
  };
  const test = (m) => {
    if (m.captured?.[1] === 'k') return true;
    if (safe && (m.drop || (m.piece[1] !== 'k' && !m.ep && !inLine(m.from)))) return true;
    // In check, a drop can only help by blocking, on a line from the king.
    if (inCheck && m.drop && !inLine(m.to)) return false;
    const nextKing = m.piece[1] === 'k' ? (m.castle?.kingTo ?? m.to) : king;
    if (kingsTooClose(nextKing, enemyKing)) return false;
    return nextKing < 0 || !isAttacked(boardAfterMove(state, m), nextKing, enemy);
  };
  if (inCheck && state.hands) test.dropTargets = dropEvasions(state.board, king, enemy);
  return test;
}

export function legalMoves(state) {
  if (state.winner) return [];
  if (!state.moves) { const legal = legalityTest(state); state.moves = pseudoMoves(state, sideAt(state.ply), false, legal.dropTargets).filter(legal); } // cached
  return state.moves;
}

// Piece moves first: usually one is legal, and the drops needn't be made.
function hasLegalMove(state) {
  if (state.moves) return state.moves.length > 0;
  const legal = legalityTest(state);
  const side = sideAt(state.ply);
  const candidates = [];
  for (let from = 0; from < 64; from++) {
    pieceMoves(state, side, from, candidates, false);
    if (candidates.some(legal)) return true;
    candidates.length = 0;
  }
  if (!state.hands) return false;
  const drops = [];
  dropMoves(state, side, drops, legal.dropTargets);
  return drops.some(legal);
}

// The legal captures and promotions, for the search's look past its depth
// (drops are neither, so they aren't made).
export function legalCaptures(state) {
  if (state.winner) return [];
  if (state.moves) return state.moves.filter((m) => m.captured || m.promo);
  return pseudoMoves(state, sideAt(state.ply), true).filter(legalityTest(state));
}

// The reason a move is refused and the board it would produce. A piece that
// cannot move on the turn it was dropped has no resulting board.
export function moveRefusal(state, from, to) {
  if (state.winner || findMove(state, from, to)) return null;
  const side = sideAt(state.ply);
  if (from === state.dropped) return { reason: 'dropped', board: null };
  const m = pseudoMoves(state, side).find((x) => x.from === from && x.to === to);
  if (!m) return null;
  const { board } = applyMove(state, m);
  if (isInCheck(board, side)) return { reason: 'check', board };
  if (rulesOf(state).race) return { reason: 'gives-check', board };
  if (kingsTooClose(kingSquare(board, 'w'), kingSquare(board, 'b'))) return { reason: 'kings', board };
  return null;
}

export function illegalReason(state, from, to) {
  return moveRefusal(state, from, to)?.reason ?? null;
}

// ---------- Making moves ----------

function nextCastle(castle, m) {
  const next = { w: { ...castle.w }, b: { ...castle.b } };
  if (m.piece[1] === 'k') next[m.piece[0]] = { k: null, q: null };
  for (const side of ['w', 'b']) {
    for (const wing of ['k', 'q']) {
      const sq = next[side][wing];
      if (sq != null && (sq === m.from || sq === m.to)) next[side][wing] = null; // the rook moved or was taken
    }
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

function boardAfterMove(state, m) {
  const board = state.board.slice();
  const side = m.piece[0];
  if (m.castle) {
    board[m.from] = null;
    board[m.castle.rookFrom] = null;
    board[m.castle.kingTo] = side + 'k';
    board[m.castle.rookTo] = side + 'r';
  } else if (m.drop) {
    board[m.to] = m.piece;
  } else {
    board[m.from] = null;
    if (m.ep) board[m.capSq] = null;
    board[m.to] = m.promo ? side + m.promo : m.piece;
  }
  return board;
}

function applyMove(state, m) {
  const rules = rulesOf(state);
  const board = boardAfterMove(state, m);
  const side = m.piece[0];
  const movesAgain = sideAt(state.ply + 1) === side;

  // Crazyhouse: the captured piece goes to the capturer's hand, as a pawn if
  // it was promoted.
  let { hands, promoted } = state;
  if (rules.drops) {
    hands = { w: { ...hands.w }, b: { ...hands.b } };
    if (m.drop) hands[side][m.drop]--;
    if (m.captured && m.captured[1] !== 'k') hands[side][promoted.includes(m.capSq) ? 'p' : m.captured[1]]++;
    const wasPromoted = !m.castle && promoted.includes(m.from);
    promoted = promoted.filter((s) => s !== m.capSq && s !== m.from);
    if (m.promo || wasPromoted) promoted.push(m.to);
  }

  let winner = null, reason = null, race = null;
  if (m.captured?.[1] === 'k') {
    winner = side; reason = 'king captured';
  } else if (rules.hill && !movesAgain && HILL.includes(kingSquare(board, side))) {
    winner = side; reason = 'hill';
  } else if (rules.horde && side === 'b' && !board.some((p) => p?.[0] === 'w')) {
    winner = 'b'; reason = 'horde';
  } else if (rules.race) {
    const there = (s) => kingSquare(board, s) >> 3 === 0;
    if (state.race) {
      // This is the reply owed to the side that got there first.
      winner = there(side) ? 'draw' : state.race;
      reason = there(side) ? 'race draw' : 'race';
    } else if (there(side)) {
      // On the second move of a pair the opponent has had their move: a win.
      if (state.ply % 2 === 1) { winner = side; reason = 'race'; } else race = side;
    }
  }
  return {
    board,
    ply: state.ply + 1,
    castle: nextCastle(state.castle, m),
    ep: nextEp(state.ep, m, board),
    winner,
    reason,
    last: m,
    variant: state.variant,
    c960: state.c960,
    hands,
    promoted,
    dropped: rules.drops && m.drop && movesAgain ? m.to : null,
    race,
  };
}

export function makeMove(state, m) {
  return settle(applyMove(state, m));
}

// For the search: a move without the check above. The search lists the
// moves of most positions anyway, so it calls `settle` itself where needed.
export function playMove(state, m) {
  return applyMove(state, m);
}

export function findMove(state, from, to) {
  return legalMoves(state).find((m) => m.from === from && m.to === to) || null;
}

// A board tap can also target the king's Chess960 landing square. An ordinary
// king move takes priority when the two moves share that square.
export function findInputMove(state, from, to) {
  return findMove(state, from, to) ||
    (state.c960 && legalMoves(state).find((m) => m.castle && m.from === from && m.castle.kingTo === to)) || null;
}

// Rebuild the states of a game from its moves, given as [from, to] pairs.
export function replay(moves, setup = {}) {
  const states = [initialState(setup)];
  for (const [from, to] of moves) {
    const m = findMove(states[states.length - 1], from, to);
    if (!m) throw new Error('illegal move in game record: ' + (isDrop(from) ? '@' : squareName(from)) + squareName(to));
    states.push(makeMove(states[states.length - 1], m));
  }
  return states;
}

// ---------- Fog of war ----------

// The squares `side` can see: its own pieces, every square they could move to
// or capture on, and a piece blocking a pawn. (Pawns see both squares they
// capture on whether or not something is there, so an empty square looks the
// same as one you can't take on.)
export function visibleSquares(board, side) {
  const seen = new Array(64).fill(false);
  for (let from = 0; from < 64; from++) {
    const p = board[from];
    if (!p || p[0] !== side) continue;
    seen[from] = true;
    const r = from >> 3, c = from & 7;
    const look = (rr, cc) => { if (onBoard(rr, cc)) seen[rr * 8 + cc] = true; };
    switch (p[1]) {
      case 'p': {
        const dir = side === 'w' ? -1 : 1;
        look(r + dir, c - 1);
        look(r + dir, c + 1);
        if (!onBoard(r + dir, c)) break;
        look(r + dir, c);
        const two = (r + 2 * dir) * 8 + c;
        if (!board[(r + dir) * 8 + c] && r === (side === 'w' ? 6 : 1)) seen[two] = true;
        break;
      }
      case 'n': for (const [dr, dc] of KNIGHT_STEPS) look(r + dr, c + dc); break;
      case 'k': for (const [dr, dc] of KING_STEPS) look(r + dr, c + dc); break;
      default: {
        const dirs = p[1] === 'b' ? BISHOP_DIRS : p[1] === 'r' ? ROOK_DIRS : QUEEN_DIRS;
        for (const [dr, dc] of dirs) {
          for (let nr = r + dr, nc = c + dc; onBoard(nr, nc); nr += dr, nc += dc) {
            seen[nr * 8 + nc] = true;
            if (board[nr * 8 + nc]) break;
          }
        }
      }
    }
  }
  return seen;
}

// The board as `side` sees it: hidden squares are empty.
export function fogBoard(board, side) {
  const seen = visibleSquares(board, side);
  return board.map((p, i) => (seen[i] ? p : null));
}
