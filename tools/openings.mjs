// Opening analysis: how good is each of White's 20 first moves?
//
// Usage: node tools/openings.mjs [maxDepth=6] [outFile] [moves, e.g. e2e4,b1c3]
//
// Each first move is searched in its own worker thread, deepening one ply at a
// time. Every completed depth is printed and saved as
//   { move, depth, score, line, nodes, ms }
// with scores in centipawns from White's view. Depth counts plies after
// White's first move. See tools/summarize.mjs for the table.

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { initialState, legalMoves, makeMove, squareName, sideAt } from '../src/engine.js';
import { analyse } from '../src/search.js';

const moveName = (m) => squareName(m.from) + squareName(m.to) + (m.promo ? 'q' : '');

// "1B:e7e5 2B:g8f6 3W:..." — ply number and side, so double moves stand out.
const lineText = (startPly, pv) => pv.map((m, i) => `${startPly + i}${sideAt(startPly + i).toUpperCase()}:${moveName(m)}`).join(' ');

if (!isMainThread) {
  const { move, maxDepth } = workerData;
  const s0 = initialState();
  const after = makeMove(s0, legalMoves(s0).find((m) => moveName(m) === move));
  let started = Date.now();
  analyse(after, {
    depth: maxDepth,
    onDepth(r) {
      parentPort.postMessage({ move, depth: r.depth, score: r.score, line: lineText(1, r.pv), nodes: r.nodes, ms: Date.now() - started });
      started = Date.now();
    },
  });
} else {
  const maxDepth = Number(process.argv[2] || 6);
  const outFile = process.argv[3] || null;
  const all = legalMoves(initialState()).map(moveName);
  const roots = process.argv[4] ? process.argv[4].split(',').filter((m) => all.includes(m)) : all;
  const rows = [];
  const t0 = Date.now();
  let next = 0;
  let running = 0;

  const save = () => outFile && writeFileSync(outFile, JSON.stringify(rows, null, 1));

  function launch() {
    if (next >= roots.length) return;
    const move = roots[next++];
    running++;
    const worker = new Worker(new URL(import.meta.url), { workerData: { move, maxDepth } });
    worker.on('message', (row) => {
      rows.push(row);
      save();
      console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${row.move} d${row.depth} ${row.score} (${row.nodes} nodes, ${row.ms} ms) ${row.line}`);
    });
    worker.on('error', (e) => console.error(move, e));
    worker.on('exit', () => {
      running--;
      if (next < roots.length) launch();
      else if (running === 0) console.log(`\nAll done in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    });
  }

  for (let i = 0; i < Math.min(roots.length, cpus().length); i++) launch();
}
