// Run with: npm test
import assert from 'node:assert';
import * as TM from './src/engine.js';
import * as Search from './src/search.js';
import { san } from './src/notation.js';
import { accuracy, gradeMoves } from './src/classify.js';
import { reviewPosition, replies, reconcile } from './src/jobs.js';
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
  assert.strictEqual(after.castle.w.k, null, 'the right is gone');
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

test('refused en passant exposes the attack on the resulting board', () => {
  const b = boardOf({ h5: 'wk', g5: 'wp', f5: 'bp', a5: 'br', b8: 'bk' });
  const s = TM.fromBoard(b, 3, null, { sq: sq('f6'), pawn: sq('f5'), side: 'b' });
  const refusal = TM.moveRefusal(s, sq('g5'), sq('f6'));
  assert.equal(refusal?.reason, 'check');
  assert.equal(refusal.board[sq('f5')], null, 'the hypothetical capture removes the black pawn');
  assert.ok(TM.isInCheck(refusal.board, 'w'), 'the rook has a clear line to the king');
  assert.equal(s.board[sq('f5')], 'bp', 'the live board is intact');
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
    const played = findMove(start, from, to);
    const after = TM.makeMove(start, played);
    const evaluation = Search.analyse(start, { depth: 3, played });
    return gradeMoves([start, after], [evaluation])[0].kind;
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

// ---------- Variants ----------

const at = (state, from, to) => findMove(state, from, to);
const playAll = (state, moves) => moves.reduce((st, [f, t]) => {
  const m = typeof f === 'number' ? TM.findMove(st, f, sq(t)) : at(st, f, t);
  assert.ok(m, 'move ' + f + '-' + t + ' at ply ' + st.ply);
  return TM.makeMove(st, m);
}, state);

test('normal chess castling still matches a known move count (kiwipete, 48)', () => {
  // r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -
  const rows = ['r...k..r', 'p.ppqpb.', 'bn..pnp.', '...PN...', '.p..P...', '..N..Q.p', 'PPPBBPPP', 'R...K..R'];
  const board = rows.join('').split('').map((ch) => ch === '.' ? null : (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toLowerCase());
  const s = TM.fromBoard(board, 0, { w: { k: true, q: true }, b: { k: true, q: true } });
  assert.strictEqual(TM.legalMoves(s).length, 48);
  assert.strictEqual(TM.legalMoves(s).filter((m) => m.castle).length, 2);
});

test('after a double move brought the kings close, the second must part them', () => {
  // Ply 5 and 6 are White's. White's king steps next to the gap on its first
  // move; on the second, a far-away rook move would leave them too close.
  const s = TM.fromBoard(boardOf({ e3: 'wk', e6: 'bk', a1: 'wr' }), 5);
  const near = TM.makeMove(s, findMove(s, 'e3', 'e4'));
  assert.strictEqual(TM.sideAt(near.ply), 'w', 'white moves again');
  assert.ok(!findMove(near, 'a1', 'a2'), 'a rook move leaves the kings too close');
  assert.strictEqual(TM.illegalReason(near, sq('a1'), sq('a2')), 'kings');
  assert.ok(findMove(near, 'e4', 'e3'), 'stepping back is fine');
});

test('chess960: all 960 back ranks are different and follow the rules', () => {
  const seen = new Set();
  for (let n = 0; n < 960; n++) {
    const r = TM.rank960(n);
    const b = [r.indexOf('b'), r.lastIndexOf('b')];
    assert.notStrictEqual(b[0] % 2, b[1] % 2, 'bishops on both colours, #' + n);
    assert.ok(r.indexOf('r') < r.indexOf('k') && r.indexOf('k') < r.lastIndexOf('r'), 'king between the rooks, #' + n);
    assert.strictEqual(r.filter((p) => p === 'n').length, 2);
    seen.add(r.join(''));
    const s = TM.initialState({ variant: 'standard', start: n });
    assert.ok(TM.legalMoves(s).length >= 18, 'pawns and knights can move, #' + n);
  }
  assert.strictEqual(seen.size, 960);
  assert.strictEqual(TM.rank960(518).join(''), 'rnbqkbnr');
});

test('chess960 castling: the king moves onto its rook, they land on g/f or c/d', () => {
  // King on f1, rook on g1: castling kingside swaps them (king g1, rook f1).
  const s = TM.fromBoard(boardOf({ f1: 'wk', g1: 'wr', b1: 'wr', a8: 'bk' }), 0, { w: { k: sq('g1'), q: sq('b1') } }, null, { c960: true });
  const k = at(s, 'f1', 'g1');
  assert.ok(k && k.castle && k.castle.wing === 'k', 'king onto the g1 rook is castling, not a move');
  const after = TM.makeMove(s, k);
  assert.strictEqual(after.board[sq('g1')], 'wk');
  assert.strictEqual(after.board[sq('f1')], 'wr');
  assert.strictEqual(san(s, k, after), 'O-O');
  // Queenside with the rook on b1: king to c1, rook to d1; e1 and d1 must be clear.
  const q = at(s, 'f1', 'b1');
  assert.ok(q && q.castle.wing === 'q');
  const afterQ = TM.makeMove(s, q);
  assert.strictEqual(afterQ.board[sq('c1')], 'wk');
  assert.strictEqual(afterQ.board[sq('d1')], 'wr');
  assert.strictEqual(afterQ.board[sq('b1')], null);
  // A piece on a square the king or rook crosses blocks it.
  const blocked = TM.fromBoard(boardOf({ f1: 'wk', g1: 'wr', b1: 'wr', d1: 'wn', a8: 'bk' }), 0, { w: { k: sq('g1'), q: sq('b1') } }, null, { c960: true });
  assert.ok(!at(blocked, 'f1', 'b1'), 'd1 is in the way');
  // Not through check: a black rook on e8 covers e1, which the king crosses.
  const through = TM.fromBoard(boardOf({ f1: 'wk', b1: 'wr', e8: 'br', a8: 'bk' }), 0, { w: { q: sq('b1') } }, null, { c960: true });
  assert.ok(!at(through, 'f1', 'b1'));
});

test('chess960 input accepts a landing square and prefers a regular king step', () => {
  const rights = { w: { k: sq('h1') } };
  const fromD1 = TM.fromBoard(boardOf({ d1: 'wk', h1: 'wr', a8: 'bk' }), 0, rights, null, { c960: true });
  assert.equal(TM.findMove(fromD1, sq('d1'), sq('g1')), null);
  assert.equal(TM.findInputMove(fromD1, sq('d1'), sq('g1')).castle.kingTo, sq('g1'));
  const fromF1 = TM.fromBoard(boardOf({ f1: 'wk', h1: 'wr', a8: 'bk' }), 0, rights, null, { c960: true });
  assert.equal(TM.findInputMove(fromF1, sq('f1'), sq('g1')).castle, null);
  assert.equal(TM.findInputMove(fromF1, sq('f1'), sq('h1')).castle.kingTo, sq('g1'));
});

test('chess960 games replay from their number', () => {
  const setup = { variant: 'standard', start: 100 };
  const s0 = TM.initialState(setup);
  const moves = [];
  let s = s0;
  for (let i = 0; i < 12 && !s.winner; i++) {
    const m = TM.legalMoves(s)[(i * 7) % TM.legalMoves(s).length];
    moves.push([m.from, m.to]);
    s = TM.makeMove(s, m);
  }
  const again = TM.replay(moves, setup);
  assert.deepStrictEqual(again[again.length - 1].board, s.board);
});

test('search sees a quiet setup for a king capture at the double-turn cutoff', () => {
  const board = boardOf({ d1: 'wk', h5: 'wn', a8: 'bk', d8: 'br', d6: 'bn' });
  const state = TM.fromBoard(board, 0, null, null, { variant: 'crazyhouse', hands: { w: { p: 1 } } });
  const knightMove = TM.makeMove(state, findMove(state, 'h5', 'f6'));
  const pawnDrop = TM.makeMove(state, TM.findMove(state, TM.dropFrom('p'), sq('d4')));
  const openFile = (position) => TM.makeMove(position, findMove(position, 'd6', 'c8'));
  assert.ok(findMove(openFile(knightMove), 'd8', 'd1'));
  assert.ok(!findMove(openFile(pawnDrop), 'd8', 'd1'));

  const result = Search.analyse(state, { depth: 1 });
  const afterBest = TM.makeMove(state, result.move);
  assert.ok(!Search.isMateScore(Search.analyse(afterBest, { depth: 1 }).score));
});

test('grading compares both moves from the same search', () => {
  const board = boardOf({ d1: 'wk', h5: 'wn', a8: 'bk', d8: 'br', d6: 'bn' });
  const state = TM.fromBoard(board, 0, null, null, { variant: 'crazyhouse', hands: { w: { p: 1 } } });
  const pawnDrop = TM.findMove(state, TM.dropFrom('p'), sq('d4'));
  const knightMove = findMove(state, 'h5', 'f6');
  const dropEval = Search.analyse(state, { depth: 1, played: pawnDrop });
  const knightEval = Search.analyse(state, { depth: 1, played: knightMove });
  assert.strictEqual(dropEval.score, knightEval.score);
  assert.ok(!Search.isMateScore(dropEval.playedScore));
  assert.ok(Search.isMateScore(knightEval.playedScore) && knightEval.playedScore < 0);

  const states = [state, TM.makeMove(state, pawnDrop)];
  const grades = gradeMoves(states, [dropEval]);
  assert.ok(grades[0].loss < 0.03);
  assert.deepStrictEqual(gradeMoves(states, [dropEval, { score: knightEval.playedScore }]), grades);
});

test('Crazyhouse review finds the forced king capture in the bishop-drop position', () => {
  const board = boardOf({
    a8: 'br', b8: 'bk', c8: 'bb', d8: 'br', g8: 'bn', h8: 'bn',
    b7: 'bp', c7: 'bp', d7: 'bp', f7: 'bp', g6: 'bp', a5: 'bp',
    e4: 'bq', f3: 'wn', g3: 'wp',
    a2: 'wp', b2: 'wp', c2: 'wr', d2: 'wq', e2: 'wp', g2: 'wp',
    a1: 'wr', b1: 'wk', f1: 'wb',
  });
  const rights = { w: { q: sq('a1') }, b: { q: sq('a8'), k: sq('d8') } };
  const state = TM.fromBoard(board, 27, rights, null, {
    variant: 'crazyhouse', c960: true, hands: { w: { p: 3, b: 2 }, b: { p: 2, n: 1 } },
  });
  const played = TM.findMove(state, TM.dropFrom('b'), sq('f2'));
  const review = Search.analyse(state, { depth: 2, qDepth: 3, played });
  // B@d6 and Qd6 both win as fast; which one is found is up to move ordering.
  assert.ok(Search.isMateScore(review.score));
  assert.ok(!Search.isMateScore(review.playedScore));

  // Check the mate without using the evaluator or quiescence search.
  const after = TM.makeMove(state, review.move);
  for (const reply of TM.legalMoves(after)) {
    const white = TM.makeMove(after, reply);
    assert.ok(TM.legalMoves(white).some((first) => {
      const second = TM.makeMove(white, first);
      return second.winner === 'w' || TM.legalCaptures(second).some((m) => m.captured?.[1] === 'k');
    }), san(after, reply, white));
  }
});

test('review leaves a shallow result ungraded and excludes it from accuracy', () => {
  const state = TM.initialState({ variant: 'crazyhouse' });
  const move = findMove(state, 'e2', 'e4');
  const after = TM.makeMove(state, move);
  const shallow = { score: 50, playedScore: -500, provisional: true };
  const grades = gradeMoves([state, after], [shallow]);
  assert.deepStrictEqual(grades, [null]);
  assert.equal(accuracy([state, after], grades, 'w'), null);

  const immediateWin = TM.fromBoard(boardOf({ a1: 'wk', e4: 'wq', e8: 'bk' }), 0);
  const capture = findMove(immediateWin, 'e4', 'e8');
  const evaluation = reviewPosition(immediateWin, capture);
  assert.equal(evaluation.depth, 1);
  assert.equal(evaluation.provisional, false);
});

test('a shared position cache and the null-window search keep fixed-depth scores', () => {
  const moves = [[52, 36], [12, 28], [6, 21], [62, 45], [1, 18], [61, 34], [51, 43], [11, 27]];
  const states = TM.replay(moves, { variant: 'crazyhouse' });
  const tt = new Map();
  states.slice(0, -1).forEach((state, i) => {
    const played = states[i + 1].last;
    const fresh = Search.analyse(state, { depth: 3, qDepth: 3, played });
    const shared = Search.analyse(state, { depth: 3, qDepth: 3, played, tt });
    assert.deepStrictEqual([shared.score, shared.playedScore], [fresh.score, fresh.playedScore], 'ply ' + i);
  });
});

test('review with reductions still finds the forced win in the bishop-drop position', () => {
  const board = boardOf({
    a8: 'br', b8: 'bk', c8: 'bb', d8: 'br', g8: 'bn', h8: 'bn',
    b7: 'bp', c7: 'bp', d7: 'bp', f7: 'bp', g6: 'bp', a5: 'bp',
    e4: 'bq', f3: 'wn', g3: 'wp',
    a2: 'wp', b2: 'wp', c2: 'wr', d2: 'wq', e2: 'wp', g2: 'wp',
    a1: 'wr', b1: 'wk', f1: 'wb',
  });
  const rights = { w: { q: sq('a1') }, b: { q: sq('a8'), k: sq('d8') } };
  const state = TM.fromBoard(board, 27, rights, null, {
    variant: 'crazyhouse', c960: true, hands: { w: { p: 3, b: 2 }, b: { p: 2, n: 1 } },
  });
  const review = reviewPosition(state, TM.findMove(state, TM.dropFrom('b'), sq('f2')));
  assert.ok(Search.isMateScore(review.score) && review.score > 0);
});

test('search: a stalemate at the end of a line is a draw, not the material', () => {
  // Black's Kh8 leaves it with no legal move: stalemate, though White is a queen up.
  const st = TM.fromBoard(boardOf({ a1: 'wk', f7: 'wq', g8: 'bk' }), 1);
  const played = findMove(st, 'g8', 'h8');
  assert.equal(TM.makeMove(st, played).reason, 'stalemate');
  assert.equal(Search.analyse(st, { depth: 1, played }).playedScore, 0);
});

test('review: a pass cut short by the clock is tried again next time', () => {
  const state = TM.initialState({ variant: 'crazyhouse' });
  const e = reviewPosition(state, findMove(state, 'e2', 'e4'), { pass: 2, timeMs: 1 });
  assert.equal(e.settled, false);
  assert.equal(e.pass, 1);
});

test('review: the first pass covers every position in order', () => {
  const moves = [[52, 36], [12, 28], [6, 21], [62, 45]];
  // The main thread does the first pass only.
  const out = [...replies({ type: 'review', moves, mainThread: true })];
  // Then any corrections from checking neighbours against each other.
  assert.deepStrictEqual(out.slice(0, 5).map((r) => r.index), [0, 1, 2, 3, 4]);
  assert.deepStrictEqual(out.at(-1), { done: true });
  assert.ok(out.slice(0, -1).every((r) => r.pass === 0));
  assert.equal(out[4].settled, true); // the final position has no move to grade
});

test('review: a later position corrects the move that led to it, back along the line', () => {
  const moves = [[52, 36], [12, 28], [6, 21], [62, 45]];
  const states = TM.replay(moves);
  const at = (i, score, playedScore, first, depth = 6) => ({
    score, playedScore, best: first ? [states[i + 1].last.from, states[i + 1].last.to] : [0, 1], depth, provisional: false, settled: true, pass: 2,
  });
  const won = Search.MATE - 20; // White wins
  // In this turn order White moves at plies 0 and 3, Black at 1 and 2.
  // Positions 3 and 2: the engine's own first choices. Position 4 (searched as
  // deep) finds White's win, and it passes back through 3 and 2. Position 1's
  // move (Black's) wasn't the first choice: it keeps its better move's score,
  // and its move's score drops, so it now reads as a blunder (and is searched again).
  const evals = [at(0, 40, 40, true), at(1, 40, 40, false), at(2, 40, 40, true), at(3, 40, 40, true), { score: won, playedScore: null, best: null, depth: 6, provisional: false, settled: true, pass: 2 }];
  const changed = reconcile(states, evals);
  assert.deepStrictEqual(changed, [3, 2, 1]);
  assert.equal(evals[3].score, won);
  assert.equal(evals[2].score, won);
  assert.equal(evals[1].playedScore, won);
  assert.equal(evals[1].score, 40);
  assert.equal(evals[1].settled, false);
  assert.equal(gradeMoves(states, evals)[1].kind, 'blunder');
  // Black's first choice at position 2 got worse for Black: another move may
  // be better now, so it is searched again rather than trusted as "best".
  assert.equal(evals[2].recheck, true);
  assert.equal(evals[3].recheck, undefined); // White's first choice got better
  // Position 1 kept its own score, so how deep that score was seen didn't change.
  assert.equal(evals[1].reach ?? evals[1].depth, 6);
  assert.equal(evals[2].reach, 8);
  assert.equal(evals[0].playedScore, 40); // position 1's own score didn't change
  // A second, deeper look at position 4 moves the scores back: every
  // correction starts from each position's own search, not the last correction.
  evals[4] = { ...evals[4], score: 40, depth: 8 };
  reconcile(states, evals);
  assert.equal(evals[3].score, 40);
  assert.equal(evals[1].playedScore, 40);
  assert.equal(evals[1].score, 40);
  assert.equal(gradeMoves(states, evals)[1].kind, 'best');
  assert.equal(evals[2].recheck, undefined);
  // A correction that is undone further on is undone here too, even where this
  // position was searched deeper than the position after it now reaches.
  const lines = [at(0, 40, 40, true), at(1, 40, 40, false), { ...at(2, 40, 40, true), depth: 8 }, at(3, 40, 40, true), { ...evals[4], score: won, depth: 9 }];
  reconcile(states, lines);
  assert.equal(lines[2].score, won);
  lines[4] = { ...lines[4], score: 40, depth: 6 };
  reconcile(states, lines);
  assert.equal(lines[3].score, 40);
  assert.equal(lines[2].score, 40);
  assert.equal(lines[1].playedScore, 40);
  // A shallower later search doesn't overrule a deeper one.
  const shallow = [at(0, 30, 30, true), { ...evals[4], score: won, depth: 2 }];
  shallow[0].depth = 9;
  assert.deepStrictEqual(reconcile(states.slice(0, 2), shallow), []);
});

test('review: later passes refine only unsettled moves, the worst first', () => {
  const moves = [[52, 36], [12, 28], [6, 21], [62, 45]];
  const settled = { score: 0, playedScore: 0, best: null, depth: 9, provisional: false, settled: true, pass: 0 };
  const open = { ...settled, settled: false };
  const evals = [settled, { ...open }, settled, { ...open, playedScore: -900 }, settled];
  // Index 3 (ply 3 is White's, in this turn order) reads as a blunder, so it
  // is refined before index 1.
  const first = replies({ type: 'review', moves, evals }).next().value;
  assert.equal(first.index, 3);
  assert.equal(first.pass, 1);
  // Carrying on from where a worker stopped: nothing settled is redone.
  const resumed = [...replies({ type: 'review', moves, evals: [settled, settled, settled, settled, settled] })];
  assert.deepStrictEqual(resumed, [{ done: true }]);
});

test('the attacked-squares map agrees with asking square by square', () => {
  for (const variant of Object.keys(TM.VARIANTS)) {
    let position = TM.initialState({ variant, start: 918 });
    for (let i = 0; i < 40 && !position.winner; i++) {
      for (const by of ['w', 'b']) {
        const map = TM.attackMap(position.board, by);
        for (let s = 0; s < 64; s++) assert.equal(!!map[s], TM.isAttacked(position.board, s, by), `${variant} ply ${i} ${by} ${TM.squareName(s)}`);
      }
      const moves = TM.legalMoves(position);
      position = TM.makeMove(position, moves[(i * 13 + 5) % moves.length]);
    }
  }
});

test('review: a position marked for a recheck is searched again after the last pass', () => {
  const moves = [[52, 36], [12, 28], [6, 21], [62, 45]];
  const done = { score: 0, playedScore: 0, best: null, depth: 9, provisional: false, settled: true, pass: 0 };
  // The main thread's last pass is its first; position 1 waits for a recheck.
  const evals = [done, { ...done, settled: false, recheck: true, depth: 1 }, done, done, done];
  const out = [...replies({ type: 'review', moves, evals, mainThread: true })];
  assert.equal(out[0].index, 1);
  assert.equal(out[0].recheck, undefined);
  assert.ok(out[0].depth > 1);
  // A deeper earlier result stands: only the flag goes.
  const deep = [done, { ...done, settled: false, recheck: true, depth: 30 }, done, done, done];
  const kept = [...replies({ type: 'review', moves, evals: deep, mainThread: true })];
  assert.equal(kept[0].index, 1);
  assert.equal(kept[0].depth, 30);
  assert.equal(kept[0].recheck, undefined);
});

test('capture-only generation agrees with the full generator across variants', () => {
  for (const variant of Object.keys(TM.VARIANTS)) {
    let position = TM.initialState({ variant, start: 918 });
    for (let i = 0; i < 30 && !position.winner; i++) {
      const captures = TM.legalCaptures(position);
      const moves = TM.legalMoves(position);
      assert.deepStrictEqual(captures, moves.filter((m) => m.captured || m.promo), variant + ' ply ' + i);
      position = TM.makeMove(position, moves[(i * 17 + 7) % moves.length]);
    }
  }
});

test('crazyhouse: a capture goes to hand and can be dropped back in', () => {
  const s = TM.fromBoard(boardOf({ e1: 'wk', e8: 'bk', d4: 'wn', e6: 'bb' }), 0, null, null, { variant: 'crazyhouse' });
  const after = TM.makeMove(s, at(s, 'd4', 'e6'));
  assert.strictEqual(after.hands.w.b, 1, 'white holds a bishop');
  // Ply 1 and 2 are Black's. Ply 3 is White's, which can drop the bishop.
  const later = TM.fromBoard(after.board, 3, null, null, { variant: 'crazyhouse', hands: after.hands });
  const drop = TM.findMove(later, TM.dropFrom('b'), sq('c4'));
  assert.ok(drop, 'the bishop can be dropped on c4');
  const dropped = TM.makeMove(later, drop);
  assert.strictEqual(dropped.board[sq('c4')], 'wb');
  assert.strictEqual(dropped.hands.w.b, 0);
  assert.strictEqual(san(later, drop, dropped), 'B@c4');
});

test('crazyhouse: no pawn drops on the first or last rank; a promoted piece goes back as a pawn', () => {
  const s = TM.fromBoard(boardOf({ e1: 'wk', e8: 'bk' }), 0, null, null, { variant: 'crazyhouse', hands: { w: { p: 1 } } });
  const targets = TM.legalMoves(s).filter((m) => m.drop === 'p').map((m) => m.to >> 3);
  assert.ok(targets.length > 0 && targets.every((row) => row > 0 && row < 7));
  // A white pawn promotes on a8; Black takes the new queen and gets a pawn, not a queen.
  const p = TM.fromBoard(boardOf({ e1: 'wk', h8: 'bk', a7: 'wp', b8: 'bn' }), 0, null, null, { variant: 'crazyhouse' });
  const promoted = TM.makeMove(p, at(p, 'a7', 'a8'));
  assert.deepStrictEqual(promoted.promoted, [sq('a8')]);
  const taken = TM.makeMove(promoted, TM.findMove(promoted, sq('b8'), sq('a6')) ? TM.legalMoves(promoted).find((m) => m.to === sq('a8') && m.captured) || TM.legalMoves(promoted)[0] : TM.legalMoves(promoted)[0]);
  void taken;
  const q = TM.fromBoard(boardOf({ e1: 'wk', h8: 'bk', a8: 'wq', b6: 'bn' }), 1, null, null, { variant: 'crazyhouse', promoted: [sq('a8')] });
  const took = TM.makeMove(q, at(q, 'b6', 'a8'));
  assert.strictEqual(took.hands.b.p, 1, 'a pawn in hand');
  assert.strictEqual(took.hands.b.q, 0);
});

test('crazyhouse: a piece dropped on the first of two moves cannot move on the second', () => {
  // Ply 1 is the first of Black's two. Drop a knight on f3, giving check:
  // without this rule the knight could take the king on e1 next.
  const s = TM.fromBoard(boardOf({ e1: 'wk', e8: 'bk' }), 1, null, null, { variant: 'crazyhouse', hands: { b: { n: 1 } } });
  const after = TM.makeMove(s, TM.findMove(s, TM.dropFrom('n'), sq('f3')));
  assert.strictEqual(TM.sideAt(after.ply), 'b', 'black moves again');
  assert.ok(!TM.legalMoves(after).some((m) => m.from === sq('f3')), 'the knight stays put');
  assert.strictEqual(TM.illegalReason(after, sq('f3'), sq('e1')), 'dropped');
  // After the second move it is free again (ply 3 is White's, ply 4 Black's).
  const next = TM.makeMove(after, at(after, 'e8', 'd8'));
  assert.strictEqual(next.dropped, null);
});

test('crazyhouse: out of check, a drop can block it; others are not allowed', () => {
  // White in check from a rook on e8, at the end of White's run (ply 0).
  const s = TM.fromBoard(boardOf({ e1: 'wk', e8: 'br', a8: 'bk' }), 0, null, null, { variant: 'crazyhouse', hands: { w: { n: 1 } } });
  const drops = TM.legalMoves(s).filter((m) => m.drop).map((m) => TM.squareName(m.to)).sort();
  assert.deepStrictEqual(drops, ['e2', 'e3', 'e4', 'e5', 'e6', 'e7']);
});

test('crazyhouse games replay, drops included', () => {
  const setup = { variant: 'crazyhouse' };
  let s = TM.initialState(setup);
  const moves = [];
  for (let i = 0; i < 40 && !s.winner; i++) {
    const legal = TM.legalMoves(s);
    const m = legal.find((x) => x.drop) || legal.find((x) => x.captured) || legal[(i * 13) % legal.length];
    moves.push([m.from, m.to]);
    s = TM.makeMove(s, m);
  }
  assert.ok(moves.some(([f]) => TM.isDrop(f)), 'some drops were played');
  const again = TM.replay(moves, setup);
  assert.deepStrictEqual(again[again.length - 1].board, s.board);
  assert.deepStrictEqual(again[again.length - 1].hands, s.hands);
});

test('king of the hill: win by ending your turn on a centre square', () => {
  const s = TM.fromBoard(boardOf({ e3: 'wk', a8: 'bk' }), 0, null, null, { variant: 'koth' });
  const won = TM.makeMove(s, at(s, 'e3', 'e4'));
  assert.strictEqual(won.winner, 'w');
  assert.strictEqual(won.reason, 'hill');
  // Ply 5 is the first of White's two: on the hill after one move is not yet a win...
  const d = TM.fromBoard(boardOf({ e3: 'wk', a8: 'bk', h2: 'wp' }), 5, null, null, { variant: 'koth' });
  const half = TM.makeMove(d, at(d, 'e3', 'e4'));
  assert.strictEqual(half.winner, null);
  // ...it is when the turn ends there.
  assert.strictEqual(TM.makeMove(half, at(half, 'h2', 'h3')).reason, 'hill');
  // ...and not if the king steps off again.
  assert.strictEqual(TM.makeMove(half, at(half, 'e4', 'f3')).winner, null);
  // The hill square must be safe at the end of the turn.
  const guarded = TM.fromBoard(boardOf({ e3: 'wk', a8: 'bk', a4: 'br' }), 0, null, null, { variant: 'koth' });
  assert.ok(!at(guarded, 'e3', 'e4'));
});

test('fog of war: no check rules, and taking the king wins', () => {
  // White may move into check, and castle through it.
  const s = TM.fromBoard(boardOf({ e1: 'wk', h1: 'wr', f8: 'br', a8: 'bk' }), 0, { w: { k: true } }, null, { variant: 'fog' });
  assert.ok(at(s, 'e1', 'f2'), 'into check is allowed');
  assert.ok(at(s, 'e1', 'g1')?.castle, 'castling through f1 (attacked) is allowed');
  // Kings may come close.
  const near = TM.fromBoard(boardOf({ e1: 'wk', e4: 'bk' }), 0, null, null, { variant: 'fog' });
  assert.ok(at(near, 'e1', 'e2'));
  // Stuck in "checkmate" is not over: the king just gets taken.
  const mate = TM.fromBoard(boardOf({ h1: 'wk', g2: 'wp', h2: 'wp', a1: 'br', a8: 'bk' }), 3, null, null, { variant: 'fog' });
  assert.strictEqual(mate.winner, null);
});

test('fog of war: you see your pieces and the squares they can reach', () => {
  const s = TM.initialState({ variant: 'fog' });
  const seen = TM.visibleSquares(s.board, 'w');
  const names = (row) => [0, 1, 2, 3, 4, 5, 6, 7].filter((c) => seen[row * 8 + c]).length;
  assert.strictEqual(names(7) + names(6), 16, 'own pieces');
  assert.strictEqual(names(5), 8, 'the 3rd rank');
  assert.strictEqual(names(4), 8, 'the 4th rank (two-square pushes)');
  assert.strictEqual(names(3) + names(2) + names(1) + names(0), 0, 'nothing further');
  assert.strictEqual(TM.fogBoard(s.board, 'w').filter((p) => p?.[0] === 'b').length, 0);
});

test('fog of war bot: believes only what it has seen, and plays a legal move', () => {
  const setup = { variant: 'fog' };
  const states = TM.replay([[sq('e2'), sq('e4')], [sq('b8'), sq('c6')], [sq('c6'), sq('a5')]], setup);
  // No white piece reaches a5 (or b8), so White still believes the knight is on b8.
  const belief = Search.believe(states, 'w');
  assert.strictEqual(belief.board[sq('a5')], null, 'not seen');
  assert.strictEqual(belief.board[sq('b8')], 'bn', 'remembered where it was');
  assert.strictEqual(belief.board.filter((p) => p?.[0] === 'b').length, 16, 'still 16 black pieces believed');
  const m = Search.chooseFogMove(states, 'normal');
  assert.ok(TM.findMove(states[states.length - 1], m.from, m.to));
});

test('horde: 36 white pawns, no white king, pawns may double-step from the first rank', () => {
  const s = TM.initialState({ variant: 'horde' });
  assert.strictEqual(s.board.filter((p) => p === 'wp').length, 36);
  assert.strictEqual(TM.kingSquare(s.board, 'w'), -1);
  const t = TM.fromBoard(boardOf({ a1: 'wp', e8: 'bk' }), 0, null, null, { variant: 'horde' });
  assert.ok(at(t, 'a1', 'a3')?.double, 'a1 to a3');
  assert.ok(TM.legalMoves(s).length > 0);
});

test('horde: Black wins by taking the last white piece', () => {
  const s = TM.fromBoard(boardOf({ a3: 'wp', b4: 'bn', e8: 'bk' }), 1, null, null, { variant: 'horde' });
  const won = TM.makeMove(s, at(s, 'b4', 'a2')) ;
  assert.strictEqual(won.winner, null, 'a2 is not a capture');
  const take = TM.fromBoard(boardOf({ a3: 'wp', b5: 'bn', e8: 'bk' }), 1, null, null, { variant: 'horde' });
  const end = TM.makeMove(take, at(take, 'b5', 'a3'));
  assert.strictEqual(end.winner, 'b');
  assert.strictEqual(end.reason, 'horde');
});

test('racing kings: the starting position, and no move may give check', () => {
  const s = TM.initialState({ variant: 'racing' });
  assert.strictEqual(s.board[sq('h2')], 'wk');
  assert.strictEqual(s.board[sq('a2')], 'bk');
  assert.strictEqual(s.board.filter(Boolean).length, 16);
  for (const m of TM.legalMoves(s)) {
    const after = TM.makeMove(s, m);
    assert.ok(!TM.isInCheck(after.board, 'w') && !TM.isInCheck(after.board, 'b'), 'no check after ' + TM.squareName(m.from) + TM.squareName(m.to));
  }
  // Even on the first of two moves (ply 1 is Black's first of two).
  const d = TM.fromBoard(boardOf({ a1: 'bk', h1: 'wk', b3: 'br' }), 1, null, null, { variant: 'racing' });
  assert.ok(!at(d, 'b3', 'h3'), 'rook to h3 would check');
  assert.strictEqual(TM.illegalReason(d, sq('b3'), sq('h3')), 'gives-check');
});

test('racing kings: reaching the 8th rank on the second move of a pair wins', () => {
  // Ply 3 is the second of the pair (2, 3).
  const s = TM.fromBoard(boardOf({ h7: 'wk', a1: 'bk' }), 3, null, null, { variant: 'racing' });
  const won = TM.makeMove(s, at(s, 'h7', 'h8'));
  assert.strictEqual(won.winner, 'w');
  assert.strictEqual(won.reason, 'race');
});

test('racing kings: on the first move of a pair, the other side may reply and draw', () => {
  // Ply 6 is White's, the first of the pair (6, 7); ply 7 is Black's.
  const s = TM.fromBoard(boardOf({ h7: 'wk', a7: 'bk' }), 6, null, null, { variant: 'racing' });
  const there = TM.makeMove(s, at(s, 'h7', 'h8'));
  assert.strictEqual(there.winner, null);
  assert.strictEqual(there.race, 'w');
  assert.strictEqual(TM.makeMove(there, at(there, 'a7', 'a8')).winner, 'draw');
  assert.strictEqual(TM.makeMove(there, at(there, 'a7', 'b7')).winner, 'w');
});

test('passed pawns: one the king cannot catch counts nearly as a queen', () => {
  const pawnRace = (bk) => Search.evaluate(TM.fromBoard(boardOf({ a5: 'wp', h1: 'wk', [bk]: 'bk' }), 0));
  // White's pawn needs plies 0, 3 and 5. A king on d8 gets to a8 on ply 4; on e8 it is a ply short.
  assert.ok(pawnRace('e8') - pawnRace('d8') > 400, `${pawnRace('e8')} vs ${pawnRace('d8')}`);
  // A piece that can stop it: only the plain passed-pawn bonus.
  const knight = Search.evaluate(TM.fromBoard(boardOf({ a5: 'wp', h1: 'wk', e8: 'bk', h7: 'bn' }), 0));
  // (The difference is the knight's 380 and the 600 unstoppable bonus it takes away.)
  assert.ok(pawnRace('e8') - knight > 380 + 400);
  // A king that gets to a square on the way first: c4-b5-a6 takes it on ply 2, with Black's double move.
  assert.ok(pawnRace('e8') - pawnRace('c4') > 400, `${pawnRace('e8')} vs ${pawnRace('c4')}`);
  // Just double-stepped past a pawn that can take it en passant: not unstoppable.
  const s = TM.fromBoard(boardOf({ a2: 'wp', d1: 'wk', h8: 'bk', b4: 'bp' }), 0);
  const ep = TM.makeMove(s, findMove(s, 'a2', 'a4'));
  assert.ok(ep.ep, 'the double step allows en passant');
  assert.ok(Search.evaluate({ ...ep, ep: null }) - Search.evaluate(ep) > 400);
  // Crazyhouse: a pawn dropped on the first of two moves waits a ply, and White's king gets to the new queen.
  const zh = TM.fromBoard(boardOf({ a2: 'bp', d1: 'wk', h8: 'bk' }), 2, null, null, { variant: 'crazyhouse' });
  assert.ok(Search.evaluate({ ...zh, dropped: sq('a2') }) - Search.evaluate({ ...zh, dropped: null }) > 400);
});

test('king of the hill: a king with a safe way to the centre is ahead in the race', () => {
  const koth = (pieces) => Search.evaluate(TM.fromBoard(boardOf(pieces), 0, null, null, { variant: 'koth' }));
  // Same material; only whether the black rooks cover the 4th and 5th ranks.
  const free = koth({ d3: 'wk', h8: 'bk', a7: 'br', a6: 'br' });
  const guarded = koth({ d3: 'wk', h8: 'bk', a4: 'br', a5: 'br' });
  assert.ok(free - guarded > 150, `${free} vs ${guarded}`);
  // The kings may not end a turn within two squares: on d3 and f6 neither can reach the centre.
  assert.strictEqual(koth({ d3: 'wk', f6: 'bk' }), 0);
});

test('the bot plays every variant, within its time', () => {
  for (const variant of Object.keys(TM.VARIANTS)) {
    for (const level of ['easy', 'expert']) {
      const states = [TM.initialState({ variant, start: variant === 'fog' ? 300 : null })];
      for (let i = 0; i < 4 && !states[states.length - 1].winner; i++) {
        const s = states[states.length - 1];
        const t0 = Date.now();
        const m = variant === 'fog' ? Search.chooseFogMove(states, level) : Search.chooseMove(s, level);
        const ms = Date.now() - t0;
        assert.ok(m && TM.findMove(s, m.from, m.to), variant + ' ' + level + ' legal');
        assert.ok(ms < 6000, variant + ' ' + level + ' took ' + ms + ' ms');
        states.push(TM.makeMove(s, m));
      }
    }
  }
});

test('variant endings read right', () => {
  assert.strictEqual(howItEnded({ winner: 'w', reason: 'hill' }, 'w'), 'your king reached the centre');
  assert.strictEqual(howItEnded({ winner: 'b', reason: 'hill' }, 'w'), 'the bot’s king reached the centre');
  assert.strictEqual(resultText({ winner: 'draw', reason: 'race draw' }), 'draw · both kings reached the 8th rank');
  assert.strictEqual(howItEnded({ winner: 'b', reason: 'horde' }, 'w'), 'all your pieces were taken');
  assert.strictEqual(resultText({ winner: 'b', reason: 'horde' }), 'black won · took every white piece');
});

// ---------- Findings from review ----------

test('crazyhouse notation: a piece in hand is not a rival for naming a move', () => {
  const s = TM.fromBoard(boardOf({ a1: 'wk', b1: 'wn', h8: 'bk' }), 0, null, null, { variant: 'crazyhouse', hands: { w: { n: 1 } } });
  const m = at(s, 'b1', 'c3');
  assert.strictEqual(san(s, m, TM.makeMove(s, m)), 'Nc3');
});

test('chess960 that drew the usual setup (#518) still castles king onto rook', () => {
  const s = TM.initialState({ variant: 'standard', start: 518 });
  assert.strictEqual(s.c960, true);
  const t = TM.fromBoard(boardOf({ e1: 'wk', h1: 'wr', a8: 'bk' }), 0, { w: { k: true } }, null, { c960: true });
  assert.ok(at(t, 'e1', 'h1')?.castle, 'e1 onto h1 castles');
});

test('fog of war: en passant only takes a pawn you can see', () => {
  // e4, …a6, …b6, e5, …d5: White's pawn on e5 can't see d5 (it looks ahead).
  const setup = { variant: 'fog' };
  const moves = [[52, 36], [8, 16], [9, 17], [36, 28], [11, 27]];
  const s = TM.replay(moves, setup).at(-1);
  assert.ok(!TM.visibleSquares(s.board, 'w')[sq('d5')], 'd5 is out of sight');
  assert.ok(!findMove(s, 'e5', 'd6'), 'no en passant on an unseen pawn');
  // In standard chess the same capture is there.
  assert.ok(TM.findMove(TM.replay(moves).at(-1), sq('e5'), sq('d6'))?.ep);
});

test('fog bot: a king seen on one square is not also remembered on another', () => {
  const st = TM.replay([[52, 36], [12, 20], [4, 12], [59, 31], [1, 18], [31, 39]], { variant: 'fog' });
  const b = Search.believe(st, 'w');
  assert.strictEqual(b.board.filter((p) => p === 'bk').length, 1);
});

test('fog bot: it can\'t tell an unseen rook moved, so it keeps assuming the right', () => {
  const a = Search.believe(TM.replay([[48, 40], [15, 23], [7, 15]], { variant: 'fog' }), 'w');
  const b = Search.believe(TM.replay([[48, 40], [15, 23], [8, 16]], { variant: 'fog' }), 'w');
  assert.deepStrictEqual(a.board, b.board, 'the same observations');
  assert.deepStrictEqual(a.castle, b.castle, 'so the same castling rights');
});

test('bot: a move only bounded by the root window is never picked as if scored', () => {
  // The review's position: White Kb5 Qc1 Rd6 Nb7, Black Kg4 Re6 Ne5, ply 0. With
  // this random sequence the windowed search used to pick Qe3 on a bound.
  const s = TM.fromBoard(boardOf({ b5: 'wk', c1: 'wq', d6: 'wr', b7: 'wn', g4: 'bk', e6: 'br', e5: 'bn' }), 0);
  let calls = 0;
  const m = Search.chooseMove(s, 'normal', () => (calls++ === 0 ? 0.95 : 0.25));
  assert.notStrictEqual(TM.squareName(m.from) + TM.squareName(m.to), 'c1e3');
});

test('search key: crazyhouse hands 11+1 and 1+11 pawns are different positions', () => {
  const board = TM.initialState().board.slice();
  for (const f of 'cdefgh') { board[sq(f + '2')] = null; board[sq(f + '7')] = null; }
  const a = TM.fromBoard(board, 96, null, null, { variant: 'crazyhouse', hands: { w: { p: 11 }, b: { p: 1 } } });
  const b = TM.fromBoard(board, 96, null, null, { variant: 'crazyhouse', hands: { w: { p: 1 }, b: { p: 11 } } });
  assert.notStrictEqual(Search.keyOf(a), Search.keyOf(b));
});

test('search key: different positions never share a key, the same position always does', () => {
  // Everything a position is made of, spelled out.
  const full = (s) => JSON.stringify([s.board, s.ply, s.castle, s.ep && [s.ep.sq, s.ep.side], s.hands, s.promoted, s.dropped, s.race]);
  for (const variant of ['standard', 'crazyhouse', 'koth', 'horde', 'racing']) {
    const byKey = new Map(), byFull = new Map();
    const walk = (s, depth) => {
      const key = Search.keyOf(s) + '/' + Search.keyCheck, f = full(s);
      assert.strictEqual(byKey.get(key) ?? f, f, `${variant}: two positions share a key`);
      assert.strictEqual(byFull.get(f) ?? key, key, `${variant}: one position, two keys`);
      byKey.set(key, f); byFull.set(f, key);
      if (depth && !s.winner) for (const m of TM.legalMoves(s)) walk(TM.makeMove(s, m), depth - 1);
    };
    walk(TM.initialState({ variant }), 3);
    assert.ok(byKey.size > 1000, `${variant}: ${byKey.size} positions`);
  }
  // Enough boards that a key with only 32 bits of variety (as from a linear
  // random generator) would put some on one key: 300,000 random ones.
  const P = ['wp', 'wn', 'wb', 'wr', 'wq', 'wk', 'bp', 'bn', 'bb', 'br', 'bq', 'bk'];
  let seed = 7;
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
  const boards = new Map();
  for (let n = 0; n < 300_000; n++) {
    const board = new Array(64).fill(null);
    for (let k = 2 + rnd(5); k > 0; k--) board[rnd(64)] = P[rnd(12)];
    const key = Search.keyOf({ board, ply: 0, castle: { w: {}, b: {} }, ep: null }) + '/' + Search.keyCheck, f = board.join();
    assert.strictEqual(boards.get(key) ?? f, f, 'two random boards share a key');
    boards.set(key, f);
  }
});

test('fog bot: seeing the enemy king off its home square ends its castling rights', () => {
  // Black Ke8 steps to e7 (seen by White's rook on a7), then back to e8 (unseen).
  const s0 = TM.fromBoard(boardOf({ a1: 'wk', a7: 'wr', e8: 'bk', h8: 'br' }), 1, { b: { k: true } }, null, { variant: 'fog' });
  const s1 = TM.makeMove(s0, at(s0, 'e8', 'e7'));
  const s2 = TM.makeMove(s1, at(s1, 'e7', 'e8'));
  const s3 = TM.makeMove(s2, at(s2, 'a7', 'a8'));
  assert.strictEqual(Search.believe([s0, s1, s2, s3], 'w').castle.b.k, null);
});

test('levels: easy lets a hanging queen go, normal takes it; both stay safe', () => {
  // Ply 3 is White's single move; Black's queen on d5 is loose to the knight on c3.
  const s = TM.fromBoard(boardOf({ e1: 'wk', c3: 'wn', a2: 'wp', h2: 'wp', d5: 'bq', e8: 'bk', a7: 'bp', h7: 'bp' }), 3);
  for (let i = 0; i < 5; i++) {
    const n = Search.chooseMove(s, 'normal');
    assert.strictEqual(TM.squareName(n.from) + TM.squareName(n.to), 'c3d5', 'normal takes the queen');
    const e = Search.chooseMove(s, 'easy');
    assert.notStrictEqual(TM.squareName(e.to), 'd5', 'easy leaves it');
  }
});

console.log('\n' + passed + ' tests passed');
