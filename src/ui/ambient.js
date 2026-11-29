// A game playing itself behind the home screen, faintly: random legal moves in
// the Thue–Morse turn order, so double moves (and kings taken on the second
// of them) go by now and then. Random moves cost next to nothing to choose.
// Not a control: hidden from screen readers and out of the tab order.

import { h } from './dom.js';
import { Board } from './board.js';
import { initialState, legalMoves, makeMove } from '../engine.js';

const MOVE_MS = 1100;
const RESTART_MS = 2600;
// Random games go on for ever; start again after this many moves.
const MAX_PLIES = 160;

// Mostly random, but a king that can be taken is taken (that is how games
// end here), and captures come a little more often than chance.
function pickMove(state, random) {
  const moves = legalMoves(state);
  const king = moves.find((m) => m.captured?.[1] === 'k');
  if (king) return king;
  const captures = moves.filter((m) => m.captured);
  const pool = captures.length && random() < 0.4 ? captures : moves;
  return pool[Math.floor(random() * pool.length)];
}

export function ambientGame({ random = Math.random } = {}) {
  const board = new Board({ interactive: false, label: 'a game playing itself' });
  const el = h('div.ambient', { 'aria-hidden': 'true', inert: true }, board.el);
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let state = initialState();
  let timer = 0;
  let running = false;

  const draw = (animate) => board.update({ pieces: state.board, last: state.last, animate });

  function step() {
    if (state.winner || state.ply >= MAX_PLIES) {
      state = initialState();
      draw(false);
      timer = setTimeout(step, RESTART_MS);
      return;
    }
    state = makeMove(state, pickMove(state, random));
    draw(true);
    timer = setTimeout(step, state.winner ? RESTART_MS : MOVE_MS);
  }

  // With reduced motion, a still position from part way into a game.
  function settle() {
    clearTimeout(timer);
    if (!running) return;
    if (still.matches) {
      state = initialState();
      for (let i = 0; i < 24 && !state.winner; i++) state = makeMove(state, pickMove(state, random));
      draw(false);
    } else if (!document.hidden) {
      timer = setTimeout(step, MOVE_MS);
    }
  }

  // Paused while the tab is hidden.
  const onVisibility = () => settle();

  draw(false);
  return {
    el,
    start() {
      running = true;
      document.addEventListener('visibilitychange', onVisibility);
      still.addEventListener('change', settle);
      settle();
    },
    stop() {
      running = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      still.removeEventListener('change', settle);
    },
  };
}
