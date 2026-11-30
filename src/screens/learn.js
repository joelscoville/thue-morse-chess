// How to play: a short guided intro, shown rather than told. It starts from
// what everyone knows (chess turns alternate, so white always goes first),
// shows the Thue–Morse order, then has you try each rule on a real board: a
// double move that takes the king, check between your two moves, defending
// against black's double move, kings keeping apart, and checkmate.
// Opened from the home menu.

import { h } from '../ui/dom.js';
import { scrollFades, topBar } from '../ui/layout.js';
import { Board, PIECE_SRC, sideMark } from '../ui/board.js';
import { go, back } from '../router.js';
import { setPrefs } from '../store.js';
import { PIECE_NAMES } from '../notation.js';
import { DROP, HAND_TYPES, dropFrom, isDrop, initialState, fromBoard, findInputMove, legalMoves, makeMove, isInCheck,
  illegalReason, rulesOf, sideAt, square, visibleSquares } from '../engine.js';

const STEP_MS = 900;
const RESET_MS = 1800;
const MIN_BOARD_WIDTH = 240;

const alternate = (n) => (n % 2 === 0 ? 'w' : 'b');

// The steps. `turns`: a row of turns, side to move at turn n = turns(n).
// `puzzle`: a position to play on, `start` with side `you` to move at `ply`;
// `check(first, now)` judges each of your moves, `refused(reason)` a move the
// rules don't allow (else REFUSED says why); `hint` rings the squares to look
// at; `zone` shades in red where your king may not end a turn.
export const LESSONS = [
  {
    intro: 'in chess: white, black, white, black.',
    turns: alternate,
    then: 'so white is always a move ahead.',
  },
  {
    intro: 'here: white, black, black, white…',
    turns: sideAt,
    then: 'sometimes twice in a row. it evens out.',
  },
  {
    puzzle: {
      start: { g1: 'wk', a1: 'wr', f2: 'wp', g2: 'wp', h2: 'wp', e8: 'bk', d7: 'bp', f7: 'bp', g7: 'bp', h7: 'bp' },
      ply: 5,
      you: 'w',
      turns: ['you', 'you'],
      intro: 'two moves. take the king.',
      hint: (s, first) => (s.ply === first.ply ? ['a1'] : ['e8']),
      check(first, s) {
        if (s.winner === 'w') return { done: 'that’s how you win: check, then take.' };
        if (s.ply > first.ply + 1) return { fail: 'your second move must take the king.' };
        if (isInCheck(s.board, 'b')) return { say: 'check! now take it.' };
        return { fail: 'check first, so move two can take it.' };
      },
    },
  },
  {
    puzzle: {
      start: { e1: 'wk', a1: 'wr', a5: 'bn', e8: 'br', h8: 'bk', g7: 'bp', h7: 'bp' },
      ply: 5,
      you: 'w',
      turns: ['you', 'you'],
      intro: 'in check, with two moves. take the knight first.',
      hint: (s, first) => (s.ply === first.ply ? ['a1', 'a5'] : ['e1']),
      check(first, s) {
        if (s.ply === first.ply + 1) {
          if (!isInCheck(s.board, 'w')) return { fail: 'no rush: take the knight first.' };
          return { say: 'still in check. now get out.' };
        }
        return { done: 'out of check by your turn’s end. that’s the rule.' };
      },
    },
  },
  {
    puzzle: {
      start: { e1: 'wk', d2: 'wp', e2: 'wp', f2: 'wp', c3: 'wn', h8: 'bk', a8: 'br', g7: 'bp', h7: 'bp' },
      ply: 0,
      you: 'w',
      turns: ['you', 'black', 'black'],
      intro: 'black moves twice next. keep your king safe.',
      hint: (s, first) => (s.ply === first.ply ? ['a8'] : []),
      check(first, s) {
        const line = kingTakenIn2(s, 'w');
        if (line) return { fail: 'check, then take. block the rook.', reply: line };
        return { done: 'safe. always look two moves ahead.' };
      },
    },
  },
  {
    puzzle: {
      start: { d4: 'wk', a2: 'wp', g7: 'bk', a7: 'bp' },
      ply: 5,
      you: 'w',
      turns: ['you', 'you'],
      zone: 'g7',
      intro: 'step your king onto e5, in the red zone.',
      hint: (s, first) => s.ply === first.ply ? ['d4', 'e5'] : ['a2'],
      check(first, s) {
        if (s.ply === first.ply + 1) {
          if (s.last.piece === 'wk' && s.last.to === square('e5')) {
            return { say: 'allowed mid-turn. now move the pawn.' };
          }
          return { fail: 'king to e5 first.' };
        }
        return { done: 'out in time. kings end turns apart.' };
      },
      refused: (reason) => reason === 'kings' && { say: 'too close to end your turn. step back out.' },
    },
  },
  {
    puzzle: {
      start: { g1: 'wk', a1: 'wr', f2: 'wp', g2: 'wp', h2: 'wp', h8: 'bk', g7: 'bp', h7: 'bp' },
      ply: 3,
      you: 'w',
      turns: ['you', 'black'],
      intro: 'checkmate wins too. leave black no move.',
      hint: () => ['a1'],
      check(first, s) {
        if (s.winner === 'w') return { done: 'checkmate. the rest is normal chess.' };
        return { fail: 'black can escape. look at its back rank.' };
      },
    },
  },
];

