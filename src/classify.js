// Grading moves for game review, in the style of "best / inaccuracy / blunder".
//
// Each position gets an engine score. A move's cost is how much it lowered the
// mover's winning chances: the score before it (assuming best play) against the
// score after it. Winning chances come from a logistic curve, so dropping a
// pawn matters more in a level game than when already a queen up.

import { VALUE, isMateScore, pliesToMate } from './search.js';
import { sideAt, isAttacked, other, legalMoves } from './engine.js';

export const KINDS = {
  brilliant: { label: 'brilliant', symbol: '!!' },
  best: { label: 'best', symbol: '★' },
  excellent: { label: 'excellent', symbol: '!' },
  good: { label: 'good', symbol: '✓' },
  inaccuracy: { label: 'inaccuracy', symbol: '?!' },
  mistake: { label: 'mistake', symbol: '?' },
  blunder: { label: 'blunder', symbol: '??' },
  forced: { label: 'only move', symbol: '□' },
};

// Chance (0..1) that White wins, from a White-view score.
export function winChance(score) {
  if (isMateScore(score)) return score > 0 ? 1 : 0;
  return 1 / (1 + Math.pow(10, -score / 400));
}

// A piece left where the opponent, moving next, can take it for less than it is worth.
function isSacrifice(before, m, after) {
  const mover = m.piece[0];
  if (sideAt(before.ply + 1) === mover) return false; // you move again: nothing is hanging yet
  const type = (m.promo || m.piece[1]);
  if (type === 'p' || type === 'k') return false;
  const stake = VALUE[type] - (m.captured ? VALUE[m.captured[1]] : 0);
  if (stake < 200) return false;
  const attacked = isAttacked(after.board, m.to, other(mover));
  const defended = isAttacked(after.board, m.to, mover);
  const byPawn = attackedByPawn(after.board, m.to, other(mover));
  return attacked && (!defended || byPawn);
}

function attackedByPawn(board, sq, by) {
  const r = sq >> 3, c = sq & 7;
  const pr = by === 'w' ? r + 1 : r - 1;
  return [-1, 1].some((dc) => pr >= 0 && pr < 8 && c + dc >= 0 && c + dc < 8 && board[pr * 8 + c + dc] === by + 'p');
}

// states[i] -> states[i+1] by move states[i+1].last. evals[i] = { score, best: [from, to] | null }.
// Returns one grade per move: { kind, loss } where loss is in winning-chance points (0..1).
export function gradeMoves(states, evals) {
  const grades = [];
  for (let i = 0; i + 1 < states.length; i++) {
    if (!evals[i] || !evals[i + 1]) break;
    const before = states[i], after = states[i + 1], m = after.last;
    const mover = sideAt(before.ply);
    const pov = (score) => (mover === 'w' ? winChance(score) : 1 - winChance(score));
    const chanceBefore = pov(evals[i].score);
    const chanceAfter = pov(evals[i + 1].score);
    const loss = Math.max(0, chanceBefore - chanceAfter);
    const best = evals[i].best;
    const isBest = !!best && best[0] === m.from && best[1] === m.to;

    let kind;
    if (legalMoves(before).length === 1) kind = 'forced';
    else if (isBest || loss < 0.01) kind = 'best';
    else if (loss < 0.03) kind = 'excellent';
    else if (loss < 0.07) kind = 'good';
    else if (loss < 0.12) kind = 'inaccuracy';
    else if (loss < 0.22) kind = 'mistake';
    else kind = 'blunder';

    if (kind === 'best' && chanceAfter > 0.4 && chanceBefore < 0.97 && isSacrifice(before, m, after)) {
      kind = 'brilliant';
    }
    grades.push({ kind, loss });
  }
  return grades;
}

// Accuracy per side, 0..100, from the average loss (same shape as the usual
// chess-site formula, on winning-chance percentage points).
export function accuracy(states, grades, side) {
  const losses = grades.filter((_, i) => sideAt(states[i].ply) === side).map((g) => g.loss * 100);
  if (!losses.length) return null;
  const perMove = losses.map((l) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * l) - 3.1669)));
  return Math.round(perMove.reduce((a, b) => a + b, 0) / perMove.length);
}

// "+1.3", "−0.4", "M5" (a forced finish in 5 moves), or the result once over.
export function formatScore(score, state) {
  if (state.winner) return state.winner === 'draw' ? '½–½' : state.winner === 'w' ? '1–0' : '0–1';
  if (isMateScore(score)) return (score > 0 ? '' : '−') + 'M' + pliesToMate(score, state.ply);
  const pawns = score / 100;
  return (pawns > 0 ? '+' : pawns < 0 ? '−' : '') + Math.abs(pawns).toFixed(1);
}
