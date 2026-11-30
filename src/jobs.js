// Engine work that runs off the main thread: the bot's move and game review.
// Each job gets its own worker, so cancelling a job just ends its worker.

import { replay, rulesOf, upcomingRuns, makeMove, legalMoves } from './engine.js';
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
// ply past the reply, is settled: it isn't searched again.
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
// a grade stable over several depths, or the last pass's depth reached).
// `pass`: the pass it counts as done for; one cut short by the clock (a slow
// device) counts as the pass before, so it is tried again next time.
// `beyond`: the depth an earlier pass reached; the grade only counts as
// stable past it, so a re-search can't settle on a shallower answer.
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
    enough = (r) => {
      if (r.depth <= replyDepth) return false;
      kinds.push(gradeMoves([state, after], [{ score: r.score, playedScore: r.playedScore }])[0]?.kind);
      sure = r.depth > beyond && kinds.length >= STABLE_DEPTHS &&
        kinds.slice(-STABLE_DEPTHS).every((k) => k === kinds[kinds.length - 1]);
      return sure;
    };
  }
  const drops = rulesOf(state).drops;
  const result = analyse(state, {
    depth, timeMs, nodes: PASSES[pass].nodes, qDepth: drops ? 3 : undefined, played, tt, reduce: true, enough,
  });
  const resolved = isMateScore(result.score) && isMateScore(result.playedScore);
  const settled = !played || resolved || sure || (last && result.depth >= depth) || legalMoves(state).length === 1;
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
    }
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
