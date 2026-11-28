// Run with: npm test
import assert from 'node:assert';
import * as TM from './src/engine.js';
import * as Search from './src/search.js';
import { san } from './src/notation.js';
import { gradeMoves } from './src/classify.js';
import { formatClock, clockFor, clockLabel } from './src/clock.js';
import { howItEnded, resultText } from './src/notation.js';

const sq = TM.square;
function boardOf(pieces) {
  const b = new Array(64).fill(null);
  for (const [name, piece] of Object.entries(pieces)) b[sq(name)] = piece;
  return b;
}
function findMove(state, from, to) {
  return TM.legalMoves(state).find(m => m.from === sq(from) && m.to === sq(to));
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok  ' + name);
}

test('Thue–Morse turn order starts W B B W B W W B', () => {
  const got = [];
  for (let n = 0; n < 8; n++) got.push(TM.sideAt(n));
  assert.strictEqual(got.join(''), 'wbbwbwwb');
});

test('every aligned pair of plies gives each side exactly one move', () => {
  for (let k = 0; k < 2048; k++) {
    assert.notStrictEqual(TM.sideAt(2 * k), TM.sideAt(2 * k + 1), 'pair ' + k);
  }
});

test('upcoming turns group into runs, never splitting a double move', () => {
  const show = (ply, count) => TM.upcomingRuns(ply, count).map((r) => r.side.repeat(r.length)).join(' ');
  assert.strictEqual(show(0, 7), 'w bb w b ww'); // W B B W B W W B
  assert.strictEqual(show(0, 6), 'w bb w b'); // the double at the end doesn't fit
  assert.strictEqual(show(2, 3), 'b w b'); // ply 2 is the second of black's two
  for (let ply = 0; ply < 500; ply++) {
    const runs = TM.upcomingRuns(ply, 6);
    assert.ok(runs.reduce((n, r) => n + r.length, 0) >= 5, 'ply ' + ply);
    runs.forEach((r, i) => i && assert.notStrictEqual(r.side, runs[i - 1].side, 'ply ' + ply));
  }
});

test('starting position: White has 20 moves and the game is live', () => {
  const s = TM.initialState();
  assert.strictEqual(TM.sideAt(s.ply), 'w');
  assert.strictEqual(s.winner, null);
  assert.strictEqual(TM.legalMoves(s).length, 20);
});

test('two plies from start (W then B) gives 400 positions (perft 2)', () => {
  const s = TM.initialState();
  let total = 0;
  for (const m of TM.legalMoves(s)) {
    total += TM.legalMoves(TM.makeMove(s, m)).length;
  }
  assert.strictEqual(total, 400);
});

test('king cannot move into check', () => {
  // Black rook on e8 covers the e-file. White king on e1 may not step to e2.
  const s = TM.fromBoard(boardOf({ e1: 'wk', e8: 'br', h8: 'bk' }), 0);
  assert.ok(!findMove(s, 'e1', 'e2'), 'e2 is attacked');
  assert.ok(findMove(s, 'e1', 'd1'), 'd1 is safe');
});

test('checkmate: side in check with no legal move loses', () => {
  // Back-rank mate on White at ply 3 (White moves, then Black). Black rook on a1
  // checks the king on h1, and its own pawns on g2/h2 block the escape squares.
  // Ply 4 is Black's, so White gets only this one move and cannot leave the check.
  const s = TM.fromBoard(boardOf({ h1: 'wk', g2: 'wp', h2: 'wp', a1: 'br', a8: 'bk' }), 3);
  assert.strictEqual(s.winner, 'b');
  assert.strictEqual(s.reason, 'checkmate');
});

test('no mate mid-turn: a side with a following move still has legal moves', () => {
  // Same back-rank position at ply 1 (Black to move, then Black again): Black
  // is not mated, because the turn is not over yet.
  const s = TM.fromBoard(boardOf({ h1: 'wk', g2: 'wp', h2: 'wp', a1: 'br', a8: 'bk' }), 1);
  assert.strictEqual(s.winner, null);
});

test('stalemate: no legal move and not in check is a draw', () => {
  // Black's only piece is a pawn on the first rank, which cannot move. Black is not in check.
  const s = TM.fromBoard(boardOf({ a1: 'bp', e4: 'wk', h8: 'wr' }), 1);
  assert.strictEqual(s.winner, 'draw');
  assert.strictEqual(s.reason, 'stalemate');
});

test('kings may not end a turn within 2 squares of each other', () => {
  // White king a1, black king c3: every king move from a1 lands within 2 of c3.
  const s = TM.fromBoard(boardOf({ a1: 'wk', c3: 'bk' }), 0);
  assert.strictEqual(TM.legalMoves(s).length, 0);
  // Same position with the black king farther away lets the white king move.
  const far = TM.fromBoard(boardOf({ a1: 'wk', h8: 'bk' }), 0);
  assert.ok(findMove(far, 'a1', 'a2'));
});

