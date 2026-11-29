// Position evaluation and search, shared by the bot, game review and the
// opening analysis tool.
//
// Scores are in centipawns from White's point of view. The search is plain
// alpha-beta, except that whose turn it is comes from the Thue–Morse order
// (sideAt), not from alternating: a side with two moves in a row maximises
// (or minimises) twice.

import {
  legalMoves, makeMove, sideAt, isInCheck, rulesOf, kingSquare, HILL, HAND_TYPES, other,
  visibleSquares, fromBoard, findMove, legalCaptures,
} from './engine.js';

// Knights are rated above bishops: with double moves a knight's forks and
// short hops land more often.
export const VALUE = { p: 100, n: 380, b: 330, r: 500, q: 900, k: 0 };
export const MATE = 1_000_000;
const MATE_ZONE = MATE - 10_000;
const Q_DEPTH = 8;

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
  if (state.hands) {
    for (const t of HAND_TYPES) score += (state.hands.w[t] - state.hands.b[t]) * VALUE[t];
  }
  for (const side of ['w', 'b']) {
    const k = kingSquare(state.board, side);
    if (k < 0) continue;
    const sign = side === 'w' ? 1 : -1;
    if (rules.hill) score += sign * HILL_BONUS[hillDistance(k)];
    if (rules.race) score += sign * RACE_BONUS[7 - (k >> 3)];
  }
  return score;
}

// Faster wins score higher: MATE minus the ply the game ended on.
function terminalScore(state) {
  if (state.winner === 'draw') return 0;
  return state.winner === 'w' ? MATE - state.ply : -(MATE - state.ply);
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
  constructor(deadline, qDepth = Q_DEPTH) {
    this.deadline = deadline;
    this.qDepth = qDepth;
    this.nodes = 0;
    this.tt = new Map();
    this.killers = [];
  }

  tick() {
    if (++this.nodes % 2048 === 0 && Date.now() > this.deadline) throw TIMEOUT;
  }

  // Extends the search past the depth limit through captures (and promotions),
  // so a leaf is less likely to be scored halfway through an exchange. The side
  // to move may "stand pat" on the static score instead of capturing, except
  // when in check: then standing still is not a real option, so every legal
  // move is searched. Capped at `qDepth` plies.
  quiesce(st, alpha, beta, depth) {
    this.tick();
    const stand = evaluate(st);
    if (st.winner || depth === 0) return stand;
    const side = sideAt(st.ply);
    const max = side === 'w';
    const inCheck = isInCheck(st.board, side);

    let best = inCheck ? (max ? -Infinity : Infinity) : stand;
    if (!inCheck) {
      if (max) { if (stand >= beta) return stand; alpha = Math.max(alpha, stand); }
      else { if (stand <= alpha) return stand; beta = Math.min(beta, stand); }
    }
    const moves = (inCheck ? legalMoves(st) : legalCaptures(st))
      .sort((a, b) => captureScore(b) - captureScore(a));
    for (const m of moves) {
      const v = this.quiesce(makeMove(st, m), alpha, beta, depth - 1);
      if (max) { best = Math.max(best, v); alpha = Math.max(alpha, best); }
      else { best = Math.min(best, v); beta = Math.min(beta, best); }
      if (alpha >= beta) break;
    }
    return best;
  }

  order(moves, first, ttMove, ply) {
    const [k0, k1] = this.killers[ply] || [];
    const rank = (m) => {
      if (sameMove(m, first)) return 4e6;
      if (sameMove(m, ttMove)) return 3e6;
      if (m.captured || m.promo) return 2e6 + captureScore(m) + (m.promo ? 800 : 0);
      if (sameMove(m, k0)) return 1e6 + 2;
      if (sameMove(m, k1)) return 1e6 + 1;
      return 0;
    };
    return moves.slice().sort((a, b) => rank(b) - rank(a));
  }

  addKiller(ply, m) {
    if (m.captured) return;
    const k = this.killers[ply] || (this.killers[ply] = []);
    if (sameMove(k[0], m)) return;
    k[1] = k[0];
    k[0] = m;
  }

  // Returns { score, pv }. `hint` is the previous iteration's line, tried first.
  search(st, depth, alpha, beta, hint) {
    this.tick();
    if (st.winner) return { score: terminalScore(st), pv: [] };
    if (depth === 0) return { score: this.quiesce(st, alpha, beta, this.qDepth), pv: [] };

    const key = keyOf(st);
    const entry = this.tt.get(key);
    if (entry && entry.depth >= depth && !hint) {
      const hit = entry.flag === EXACT ||
        (entry.flag === LOWER && entry.score >= beta) ||
        (entry.flag === UPPER && entry.score <= alpha);
      if (hit) return { score: entry.score, pv: entry.move ? [entry.move] : [] };
    }

    const alpha0 = alpha, beta0 = beta;
    const max = sideAt(st.ply) === 'w';
    let best = { score: max ? -Infinity : Infinity, pv: [] };
    for (const m of this.order(legalMoves(st), hint?.[0], entry?.move, st.ply)) {
      const childHint = hint && sameMove(hint[0], m) ? hint.slice(1) : null;
      const r = this.search(makeMove(st, m), depth - 1, alpha, beta, childHint);
      if (max ? r.score > best.score : r.score < best.score) best = { score: r.score, pv: [m, ...r.pv] };
      if (max) alpha = Math.max(alpha, best.score);
      else beta = Math.min(beta, best.score);
      if (alpha >= beta) {
        this.addKiller(st.ply, m);
        break;
      }
    }

    if (this.tt.size > TT_MAX) this.tt.clear();
    const flag = best.score <= alpha0 ? UPPER : best.score >= beta0 ? LOWER : EXACT;
    this.tt.set(key, { depth, score: best.score, flag, move: best.pv[0] || null });
    return best;
  }
}

// Iterative deepening up to `depth` plies, stopping early after `timeMs`.
// Depth 1 always completes. Returns { score, move, pv, depth, nodes }.
// `onDepth` is called after each completed depth.
export function analyse(state, { depth = 4, timeMs = Infinity, onDepth } = {}) {
  const searcher = new Searcher(Infinity);
  const start = Date.now();
  let result = null;
  for (let d = 1; d <= depth; d++) {
    if (d === 2) searcher.deadline = start + timeMs;
    try {
      const r = searcher.search(state, d, -Infinity, Infinity, result?.pv);
      result = { score: r.score, move: r.pv[0] || null, pv: r.pv, depth: d, nodes: searcher.nodes };
      onDepth?.(result);
    } catch (e) {
      if (e !== TIMEOUT) throw e;
      break;
    }
    if (isMateScore(result.score)) break; // a forced result won't change with depth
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
