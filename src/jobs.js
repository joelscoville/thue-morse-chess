// Engine work that runs off the main thread: the bot's move and game review.
// Each job gets its own worker, so cancelling a job just ends its worker.

import { replay, rulesOf, upcomingRuns, makeMove, legalMoves, sideAt } from './engine.js';
import { gradeMoves } from './classify.js';
import { chooseMove, chooseFogMove, analyse, isMateScore } from './search.js';

// Review works in passes: a quick one grades every move, then the moves that
// aren't settled are searched again, deeper each time. A grade needs the
// search to see the rest of the mover's turn and the opponent's whole reply
// ("reply depth"); each pass goes this many plies past it. Depth, not time,
// decides the grades, so a slow device reaches the same ones (just later).
export const PASSES = [
  { extra: 1, nodes: 100_000 },
  { extra: 3, nodes: 600_000 },
  { extra: 6, nodes: 2_000_000 },
];
// A pass's `nodes` (positions searched) is only a safety net for a position
// that explodes: a depth it cuts off is dropped.
// A grade that stays the same for this many depths in a row, counted from one
// ply past the reply, is settled: it isn't searched again. Depths count by
// where their search ends (searchHorizon): two that end on the same ply are
// one look, not two.
const STABLE_DEPTHS = 3;
// A safety net too, for a search far slower than expected.
const TIME_CAP_MS = 30_000;
// The main thread can't search long without freezing the screen: it does the
// first pass only, with a third of the time cap.
const MAIN_THREAD_PASSES = 1;
const MAIN_THREAD_TIME_SCALE = 1 / 3;

// One position's evaluation: { score, playedScore, best, depth, provisional,
// settled, pass }. `provisional`: too shallow to grade (the reply wasn't seen).
// `settled`: no further pass would change it (an only move, a forced mate,
// a grade stable over several depths, the last pass's depth reached, or the
// last pass cut short by its node cap, which would cut it short again).
// `pass`: the pass it counts as done for; one cut short by the clock (a slow
// device) counts as the pass before, so it is tried again next time.
// `beyond`: the depth an earlier pass reached; the grade only counts as
// stable past where that search ended, so a re-search can't settle on a
// shallower (or no deeper) answer.
// `tt`: a position cache shared across one game's review.
export function reviewPosition(state, played, { pass = PASSES.length - 1, beyond = 0, timeMs = TIME_CAP_MS, tt } = {}) {
  const runs = upcomingRuns(state.ply, 4);
  const replyDepth = runs[0].length + runs[1].length;
  const depth = replyDepth + PASSES[pass].extra;
  const last = pass === PASSES.length - 1;
  let sure = false;
  let enough;
  if (played) {
    const after = makeMove(state, played);
    const kinds = [];
    let lastHorizon = -1;
    enough = (r) => {
      if (r.depth <= replyDepth) return false;
      const kind = gradeMoves([state, after], [{ score: r.score, playedScore: r.playedScore }])[0]?.kind;
      // A depth that ends on the same ply as the one before (a search that
      // stops where the mover moves again goes one ply on) is no new look:
      // it replaces that depth's grade rather than counting as another.
      const horizon = searchHorizon(state.ply, r.depth);
      if (horizon === lastHorizon) kinds[kinds.length - 1] = kind;
      else kinds.push(kind);
      lastHorizon = horizon;
      sure = horizon > searchHorizon(state.ply, beyond) && kinds.length >= STABLE_DEPTHS &&
        kinds.slice(-STABLE_DEPTHS).every((k) => k === kinds[kinds.length - 1]);
      return sure;
    };
  }
  const drops = rulesOf(state).drops;
  const result = analyse(state, {
    depth, timeMs, nodes: PASSES[pass].nodes, qDepth: drops ? 3 : undefined, played, tt, reduce: true, enough,
  });
  const resolved = isMateScore(result.score) && isMateScore(result.playedScore);
  // The last pass cut short by its node cap (not the clock) would be cut
  // short the same way next time: nothing further to search.
  const capped = last && !result.timedOut && result.depth < depth;
  const settled = !played || resolved || sure || (last && result.depth >= depth) || capped || legalMoves(state).length === 1;
  return {
    score: result.score,
    playedScore: result.playedScore,
    best: result.move ? [result.move.from, result.move.to] : null,
    depth: result.depth,
    provisional: !!played && !resolved && result.depth < replyDepth,
    settled,
    pass: result.timedOut && !settled ? pass - 1 : pass,
  };
}

