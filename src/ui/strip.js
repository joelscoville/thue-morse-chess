// The turn strip: whose move it is now and the next few, as white and black
// chips. Chips are grouped by run (a side's one or two moves in a row), so a
// double move reads as one block. `names` ({ w, b }) labels each run with who
// plays it; without it only the current run is labelled, "now". `last`: this
// move ends the game whatever happens (racing kings' reply), so it alone.

import { h } from './dom.js';
import { sideMark } from './board.js';
import { upcomingRuns, sideAt } from '../engine.js';

export function turnStrip(ply, count = 6, names = null, { last = false } = {}) {
  const runs = last ? [{ side: sideAt(ply), from: ply, length: 1 }] : upcomingRuns(ply, count);
  return h('ol.strip', { 'aria-label': 'Turn order' }, runs.map(({ side, from, length }, i) => {
    const who = last ? 'last move' : names ? names[side] : i === 0 ? 'now' : '';
    const moves = length === 2 ? ', 2 moves' : '';
    return h('li.run', {
      class: side + (i === 0 ? ' now' : ''),
      'aria-label': (i === 0 ? 'now: ' : '') + (names ? names[side] : side === 'w' ? 'white' : 'black') + moves,
    },
      h('span.run-chips', {}, Array.from({ length }, (_, k) =>
        sideMark(side, 'turn-chip' + (from + k === ply ? ' now' : '')))),
      h('span.turn-label', {}, who));
  }));
}