test('double move: a side can give check and capture the king on its next ply', () => {
  // Plies 1 and 2 are both Black's. Black checks with Ra8-a1, then captures on e1.
  const s = TM.fromBoard(boardOf({ e1: 'wk', a8: 'br', h8: 'bk' }), 1);
  const check = findMove(s, 'a8', 'a1');
  assert.ok(check, 'rook move to a1 is legal');
  const s2 = TM.makeMove(s, check);
  assert.strictEqual(TM.sideAt(s2.ply), 'b');
  assert.strictEqual(s2.winner, null);
  const capture = findMove(s2, 'a1', 'e1');
  assert.ok(capture, 'king capture is available on the second move');
  const end = TM.makeMove(s2, capture);
  assert.strictEqual(end.winner, 'b');
  assert.strictEqual(end.reason, 'king captured');
});

test('relaxed double move: may stand in check mid-turn, final position must be safe', () => {
  // Plies 5 and 6 are both White's. Black's rook on e8 checks the white king on e1.
  const s = TM.fromBoard(boardOf({ e1: 'wk', a1: 'wr', e8: 'br', h8: 'bk' }), 5);
  assert.strictEqual(TM.sideAt(s.ply), 'w');
  // Stepping along the file is allowed because White moves again.
  const step = findMove(s, 'e1', 'e2');
  assert.ok(step, 'king may stay on the attacked file mid-turn');
  const mid = TM.makeMove(s, step);
  assert.strictEqual(TM.sideAt(mid.ply), 'w');
  // A non-escaping second move is illegal: it would end the turn in check.
  assert.ok(!findMove(mid, 'a1', 'a2'), 'rook move that leaves the king in check is illegal');
  // Escaping the file is legal.
  assert.ok(findMove(mid, 'e2', 'd2'), 'king escape ends the turn safely');
});

test('capturing the king ends the game immediately', () => {
  const s = TM.fromBoard(boardOf({ a1: 'wk', e1: 'wr', e8: 'bk' }), 0);
  const m = findMove(s, 'e1', 'e8');
  assert.ok(m, 'rook attacks the king on the open file');
  const after = TM.makeMove(s, m);
  assert.strictEqual(after.winner, 'w');
  assert.strictEqual(after.reason, 'king captured');
});

test('bot takes a king it can capture in one move, at every level (late in the game)', () => {
  const late = 51; // a White ply past easy's winFrom
  assert.ok(late >= Search.LEVELS.easy.winFrom && TM.sideAt(late) === 'w');
  const s = TM.fromBoard(boardOf({ a1: 'wk', e1: 'wr', e8: 'bk', h7: 'bp' }), late);
  for (const level of Object.keys(Search.LEVELS)) {
    const m = Search.chooseMove(s, level, () => 0.99);
    assert.strictEqual(m.to, sq('e8'), level);
  }
});

test('easy passes up a win early in the game, but not a move that loses', () => {
  const early = TM.fromBoard(boardOf({ a1: 'wk', e1: 'wr', e8: 'bk', h7: 'bp' }), 0);
  for (let r = 0; r < 1; r += 0.1) {
    const m = Search.chooseMove(early, 'easy', () => r);
    assert.notStrictEqual(m.to, sq('e8'));
    const after = TM.makeMove(early, m);
    // Black (moving twice next) must not get to take White's king.
    assert.ok(!TM.legalMoves(after).some((x) => after.board[x.to] === 'wk'));
  }
});

test('search sees check-then-capture across a double move', () => {
  // Ply 5: White moves at 5 and 6. Rc1-c8+ then Rc8xe8 wins.
  const s = TM.fromBoard(boardOf({ a1: 'wk', c1: 'wr', e8: 'bk', a7: 'bp' }), 5);
  const r = Search.analyse(s, { depth: 3 });
  assert.ok(Search.isMateScore(r.score) && r.score > 0, 'white is winning by force');
  assert.strictEqual(TM.squareName(r.move.to)[1], '8', 'the rook goes to the 8th rank');
});

test('castling kingside needs empty squares and rights', () => {
  const castle = { w: { k: true, q: false }, b: { k: false, q: false } };
  const s = TM.fromBoard(boardOf({ e1: 'wk', h1: 'wr', a8: 'bk' }), 0, castle);
  const m = findMove(s, 'e1', 'g1');
  assert.ok(m && m.castle, 'castle move generated');
  const after = TM.makeMove(s, m);
  assert.strictEqual(after.board[sq('g1')], 'wk');
  assert.strictEqual(after.board[sq('f1')], 'wr');
  assert.strictEqual(after.board[sq('h1')], null);
  assert.strictEqual(after.castle.w.k, false);
});

