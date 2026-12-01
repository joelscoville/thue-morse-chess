// Game review: step through a finished game with an evaluation bar and each
// move graded (best, inaccuracy, blunder, ...). The engine works through the
// positions in the background; results are saved with the game, so a second
// visit is instant.

import { h } from '../ui/dom.js';
import { topBar, toolButton, icon } from '../ui/layout.js';
import { Board, sideMark, pieceMark, PIECE_SRC } from '../ui/board.js';
import { back, go } from '../router.js';
import { getGame, saveGame, getPrefs, setPrefs } from '../store.js';
import { replay, makeMove, sideAt, runPosition, isInCheck, kingSquare, rulesOf, HILL, HAND_TYPES } from '../engine.js';
import { turnStrip } from '../ui/strip.js';
import { san, resultText, SIDE_NAMES, PIECE_NAMES, withoutPieceLetter, gameSetup } from '../notation.js';
import { gradeMoves, accuracy, winChance, formatScore, KINDS } from '../classify.js';
import { start as startJob } from '../jobs.js';
import { describeGame } from './home.js';

const AUTOPLAY_MS = 1000;
// Bump when saved evaluations change shape or meaning; older ones are re-analysed.
// Saves from before versioning have none, so the first version is 1.
// 2: deeper searches with reductions (better grades than version 1).
// 3: reviewed in passes, each evaluation saying which pass it came from.
export const REVIEW_VERSION = 3;
// Saved evaluations are also redone whenever the engine changes (a fingerprint
// of its files, put in by the build), so nobody has to remember to bump the version.
/* global __BUILD__ */
const ENGINE = (typeof __BUILD__ === 'object' && __BUILD__.engineHash) || 'unbuilt';
const REVIEWED_WITH = REVIEW_VERSION + ':' + ENGINE;

