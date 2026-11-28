// Summarise opening analysis results.
// Usage: node tools/summarize.mjs results1.json [results2.json ...]
//
// Prints, per first move, the score (centipawns, White's view) at each depth,
// and the mean of depths 6 and 8. Depth 6 stops just before Black's double move
// (plies 7-8) and depth 8 just before White's (plies 9-10), so they lean in
// opposite directions and their mean is the steadier figure.

import { readFileSync } from 'node:fs';

const rows = process.argv.slice(2).flatMap(f => JSON.parse(readFileSync(f, 'utf8')));
const byMove = new Map();
for (const r of rows) {
  if (!byMove.has(r.move)) byMove.set(r.move, {});
  byMove.get(r.move)[r.depth] = r;
}

const depths = [4, 5, 6, 7, 8];
const table = [...byMove.entries()].map(([move, d]) => {
  const pair = d[6] && d[8] ? (d[6].score + d[8].score) / 2 : null;
  return { move, d, pair };
});
table.sort((a, b) => (b.pair ?? -1e9) - (a.pair ?? -1e9));

const pad = (s, n) => String(s).padStart(n);
console.log('move  ' + depths.map(x => pad('d' + x, 6)).join('') + pad('mean(6,8)', 11));
for (const t of table) {
  console.log(t.move.padEnd(6) + depths.map(x => pad(t.d[x] ? t.d[x].score : '-', 6)).join('') +
    pad(t.pair === null ? '-' : t.pair.toFixed(0), 11));
}

console.log('\nExpected lines at depth 8 (ply number, side, move):');
for (const t of table.slice(0, 6)) {
  if (t.d[8]) console.log(`${t.move}: 0W:${t.move} ${t.d[8].line}`);
}