// The ply a search of `depth` from `ply` ends on: the search doesn't stop
// where the side to move moves again, but goes one ply on (search.js). The
// nominal end: reductions shorten some lines, and the capture search past it
// lengthens others.
function searchHorizon(ply, depth) {
  const end = ply + depth;
  return sideAt(end) === sideAt(end + 1) ? end + 1 : end;
}

// Neighbouring positions checked against each other: a move's score is the
// score of the position it leads to. That position was searched on its own,
// and if deeper than this move's search saw it (that search reached it one
// ply short of its own depth) its score is the better one. `reach`: how deep
// a score has been seen, counting what later positions passed back. Merely as
// deep isn't enough: tested against Fairy-Stockfish, that version made king
// of the hill and crazyhouse grades worse.
// Going from the end back, it replaces the move's score. When the move was
// also the engine's first choice the position's score follows, so a lost race
// found later shows up earlier along the line; but if that made the move
// worse, another move may now be the best one, so the position is marked
// `recheck` and searched again (a real mistake must not hide behind "best").
// A real mistake stops the chain: its position keeps the better move's score.
// Each correction starts again from the position's own search (`own`, kept on
// the first one), so a later, deeper look can move a score either way.
// Returns the indices changed.
export function reconcile(states, evals) {
  const changed = [];
  for (let i = states.length - 2; i >= 0; i--) {
    const e = evals[i], f = evals[i + 1];
    if (!e || !f || e.provisional || f.provisional) continue;
    const reach = f.reach ?? f.depth;
    const own = e.own ?? { score: e.score, playedScore: e.playedScore };
    // Not deeper (any more: a correction further on may have been undone):
    // the position's own search stands.
    const deeper = reach >= e.depth;
    const m = states[i + 1].last;
    const first = e.best && e.best[0] === m.from && e.best[1] === m.to;
    const white = sideAt(states[i].ply) === 'w';
    const score = !deeper ? own.score : first ? f.score : (white ? Math.max : Math.min)(own.score, f.score);
    // `reach` grows only when the position's own score now comes from the deeper search.
    const next = { ...e, own, playedScore: deeper ? f.score : own.playedScore, score, reach: deeper && score === f.score && score !== own.score ? Math.max(e.depth, reach + 1) : e.depth };
    if (next.reach === e.depth) delete next.reach; // unset means its own depth
    delete next.recheck;
    if (deeper && first && (white ? f.score < own.score : f.score > own.score)) next.recheck = true;
    if (next.score === e.score && next.playedScore === e.playedScore && (next.reach ?? e.depth) === (e.reach ?? e.depth) && next.recheck === e.recheck) continue;
    // A changed grade, or a position to recheck, is searched again by the next pass.
    const kind = (x) => gradeMoves([states[i], states[i + 1]], [x])[0]?.kind;
    if (next.recheck || kind(next) !== kind(e)) next.settled = false;
    evals[i] = next;
    changed.push(i);
  }
  return changed;
}

// Which moves to refine first: ungraded ones, then the worst graded (a wrong
// blunder label is the costliest mistake a review can make).
const URGENCY = { blunder: 1, mistake: 2, inaccuracy: 3 };

