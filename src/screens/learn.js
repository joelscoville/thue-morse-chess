// How to play: a short guided intro, shown rather than told. It starts from
// what everyone knows (chess turns alternate, so white always goes first),
// shows the Thue–Morse order, then has you play a double move and defend
// against one on a real board, and ends with the few remaining rules.
// Opened from the home menu.

import { h } from '../ui/dom.js';
import { topBar } from '../ui/layout.js';
import { Board, sideMark } from '../ui/board.js';
import { go, back } from '../router.js';
import { setPrefs } from '../store.js';
import { fromBoard, legalMoves, makeMove, isInCheck, sideAt, square } from '../engine.js';

const STEP_MS = 900;
const RESET_MS = 1800;

const alternate = (n) => (n % 2 === 0 ? 'w' : 'b');

// The steps. `turns`: a row of turns in pairs, in the order `order(n)`.
// `puzzle`: a position to play on, `start` with side `you` to move at `ply`;
// `check(first, now)` judges each of your moves. `rules`: the rest, a line each.
export const LESSONS = [
  {
    title: 'in chess, turns go white, black, white, black.',
    turns: alternate,
    then: 'so white always goes first. that’s an edge.',
  },
  {
    title: 'here, they go white, black, black, white…',
    turns: sideAt,
    then: 'each pair has one move each, and who goes first switches. so sometimes you get two moves in a row.',
  },
  {
    title: 'you have two moves. take the king.',
    puzzle: {
      start: { g1: 'wk', a1: 'wr', f2: 'wp', g2: 'wp', h2: 'wp', e8: 'bk', d7: 'bp', f7: 'bp', g7: 'bp', h7: 'bp' },
      ply: 5,
      you: 'w',
      turns: ['you', 'you'],
      intro: 'move the rook.',
      hint: (s, first) => (s.ply === first.ply ? ['a1'] : ['e8']),
      check(first, s) {
        if (s.winner === 'w') return { done: 'you took the king. that’s how you win: check, then take.' };
        if (s.ply > first.ply + 1) return { fail: 'so close: your second move has to take the king.' };
        if (isInCheck(s.board, 'b')) return { say: 'check! now take the king.' };
        return { fail: 'that doesn’t attack the king, so your second move can’t take it. check first.' };
      },
    },
  },
  {
    title: 'black moves twice next. keep your king safe.',
    puzzle: {
      start: { e1: 'wk', d2: 'wp', e2: 'wp', f2: 'wp', c3: 'wn', h8: 'bk', a8: 'br', g7: 'bp', h7: 'bp' },
      ply: 0,
      you: 'w',
      turns: ['you', 'black', 'black'],
      intro: 'the rook could check, then take. stop it.',
      hint: (s, first) => (s.ply === first.ply ? ['a8'] : []),
      check(first, s) {
        const line = kingTakenIn2(s, 'w');
        if (line) return { fail: 'black checks, then takes your king. block its way.', reply: line };
        return { done: 'safe: black can’t reach your king in two moves. always look two moves ahead.' };
      },
    },
  },
  {
    title: 'the rest is chess.',
    rules: [
      'between your two moves you may be in check. the second must get you out.',
      'kings end a turn at least two squares apart.',
      'checkmate wins too. stalemate draws. pawns become queens.',
    ],
  },
];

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
  let page = 0;
  let stopScene = () => {};

  const stage = h('div.lesson-stage');
  const title = h('h2.lesson-title');
  const dots = h('div.dots', {}, LESSONS.map((l, i) =>
    h('button.dot', { type: 'button', 'aria-label': 'step ' + (i + 1), onclick: () => open(i) })));
  const prevBtn = h('button.btn', { type: 'button', onclick: () => open(page - 1) }, 'back');
  const nextBtn = h('button.btn', { type: 'button', onclick: () => (page === LESSONS.length - 1 ? go('new') : open(page + 1)) });

  const el = h('section.screen.learn', {},
    topBar({ title: 'how to play', onBack: () => back('') }),
    h('div.lesson', {}, title, stage),
    h('footer.screen-foot', {}, dots, h('div.foot-actions', {}, prevBtn, nextBtn)));

  const lessonEl = el.querySelector('.lesson');
  swipe(lessonEl, (dir) => open(page + dir));

  // The board takes whatever height is left: on a short screen it shrinks by
  // exactly the overflow, so the words never run under the buttons.
  function fitBoard() {
    const board = stage.querySelector('.lesson-board');
    if (!board || !lessonEl.isConnected) return;
    board.style.width = '';
    const box = getComputedStyle(lessonEl).display === 'contents' ? el : lessonEl;
    const overflow = box.scrollHeight - box.clientHeight;
    if (overflow > 0) board.style.width = Math.max(160, board.offsetWidth - overflow) + 'px';
  }
  const fitter = new ResizeObserver(() => fitBoard());

  // "next" is a plain "skip" until a step's task is done.
  function setDone(done) {
    const last = page === LESSONS.length - 1;
    nextBtn.textContent = last ? 'start playing' : done ? 'next' : 'skip';
    nextBtn.classList.toggle('primary', done || last);
  }

  function open(i) {
    if (i < 0 || i >= LESSONS.length) return;
    page = i;
    stopScene();
    const lesson = LESSONS[i];
    title.textContent = lesson.title;
    setDone(!lesson.puzzle);
    stopScene = lesson.turns ? turnsScene(stage, lesson)
      : lesson.puzzle ? puzzleScene(stage, lesson, () => setDone(true))
      : rulesScene(stage, lesson);
    fitter.disconnect();
    fitter.observe(lessonEl);
    fitter.observe(el);
    [...dots.children].forEach((d, j) => d.setAttribute('aria-current', String(j === i)));
    prevBtn.disabled = i === 0;
  }

  open(0);
  return { el, enter: fitBoard, leave: () => { stopScene(); fitter.disconnect(); } };
}

