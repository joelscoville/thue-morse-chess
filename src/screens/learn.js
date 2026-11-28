// How to play: each rule acted out on a small board. Each scene plays once,
// holds on its result, and can be replayed.
// Shown on the first visit; afterwards from the home menu.

import { h } from '../ui/dom.js';
import { topBar } from '../ui/layout.js';
import { Board, piecesFrom, squareIndex, sideMark } from '../ui/board.js';
import { go, back } from '../router.js';
import { getPrefs, setPrefs } from '../store.js';
import { sideAt } from '../engine.js';

const FIRST_STEP_MS = 1200;
const STEP_MS = 1600;

// Board lessons: a start position, then steps, one per move in `turns`.
// A step moves a piece ({ move: 'c1c4' }) or shows a move that is not allowed
// ({ refuse: 'b2c3' }). `intro` is the line under the board before the first
// step; `say` is the line after each step.
const LESSONS = [
  {
    title: 'take the king',
    text: 'You win by taking the enemy king. Sometimes a side moves twice in a row, and then a check can’t be answered: check first, take the king second.',
    size: 4,
    start: { a1: 'wk', c1: 'wr', d4: 'bk' },
    turns: ['w', 'w'],
    intro: 'white is about to move twice',
    steps: [
      { move: 'c1c4', check: 'd4', say: '1st move: check' },
      { move: 'c4d4', say: '2nd move: the king is taken. white wins.' },
    ],
  },
  {
    title: 'the turn order',
    sequence: true,
    text: 'Who moves follows the Thue–Morse sequence, so double moves come up again and again. Watch for the turns where your opponent moves twice.',
    then: 'In pairs, every pair has one white and one black move: neither side ever gets ahead.',
  },
  {
    title: 'check in between',
    text: 'Between your two moves your king may stand in check, as long as your second move gets it out.',
    size: 4,
    start: { a1: 'wk', d2: 'br', d4: 'bk' },
    turns: ['w', 'w'],
    intro: 'white is about to move twice',
    steps: [
      { move: 'a1a2', check: 'a2', say: '1st move: in check, allowed for now' },
      { move: 'a2a3', say: '2nd move: safe again as the turn ends' },
    ],
  },
  {
    title: 'kings keep apart',
    text: 'When your turn ends, there must be at least two squares between the kings, so a double move can never walk up and take one.',
    size: 5,
    start: { b2: 'wk', e5: 'bk' },
    zone: 'e5',
    turns: ['w', 'w'],
    intro: 'red: too close to end a turn there',
    steps: [
      { move: 'b2c3', say: '1st move: into the red, allowed for now' },
      { move: 'c3b3', say: '2nd move: two squares between again. turn over.' },
    ],
  },
  {
    title: 'no ending close',
    text: 'With a single move there is no second move to step back out, so the king can’t go into the red at all.',
    size: 5,
    start: { b2: 'wk', e5: 'bk' },
    zone: 'e5',
    turns: ['w'],
    intro: 'white has a single move',
    steps: [{ refuse: 'b2c3', say: 'not allowed: the turn would end too close' }],
  },
  {
    title: 'everything else',
    text: 'The rest is normal chess. Checkmate also wins, stalemate is a draw, and pawns always become queens.',
    size: 4,
    start: { a1: 'wk', a2: 'wp', b2: 'wp', d3: 'br', d4: 'bk' },
    turns: ['b'],
    intro: 'black to move',
    steps: [{ move: 'd3d1', check: 'a1', say: 'checkmate. black wins.' }],
  },
];

export default function learn() {
  const firstVisit = !getPrefs().introSeen;
  let page = 0;
  let stopScene = () => {};

  const stage = h('div.lesson-stage');
  const title = h('h2.lesson-title');
  const text = h('p.lesson-text');
  const dots = h('div.dots', {}, LESSONS.map((l, i) =>
    h('button.dot', { type: 'button', 'aria-label': l.title, onclick: () => open(i) })));
  const prevBtn = h('button.btn', { type: 'button', onclick: () => open(page - 1) }, 'back');
  const nextBtn = h('button.btn.primary', { type: 'button', onclick: () => (page === LESSONS.length - 1 ? startPlaying() : open(page + 1)) });

  function leaveTo(path) {
    setPrefs({ introSeen: true });
    if (firstVisit) go(path, { replace: true });
    else if (path === '') back('');
    else go(path);
  }
  const startPlaying = () => leaveTo('new');

  const el = h('section.screen.learn', {},
    topBar({
      title: 'how to play',
      onBack: firstVisit ? null : () => back(''),
      actions: [h('button.link-btn', { type: 'button', onclick: () => leaveTo('') }, firstVisit ? 'skip' : 'done')],
    }),
    h('div.lesson', {}, stage, title, text),
    h('footer.screen-foot', {}, dots, h('div.foot-actions', {}, prevBtn, nextBtn)));

  const lessonEl = el.querySelector('.lesson');
  swipe(lessonEl, (dir) => open(page + dir));

  // The board takes whatever height is left: on a short screen (a phone with
  // the browser's toolbars showing) it shrinks by exactly the overflow, so the
  // text never runs under the buttons. Refitted when the screen or the
  // caption (which can wrap to two lines) changes size.
  function fitBoard() {
    const board = stage.querySelector('.lesson-board');
    if (!board || !lessonEl.isConnected) return;
    board.style.width = '';
    // In landscape the lesson's parts sit in the screen's grid (style.css), so
    // the screen is what must not overflow.
    const box = getComputedStyle(lessonEl).display === 'contents' ? el : lessonEl;
    const overflow = box.scrollHeight - box.clientHeight;
    if (overflow > 0) board.style.width = Math.max(120, board.offsetWidth - overflow) + 'px';
  }
  const fitter = new ResizeObserver(() => fitBoard());

  function open(i) {
    if (i < 0 || i >= LESSONS.length) return;
    page = i;
    stopScene();
    const lesson = LESSONS[i];
    title.textContent = lesson.title;
    text.textContent = lesson.text;
    stopScene = lesson.sequence ? sequenceScene(stage, lesson) : boardScene(stage, lesson);
    fitter.disconnect();
    fitter.observe(lessonEl);
    fitter.observe(el);
    const caption = stage.querySelector('.lesson-caption');
    if (caption) fitter.observe(caption);
    [...dots.children].forEach((d, j) => d.setAttribute('aria-current', String(j === i)));
    prevBtn.disabled = i === 0;
    nextBtn.textContent = i === LESSONS.length - 1 ? 'start playing' : 'next';
  }

  open(0);
  return { el, enter: fitBoard, leave: () => { stopScene(); fitter.disconnect(); } };
}

