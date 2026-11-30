import { HILL, VARIANTS, dropFrom, findMove, isInCheck, square, visibleSquares } from '../engine.js';
import { back, go } from '../router.js';
import { LESSONS, lessonScreen } from './learn.js';

const RANK_EIGHT = [0, 1, 2, 3, 4, 5, 6, 7];
const attack = (from, to) => ({ from: square(from), to: square(to), kind: 'bad' });

const EXERCISES = {
  crazyhouse: [
    {
      puzzle: {
        start: { e1: 'wk', e8: 'br', a1: 'wr', a4: 'bn', h8: 'bk' },
        ply: 5, you: 'w', turns: ['you', 'you'], pocket: 'n',
        intro: 'in check. capture a piece, then use it.',
        hint: (s, first) => s.ply === first.ply ? ['a1', 'a4'] : [],
        arrows: (s) => isInCheck(s.board, 'w') ? [attack('e8', 'e1')] : [],
        check(first, s) {
          if (s.last.drop === 'n') return { done: 'captured pieces join your side.' };
          if (s.ply === first.ply + 1 && s.hands.w.n) {
            return { say: 'the knight is yours. drop it to block.' };
          }
          return { fail: 'take the knight on a4 first.' };
        },
      },
    },
    {
      puzzle: {
        start: { g1: 'wk', h8: 'bk', a1: 'wr' },
        hands: { w: { n: 1 } }, ply: 5, you: 'w', turns: ['you', 'you'], pocket: 'n',
        intro: 'drop the knight on f7, then take the king.',
        hint: (s, first) => s.ply === first.ply ? ['f7'] : ['f7', 'h8'],
        refused: (reason, to, from) => reason === 'dropped' && from === square('f7') && to === square('h8') && {
          done: 'a dropped piece waits a turn to move.',
          arrows: [attack('f7', 'h8')],
        },
        check(first, s) {
          if (s.ply === first.ply + 1 && s.last.drop === 'n' && s.last.to === square('f7')) {
            return { say: 'now take the king with it.' };
          }
          return { fail: 'use the knight in your pocket.' };
        },
      },
    },
    {
      puzzle: {
        start: { g1: 'wk', h8: 'bk', b1: 'wr', a2: 'bp' },
        ply: 4, you: 'w', bothSides: true, turns: ['black', 'white', 'white'], pocket: 'p',
        intro: 'play black: promote the pawn on a1.',
        hint: (s, first) => s.ply === first.ply ? ['a2'] : s.ply === first.ply + 1 ? ['b1', 'a1'] : [],
        refused: (_, to, from, s) => from === dropFrom('p') && !s.board[to] && (to < 8 || to >= 56) && {
          say: 'pawns drop on ranks 2–7 only.',
        },
        check(first, s) {
          if (s.last.drop === 'p') return { done: 'promoted pieces come back as pawns.' };
          if (s.ply === first.ply + 1 && s.last.promo) return { say: 'now white: take the queen.' };
          if (s.ply === first.ply + 2 && s.hands.w.p) return { say: 'you got a pawn, not a queen. drop it.' };
          return { fail: 'promote on a1, then take the queen.' };
        },
      },
    },
  ],
  koth: [
    {
      puzzle: {
        start: { d3: 'wk', h8: 'bk', a2: 'wp' },
        ply: 5, you: 'w', turns: ['you', 'you'], goals: HILL,
        intro: 'two moves. reach the hill.',
        hint: (s, first) => s.ply === first.ply ? ['d3'] : [],
        check(first, s) {
          if (s.reason === 'hill') return { done: 'you ended your turn on the hill: you win.' };
          if (s.ply === first.ply + 1) {
            return HILL.includes(s.board.indexOf('wk')) ? { say: 'not won yet. stay on the hill.' }
              : { say: 'one move left. reach the hill.' };
          }
          return { fail: 'end your turn on the hill.' };
        },
      },
    },
    {
      puzzle: {
        start: { d3: 'wk', c5: 'bp', h8: 'bk' },
        ply: 3, you: 'w', turns: ['you'], goals: HILL,
        intro: 'one move. find a safe hill square.',
        hint: () => ['d3'],
        refused: (reason, to) => reason === 'check' && to === square('d4') && {
          say: 'the pawn guards d4. try another.',
          arrows: [attack('c5', 'd4')],
        },
        check: (_, s) => s.reason === 'hill' ? { done: 'on the hill, out of check.' }
          : { fail: 'move onto a hill square.' },
      },
    },
  ],
  fog: [
    {
      puzzle: {
        start: { g1: 'wk', h8: 'bk', a1: 'wr', a3: 'bp', a7: 'bn' },
        ply: 5, you: 'w', turns: ['you', 'you'],
        intro: 'take the pawn. see what’s behind it.',
        hint: (s, first) => s.ply === first.ply ? ['a1', 'a3'] : [],
        check(first, s) {
          if (s.last.captured === 'bn') return { done: 'pieces appear once in sight.' };
          if (s.ply === first.ply + 1 && s.last.captured === 'bp') return { say: 'a knight! take it too.' };
          return { fail: 'stay on the a-file.' };
        },
      },
    },
    {
      puzzle: {
        start: { g1: 'wk', h8: 'bk', g2: 'br', a1: 'wr' },
        ply: 0, you: 'w', turns: ['you', 'black'],
        intro: 'your king is attacked. move the rook anyway.',
        hint: () => ['a1'],
        check: (_, s) => {
          const reply = findMove(s, square('g2'), square('g1'));
          if (reply?.captured === 'wk') return {
            before: 'allowed. watch black.',
            reply: [reply],
            done: 'no check in fog. black took your king.',
          };
          return { fail: 'move the rook on a1.' };
        },
      },
    },
    {
      puzzle: {
        start: { g1: 'wk', g2: 'br', e8: 'bk', a1: 'wr' },
        ply: 5, you: 'w', turns: ['you', 'you', 'black'],
        intro: 'two moves. find black’s king first.',
        hint: (s, first) => s.ply === first.ply ? ['a1'] : [],
        check(first, s) {
          if (s.reason === 'king captured') return { done: 'you took the king first. game over.' };
          if (s.ply === first.ply + 1) {
            const seesKing = visibleSquares(s.board, 'w')[square('e8')];
            return { say: seesKing ? 'there! take it.' : 'not here. one move left.' };
          }
          const takeKing = findMove(s, square('g2'), square('g1'));
          if (takeKing?.captured === 'wk') return {
            fail: 'watch black’s move.',
            reply: [takeKing],
            after: 'black took your king. try the e-file.',
          };
          return { fail: 'try the rook to e1.' };
        },
      },
    },
  ],
  horde: [
    {
      puzzle: {
        you: 'w', turns: ['you'],
        intro: 'you have 36 pawns. move one.',
        hint: () => [],
        check: () => ({ done: true }), // the crowded board says why only the front pawns move
      },
    },
    {
      puzzle: {
        start: { a1: 'wp', h8: 'bk', h7: 'bp' },
        ply: 0, you: 'w', turns: ['you'],
        intro: 'how far can this pawn go?',
        hint: () => ['a1'],
        check: (_, s) => s.last.to === square('a3') ? { done: 'two squares, even from rank 1.' }
          : { fail: 'it can go one further.' },
      },
    },
    {
      puzzle: {
        start: { d7: 'wp', h8: 'bk', h7: 'bp', g7: 'bp' },
        ply: 5, you: 'w', turns: ['you', 'you'],
        intro: 'one pawn, two moves. take the king.',
        hint: (s, first) => s.ply === first.ply ? ['d7'] : [],
        check(first, s) {
          if (s.reason === 'king captured') return { done: 'the horde wins by taking the king.' };
          if (s.ply === first.ply + 1 && s.last.promo) return { say: 'a queen! now take the king.' };
          return { fail: 'promote, then take the king.' };
        },
      },
    },
    {
      puzzle: {
        start: { h8: 'bk', a8: 'br', b8: 'br', a2: 'wp', b2: 'wp' },
        ply: 1, you: 'b', turns: ['you', 'you'],
        intro: 'you’re black. take both pawns.',
        hint: () => [],
        check(first, s) {
          if (s.reason === 'horde') return { done: 'no horde left. black wins.' };
          if (s.ply === first.ply + 1 && s.last.captured) return { say: 'one left.' };
          return { fail: 'start with a capture.' };
        },
      },
    },
  ],
  racing: [
    {
      puzzle: {
        start: { a7: 'wk', h7: 'bk', b1: 'wr' },
        ply: 0, you: 'w', turns: ['you'], goals: RANK_EIGHT,
        intro: 'put your rook on b7.',
        hint: () => ['b1', 'b7'],
        refused: (reason, to) => reason === 'gives-check' && {
          done: 'that’s check. no checks in racing kings.',
          arrows: [{ from: to, to: square('h7'), kind: 'bad' }],
        },
        check: () => ({ fail: 'try b7.' }),
      },
    },
    {
      puzzle: {
        start: { a7: 'wk', h7: 'bk' },
        ply: 0, you: 'w', bothSides: true, turns: ['white', 'black'], goals: RANK_EIGHT,
        intro: 'race white’s king to the top.',
        hint: (s) => s.race ? ['h7'] : ['a7'],
        check(first, s) {
          if (s.reason === 'race draw') return { done: 'both kings made it: a draw.' };
          if (s.race) return { say: 'white’s there. can black still draw?' };
          return { fail: s.winner ? 'black missed it. white wins.' : 'head for the top rank.' };
        },
      },
    },
    {
      puzzle: {
        start: { a7: 'wk', h7: 'bk' },
        ply: 3, you: 'w', turns: ['black', 'white'], turnOffset: 1, goals: RANK_EIGHT,
        intro: 'black already moved. finish with white.',
        hint: () => ['a7'],
        check: (_, s) => s.reason === 'race' ? { done: 'last move of the pair: instant win.' }
          : { fail: 'reach the top rank now.' },
      },
    },
  ],
};