// Sixteen turns appear one by one, in pairs; then what they mean. In the
// Thue–Morse order the double moves (a side's two in a row) are marked.
function turnsScene(stage, lesson) {
  const doubled = (n) => lesson.turns(n) === lesson.turns(n + 1) || (n > 0 && lesson.turns(n) === lesson.turns(n - 1));
  const turn = (n) => h('span.seq-turn', { class: lesson.turns(n) + (doubled(n) ? ' doubled' : ''), style: { animationDelay: n * 90 + 'ms' } });
  const pairs = Array.from({ length: 8 }, (_, k) => h('span.seq-pair', {}, turn(2 * k), turn(2 * k + 1)));
  const names = Array.from({ length: 8 }, (_, n) => (lesson.turns(n) === 'w' ? 'white' : 'black')).join(', ');
  const grid = h('div.seq-grid', { role: 'img', 'aria-label': names + ', …' }, pairs);
  const say = h('p.lesson-say', { 'aria-live': 'polite' });
  stage.replaceChildren(grid, say);
  const timer = setTimeout(() => {
    grid.classList.add('shown');
    say.textContent = lesson.then;
  }, 16 * 90 + 300);
  return () => clearTimeout(timer);
}

function rulesScene(stage, lesson) {
  stage.replaceChildren(h('ul.lesson-rules', {}, lesson.rules.map((r) => h('li', {}, r))));
  return () => {};
}

// A real position to play on (the rules engine judges every move). The piece
// to move is ringed until you start; a wrong try is explained (and, when the
// opponent would punish it, played out), then the position resets.
function puzzleScene(stage, lesson, onDone) {
  const p = lesson.puzzle;
  const board = new Board({ onTap: tap, onDrop: drop, canDrag: (sq) => mine(sq) });
  const say = h('p.lesson-say', { 'aria-live': 'polite' });
  const turns = h('ol.strip.mini', { 'aria-label': 'the next moves' });
  const again = h('button.link-btn', { type: 'button', onclick: () => start() }, 'start again');
  stage.replaceChildren(h('div.lesson-board', {}, board.el), turns, h('div.lesson-caption', {}, say, again));

  let first, s, selected, busy, solved, timer = 0;
  const mine = (sq) => !busy && !solved && s.board[sq]?.[0] === p.you && sideAt(s.ply) === p.you;

  function start() {
    clearTimeout(timer);
    const b = new Array(64).fill(null);
    for (const [name, piece] of Object.entries(p.start)) b[square(name)] = piece;
    first = s = fromBoard(b, p.ply);
    selected = null;
    busy = false;
    solved = false;
    again.hidden = true;
    say.textContent = p.intro;
    render();
  }

  function render() {
    const targets = new Map();
    if (selected !== null) for (const m of legalMoves(s)) if (m.from === selected) targets.set(m.to, m.captured ? 'capture' : 'move');
    const marks = new Map(busy || solved ? [] : p.hint(s, first).map((name) => [square(name), 'hint']));
    const checks = new Set(['w', 'b'].filter((side) => isInCheck(s.board, side)).map((side) => s.board.indexOf(side + 'k')));
    board.update({ pieces: s.board, selected, targets, marks, checks, last: s.last && { from: s.last.from, to: s.last.to }, coords: true, animate: true });
    const now = s.ply - first.ply;
    turns.replaceChildren(...p.turns.map((who, i) =>
      h('li.turn', { class: (who === 'you' ? p.you : who === 'black' ? 'b' : 'w') + (i === now ? ' now' : '') },
        sideMark(who === 'you' ? p.you : who === 'black' ? 'b' : 'w', 'turn-chip'),
        h('span.turn-label', {}, who))));
  }

  function tap(sq, { dragStart } = {}) {
    if (busy || solved) return;
    if (selected !== null && !dragStart) {
      const m = legalMoves(s).find((x) => x.from === selected && x.to === sq);
      if (m) return play(m);
    }
    selected = mine(sq) && selected !== sq ? sq : dragStart && mine(sq) ? sq : null;
    render();
  }

  function drop(from, to) {
    const m = legalMoves(s).find((x) => x.from === from && x.to === to);
    if (m && mine(from)) play(m);
    else { selected = null; render(); }
  }

  function play(m) {
    selected = null;
    s = makeMove(s, m);
    const verdict = p.check(first, s);
    if (verdict.done) {
      solved = true;
      say.textContent = verdict.done;
      again.hidden = false;
      render();
      onDone();
      return;
    }
    if (verdict.say) {
      say.textContent = verdict.say;
      render();
      return;
    }
    // A wrong try: show what the opponent would do, then start over.
    busy = true;
    say.textContent = verdict.fail;
    render();
    const reply = verdict.reply || [];
    const step = (k) => {
      if (k < reply.length) {
        s = makeMove(s, reply[k]);
        render();
        timer = setTimeout(() => step(k + 1), STEP_MS);
      } else {
        timer = setTimeout(start, RESET_MS);
      }
    };
    timer = setTimeout(() => step(0), STEP_MS);
  }

  start();
  return () => clearTimeout(timer);
}

// Horizontal swipe to change step (not over a board you play on).
function swipe(el, onSwipe) {
  let start = null;
  el.addEventListener('pointerdown', (e) => { start = e.target.closest('.board') ? null : { x: e.clientX, y: e.clientY }; });
  el.addEventListener('pointerup', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    start = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) onSwipe(dx < 0 ? 1 : -1);
  });
}