// Sixteen turns appear one by one, then the pairs are outlined.
function sequenceScene(stage, lesson) {
  const turn = (n) => h('span.seq-turn', { class: sideAt(n), style: { animationDelay: n * 110 + 'ms' } }, n + 1);
  const pairs = Array.from({ length: 8 }, (_, k) => h('span.seq-pair', {}, turn(2 * k), turn(2 * k + 1)));
  const grid = h('div.seq-grid', { 'aria-label': 'white, black, black, white, black, white, white, black, …' }, pairs);
  const say = h('p.lesson-say', { 'aria-live': 'polite' });
  const replay = h('button.link-btn', { type: 'button', hidden: true, onclick: () => run() }, 'replay');
  stage.replaceChildren(grid, h('div.lesson-caption', {}, say, replay));
  let timer = 0;
  function run() {
    clearTimeout(timer);
    replay.hidden = true;
    say.textContent = '';
    grid.classList.remove('paired');
    // Restart the turns' pop-in animation.
    grid.querySelectorAll('.seq-turn').forEach((t) => { t.style.animation = 'none'; t.offsetWidth; t.style.animation = ''; });
    timer = setTimeout(() => {
      grid.classList.add('paired');
      say.textContent = lesson.then;
      timer = setTimeout(() => { replay.hidden = false; }, 600);
    }, 16 * 110 + 700);
  }
  run();
  return () => clearTimeout(timer);
}

function boardScene(stage, lesson) {
  const n = lesson.size;
  const sq = (name) => squareIndex(name, n, n);
  const board = new Board({ files: n, ranks: n, label: lesson.title, interactive: false });
  const say = h('p.lesson-say', { 'aria-live': 'polite' });
  const turns = h('ol.strip.mini', { 'aria-label': 'moves in this turn' });
  const replay = h('button.link-btn', { type: 'button', onclick: () => run() }, 'replay');
  // The caption and, once the scene is over, "replay" share a line.
  stage.replaceChildren(h('div.lesson-board', {}, board.el), turns, h('div.lesson-caption', {}, say, replay));

  const zone = new Map();
  if (lesson.zone) {
    const z = sq(lesson.zone);
    for (let i = 0; i < n * n; i++) {
      const dr = Math.abs(Math.floor(i / n) - Math.floor(z / n)), dc = Math.abs((i % n) - (z % n));
      if (i !== z && Math.max(dr, dc) <= 2) zone.set(i, 'zone');
    }
  }

  // One chip per move of the turn; the one being shown is lit.
  const drawTurns = (active) => turns.replaceChildren(...lesson.turns.map((side, i) =>
    h('li.turn', { class: side + (i === active ? ' now' : '') },
      sideMark(side, 'turn-chip'),
      h('span.turn-label', {}, lesson.turns.length > 1 ? ['1st', '2nd'][i] : 'move'))));

  let timer = 0;
  function run() {
    clearTimeout(timer);
    replay.hidden = true;
    let pieces = piecesFrom(lesson.start, n, n);
    let last = null;
    board.update({ pieces, marks: zone, coords: true });
    drawTurns(-1);
    say.textContent = lesson.intro;
    let k = 0;
    const next = () => {
      const step = lesson.steps[k];
      const marks = new Map(zone);
      let arrows = [];
      if (step.move) {
        const from = sq(step.move.slice(0, 2)), to = sq(step.move.slice(2));
        pieces = pieces.slice();
        pieces[to] = pieces[from];
        pieces[from] = null;
        last = { from, to };
      } else {
        const from = sq(step.refuse.slice(0, 2)), to = sq(step.refuse.slice(2));
        marks.set(to, 'refused');
        arrows = [{ from, to, kind: 'bad' }];
      }
      const checks = new Set(step.check ? [sq(step.check)] : []);
      board.update({ pieces, marks, coords: true, last, checks, arrows, animate: true });
      drawTurns(k);
      say.textContent = step.say;
      k++;
      if (k < lesson.steps.length) timer = setTimeout(next, STEP_MS);
      else timer = setTimeout(() => { replay.hidden = false; }, 600);
    };
    timer = setTimeout(next, FIRST_STEP_MS);
  }
  run();
  return () => clearTimeout(timer);
}

// Horizontal swipe to change lesson.
function swipe(el, onSwipe) {
  let start = null;
  el.addEventListener('pointerdown', (e) => { start = { x: e.clientX, y: e.clientY }; });
  el.addEventListener('pointerup', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    start = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) onSwipe(dx < 0 ? 1 : -1);
  });
}