test('cannot castle out of check', () => {
  // Black rook on e8 checks the white king on e1.
  const castle = { w: { k: true, q: false }, b: { k: false, q: false } };
  const s = TM.fromBoard(boardOf({ e1: 'wk', h1: 'wr', e8: 'br', a8: 'bk' }), 0, castle);
  assert.ok(!findMove(s, 'e1', 'g1'));
});

test('en passant is only offered to the side that did not double-step', () => {
  const ep = { sq: sq('d6'), pawn: sq('d5'), side: 'b' };
  const board = boardOf({ e5: 'wp', d5: 'bp', a1: 'wk', h8: 'bk' });
  const white = TM.fromBoard(board, 0, null, ep);
  const epMove = findMove(white, 'e5', 'd6');
  assert.ok(epMove && epMove.ep, 'white can capture en passant');
  const after = TM.makeMove(white, epMove);
  assert.strictEqual(after.board[sq('d5')], null, 'captured pawn removed');
  assert.strictEqual(after.board[sq('d6')], 'wp');

  const black = TM.fromBoard(board, 1, null, ep);
  assert.ok(!findMove(black, 'e5', 'd6'), 'black cannot capture its own pawn en passant');
});

test('cannot castle into check, even on the first move of a double move', () => {
  // Ply 1: Black moves again at ply 2. The white rook on g1 covers g8.
  const castle = { w: { k: false, q: false }, b: { k: true, q: false } };
  const s = TM.fromBoard(boardOf({ e8: 'bk', h8: 'br', a1: 'wk', g1: 'wr' }), 1, castle);
  assert.ok(!findMove(s, 'e8', 'g8'), 'castling onto an attacked square is refused');
  assert.ok(findMove(s, 'e8', 'f8'), 'a plain king move may still end in check mid-turn');
});

test('en passant survives the double-stepper\'s second move', () => {
  // Black double-steps at ply 1 and moves again at ply 2. White plays at ply 3.
  const board = boardOf({ e5: 'wp', d7: 'bp', a1: 'wk', h8: 'bk' });
  const s1 = TM.fromBoard(board, 1);
  const s2 = TM.makeMove(s1, findMove(s1, 'd7', 'd5'));
  const s3 = TM.makeMove(s2, findMove(s2, 'h8', 'g8'));
  const epMove = findMove(s3, 'e5', 'd6');
  assert.ok(epMove && epMove.ep, 'white can still capture en passant at ply 3');
  assert.strictEqual(TM.makeMove(s3, epMove).board[sq('d5')], null);

  // If Black's second move pushes the same pawn on, the chance is gone.
  const s3b = TM.makeMove(s2, findMove(s2, 'd5', 'd4'));
  assert.strictEqual(s3b.ep, null);
});

test('checkmate on the last allowed move still wins', () => {
  // Black (ply 299) plays Ra2-a1 mate; White would move at ply 300.
  const s = TM.fromBoard(boardOf({ h1: 'wk', g2: 'wp', h2: 'wp', a2: 'br', a8: 'bk' }), TM.MAX_PLIES - 1);
  const after = TM.makeMove(s, findMove(s, 'a2', 'a1'));
  assert.strictEqual(after.winner, 'b');
  assert.strictEqual(after.reason, 'checkmate');
});

test('pawn promotes to queen on the last rank', () => {
  const s = TM.fromBoard(boardOf({ a7: 'wp', h1: 'wk', h8: 'bk' }), 0);
  const m = findMove(s, 'a7', 'a8');
  assert.strictEqual(m.promo, 'q');
  assert.strictEqual(TM.makeMove(s, m).board[sq('a8')], 'wq');
});

test('move limit draws the game', () => {
  const s = TM.fromBoard(boardOf({ a1: 'wk', h8: 'bk' }), TM.MAX_PLIES - 1);
  const after = TM.makeMove(s, TM.legalMoves(s)[0]);
  assert.strictEqual(after.winner, 'draw');
});

test('illegal moves explain themselves', () => {
  // Ply 0 is a single White move. The white king may not step into the rook's file,
  // nor end next to the black king's zone.
  const s = TM.fromBoard(boardOf({ a1: 'wk', b8: 'br', e4: 'bk' }), 0);
  assert.strictEqual(TM.illegalReason(s, sq('a1'), sq('b1')), 'check');
  const t = TM.fromBoard(boardOf({ a1: 'wk', d4: 'bk' }), 0);
  assert.strictEqual(TM.illegalReason(t, sq('a1'), sq('b2')), 'kings');
  assert.strictEqual(TM.illegalReason(t, sq('a1'), sq('a2')), null, 'legal move');
});