// Why a move you tried isn't allowed, when the step has nothing better to say.
const REFUSED = {
  check: 'your king would end the turn in check.',
  kings: 'the kings would end the turn too close.',
  'gives-check': 'no giving check in racing kings.',
  dropped: 'a dropped piece waits a turn to move.',
};

// Two moves by the side to move that take `side`'s king, or null.
function kingTakenIn2(s, side) {
  for (const m1 of legalMoves(s)) {
    const s1 = makeMove(s, m1);
    if (s1.winner) continue;
    const m2 = legalMoves(s1).find((m) => m.captured === side + 'k');
    if (m2) return [m1, m2];
  }
  return null;
}

export default function learn() {
  setPrefs({ learnSeen: true });
  return lessonScreen({ lessons: LESSONS, onBack: () => back(''), finish: 'start playing', onFinish: () => go('new') });
}

export function lessonScreen({ lessons, subtitle, onBack, finish, onFinish = onBack }) {
  let page = 0;
  let stopScene = () => {};
  const lastPage = lessons.length - 1;

  const stage = h('div.lesson-stage');
  // One line of text per step, the instruction: it changes as you play, and
  // the step's result and "start again" stay beside it.
  const say = h('p.lesson-say', { 'aria-live': 'polite' });
  const caption = h('div.lesson-caption', {}, say);
  const dots = h('div.dots', { hidden: !lastPage }, lessons.map((l, i) =>
    h('button.dot', { type: 'button', 'aria-label': 'step ' + (i + 1), onclick: () => open(i) })));
  const prevBtn = h('button.btn', { type: 'button', hidden: !lastPage, onclick: () => open(page - 1) }, 'back');
  const nextBtn = h('button.btn', { type: 'button', onclick: () => (page === lastPage ? onFinish() : open(page + 1)) });

  const lessonEl = scrollFades(h('div.lesson.scroll', {}, caption, stage));
  const el = h('section.screen.learn', { class: subtitle ? 'variant-lesson' : '' },
    topBar({ title: 'how to play', subtitle, onBack }),
    lessonEl,
    h('footer.screen-foot', {}, dots, h('div.foot-actions', {}, prevBtn, nextBtn)));

  swipe(lessonEl, (dir) => open(page + dir));

  // Fit the board to the available height while leaving the squares readable.
  // If the lesson is still too tall, its content scrolls.
  function fitBoard() {
    const board = stage.querySelector('.lesson-board');
    if (!board || !lessonEl.isConnected) return;
    board.style.width = '';
    const box = getComputedStyle(lessonEl).display === 'contents' ? el : lessonEl;
    // (scrollHeight counts whole pixels; the stage's edge catches a fraction.)
    const overflow = Math.max(box.scrollHeight - box.clientHeight, stage.scrollHeight - stage.clientHeight,
      Math.ceil(stage.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom));
    const width = board.offsetWidth;
    if (overflow > 0) board.style.width = Math.max(Math.min(MIN_BOARD_WIDTH, width), width - overflow) + 'px';
  }
  let fitFrame = 0;
  const fitter = new ResizeObserver(() => {
    cancelAnimationFrame(fitFrame);
    fitFrame = requestAnimationFrame(fitBoard);
  });

  // "next" is a plain "skip" until a step's task is done.
  function setDone(done) {
    const last = page === lastPage;
    nextBtn.textContent = last ? finish : done ? 'next' : 'skip';
    nextBtn.classList.toggle('primary', done || last);
  }

  function open(i) {
    if (i < 0 || i > lastPage) return;
    page = i;
    stopScene();
    const lesson = lessons[i];
    caption.replaceChildren(say);
    say.textContent = '';
    setDone(!lesson.puzzle && !lesson.shuffle);
    const complete = () => setDone(true);
    stopScene = lesson.puzzle ? puzzleScene(stage, caption, say, lesson, complete)
      : lesson.shuffle ? shuffleScene(stage, say, lesson, complete) : turnsScene(stage, say, lesson);
    lessonEl.scrollTop = 0;
    stage.scrollTop = 0;
    fitter.disconnect();
    fitter.observe(lessonEl);
    fitter.observe(el);
    fitter.observe(stage);
    [...dots.children].forEach((d, j) => d.setAttribute('aria-current', String(j === i)));
    prevBtn.disabled = i === 0;
  }

  open(0);
  return { el, enter: fitBoard, leave() {
    stopScene();
    fitter.disconnect();
    cancelAnimationFrame(fitFrame);
  } };
}