export default function review(id) {
  const game = getGame(id);
  if (!game) {
    back('games');
    return null;
  }
  // Only finished games: an unfinished one opens to play on (reviewing it
  // would show what fog of war hides, and analyse a game still going).
  if (!game.result) {
    go('play/' + game.id, { replace: true });
    return null;
  }

  const setup = gameSetup(game);
  const states = replay(game.moves, setup);
  const rules = rulesOf(states[0]);
  // Squares to reach: the hill, or the 8th rank in racing kings.
  const goals = rules.hill ? new Set(HILL) : rules.race ? new Set([0, 1, 2, 3, 4, 5, 6, 7]) : null;
  const sans = states.slice(1).map((s, i) => san(states[i], s.last, s));
  const evals = game.reviewedWith === REVIEWED_WITH ? (game.evals || []).slice() : [];
  let grades = gradeMoves(states, evals);
  let index = 0; // position shown: 0 = start, i = after move i
  let flipped = game.opponent === 'bot' && game.botSide === 'w';
  let coords = getPrefs().coords;
  let autoplay = 0;
  let job = null;

  // ---------- Elements ----------

  const board = new Board({ onTap: () => {} });
  const evalFill = h('div.eval-fill');
  const evalText = h('span.eval-text');
  const evalBar = h('div.eval-bar', { role: 'img' }, evalFill, evalText);
  const summary = h('div.review-summary');
  const info = h('div.move-info');
  const list = h('ol.move-list');
  const nextTurns = h('div.next-turns');
  const hands = h('div.hands', { hidden: !rules.drops });
  // Stepping by hand stops autoplay, so the position you pick stays put.
  const step = (to) => () => { stopAutoplay(); show(to()); };
  const firstButton = toolButton('first', 'start', step(() => 0));
  const backButton = toolButton('prev', 'back', step(() => index - 1));
  const playButton = toolButton('play', 'play', toggleAutoplay);
  const forwardButton = toolButton('next', 'forward', step(() => index + 1));
  const endButton = toolButton('last', 'end', step(() => states.length - 1));
  const controls = h('div.toolbar.review-controls', {}, firstButton, backButton, playButton, forwardButton, endButton);
  // Board options live in the top bar, so the playback controls always fit.
  // "draw": arrows and circles by tapping, for touch and keyboard (a mouse can
  // also right-click and drag at any time).
  const drawButton = h('button.icon-btn', {
    type: 'button',
    'aria-label': 'Draw arrows and circles',
    'aria-pressed': 'false',
    title: 'draw: tap two squares for an arrow, one square twice for a circle',
    onclick: () => {
      const on = drawButton.getAttribute('aria-pressed') !== 'true';
      drawButton.setAttribute('aria-pressed', String(on));
      board.setDrawing(on);
    },
  }, icon('pen'));
  const coordsButton = h('button.icon-btn.text-icon', {
    type: 'button',
    'aria-label': 'Coordinates',
    title: 'coordinates',
    onclick: () => { coords = !coords; setPrefs({ coords }); draw(); },
  }, 'a1');
  const viewTools = [
    drawButton,
    h('button.icon-btn', { type: 'button', 'aria-label': 'Flip board', title: 'flip board', onclick: () => { flipped = !flipped; draw(); } }, icon('flip')),
    coordsButton,
  ];

  // On phones the side panel's parts stack around the board; on wide screens
  // it sits beside it (style.css).
  const el = h('section.screen.review', { class: rules.drops ? 'drops' : '' },
    topBar({ title: 'review', onBack: () => back(''), actions: viewTools }),
    h('div.table.review-table', {}, h('div.board-row', {}, evalBar, board.el)),
    h('div.side', {},
      summary,
      h('div.position-info', {}, info, nextTurns, hands),
      h('div.move-scroll', {}, list),
      h('footer.screen-foot', {}, controls)));

  // ---------- Analysis ----------

  function analyse() {
    // The job carries on from what's saved: it finishes the first pass, then
    // refines the moves that aren't settled (or ends at once if none are left).
    job = startJob({ type: 'review', moves: game.moves, setup, evals }, (msg) => {
      if (msg.done) {
        job = null;
      } else {
        const { index: position, ...evaluation } = msg;
        evals[position] = evaluation;
        game.evals = evals;
        game.reviewedWith = REVIEWED_WITH;
        delete game.reviewVersion;
        saveGame(game);
        grades = gradeMoves(states, evals);
      }
      draw();
    });
  }

  // ---------- Navigation ----------

  function show(i) {
    index = Math.max(0, Math.min(states.length - 1, i));
    if (index === states.length - 1) stopAutoplay();
    draw();
  }

  function toggleAutoplay() {
    if (autoplay) {
      stopAutoplay();
      return draw(); // the button turns back into "play"
    }
    if (index === states.length - 1) index = 0;
    autoplay = setInterval(() => show(index + 1), AUTOPLAY_MS);
    draw();
  }

  function stopAutoplay() {
    clearInterval(autoplay);
    autoplay = 0;
  }

  // ---------- Drawing ----------

  function draw() {
    const s = states[index];
    const grade = index > 0 ? grades[index - 1] : null;
    const prevEval = index > 0 ? evals[index - 1] : null;
    const showBest = grade && prevEval?.best && !['best', 'brilliant', 'forced'].includes(grade.kind);
    const checks = new Set();
    if (!s.winner) for (const side of ['w', 'b']) if (isInCheck(s.board, side)) checks.add(kingSquare(s.board, side));

    board.update({
      pieces: s.board,
      flipped,
      coords,
      last: s.last,
      checks,
      badge: grade ? { sq: s.last.to, kind: grade.kind, symbol: KINDS[grade.kind].symbol } : null,
      // A best move that is a drop has no square to start an arrow from.
      arrows: showBest && prevEval.best[0] < 64 ? [{ from: prevEval.best[0], to: prevEval.best[1], kind: 'best' }] : [],
      animate: true,
      goals,
    });

    drawEval(s);
    drawSummary();
    drawInfo(s, grade, showBest ? prevEval.best : null);
    drawList();
    drawNext(s);
    drawHands(s);

    const atStart = index === 0, atEnd = index === states.length - 1;
    firstButton.disabled = backButton.disabled = atStart;
    forwardButton.disabled = endButton.disabled = atEnd;

    coordsButton.setAttribute('aria-pressed', String(coords));
    playButton.replaceChildren(icon(autoplay ? 'pause' : 'play'), h('span', {}, autoplay ? 'pause' : 'play'));
  }

  function drawEval(s) {
    const e = evals[index];
    const known = !!e || !!s.winner;
    const score = e ? e.score : 0;
    const white = s.winner ? (s.winner === 'w' ? 1 : s.winner === 'b' ? 0 : 0.5) : winChance(score);
    evalBar.classList.toggle('pending', !known);
    evalBar.classList.toggle('flipped', flipped);
    evalFill.style.setProperty('--white', (known ? white : 0.5) * 100 + '%');
    evalText.textContent = known ? formatScore(score, s) : '';
    evalText.classList.toggle('on-white', white >= 0.5);
    evalBar.setAttribute('aria-label', known ? 'evaluation ' + formatScore(score, s) : 'evaluation pending');
  }

  function drawSummary() {
    const done = evals.length >= states.length;
    const head = h('p.summary-line', {}, describeGame(game, { number: true }) + ' · ' + resultText(game.result));
    if (!done) {
      const pct = Math.round((evals.length / states.length) * 100);
      summary.replaceChildren(head,
        h('div.progress', { role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 },
          h('span', { style: { width: pct + '%' } })),
        h('p.summary-sub', {}, `analysing… ${evals.length} of ${states.length} positions`));
      return;
    }
    const side = (c) => {
      const acc = accuracy(states, grades, c);
      const count = (k) => grades.filter((g, i) => g?.kind === k && sideAt(states[i].ply) === c).length;
      const marks = ['brilliant', 'blunder', 'mistake']
        .map((k) => [k, count(k)]).filter(([, n]) => n)
        .map(([k, n]) => h('span.tag', { dataset: { kind: k } }, n + ' ' + KINDS[k].label + (n > 1 && k !== 'brilliant' ? 's' : '')));
      return h('div.acc', {}, sideMark(c),
        h('span.acc-name', {}, playerName(c)),
        h('span.acc-value', {}, acc == null ? '–' : acc + '%', h('small', { 'aria-label': 'accuracy' }, ' ', h('span.acc-long', {}, 'accuracy'), h('span.acc-short', {}, 'acc.'))),
        h('span.acc-tags', {}, marks));
    };
    summary.replaceChildren(head, h('div.acc-row', {}, side('w'), side('b')));
  }

  function playerName(side) {
    if (game.opponent !== 'bot') return SIDE_NAMES[side];
    return side === game.botSide ? 'bot' : 'you';
  }

  function drawInfo(s, grade, best) {
    if (index === 0) {
      info.replaceChildren(h('span.info-main', {}, 'start position'));
      return;
    }
    const parts = [
      pieceMark(s.last.piece),
      h('span.info-main', {}, `${index}. ${withoutPieceLetter(sans[index - 1])}`),
    ];
    if (grade) parts.push(h('span.tag', { dataset: { kind: grade.kind } }, KINDS[grade.kind].symbol + ' ' + KINDS[grade.kind].label));
    else if (job) parts.push(h('span.info-sub', {}, 'analysing…'));
    if (best) {
      const before = states[index - 1];
      const m = before.moves?.find((x) => x.from === best[0] && x.to === best[1]);
      if (m) parts.push(h('span.info-sub', {}, 'best was ' + san(before, m, makeMove(before, m))));
    }
    info.replaceChildren(...parts);
  }

  // Who moves next from the shown position: in this variant that decides
  // whether a threat is real.
  function drawNext(s) {
    // The game can end without the board saying so (resignation), so the
    // final position always shows the result.
    if (s.winner || (index === states.length - 1 && game.result)) {
      nextTurns.replaceChildren(h('span.info-sub', {}, resultText(game.result)));
      return;
    }
    const run = runPosition(s.ply);
    const who = SIDE_NAMES[sideAt(s.ply)] + ' to move' + (run === 1 ? ', twice' : run === 2 ? ' (2nd move)' : '');
    nextTurns.replaceChildren(turnStrip(s.ply, 5), h('span.info-sub', {}, who)); // the first run is labelled "now"
  }

  // Crazyhouse: what each side holds in this position.
  function drawHands(s) {
    if (!rules.drops) return;
    // One of each kind with a count, so a big hand still fits on the line.
    const row = (side) => {
      const kinds = HAND_TYPES.filter((t) => s.hands[side][t] > 0);
      const label = kinds.map((t) => s.hands[side][t] + ' ' + PIECE_NAMES[t] + (s.hands[side][t] > 1 ? 's' : '')).join(', ');
      return h('span.hand', { 'aria-label': playerName(side) + ' in hand: ' + (label || 'nothing') },
        sideMark(side, 'small'),
        kinds.length
          ? kinds.map((t) => h('span.cap', {}, h('img', { src: PIECE_SRC[side + t], alt: '' }), s.hands[side][t] > 1 ? h('span.cap-count', {}, '×' + s.hands[side][t]) : null))
          : h('span.info-sub', {}, '–'));
    };
    // "in hand", then a line for each side.
    hands.replaceChildren(h('span.info-sub', {}, 'in hand'), row('w'), row('b'));
    hands.lastChild.classList.add('second');
  }

  // Moves in rows of two. Each aligned pair of turns holds one white and one
  // black move, so a row reads like a normal chess move number.
  function drawList() {
    // Redrawn on every step and every analysis reply: keep keyboard focus on
    // the same move.
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.i : null;
    const items = sans.map((text, i) => {
      const g = grades[i];
      return h('li', {},
        h('button.move', {
          type: 'button',
          class: i + 1 === index ? 'current' : '',
          'aria-current': i + 1 === index ? 'true' : null,
          dataset: { i },
          onclick: () => { stopAutoplay(); show(i + 1); },
        },
        h('span.move-num', {}, i + 1),
        pieceMark(states[i + 1].last.piece, 'small'),
        h('span.move-san', {}, withoutPieceLetter(text)),
        g ? h('span.move-grade', { dataset: { kind: g.kind }, title: KINDS[g.kind].label }, KINDS[g.kind].symbol) : null));
    });
    list.replaceChildren(...items);
    list.querySelector('.current')?.scrollIntoView({ block: 'nearest' });
    if (focused != null) list.querySelector(`[data-i="${focused}"]`)?.focus({ preventScroll: true });
  }

  function onKey(e) {
    if (e.key === 'Escape' && board.drawing) return drawButton.click(); // leave draw mode
    if (e.target.closest?.('.board-grid')) return; // there the arrow keys move between squares
    if (e.key === 'ArrowLeft') { stopAutoplay(); show(index - 1); }
    else if (e.key === 'ArrowRight') { stopAutoplay(); show(index + 1); }
    else if (e.key === 'Home') { stopAutoplay(); show(0); }
    else if (e.key === 'End') { stopAutoplay(); show(states.length - 1); }
    else return;
    e.preventDefault();
  }

  draw();

  return {
    el,
    enter() {
      document.addEventListener('keydown', onKey);
      analyse();
    },
    leave() {
      document.removeEventListener('keydown', onKey);
      board.cancelDrag();
      stopAutoplay();
      job?.cancel();
    },
  };
}
