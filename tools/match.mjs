// Engine against engine: how much stronger is one setting than another?
//
//   node tools/match.mjs --a '{"depth":4}' --b '{"depth":5}' --games 40 [--variant crazyhouse] [--threads 4]
//
// A side is a bot level ("easy", "normal", "hard", "expert") or a search
// setting { depth, timeMs } (timeMs left out: no time limit, so the result
// doesn't depend on how busy the machine is). Games start from random
// openings (a few random moves), each played twice with colours swapped, so
// neither side gets the better opening. Prints wins/draws/losses for A and an
// Elo difference with a 95% range: positive means A is stronger.

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { initialState, legalMoves, makeMove, sideAt } from '../src/engine.js';
import { chooseMove, analyse } from '../src/search.js';

const OPENING_PLIES = 4;
const LEVELS = ['easy', 'normal', 'hard', 'expert'];

function args() {
  const out = { a: '"expert"', b: '"hard"', games: 20, variant: 'standard', threads: 4, seed: 1 };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) out[argv[i].replace(/^--/, '')] = argv[i + 1];
  return { ...out, a: JSON.parse(out.a), b: JSON.parse(out.b), games: Number(out.games), threads: Number(out.threads), seed: Number(out.seed) };
}

function random(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}

function move(side, state, rnd) {
  if (typeof side === 'string' && LEVELS.includes(side)) return chooseMove(state, side, rnd);
  return analyse(state, { depth: side.depth, timeMs: side.timeMs ?? Infinity }).move;
}

// One pair of games from the same opening: A as white, then A as black.
// Returns A's points from each.
function pair(a, b, variant, seed) {
  const rnd = random(seed);
  let opening = initialState({ variant });
  for (let i = 0; i < OPENING_PLIES && !opening.winner; i++) {
    const moves = legalMoves(opening);
    opening = makeMove(opening, moves[Math.floor(rnd() * moves.length)]);
  }
  return ['w', 'b'].map((aSide) => {
    let s = opening;
    while (!s.winner) {
      const side = sideAt(s.ply) === aSide ? a : b;
      s = makeMove(s, move(side, s, rnd));
    }
    return s.winner === 'draw' ? 0.5 : s.winner === aSide ? 1 : 0;
  });
}

if (isMainThread) {
  const { a, b, games, variant, threads, seed } = args();
  const pairs = Math.ceil(games / 2);
  const scores = [];
  let next = 0;
  const started = Date.now();
  await Promise.all(Array.from({ length: Math.min(threads, pairs) }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { a, b, variant } });
    const give = () => (next < pairs ? worker.postMessage(seed * 1000 + next++) : worker.terminate().then(resolve));
    worker.on('message', (pts) => { scores.push(...pts); give(); });
    worker.on('error', reject);
    give();
  })));
  const n = scores.length;
  const mean = scores.reduce((x, y) => x + y, 0) / n;
  const wins = scores.filter((x) => x === 1).length, draws = scores.filter((x) => x === 0.5).length;
  const sd = Math.sqrt(scores.reduce((t, x) => t + (x - mean) ** 2, 0) / Math.max(1, n - 1));
  const elo = (p) => (p <= 0 ? -Infinity : p >= 1 ? Infinity : -400 * Math.log10(1 / p - 1));
  const lo = elo(mean - 1.96 * sd / Math.sqrt(n)), hi = elo(mean + 1.96 * sd / Math.sqrt(n));
  const fmt = (x) => (Number.isFinite(x) ? Math.round(x) : x > 0 ? '+inf' : '-inf');
  console.log(JSON.stringify({
    variant, a, b, games: n, aWins: wins, draws, aLosses: n - wins - draws, aScore: +mean.toFixed(3),
    elo: fmt(elo(mean)), elo95: [fmt(lo), fmt(hi)], minutes: +((Date.now() - started) / 60000).toFixed(1),
  }));
} else {
  const { a, b, variant } = workerData;
  parentPort.on('message', (seed) => parentPort.postMessage(pair(a, b, variant, seed)));
}