// Sixteen turns appear one by one, grouped by who moves: a gap wherever the
// turn passes to the other side, so a side's two moves in a row sit together.
// Then what they mean.
const TURNS_SHOWN = 16;
function turnsScene(stage, say, lesson) {
  const runs = [];
  for (let n = 0; n < TURNS_SHOWN; n++) {
    const turn = h('span.seq-turn', { class: lesson.turns(n), style: { animationDelay: n * 90 + 'ms' } });
    if (n > 0 && lesson.turns(n) === lesson.turns(n - 1)) runs[runs.length - 1].append(turn);
    else runs.push(h('span.seq-run', {}, turn));
  }
  const names = Array.from({ length: 8 }, (_, n) => (lesson.turns(n) === 'w' ? 'white' : 'black')).join(', ');
  const row = h('div.seq-runs', { role: 'img', 'aria-label': names + ', …' }, runs);
  say.textContent = lesson.intro;
  stage.replaceChildren(row);
  // Then what it means, in place of what it shows.
  const timer = setTimeout(() => say.replaceChildren(h('span.say-then', {}, lesson.then)), TURNS_SHOWN * 90 + 300);
  return () => clearTimeout(timer);
}

function shuffleScene(stage, say, lesson, onDone) {
  const board = new Board({ interactive: false, label: 'full Chess960 starting board' });
  const rank = h('span.visually-hidden', { role: 'status' });
  let position = 74;
  let showBishops = false;
  function render() {
    const { board: pieces } = initialState({ variant: lesson.shuffle, start: position });
    const goals = new Set();
    const kinds = showBishops ? 'b' : 'kr';
    for (let i = 0; i < 8; i++) {
      if (!kinds.includes(pieces[i][1])) continue;
      goals.add(i);
      goals.add(i + 56);
    }
    board.update({ pieces, goals, coords: true });
    say.textContent = showBishops ? 'the bishops are on opposite colours.'
      : 'each king starts between its rooks.';
    rank.textContent = 'both back ranks from a to h: ' + pieces.slice(56).map((piece) => PIECE_NAMES[piece[1]]).join(', ');
    inspect.textContent = showBishops ? 'show king and rooks' : 'show bishops';
  }
  const shuffle = h('button.btn', { type: 'button', onclick() {
    position = (position + 1 + Math.floor(Math.random() * 959)) % 960;
    render();
    onDone();
  } }, 'shuffle');
  const inspect = h('button.btn', { type: 'button', onclick() {
    showBishops = !showBishops;
    render();
  } });
  stage.replaceChildren(h('div.lesson-board', {}, board.el), h('div.foot-actions', {}, shuffle, inspect), rank);
  render();
  return () => {};
}

