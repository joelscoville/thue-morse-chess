// Position evaluation and search, shared by the bot, game review and the
// opening analysis tool.
//
// Scores are in centipawns from White's point of view. The search is
// alpha-beta (principal variation search, optionally with late move
// reductions), except that whose turn it is comes from the Thue–Morse order
// (sideAt), not from alternating: a side with two moves in a row maximises
// (or minimises) twice.

import {
  legalMoves, makeMove, sideAt, isInCheck, rulesOf, kingSquare, HILL, HAND_TYPES, other,
  visibleSquares, fromBoard, findMove, legalCaptures, checkingDropTargets, kingPressure, playMove, settle, MAX_PLIES,
  attackMap, KING_TARGETS, kingGap,
} from './engine.js';

// Knights are rated above bishops: with double moves a knight's forks and
// short hops land more often.
export const VALUE = { p: 100, n: 380, b: 330, r: 500, q: 900, k: 0 };
export const MATE = 1_000_000;
const MATE_ZONE = MATE - 10_000;
const Q_DEPTH = 8;
// How far a capture's other effects (piece squares, king danger) can move
// the score beyond the piece's value; crazyhouse king danger swings more.
const DELTA_MARGIN = 200;
const DELTA_MARGIN_DROPS = 450;

// Piece-square tables (the "simplified evaluation function"), White's view,
// index 0 = a8.
const PST = {
  p: [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10,
    5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5,
    5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
  n: [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30,
    -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30,
    -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
  b: [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10,
    -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10,
    -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
  r: [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
  q: [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10,
    -5, 0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10,
    -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
  k: [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30,
    -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10,
    20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
};

// King of the hill: a bonus for the king by its distance (in king steps) to
// the nearest centre square. Racing kings: by how far up the board it is.
const HILL_BONUS = [400, 160, 60, 15, 0, 0, 0, 0];
const RACE_BONUS = [0, 0, 60, 140, 240, 380, 560, 800]; // index: ranks climbed, 0..7
// Racing kings is decided by which king gets to the 8th rank first, so the
// race itself is scored: each king's fewest steps there through squares the
// other side doesn't attack (a king may never stand in check), played out in
// the turn order. Material counts for less: pieces matter by what they block.
const RACE_WIN = 200; // the side the race favours, before the margin
const RACE_MARGIN = 100; // per ply it arrives ahead, up to RACE_MARGIN_CAP
const RACE_MARGIN_CAP = 6;
// A race that ends far off isn't decided yet: its score counts in full only
// when the first king is this few plies from arriving, fading out beyond.
const RACE_HORIZON = 10;
const RACE_MATERIAL = 1; // material's weight in racing kings
const RACE_BLOCKED = 3; // extra steps assumed when no safe path is open now
// King of the hill, likewise: the race to the centre (hillScore). Milder than
// racing kings: here the king can also be checked, and pieces can stop it.
// (Tested against Fairy-Stockfish: stronger weights flagged good moves.)
const HILL_WIN = 100;
const HILL_MARGIN = 40;
const HILL_MARGIN_CAP = 4;
const HILL_HORIZON = 6;
const HILL_FAR = 7; // this many steps or more: not in the race
// A passed pawn (no enemy pawn ahead of it on its own or a neighbouring file),
// by how far it has come, from its start rank to the 7th. Not in horde: there
// it made the review worse against Fairy-Stockfish (most of the horde ends up
// "passed" once Black's few pawns are gone).
const PASSED = [5, 10, 20, 35, 60, 100];
// One the enemy king can't catch, with no other enemy piece to stop it, is
// nearly a queen: the race to the last rank, in the turn order.
const UNSTOPPABLE = 600;
const hillDistance = (k) => Math.min(...HILL.map((h) => Math.max(Math.abs((h >> 3) - (k >> 3)), Math.abs((h & 7) - (k & 7)))));

export function evaluate(state) {
  if (state.winner) return terminalScore(state);
  const rules = rulesOf(state);
  // A king that is racing or heading for the centre shouldn't be kept home.
  const kingTable = !(rules.hill || rules.race);
  let score = 0;
  // The kings, found on the way (the first of each, as kingSquare finds).
  let wk = -1, bk = -1;
  const board = state.board;
  // And what passedScore needs: per file the furthest-back pawn of each side,
  // the pawns, and whether each side has pieces besides its king.
  blackMin.fill(8);
  whiteMax.fill(-1);
  pawnCount = 0; whitePieces = false; blackPieces = false;
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (!p) continue;
    const t = p[1];
    if (t === 'k') { if (p[0] === 'w') { if (wk < 0) wk = i; } else if (bk < 0) bk = i; }
    else if (t === 'p') {
      const f = i & 7, r = i >> 3;
      if (p[0] === 'b') { if (r < blackMin[f]) blackMin[f] = r; } else if (r > whiteMax[f]) whiteMax[f] = r;
      pawnAt[pawnCount++] = i;
    } else if (p[0] === 'w') whitePieces = true; else blackPieces = true;
    const table = rules.race || (t === 'k' && !kingTable) ? 0 : PST[t][p[0] === 'w' ? i : (7 - (i >> 3)) * 8 + (i & 7)]; // mirror for Black
    score += (p[0] === 'w' ? 1 : -1) * (VALUE[t] + table);
  }
  if (rules.race) score = score * RACE_MATERIAL + raceScore(state, wk, bk);
  if (rules.hill) score += hillScore(state, wk, bk);
  if (!rules.race && !rules.horde) score += passedScore(state, wk, bk);
  if (state.hands) {
    for (const t of HAND_TYPES) score += (state.hands.w[t] - state.hands.b[t]) * VALUE[t];
  }
  for (const side of ['w', 'b']) {
    const k = side === 'w' ? wk : bk;
    if (k < 0) continue;
    const sign = side === 'w' ? 1 : -1;
    if (state.hands) {
      const attacker = other(side);
      const pressure = kingPressure(state.board, k, attacker, state.hands[attacker]);
      score -= sign * pressure * (sideAt(state.ply) === attacker && sideAt(state.ply + 1) === attacker ? 2 : 1);
    }
    if (rules.hill) score += sign * HILL_BONUS[hillDistance(k)];
    if (rules.race) score += sign * RACE_BONUS[7 - (k >> 3)];
  }
  return score;
}

// The fewest king steps from `k` to a square where `goal` holds, through
// squares `enemy` doesn't attack and not within the kings' gap of its king
// (on `ek`), or `far` if none is open within that many. Breadth first, layer
// by layer, in a queue reused between calls.
const stepSeen = new Uint8Array(64), stepQueue = new Int8Array(64);
function kingSteps(board, k, enemy, ek, goal, far) {
  if (goal(k)) return 0;
  const own = board[k];
  board[k] = null; // the king itself doesn't block the attacks on where it goes
  const attacked = attackMap(board, enemy);
  board[k] = own;
  // The kings may not end a turn this close (beyond adjacency, which attackMap covers).
  const gap = kingGap();
  if (ek >= 0 && gap > 1) {
    for (let r = Math.max(0, (ek >> 3) - gap); r <= Math.min(7, (ek >> 3) + gap); r++) {
      for (let c = Math.max(0, (ek & 7) - gap); c <= Math.min(7, (ek & 7) + gap); c++) attacked[r * 8 + c] = 1;
    }
  }
  stepSeen.fill(0);
  stepSeen[k] = 1;
  let head = 0, tail = 0;
  stepQueue[tail++] = k;
  for (let steps = 1; head < tail && steps < far; steps++) {
    const end = tail; // this layer
    while (head < end) {
      const targets = KING_TARGETS[stepQueue[head++]];
      for (let j = 0; j < targets.length; j++) {
        const to = targets[j];
        if (stepSeen[to]) continue;
        stepSeen[to] = 1;
        if (board[to]?.[0] === own[0] || attacked[to]) continue;
        if (goal(to)) return steps;
        stepQueue[tail++] = to;
      }
    }
  }
  return far;
}

// Racing kings: steps to the 8th rank, or the rank distance plus RACE_BLOCKED.
const onEighth = (sq) => sq >> 3 === 0;
const raceSteps = (board, k, enemy, ek) => kingSteps(board, k, enemy, ek, onEighth, (k >> 3) + RACE_BLOCKED);

// The ply of `side`'s `steps`-th move from `ply` on (ply - 1: already there).
function arrival(ply, side, steps) {
  if (steps === 0) return ply - 1;
  for (let p = ply, n = 0; ; p++) if (sideAt(p) === side && ++n === steps) return p;
}

// The race, scored for the side it favours. Getting there on the first move
// of an aligned pair leaves the other side that pair's move to draw.
function raceScore(state, w, b) {
  if (w < 0 || b < 0) return 0;
  const aw = arrival(state.ply, 'w', raceSteps(state.board, w, 'b', b));
  const ab = arrival(state.ply, 'b', raceSteps(state.board, b, 'w', w));
  const first = Math.min(aw, ab), second = Math.max(aw, ab);
  if (first % 2 === 0 && second === first + 1) return 0; // a race draw
  const soon = RACE_HORIZON ? Math.max(0, Math.min(1, (2 * RACE_HORIZON - (first - state.ply)) / RACE_HORIZON)) : 1;
  const lead = soon * (RACE_WIN + RACE_MARGIN * Math.min(second - first, RACE_MARGIN_CAP));
  return aw < ab ? lead : -lead;
}

// King of the hill: the same race, to the centre. A win is judged when the
// turn ends, so a king arrives at the end of the turn it steps there in.
const HILL_SET = new Uint8Array(64);
for (const h of HILL) HILL_SET[h] = 1;
const onHill = (sq) => HILL_SET[sq] === 1;
function turnEnd(ply, side) {
  let p = ply;
  while (sideAt(p + 1) === side) p++;
  return p;
}
function hillScore(state, w, b) {
  if (w < 0 || b < 0) return 0;
  const at = (k, side) => {
    const steps = kingSteps(state.board, k, other(side), side === 'w' ? b : w, onHill, HILL_FAR);
    if (steps >= HILL_FAR) return Infinity;
    // Already there mid-turn: it counts when this turn ends. (There when the
    // other side is to move can't happen in play, as the game would be over;
    // it is treated as no race rather than trusted.)
    const ply = steps === 0 ? (sideAt(state.ply) === side ? state.ply : -1) : arrival(state.ply, side, steps);
    return ply < 0 ? Infinity : turnEnd(ply, side);
  };
  const aw = at(w, 'w'), ab = at(b, 'b');
  if (aw === ab) return 0;
  const first = Math.min(aw, ab), second = Math.max(aw, ab);
  const soon = Math.max(0, Math.min(1, (2 * HILL_HORIZON - (first - state.ply)) / HILL_HORIZON));
  const lead = soon * (HILL_WIN + HILL_MARGIN * Math.min(second - first, HILL_MARGIN_CAP));
  return aw < ab ? lead : -lead;
}

// Passed pawns, from White's view (see PASSED and UNSTOPPABLE).
const PASSED_HORIZON = 10;
// Scratch space, reused: per file, the row (0 is the 8th rank) of the
// furthest-back black pawn and of the furthest-back white pawn; the list of
// pawn squares.
const blackMin = new Int8Array(8), whiteMax = new Int8Array(8), pawnAt = new Int8Array(64);
// evaluate fills them (and counts the pawns and the pieces besides kings) on
// its way over the board.
let pawnCount = 0, whitePieces = false, blackPieces = false;
function passedScore(state, wk, bk) {
  const board = state.board, pawns = pawnCount;
  if (!pawns) return 0;
  let whiteHas = whitePieces, blackHas = blackPieces;
  if (state.hands) {
    for (const t of HAND_TYPES) {
      if (state.hands.w[t]) whiteHas = true;
      if (state.hands.b[t]) blackHas = true;
    }
  }
  let score = 0;
  for (let n = 0; n < pawns; n++) {
    const i = pawnAt[n];
    const side = board[i][0], white = side === 'w', enemy = white ? 'b' : 'w';
    const f = i & 7, r = i >> 3;
    let passed = true;
    for (let g = f > 0 ? f - 1 : 0, last = f < 7 ? f + 1 : 7; g <= last; g++) {
      if (white ? blackMin[g] < r : whiteMax[g] > r) { passed = false; break; }
    }
    if (!passed) continue;
    const toGo = white ? r : 7 - r; // rows to the last rank
    let bonus = PASSED[Math.max(0, Math.min(5, 6 - toGo))];
    if (!(white ? blackHas : whiteHas) && !enPassantable(state, i)) {
      const dir = white ? -8 : 8;
      let clear = true;
      for (let sq = i + dir; sq >= 0 && sq < 64; sq += dir) if (board[sq]) { clear = false; break; }
      if (clear) {
        const k = white ? bk : wk;
        // The first ply the enemy king, going straight there, can stand on `sq`.
        const kingAt = (sq) => (k < 0 ? Infinity : arrival(state.ply, enemy, Math.max(Math.abs((k >> 3) - (sq >> 3)), Math.abs((k & 7) - (sq & 7)))));
        // A pawn dropped on the first of two moves can't move on the second.
        const from = state.dropped === i ? state.ply + 1 : state.ply;
        const start = white ? r === 6 : r === 1;
        const moves = toGo - (start ? 1 : 0);
        // The king stops it if it gets to a square on the way before the pawn
        // moves on from there (a king that could stand on the square a double
        // step skips could as soon take the pawn on its own)...
        let caught = false, sq = i;
        for (let j = 1; j <= moves && !caught; j++) {
          const leaves = arrival(from, side, j);
          if (kingAt(sq) < leaves) caught = true;
          sq += j === 1 && start ? 2 * dir : dir;
        }
        // ...or takes the new queen before it moves.
        const pa = arrival(from, side, moves);
        if (!caught && kingAt(sq) < arrival(pa + 1, side, 1)) caught = true;
        if (!caught) bonus += UNSTOPPABLE * Math.max(0, Math.min(1, (2 * PASSED_HORIZON - (pa - state.ply)) / PASSED_HORIZON));
      }
    }
    score += (side === 'w' ? 1 : -1) * bonus;
  }
  return score;
}

// The pawn on `sq` just made a double step that an enemy pawn beside it can take en passant.
function enPassantable(state, sq) {
  if (state.ep?.pawn !== sq) return false;
  const enemy = other(state.board[sq][0]) + 'p';
  return ((sq & 7) > 0 && state.board[sq - 1] === enemy) || ((sq & 7) < 7 && state.board[sq + 1] === enemy);
}

// Faster wins score higher: MATE minus the ply the game ended on.
function terminalScore(state) {
  if (state.winner === 'draw') return 0;
  return state.winner === 'w' ? MATE - state.ply : -(MATE - state.ply);
}

// Few enough pieces that having no legal move is a real possibility: at most
// STALEMATE_PIECES besides the king, and none in hand to drop.
const STALEMATE_PIECES = 3;
function mayBeStalemated(st, side) {
  if (st.hands && HAND_TYPES.some((t) => st.hands[side][t])) return false;
  let n = 0;
  for (const p of st.board) if (p && p[0] === side && p[1] !== 'k' && ++n > STALEMATE_PIECES) return false;
  return true;
}

export const isMateScore = (score) => Math.abs(score) > MATE_ZONE;

// Plies from `ply` until the game ends, for a mate score.
export const pliesToMate = (score, ply) => MATE - Math.abs(score) - ply;

// ---------- Search ----------

const EXACT = 0, LOWER = 1, UPPER = 2;
const TT_MAX = 1_000_000;
const TIMEOUT = Symbol('timeout');

const sameMove = (a, b) => !!a && !!b && a.from === b.from && a.to === b.to;

function captureScore(m) {
  if (!m.captured) return 0;
  if (m.captured[1] === 'k') return MATE;
  return VALUE[m.captured[1]] * 10 - VALUE[m.piece[1]] / 10;
}

// A position's key for the search's cache: a 64-bit hash, as two 32-bit
// halves, of everything that makes it (a string of the whole position cost
// several percent of the search). The key is a number from 53 of those bits;
// the entry keeps the other half (`keyCheck`) to tell two positions apart
// whose numbers happen to match.
// The ply is part of it: the same board with a different ply can have a
// different side to move, and a different run of moves ahead.
const PIECE_INDEX = { wp: 0, wn: 1, wb: 2, wr: 3, wq: 4, wk: 5, bp: 6, bn: 7, bb: 8, br: 9, bq: 10, bk: 11 };
const ZOBRIST_A = new Int32Array(64 * 12), ZOBRIST_B = new Int32Array(64 * 12);
{
  // mulberry32, from a fixed seed (the same keys every run). Not a linear
  // generator such as xorshift: XORs of its outputs would span only 32 bits,
  // and different positions would share keys.
  let s = 0x2545f491;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return t ^ (t >>> 14);
  };
  for (let i = 0; i < ZOBRIST_A.length; i++) { ZOBRIST_A[i] = next(); ZOBRIST_B[i] = next(); }
}
let keyA = 0, keyB = 0;
function mixKey(v) {
  keyA = Math.imul(keyA ^ v, 0x9e3779b1); keyA ^= keyA >>> 15;
  keyB = Math.imul(keyB ^ v, 0x85ebca77); keyB ^= keyB >>> 13;
}
export let keyCheck = 0;
export function keyOf(st) {
  const board = st.board;
  keyA = 0; keyB = 0;
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (p) { const z = i * 12 + PIECE_INDEX[p]; keyA ^= ZOBRIST_A[z]; keyB ^= ZOBRIST_B[z]; }
  }
  mixKey(st.ply);
  const c = st.castle;
  mixKey(c?.w?.k ?? -1); mixKey(c?.w?.q ?? -1); mixKey(c?.b?.k ?? -1); mixKey(c?.b?.q ?? -1);
  mixKey(st.ep ? st.ep.sq * 2 + (st.ep.side === 'w') : -1);
  if (st.hands) {
    for (const t of HAND_TYPES) { mixKey(st.hands.w[t]); mixKey(st.hands.b[t]); }
    mixKey(st.promoted.length);
    for (const sq of st.promoted) mixKey(sq);
    mixKey(st.dropped ?? -1);
  }
  mixKey(st.race === 'w' ? 1 : st.race === 'b' ? 2 : 0);
  keyCheck = keyB;
  return (keyA >>> 0) * 2097152 + (keyB >>> 11);
}

class Searcher {
  constructor(deadline, qDepth = Q_DEPTH, tt = new Map(), reduce = false) {
    this.reduce = reduce;
    this.deadline = deadline;
    this.nodeLimit = Infinity;
    this.qDepth = qDepth;
    this.nodes = 0;
    this.tt = tt;
    this.killers = [];
    this.history = new Int32Array(2 * (64 + HAND_TYPES.length) * 64);
  }

  tick() {
    if (++this.nodes > this.nodeLimit || (this.nodes % 2048 === 0 && Date.now() > this.deadline)) throw TIMEOUT;
  }

  // Extends the search past the depth limit through captures (and promotions),
  // so a leaf is less likely to be scored halfway through an exchange. The side
  // to move may "stand pat" on the static score instead of capturing, except
  // when in check: then standing still is not a real option, so every legal
  // move is searched. Capped at `qDepth` plies.
  quiesce(st, alpha, beta, depth) {
    this.tick();
    if (st.winner) return terminalScore(st);
    const side = sideAt(st.ply);
    const max = side === 'w';
    const inCheck = isInCheck(st.board, side);
    // Moves in the search skip the game-over check (`playMove`), so it is
    // made here where it's cheap or matters: in check (every move is listed
    // anyway, so mate is found), in racing kings, at the move limit, and for
    // a side down to a few pieces (stalemate out of check needs that; testing
    // every position for it costs far more than it ever changed).
    if (inCheck || rulesOf(st).race || st.ply >= MAX_PLIES || mayBeStalemated(st, side)) {
      if (inCheck) legalMoves(st); // cached on the state, so settle reuses the list
      const settled = settle(st);
      if (settled.winner) return terminalScore(settled);
    }
    const stand = evaluate(st);
    if (depth === 0) return stand;

    const immediateWin = max ? MATE - st.ply - 1 : -MATE + st.ply + 1;
    let best = inCheck ? (max ? -Infinity : Infinity) : stand;
    if (!inCheck) {
      if (max) { if (stand >= beta) return stand; alpha = Math.max(alpha, stand); }
      else { if (stand <= alpha) return stand; beta = Math.min(beta, stand); }
    }
    const moves = (inCheck ? legalMoves(st) : legalCaptures(st))
      .sort((a, b) => captureScore(b) - captureScore(a));
    // Delta pruning: skip a capture that can't lift the score to the bound
    // even if it wins the piece outright. Not when the mover moves again (it
    // could take twice), nor for king moves (the hill and the race score
    // where the king stands) or promotions.
    const hopeless = !inCheck && sideAt(st.ply + 1) !== side;
    const margin = st.hands ? DELTA_MARGIN_DROPS : DELTA_MARGIN;
    for (const m of moves) {
      const child = playMove(st, m);
      if (hopeless && m.captured && m.captured[1] !== 'k' && m.piece[1] !== 'k' && !m.promo) {
        // In crazyhouse the piece also goes to the capturer's hand.
        const gain = VALUE[m.captured[1]] * (st.hands ? 2 : 1) + margin;
        // Never one that ends the game, gives check or may stalemate: material
        // says nothing about a mate, a stalemate or a win by the rules (like
        // horde's last piece).
        if ((max ? stand + gain <= alpha : stand - gain >= beta) &&
          !child.winner && !isInCheck(child.board, other(side)) && !mayBeStalemated(child, other(side))) {
          // The skipped capture still counts at the most it could reach, so
          // the score returned stays a true bound (it's cached and reused).
          best = max ? Math.max(best, stand + gain) : Math.min(best, stand - gain);
          continue;
        }
      }
      const v = this.quiesce(child, alpha, beta, depth - 1);
      if (max) { best = Math.max(best, v); alpha = Math.max(alpha, best); }
      else { best = Math.min(best, v); beta = Math.min(beta, best); }
      if (alpha >= beta || best === immediateWin) break;
    }
    return best;
  }

  historyIndex(m) {
    const sideOffset = m.piece[0] === 'w' ? 0 : 64 + HAND_TYPES.length;
    return (sideOffset + m.from) * 64 + m.to;
  }

  order(st, moves, first, ttMove) {
    const [k0, k1] = this.killers[st.ply] || [];
    const checkingDrops = {};
    if (st.hands) {
      const side = sideAt(st.ply);
      const king = kingSquare(st.board, other(side));
      for (const type of HAND_TYPES) {
        if (st.hands[side][type]) checkingDrops[type] = checkingDropTargets(st.board, king, side, type);
      }
    }
    const rank = (m) => {
      if (sameMove(m, first)) return 5e6;
      if (m.captured?.[1] === 'k') return 4e6;
      if (sameMove(m, ttMove)) return 3e6;
      if (m.captured || m.promo) return 2e6 + captureScore(m) + (m.promo ? 800 : 0);
      if (checkingDrops[m.drop]?.includes(m.to)) return 1.5e6;
      if (sameMove(m, k0)) return 1e6 + 2;
      if (sameMove(m, k1)) return 1e6 + 1;
      return this.history[this.historyIndex(m)];
    };
    return moves.map((move) => ({ move, rank: rank(move) }))
      .sort((a, b) => b.rank - a.rank).map(({ move }) => move);
  }

  recordCutoff(ply, m, depth) {
    if (m.captured || m.promo) return;
    const index = this.historyIndex(m);
    this.history[index] = Math.min(500_000, this.history[index] + depth * depth);
    const k = this.killers[ply] || (this.killers[ply] = []);
    if (sameMove(k[0], m)) return;
    k[1] = k[0];
    k[0] = m;
  }

  // Returns { score, pv }. At the review root, try the played move with the
  // full window first so its score is exact before pruning other moves.
  search(st, depth, alpha, beta, hint, played) {
    this.tick();
    if (st.winner) return { score: terminalScore(st), pv: [] };
    if (depth === 0) {
      // A quiet first move can expose the king for an immediate capture on
      // the second. Search all first moves before switching to captures.
      if (sideAt(st.ply) !== sideAt(st.ply + 1)) {
        return { score: this.quiesce(st, alpha, beta, this.qDepth), pv: [] };
      }
      depth = 1;
    }

    const key = keyOf(st), check = keyCheck;
    let entry = this.tt.get(key);
    if (entry && entry.check !== check) entry = undefined; // another position
    if (entry && entry.depth >= depth && !hint && !played) {
      const hit = entry.flag === EXACT ||
        (entry.flag === LOWER && entry.score >= beta) ||
        (entry.flag === UPPER && entry.score <= alpha);
      if (hit) return { score: entry.score, pv: entry.move ? [entry.move] : [] };
    }

    // Captures first: most positions are settled by a capture, and then the
    // quiet moves needn't be listed at all. The order is the same as sorting
    // the full list, since every capture ranks above every quiet move; so this
    // is only done when nothing quiet ranks higher: no played move or line to
    // follow, and a remembered move (if any) that is itself a capture.
    const ttMove = entry?.move;
    const staged = !played && !hint && st.ply < MAX_PLIES && (!ttMove || ttMove.captured || ttMove.promo);
    let moves = staged ? legalCaptures(st) : legalMoves(st);
    // The game-over check skipped by `playMove`; exact here. (With captures
    // there are legal moves, so it is only needed once the full list is made.)
    const gameOver = () => {
      if (moves.length && st.ply < MAX_PLIES) return null;
      const settled = settle(st);
      return settled.winner ? { score: terminalScore(settled), pv: [] } : null;
    };
    if (!staged) {
      const over = gameOver();
      if (over) return over;
    }

    const alpha0 = alpha, beta0 = beta;
    const max = sideAt(st.ply) === 'w';
    let best = { score: max ? -Infinity : Infinity, pv: [] };
    const immediateWin = max ? MATE - st.ply - 1 : -MATE + st.ply + 1;
    let playedScore;
    let first = true;
    let tried = 0;
    const side = sideAt(st.ply);
    // Late move reductions: only where the mover hands over the turn, so a
    // quiet move can't be setting up its own second move.
    const mayReduce = this.reduce && depth >= 3 && !played && sideAt(st.ply + 1) !== side && !isInCheck(st.board, side);
    const [k0, k1] = this.killers[st.ply] || [];
    let done = false;
    const tryMove = (m) => {
      const childHint = hint && sameMove(hint[0], m) ? hint.slice(1) : null;
      const child = playMove(st, m);
      tried++;
      let r;
      if (first) {
        r = this.search(child, depth - 1, alpha, beta, childHint);
        first = false;
      } else {
        // Principal variation search: the first move is usually best, so
        // the rest only need to show they can't beat it (a null window
        // around alpha or beta). One that might gets a full search.
        const nullWindow = (d) => (max ? this.search(child, d, alpha, alpha + 1, childHint)
          : this.search(child, d, beta - 1, beta, childHint));
        const beats = () => (max ? r.score > alpha : r.score < beta);
        // A late quiet move that gives no check is searched a ply shallower
        // first, and in full only if it still looks better.
        const reduced = mayReduce && tried > 3 && !m.captured && !m.promo && !sameMove(m, k0) && !sameMove(m, k1) &&
          !isInCheck(child.board, other(side));
        r = nullWindow(depth - (reduced ? 2 : 1));
        if (reduced && beats()) r = nullWindow(depth - 1);
        if (max ? r.score > alpha && r.score < beta : r.score < beta && r.score > alpha) {
          r = this.search(child, depth - 1, alpha, beta, childHint);
        }
      }
      if (sameMove(m, played)) playedScore = r.score;
      if (max ? r.score > best.score : r.score < best.score) best = { score: r.score, pv: [m, ...r.pv] };
      if (max) alpha = Math.max(alpha, best.score);
      else beta = Math.min(beta, best.score);
      if (best.score === immediateWin) return true;
      if (alpha >= beta) {
        this.recordCutoff(st.ply, m, depth);
        return true;
      }
      return false;
    };
    for (const m of this.order(st, moves, played || hint?.[0], ttMove)) if ((done = tryMove(m))) break;
    if (staged && !done) {
      // No capture settled it: now the quiet moves.
      const captures = moves.length;
      moves = legalMoves(st);
      if (!captures) {
        const over = gameOver();
        if (over) return over;
      }
      const quiet = moves.filter((m) => !m.captured && !m.promo);
      for (const m of this.order(st, quiet, null, ttMove)) if (tryMove(m)) break;
    }

    if (this.tt.size > TT_MAX) evictOldest(this.tt);
    const flag = best.score <= alpha0 ? UPPER : best.score >= beta0 ? LOWER : EXACT;
    this.tt.set(key, { check, depth, score: best.score, flag, move: best.pv[0] || null });
    return played ? { ...best, playedScore } : best;
  }
}

// A full cache drops its older half (a Map keeps insertion order), so the
// newest work, most likely to be wanted again, stays.
function evictOldest(tt) {
  let n = tt.size / 2;
  for (const key of tt.keys()) {
    if (n-- <= 0) break;
    tt.delete(key);
  }
}

// Iterative deepening up to `depth` plies, stopping early after `timeMs`.
// Depth 1 always completes. Returns { score, move, pv, depth, nodes, timedOut }.
// With a legal `played` move, also returns its score from the same iteration.
// `onDepth` is called after each completed depth. `tt`: a position cache to
// share between searches of related positions (a review of one game); its
// keys include the ply, so it must only be shared at the same `qDepth`.
// `enough(result)`: called after each completed depth; true stops there.
// `nodes`: a work budget (positions searched) from depth 2 on; a depth cut
// off by it, or by `timeMs`, is dropped. `timedOut`: the clock (not the
// budget or `enough`) ended the search before `depth`.
// `reduce`: late move reductions (deeper for the time, at a small risk of
// missing a quiet move's point); review uses them, the bots don't.
export function analyse(state, { depth = 4, timeMs = Infinity, nodes = Infinity, qDepth = Q_DEPTH, onDepth, enough, played, tt, reduce } = {}) {
  const searcher = new Searcher(Infinity, qDepth, tt, reduce);
  const start = Date.now();
  let result = null;
  for (let d = 1; d <= depth; d++) {
    if (d === 2) {
      searcher.deadline = start + timeMs;
      searcher.nodeLimit = nodes;
    }
    try {
      const r = searcher.search(state, d, -Infinity, Infinity, result?.pv, played);
      result = { ...r, move: r.pv[0] || null, depth: d, nodes: searcher.nodes };
      onDepth?.(result);
    } catch (e) {
      if (e !== TIMEOUT) throw e;
      result.timedOut = searcher.nodes <= searcher.nodeLimit;
      break;
    }
    if (isMateScore(result.score) && (!played || isMateScore(result.playedScore))) break;
    if (enough?.(result)) break;
  }
  return result;
}

// Bot strength. Two things set the levels apart:
//   defence  not walking into a lost king or obvious material losses
//   offence  taking what the opponent gives away, and going for the win
// Easy and normal defend alike: each move is scored with a short search after
// it, and the one picked is checked a little deeper for a forced loss of the
// king (in this variant, usually a double move: a check, then taking the
// king). They differ in offence:
//   easy    doesn't punish mistakes: it steers toward a small edge (`aim`, in
//           centipawns) rather than the biggest, so a blundered piece is often
//           left alone; it wins only when the king can be taken this turn, and
//           never before ply `winFrom`
//   normal  punishes mistakes: plays for the biggest edge, but it too wins only
//           when the king can be taken this turn (`plainWins`), not by a
//           forced sequence
//   hard    a full search, 3 plies deep (and the safety check): finds forced wins
//   expert  a full search, as deep as its time allows
// Easy and normal pick at random among moves within `slack` of their goal.
export const LEVELS = {
  easy: { slack: 80, aim: 100, winFrom: 50 },
  normal: { slack: 60, plainWins: true },
  hard: { depth: 3, timeMs: 1200 },
  expert: { depth: 20, timeMs: 2500 },
  // Not offered: what hard and expert fall back on (see chooseMove).
  strongest: { slack: 0 },
};
const ATTENTIVE = { depth: 2, qDepth: 2, timeMs: 1000, safetyDepth: 4, safetyMs: 600 };
// Crazyhouse has a hundred or more moves a side (the drops), so the same
// checks need longer; without it they run out of time and miss threats.
const ATTENTIVE_DROPS = { ...ATTENTIVE, timeMs: 2000, safetyMs: 1500 };

export function chooseMove(state, level = 'normal', random = Math.random) {
  const { slack, aim, plainWins = false, depth, timeMs, winFrom = 0 } = LEVELS[level];
  const moves = legalMoves(state);
  if (moves.length === 0) return null;
  const me = sideAt(state.ply);
  const budget = state.hands ? ATTENTIVE_DROPS : ATTENTIVE;
  if (depth) {
    // A full search. If it got as deep as the safety check looks, it has seen
    // everything that check would; if not (crazyhouse's many drops can stop
    // it short), its move gets the same check, so a stronger level never
    // defends worse than a weaker one. Failing that, it chooses as the lower
    // levels do, playing for the biggest edge.
    const r = analyse(state, { depth, timeMs });
    if (r.depth >= budget.safetyDepth || isMateScore(r.score)) return r.move;
    const after = makeMove(state, r.move);
    try {
      if (after.winner || !losesKing(new Searcher(Date.now() + budget.safetyMs, budget.qDepth), after, me)) return r.move;
    } catch (e) {
      if (e !== TIMEOUT) throw e;
    }
    return chooseMove(state, 'strongest', random);
  }

  const mine = (score) => (me === 'w' ? score : -score);
  const holdingBack = state.ply < winFrom;
  const scored = moves.map((m) => {
    const after = makeMove(state, m);
    return { m, after, s: mine(evaluate(after)) };
  });

  let pool = scored;
  // Score each move with a short search, likeliest first, within a time
  // budget. Moves it doesn't reach are dropped (unless none were reached).
  scored.sort((x, y) => y.s - x.s);
  const searcher = new Searcher(Date.now() + budget.timeMs, budget.qDepth);
  {
    let reached = 0;
    // A move needs an exact score only if it could be picked: near the goal
    // found so far. Below a floor well under that (more than twice the slack),
    // the search only has to show the move is worse, which is much quicker.
    // (Wins a level leaves out don't move the goal.)
    const leaveOutWins = aim != null || plainWins || holdingBack;
    let goal = -Infinity;
    try {
      for (const x of scored) {
        if (!x.after.winner) {
          const floor = goal - 2 * slack - 50;
          const [alpha, beta] = me === 'w' ? [floor, Infinity] : [-Infinity, -floor];
          x.s = mine(searcher.search(x.after, budget.depth, alpha, beta).score);
          x.bound = x.s <= floor; // only "no better than this": never picked over a scored move
        }
        if (!(leaveOutWins && x.s >= MATE_ZONE)) goal = Math.max(goal, aim != null ? Math.min(x.s, aim) : x.s);
        reached++;
      }
    } catch (e) {
      if (e !== TIMEOUT) throw e;
    }
    if (reached) pool = scored.slice(0, reached);
    if (pool.some((x) => !x.bound)) pool = pool.filter((x) => !x.bound);
  }

  if ((aim != null || plainWins) && !holdingBack) {
    // The only wins it goes for are in plain sight: the king can be taken this turn.
    const plain = pool.find((x) => winsThisTurn(x.after, me));
    if (plain) return plain.m;
  }

  // Pick a move, and make sure it doesn't lose the king by force a little
  // further ahead. If it does, mark it lost and pick again.
  searcher.deadline = Date.now() + budget.safetyMs;
  for (;;) {
    const x = pick(pool, { aim, slack, leaveOutWins: aim != null || plainWins || holdingBack }, random);
    if (x.s <= -MATE_ZONE) return x.m;
    try {
      if (!losesKing(searcher, x.after, me)) return x.m;
    } catch (e) {
      if (e !== TIMEOUT) throw e;
      return x.m; // out of time: go with it
    }
    x.s = -MATE;
  }
}

// One move from `pool` ({ m, s } with s from the mover's view): among the
// moves within `slack` of the goal, at random. The goal is the best score or,
// for a level with an `aim`, no more than that. Levels that only win in plain
// sight, and easy while holding back, leave out forced wins (unless every
// other move loses); otherwise a win is taken by the fastest route.
function pick(pool, { aim, slack, leaveOutWins }, random) {
  if (leaveOutWins) {
    const calm = pool.filter((x) => x.s < MATE_ZONE);
    if (calm.some((x) => x.s > -MATE_ZONE)) pool = calm;
  }
  const best = Math.max(...pool.map((x) => x.s));
  const goal = aim != null ? Math.min(best, aim) : best;
  const off = (x) => Math.abs(x.s - goal);
  const nearest = Math.min(...pool.map(off));
  const close = pool.filter((x) => off(x) <= (isMateScore(best) && aim == null ? 0 : nearest + slack));
  return close[Math.floor(random() * close.length)];
}

// Whether the opponent can force a win within ATTENTIVE.safetyDepth plies of
// `after`. Searched with a window just at the mate score, so only lines that
// end the game count and everything else is cut off early.
function losesKing(searcher, after, me) {
  const d = ATTENTIVE.safetyDepth;
  return me === 'w'
    ? searcher.search(after, d, -MATE_ZONE - 1, -MATE_ZONE).score <= -MATE_ZONE - 1
    : searcher.search(after, d, MATE_ZONE, MATE_ZONE + 1).score >= MATE_ZONE + 1;
}

// Whether `me` has won, or can take the king with the next move of this same
// turn (the second of a double move).
function winsThisTurn(after, me) {
  if (after.winner) return after.winner === me;
  return sideAt(after.ply) === me && legalMoves(after).some((m) => m.captured?.[1] === 'k');
}

// ---------- Fog of war ----------

// What `me` believes the board is, having seen only what its own pieces see:
// what is in sight now, plus each of the opponent's pieces where it was last
// seen. It knows how many pieces the opponent has (the start, less what it has
// taken), so when it remembers too many, some have moved out of sight: the
// ones seen longest ago (the king last) are forgotten. The opponent's castling
// rights are assumed kept until its king or rook is seen off its square. The
// bot plays on this guess, not the real board.
export function believe(states, me) {
  const enemy = other(me);
  const mem = states[0].board.slice(); // everyone knows the starting position
  const seenAt = new Array(64).fill(0);
  // The opponent's castling rights, as far as can be told (its own are known).
  const rights = { ...states[0].castle[enemy] };
  const kingHome = states[0].board.indexOf(enemy + 'k');
  states.forEach((st, i) => {
    const seen = visibleSquares(st.board, me);
    for (let sq = 0; sq < 64; sq++) {
      if (seen[sq]) {
        mem[sq] = st.board[sq];
        seenAt[sq] = i;
      } else if (mem[sq]?.[0] !== enemy) {
        mem[sq] = null; // your own pieces are always in sight, so that one moved
      }
    }
    // The king is one piece: seen somewhere, it isn't anywhere else.
    const kingSeen = st.board.some((p, sq) => p === enemy + 'k' && seen[sq]);
    if (kingSeen) for (let sq = 0; sq < 64; sq++) if (!seen[sq] && mem[sq] === enemy + 'k') mem[sq] = null;
    // Its castling rights: given up once its king is seen anywhere but home
    // (or home is seen without it), or that rook's square is seen without it.
    const kingAway = (seen[kingHome] && st.board[kingHome] !== enemy + 'k') ||
      st.board.some((p, sq) => p === enemy + 'k' && seen[sq] && sq !== kingHome);
    for (const wing of ['k', 'q']) {
      const rook = rights[wing];
      if (rook == null) continue;
      if (kingAway || (seen[rook] && st.board[rook] !== enemy + 'r')) rights[wing] = null;
    }
    const count = st.board.filter((p) => p?.[0] === enemy).length;
    const remembered = [];
    for (let sq = 0; sq < 64; sq++) if (mem[sq]?.[0] === enemy && !seen[sq]) remembered.push(sq);
    const extra = mem.filter((p) => p?.[0] === enemy).length - count;
    if (extra > 0) {
      const freshness = (sq) => (mem[sq][1] === 'k' ? Infinity : seenAt[sq]);
      remembered.sort((a, b) => freshness(a) - freshness(b));
      for (const sq of remembered.slice(0, extra)) mem[sq] = null;
    }
  });
  const last = states[states.length - 1];
  return fromBoard(mem, last.ply, { [me]: last.castle[me], [enemy]: rights }, null, { variant: last.variant, c960: last.c960 });
}

// The bot's move in fog of war: chosen on what it believes, then played on the
// real board (the moves of its own pieces are the same on both, since a piece
// sees every square it can move to). Falls back to any legal move.
export function chooseFogMove(states, level, random = Math.random) {
  const real = states[states.length - 1];
  const moves = legalMoves(real);
  if (!moves.length) return null;
  const guess = believe(states, sideAt(real.ply));
  const m = chooseMove(guess, level, random);
  return (m && findMove(real, m.from, m.to)) || moves[Math.floor(random() * moves.length)];
}
