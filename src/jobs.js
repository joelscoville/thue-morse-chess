// Engine work that runs off the main thread: the bot's move and game review.
// Each job gets its own worker, so cancelling a job just ends its worker.

import { replay } from './engine.js';
import { chooseMove, analyse } from './search.js';

const REVIEW_TIME_MS = 300; // per position

// The work itself, one reply at a time. A worker runs it straight through; the
// main-thread fallback runs one step per task so it can be cancelled between steps.
export function* replies(job) {
  const states = replay(job.moves);
  if (job.type === 'move') {
    const m = chooseMove(states[states.length - 1], job.level);
    yield { move: m ? [m.from, m.to] : null };
  } else if (job.type === 'review') {
    for (let i = job.from; i < states.length; i++) {
      const r = analyse(states[i], { depth: 10, timeMs: REVIEW_TIME_MS });
      yield { index: i, score: r.score, best: r.move ? [r.move.from, r.move.to] : null };
    }
    yield { done: true };
  }
}

// Start a job. `onMessage` gets every reply. Returns { cancel }.
export function start(job, onMessage) {
  let cancelled = false;
  let worker = null;
  let timer = 0;

  function runHere() {
    // No module workers: run on this thread, a step at a time, after the
    // current frame has painted.
    const steps = replies(job);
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