// A real position to play on (the rules engine judges every move). The piece
// to move is ringed until you start; a wrong try is explained (and, when the
// opponent would punish it, played out), then the position resets.
function puzzleScene(stage, caption, say, lesson, onDone) {
  const p = lesson.puzzle;
  const board = new Board({ onTap: tap, onDrop: drop, canDrag: (sq) => mine(sq) });
  const turns = h('ol.strip.mini', { 'aria-label': 'the next moves' });
  const again = h('button.link-btn', { type: 'button', onclick() {
    start();
    stage.scrollTop = 0;
    stage.parentElement.scrollTop = 0;
    board.grid.querySelector('[tabindex="0"]').focus({ preventScroll: true });
  } }, 'start again');
  const pocket = p.pocket && lessonPocket(p, board, tap);
  const position = h('div.lesson-board', {}, board.el);
  caption.append(again);
  // The result and its button, scrolled into sight: on a short screen the
  // lesson may be scrolled down to the board, which no longer takes taps.
  const reveal = () => caption.scrollIntoView({
    block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  });
  if (pocket) stage.replaceChildren(h('div.lesson-puzzle-top', {}, pocket.el, turns), position);
  else stage.replaceChildren(position, turns);

  let first, s, selected, refusedSquare, arrows, busy, solved, timer = 0;
  const mine = (sq) => {
    const side = sideAt(s.ply);
    if (busy || solved || (side !== p.you && !p.bothSides)) return false;
    return isDrop(sq) ? s.hands?.[side][HAND_TYPES[sq - DROP]] > 0 : s.board[sq]?.[0] === side;
  };
  const goals = p.goals && new Set(p.goals);
  // Squares too close to the other king to end a turn on (within two).
  const zone = new Map();
  if (p.zone) {
    const z = square(p.zone);
    for (let i = 0; i < 64; i++) {
      if (i !== z && Math.max(Math.abs((i >> 3) - (z >> 3)), Math.abs((i & 7) - (z & 7))) <= 2) zone.set(i, 'zone');
    }
  }

  function start() {
    clearTimeout(timer);
    if (p.start) {
      const b = new Array(64).fill(null);
      for (const [name, piece] of Object.entries(p.start)) b[square(name)] = piece;
      first = fromBoard(b, p.ply, p.castle, null, { variant: p.variant, c960: p.c960, hands: p.hands });
    } else first = initialState({ variant: p.variant });
    s = first;
    selected = null;
    refusedSquare = null;
    refusalPrompt = null;
    arrows = [];
    busy = false;
    solved = false;
    again.hidden = true;
    again.textContent = 'start again';
    say.textContent = p.intro;
    render();
  }

  function render() {
    const fog = rulesOf(s).fog;
    const seen = fog && !s.winner ? visibleSquares(s.board, p.you) : null;
    const hidden = seen ? new Set(s.board.map((_, i) => i).filter((i) => !seen[i])) : null;
    const targets = new Map();
    if (selected !== null) {
      for (const m of legalMoves(s)) {
        if (m.from !== selected) continue;
        const castle = s.c960 && m.castle;
        const to = castle && castle.kingTo !== m.from ? castle.kingTo : m.to;
        if (!hidden?.has(to)) targets.set(to, m.captured || (castle && s.board[to]) ? 'capture' : 'move');
      }
    }
    const marks = new Map(zone);
    const hints = new Set();
    if (!busy && !solved) {
      for (const name of p.hint(s, first)) if (!hidden?.has(square(name))) hints.add(square(name));
    }
    const checks = fog ? null : new Set(['w', 'b'].filter((side) => isInCheck(s.board, side)).map((side) => s.board.indexOf(side + 'k')));
    if (refusedSquare !== null && !hidden?.has(refusedSquare)) {
      marks.set(refusedSquare, 'refused');
      hints.delete(refusedSquare); // the ✕ shows there instead
    }
    const castle = s.last?.castle;
    if (castle) marks.set(castle.rookTo, 'landed');
    const last = s.last && { from: s.last.from, to: castle?.kingTo ?? s.last.to };
    const secondSlide = castle && { from: castle.rookFrom, to: castle.rookTo };
    board.update({ pieces: s.board, selected, targets, marks, hints, checks, hidden, goals, last, secondSlide,
      arrows: [...(p.arrows?.(s) || []), ...arrows], coords: true, animate: true });
    pocket?.update(s, selected, mine);
    const now = s.ply - first.ply + (p.turnOffset || 0);
    turns.replaceChildren(...p.turns.map((who, i) => {
      const side = who === 'you' ? p.you : who === 'black' ? 'b' : 'w';
      return h('li.turn', { class: side + (i === now && !s.winner ? ' now' : i < now ? ' past' : ''),
        'aria-label': i < now ? who + ' played' : null }, sideMark(side, 'turn-chip'), h('span.turn-label', {}, who));
    }));
  }

  function tap(sq, { dragStart } = {}) {
    if (busy || solved) return;
    clearRefusal();
    if (selected !== null && selected !== sq && !dragStart && !isDrop(sq)) {
      const m = findInputMove(s, selected, sq);
      if (m) return play(m);
      if ((!mine(sq) || p.refused) && tryRefused(selected, sq)) return;
    }
    selected = mine(sq) && (dragStart || selected !== sq) ? sq : null;
    render();
  }

  function drop(from, to) {
    clearRefusal();
    const m = from !== to && findInputMove(s, from, to);
    if (m && mine(from)) return play(m);
    if (mine(from) && tryRefused(from, to)) return;
    selected = null;
    render();
  }

  // A move the piece could make but the rules don't allow: say why.
  function tryRefused(from, to) {
    const reason = illegalReason(s, from, to);
    const verdict = p.refused?.(reason, to, from, s);
    if (!verdict && !reason) return false;
    selected = verdict?.say ? from : null;
    refusedSquare = to;
    const v = verdict || { say: REFUSED[reason] || 'not allowed.' };
    if (v.say && refusalPrompt === null) refusalPrompt = say.textContent;
    judge(v);
    return true;
  }

  // A refusal's message lasts until the next tap or drag, which brings back
  // the step's own prompt (as the marks and arrows go too).
  let refusalPrompt = null;
  function clearRefusal() {
    refusedSquare = null;
    arrows = [];
    if (refusalPrompt !== null) say.textContent = refusalPrompt;
    refusalPrompt = null;
  }

  function play(m) {
    selected = null;
    refusedSquare = null;
    refusalPrompt = null;
    s = makeMove(s, m);
    judge(p.check(first, s));
  }

  function judge(verdict) {
    arrows = verdict.arrows || [];
    if (verdict.say) {
      say.textContent = verdict.say;
      render();
      return;
    }
    const reply = verdict.reply || [];
    if (verdict.done && !reply.length) return finish();
    // Play out the reply before showing the lesson result or allowing a retry.
    busy = true;
    say.textContent = verdict.before || verdict.fail;
    render();
    function finish() {
      if (verdict.done) {
        solved = true;
        say.textContent = verdict.done === true ? '' : verdict.done; // true: solved, nothing to add
        again.hidden = false;
        render();
        reveal();
        onDone();
        return;
      }
      if (verdict.after) say.textContent = verdict.after;
      if (lesson.retry) {
        again.textContent = 'try again';
        again.hidden = false;
        reveal();
      } else timer = setTimeout(start, RESET_MS);
    }
    function step(k) {
      if (k === reply.length) return finish();
      s = makeMove(s, reply[k]);
      render();
      timer = setTimeout(() => step(k + 1), STEP_MS);
    }
    if (reply.length || !lesson.retry) timer = setTimeout(() => step(0), STEP_MS);
    else step(0);
  }

  start();
  return () => {
    clearTimeout(timer);
    board.cancelDrag();
  };
}

