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
  attackMap, KING_TARGETS,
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
const hillDistance = (k) => Math.min(...HILL.map((h) => Math.max(Math.abs((h >> 3) - (k >> 3)), Math.abs((h & 7) - (k & 7)))));

export function evaluate(state) {
  if (state.winner) return terminalScore(state);
  const rules = rulesOf(state);
  // A king that is racing or heading for the centre shouldn't be kept home.
  const kingTable = !(rules.hill || rules.race);
  let score = 0;
  state.board.forEach((p, i) => {
    if (!p) return;
    const t = p[1];
    const table = rules.race || (t === 'k' && !kingTable) ? 0 : PST[t][p[0] === 'w' ? i : (7 - (i >> 3)) * 8 + (i & 7)]; // mirror for Black
    score += (p[0] === 'w' ? 1 : -1) * (VALUE[t] + table);
  });
  if (rules.race) score = score * RACE_MATERIAL + raceScore(state);
  if (state.hands) {
    for (const t of HAND_TYPES) score += (state.hands.w[t] - state.hands.b[t]) * VALUE[t];
  }
  for (const side of ['w', 'b']) {
    const k = kingSquare(state.board, side);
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

// Racing kings: the fewest king steps from `k` to the 8th rank through squares
// `enemy` doesn't attack, or the rank distance plus RACE_BLOCKED if none is open.
function raceSteps(board, k, enemy) {
  const rank = k >> 3;
  if (rank === 0) return 0;
  const own = board[k];
  board[k] = null; // the king itself doesn't block the attacks on where it goes
  const attacked = attackMap(board, enemy);
  board[k] = own;
  const seen = new Uint8Array(64);
  seen[k] = 1;
  let layer = [k];
  for (let steps = 1; layer.length && steps <= rank + RACE_BLOCKED; steps++) {
    const next = [];
    for (const sq of layer) {
      for (const to of KING_TARGETS[sq]) {
        if (seen[to]) continue;
        seen[to] = 1;
        if (board[to]?.[0] === own[0] || attacked[to]) continue;
        if (to >> 3 === 0) return steps;
        next.push(to);
      }
    }
    layer = next;
  }
  return rank + RACE_BLOCKED;
}

// The ply of `side`'s `steps`-th move from `ply` on (ply - 1: already there).
function arrival(ply, side, steps) {
  if (steps === 0) return ply - 1;
  for (let p = ply, n = 0; ; p++) if (sideAt(p) === side && ++n === steps) return p;
}

// The race, scored for the side it favours. Getting there on the first move
// of an aligned pair leaves the other side that pair's move to draw.
function raceScore(state) {
  const w = kingSquare(state.board, 'w'), b = kingSquare(state.board, 'b');
  if (w < 0 || b < 0) return 0;
  const aw = arrival(state.ply, 'w', raceSteps(state.board, w, 'b'));
  const ab = arrival(state.ply, 'b', raceSteps(state.board, b, 'w'));
  const first = Math.min(aw, ab), second = Math.max(aw, ab);
  if (first % 2 === 0 && second === first + 1) return 0; // a race draw
  const soon = RACE_HORIZON ? Math.max(0, Math.min(1, (2 * RACE_HORIZON - (first - state.ply)) / RACE_HORIZON)) : 1;
  const lead = soon * (RACE_WIN + RACE_MARGIN * Math.min(second - first, RACE_MARGIN_CAP));
  return aw < ab ? lead : -lead;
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

export function keyOf(st) {
  // The ply is part of the key: the same board with a different ply can have
  // a different side to move, and a different run of moves ahead.
  const c = st.castle;
  let key = st.board.map((p) => p || '..').join('') + st.ply +
    ':' + c.w.k + ',' + c.w.q + ',' + c.b.k + ',' + c.b.q +
    (st.ep ? st.ep.sq + st.ep.side : '-');
  if (st.hands) key += '|' + HAND_TYPES.map((t) => st.hands.w[t] + '.' + st.hands.b[t]).join(',') + '|' + st.promoted.join(',') + '/' + st.dropped;
  if (st.race) key += st.race;
  return key;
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

    const key = keyOf(st);
    const entry = this.tt.get(key);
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
    this.tt.set(key, { depth, score: best.score, flag, move: best.pv[0] || null });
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