const CASTLING = [
  {
    puzzle: {
      start: { d1: 'wk', h1: 'wr', f1: 'wn', a8: 'bk' }, castle: { w: { k: square('h1') } },
      ply: 5, you: 'w', turns: ['you', 'you'],
      intro: 'castle kingside in two moves.',
      hint: (s, first) => s.ply === first.ply ? ['d1', 'f1'] : ['d1'],
      refused: (_, to, from, s) => from === square('d1') && (to === square('h1') || to === square('g1')) &&
        s.board[square('f1')] === 'wn' && {
        say: 'the knight’s in the way. move it first.',
        arrows: [attack('d1', 'f1')],
      },
      check(first, s) {
        if (s.last.castle) return { done: 'king g1, rook f1, as usual.' };
        if (s.ply === first.ply + 1 && s.last.from === square('f1')) {
          return { say: 'now king to g1, or tap the rook.' };
        }
        return { fail: 'move the knight, then castle.' };
      },
    },
  },
  {
    puzzle: {
      start: { c1: 'wk', a1: 'wr', h8: 'bk' }, castle: { w: { q: square('a1') } },
      ply: 0, you: 'w', turns: ['you'],
      intro: 'castle queenside: king, then rook.',
      hint: () => ['c1'],
      check: (_, s) => s.last.castle ? { done: 'only the rook moved, but you castled.' }
        : { fail: 'tap the king, then the rook.' },
    },
  },
];

export default function variantGuide(id = '') {
  const c960 = id.endsWith('-960');
  const variant = c960 ? id.slice(0, -4) : id;
  if (!Object.hasOwn(VARIANTS, variant) || (c960 && !VARIANTS[variant].allows960)) return go('new', { replace: true });

  const exercises = EXERCISES[variant] || [];
  const lessons = c960 ? [...exercises, { shuffle: variant }, ...CASTLING]
    : exercises.length ? exercises : LESSONS;
  const subtitle = c960 ? (variant === 'standard' ? 'chess960' : VARIANTS[variant].name + ' + chess960') : VARIANTS[variant].name;
  return lessonScreen({
    lessons: lessons.map((lesson) => lesson.puzzle ? {
      ...lesson, retry: lessons !== LESSONS, puzzle: { ...lesson.puzzle, variant, c960 },
    } : lesson),
    subtitle,
    onBack: () => back('new'),
    finish: 'back to setup',
  });
}