test('replay rebuilds a game and rejects an illegal record', () => {
  const states = TM.replay([[sq('e2'), sq('e4')], [sq('e7'), sq('e5')], [sq('g8'), sq('f6')]]);
  assert.strictEqual(states.length, 4);
  assert.strictEqual(states[3].board[sq('f6')], 'bn');
  assert.throws(() => TM.replay([[sq('e2'), sq('e5')]]));
});

test('algebraic notation', () => {
  const s0 = TM.initialState();
  const m = TM.findMove(s0, sq('g1'), sq('f3'));
  assert.strictEqual(san(s0, m, TM.makeMove(s0, m)), 'Nf3');
  // Two rooks can reach d1: name the file.
  const s = TM.fromBoard(boardOf({ a1: 'wr', h1: 'wr', a8: 'wk', e6: 'bk' }), 0);
  const r = TM.findMove(s, sq('a1'), sq('d1'));
  assert.strictEqual(san(s, r, TM.makeMove(s, r)), 'Rad1');
  // Mate gets '#', a check that is not mate gets '+'.
  const mateIn1 = TM.fromBoard(boardOf({ h1: 'wk', g2: 'wp', h2: 'wp', a2: 'br', a8: 'bk' }), 2);
  const mate = TM.findMove(mateIn1, sq('a2'), sq('a1'));
  assert.strictEqual(san(mateIn1, mate, TM.makeMove(mateIn1, mate)), 'Ra1#');
  const checkOnly = TM.fromBoard(boardOf({ h1: 'wk', g2: 'wp', a2: 'br', a8: 'bk' }), 2);
  const check = TM.findMove(checkOnly, sq('a2'), sq('a1'));
  assert.strictEqual(san(checkOnly, check, TM.makeMove(checkOnly, check)), 'Ra1+');
});

test('grading: a move that hangs the rook is a blunder, the winning move is best', () => {
  const grade = (start, from, to) => {
    const states = [start, TM.makeMove(start, TM.findMove(start, sq(from), sq(to)))];
    const evals = states.map((st) => {
      const r = Search.analyse(st, { depth: 3 });
      return { score: r.score, best: r.move ? [r.move.from, r.move.to] : null };
    });
    return gradeMoves(states, evals)[0].kind;
  };
  // Ply 5: White moves twice; Rc8+ then Rxe8 wins on the spot.
  const winning = TM.fromBoard(boardOf({ a1: 'wk', c1: 'wr', e8: 'bk', a7: 'bp' }), 5);
  assert.ok(['best', 'brilliant'].includes(grade(winning, 'c1', 'c8')));
  // Ply 0: a single White move, then Black's two. Rd5 walks into exd5.
  const level = TM.fromBoard(boardOf({ a1: 'wk', d1: 'wr', h8: 'bk', e6: 'bp' }), 0);
  assert.strictEqual(grade(level, 'd1', 'd5'), 'blunder');
});

test('bot levels answer in reasonable time from the start (timing report)', () => {
  const s = TM.initialState();
  for (const level of Object.keys(Search.LEVELS)) {
    const t0 = Date.now();
    const m = Search.chooseMove(s, level);
    console.log('     ' + level + ': ' + (Date.now() - t0) + ' ms, ' + TM.squareName(m.from) + TM.squareName(m.to));
    assert.ok(m);
  }
});

test('clock display: m:ss, then tenths under ten seconds, never negative', () => {
  assert.strictEqual(formatClock(300_000), '5:00');
  assert.strictEqual(formatClock(65_001), '1:06'); // a started second still shows
  assert.strictEqual(formatClock(19_000), '0:19');
  assert.strictEqual(formatClock(9_460), '9.4');
  assert.strictEqual(formatClock(-50), '0.0');
  assert.deepStrictEqual(clockFor('3+2'), { base: 180_000, inc: 2_000 });
  assert.deepStrictEqual(clockFor('15+10'), { base: 900_000, inc: 10_000 });
  assert.strictEqual(clockFor('none'), null);
  assert.strictEqual(clockFor('5+3'), null); // not offered (an old saved choice)
  assert.strictEqual(clockLabel({ base: 300_000, inc: 0 }), '5 min');
  assert.strictEqual(clockLabel({ base: 60_000, inc: 1_000 }), '1 + 1');
});

test('how a game ended reads right from your side and in general', () => {
  const taken = { winner: 'b', reason: 'king captured' };
  assert.strictEqual(howItEnded(taken, 'w'), 'your king was taken');
  assert.strictEqual(howItEnded(taken, 'b'), 'you took the king');
  assert.strictEqual(resultText(taken), 'black won · took the king');
  assert.strictEqual(howItEnded({ winner: 'b', reason: 'resignation' }, 'w'), 'you resigned');
  assert.strictEqual(howItEnded({ winner: 'w', reason: 'time' }, 'w'), 'on time');
});

console.log('\n' + passed + ' tests passed');