// The work itself, one reply at a time. A worker runs it straight through; the
// main-thread fallback runs one step per task so it can be cancelled between steps.
export function* replies(job) {
  const states = replay(job.moves, job.setup);
  if (job.type === 'move') {
    const now = states[states.length - 1];
    // In fog of war the bot sees only what its pieces see.
    const m = rulesOf(now).fog ? chooseFogMove(states, job.level) : chooseMove(now, job.level);
    yield { move: m ? [m.from, m.to] : null };
  } else if (job.type === 'review') {
    // `evals`: what earlier runs saved, each with the `pass` it came from; the
    // review carries on from there. Each reply is one position's evaluation.
    const evals = (job.evals ?? []).slice(0, states.length);
    const passes = job.mainThread ? MAIN_THREAD_PASSES : PASSES.length;
    const timeMs = TIME_CAP_MS * (job.mainThread ? MAIN_THREAD_TIME_SCALE : 1);
    const tt = new Map();
    for (let pass = 0; pass < passes; pass++) {
      const todo = states.map((_, i) => i).filter((i) => !evals[i] || (!evals[i].settled && evals[i].pass < pass));
      if (pass > 0) {
        const grades = gradeMoves(states, evals);
        const rank = (i) => (evals[i].provisional ? 0 : URGENCY[grades[i]?.kind] ?? 4);
        todo.sort((a, b) => rank(a) - rank(b) || a - b);
      }
      for (const i of todo) {
        const before = evals[i];
        const now = reviewPosition(states[i], states[i + 1]?.last, { pass, beyond: before?.depth ?? 0, timeMs, tt });
        // A search cut short by its safety net can end shallower than an
        // earlier pass did; the deeper result stands.
        evals[i] = before && before.depth > now.depth ? { ...before, pass: now.pass } : now;
        yield { index: i, ...evals[i] };
      }
      // Only after a pass that searched something: nothing else is new.
      if (todo.length) for (const i of reconcile(states, evals).reverse()) yield { index: i, ...evals[i] };
    }
    // After the last pass nothing would search the positions to recheck: do
    // it here, once, at that pass's depth, and check the neighbours again.
    // (What that check flags in turn waits for the next time the review opens.)
    const recheck = states.map((_, i) => i).filter((i) => evals[i]?.recheck);
    for (const i of recheck) {
      const before = evals[i];
      const now = reviewPosition(states[i], states[i + 1]?.last, { pass: passes - 1, beyond: before.depth, timeMs, tt });
      // As in the passes, a deeper earlier search stands.
      evals[i] = before.depth > now.depth ? { ...before, recheck: undefined } : now;
      yield { index: i, ...evals[i] };
    }
    if (recheck.length) for (const i of reconcile(states, evals).reverse()) yield { index: i, ...evals[i] };
    yield { done: true };
  }
}

// Start a job. `onMessage` gets every reply. Returns { cancel }.
export function start(job, onMessage) {
  let cancelled = false;
  let worker = null;
  let timer = 0;
  // A review's evaluations so far, so a fallback carries on from them.
  const evals = (job.evals ?? []).slice();

  function runHere() {
    // No module workers: run on this thread, a step at a time, after the
    // current frame has painted.
    const steps = replies({ ...job, mainThread: true, evals });
    const step = () => {
      if (cancelled) return;
      const { value, done } = steps.next();
      if (done) return;
      onMessage(value);
      timer = setTimeout(step, 0);
    };
    timer = setTimeout(step, 30);
  }

  try {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      if (cancelled) return;
      // The bot's move is a single reply; a review ends with { done }.
      if (job.type === 'move' || e.data.done) worker.terminate();
      if (e.data.index != null) {
        const { index, ...evaluation } = e.data;
        evals[index] = evaluation;
      }
      onMessage(e.data);
    };
    worker.onerror = (e) => {
      e.preventDefault();
      worker.terminate();
      worker = null;
      runHere();
    };
    worker.postMessage(job);
  } catch {
    runHere();
  }

  return {
    cancel() {
      cancelled = true;
      clearTimeout(timer);
      worker?.terminate();
    },
  };
}