// The capture-and-drop exercise uses one pocket piece. Keep its button in
// place so keyboard focus can move from the pocket straight onto the board.
function lessonPocket(p, board, tap) {
  const code = dropFrom(p.pocket);
  const src = PIECE_SRC[p.you + p.pocket];
  const empty = h('span', {}, 'empty');
  const button = h('button.pocket-piece', {
    type: 'button', 'aria-label': PIECE_NAMES[p.pocket] + ', to drop',
    onpointerdown: (e) => board.dragIn(e, code, src),
    onclick: (e) => { if (e.detail === 0) tap(code); },
  }, h('img', { src, alt: '' }));
  const el = h('div.lesson-hand', { role: 'group', 'aria-label': 'your pocket' }, 'in hand', empty, button);
  return {
    el,
    update(s, selected, mine) {
      const hasPiece = s.hands[p.you][p.pocket] > 0;
      button.hidden = !hasPiece;
      empty.hidden = hasPiece;
      button.disabled = !mine(code);
      button.setAttribute('aria-pressed', String(selected === code));
    },
  };
}

// Horizontal swipes outside the board and its controls change steps.
function swipe(el, onSwipe) {
  let start = null;
  el.addEventListener('pointerdown', (e) => { start = e.target.closest('.board, button') ? null : { x: e.clientX, y: e.clientY }; });
  el.addEventListener('pointercancel', () => { start = null; });
  el.addEventListener('pointerup', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    start = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) onSwipe(dx < 0 ? 1 : -1);
  });
}
