// The game screen.
//
//   top bar      back (the game is kept), what kind of game
//   turn strip   now + the next five turns, and whose move it is in words
//   the table    the two players with what they have captured, the board,
//                and the moves so far
//   footer       take back · flip board (vs bot) or board view (two players)
//                · coordinates · resign   (or the result, once over)
//
// The strip and footer share .play-side: above and below the board on a
// phone, a column beside it on wide screens; see style.css.

import { h, choice } from '../ui/dom.js';
import { topBar, toolButton, toaster } from '../ui/layout.js';
import { Board, PIECE_SRC, sideMark, pieceMark } from '../ui/board.js';
import { turnStrip } from '../ui/strip.js';
import { go, back } from '../router.js';
import { getGame, saveGame, getPrefs, setPrefs } from '../store.js';
import {
  replay, makeMove, findMove, legalMoves, sideAt, runPosition, isInCheck, kingSquare,
  illegalReason, other, squareName, fromBoard,
} from '../engine.js';
import { san, PIECE_NAMES, SIDE_NAMES, howItEnded, withoutPieceLetter } from '../notation.js';
import { formatClock, LOW_TIME_MS } from '../clock.js';
import { start as startJob } from '../jobs.js';
import { describeGame } from './home.js';
import { VIEWS } from './setup.js';

// The bot waits at least this long before each move, so you see each one land.
// Its second move in a row waits longer, so the two don't blur together.
const BOT_PAUSE_MS = 450;
const BOT_SECOND_MOVE_PAUSE_MS = 1000;
const POINTS = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const TURN_BOARD_DELAY_MS = 700; // 'to mover' view: let the move land before the board turns

export default function play(id) {
  const game = getGame(id);
  if (!game) {
    go('', { replace: true });
    return null;
  }

  const vsBot = game.opponent === 'bot';
  const human = vsBot ? other(game.botSide) : null;
  const states = replay(game.moves);
  const sans = states.slice(1).map((s, i) => san(states[i], s.last, s));
  const final = states[states.length - 1];
  if (!game.result && final.winner) game.result = { winner: final.winner, reason: final.reason };

  let selected = null;
  let thinking = null; // { cancel } while the bot works
  let confirmingResign = false;
  let choosingView = false;
  // Friend games choose how the board faces two people (see VIEWS in setup.js);
  // bot games put your side at the bottom and have a plain flip.
  let view = vsBot ? null : game.view || 'fixed';
  let flipped = vsBot ? human === 'b' : view === 'turn' && sideAt(final.ply) === 'b';
  let turnTimer = 0;
  let tookBack = false; // just after a take back, the bot's last moves are not news
  let premove = null; // { from, to }: your move, queued while the bot plays
  let viewing = null; // index into states of an earlier position on show, or null for the game
  let coords = getPrefs().coords;
  // Two-player clocks: the side whose time is running and since when.
  let running = null; // { side, since }
  let clockTimer = 0;
  const clockEls = {};

  const current = () => states[states.length - 1];
  const isOver = () => !!game.result;
  const isBotTurn = () => vsBot && !isOver() && sideAt(current().ply) === game.botSide;
  const nameOf = (side) => (!vsBot ? SIDE_NAMES[side] : side === human ? 'you' : 'bot');
  const topSide = () => (flipped ? 'w' : 'b');
  // A message for the player to move; face to face, it faces them.
  const say = (text) => toast.show(text, { upsideDown: view === 'mirror' && sideAt(current().ply) === topSide() });

  // ---------- Elements ----------

  const board = new Board({ onTap: tap, onDrop: drop, canDrag });
  const toast = toaster();
  const strip = h('div.strip-slot');
  const topPlayer = h('div.player');
  const bottomPlayer = h('div.player');
  const history = h('ol.history', { 'aria-label': 'Moves' });
  const foot = h('footer.screen-foot.play-foot');

  // A mouse wheel scrolls the history line sideways (it only scrolls that way).
  const historyScroll = h('div.history-scroll', {
    onwheel: (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return; // already sideways (trackpad)
      e.preventDefault();
      historyScroll.scrollLeft += e.deltaY;
    },
  }, history);
  const table = h('div.table', {}, topPlayer, board.el, bottomPlayer, historyScroll, toast.el);

  // On a phone the side panel's parts sit above and below the board; on a
  // wide screen they form a column beside it, so the board can use the height.
  const el = h('section.screen.play', {},
    topBar({ title: describeGame(game), onBack: () => back('') }),
    table,
    h('div.play-side', {}, strip, foot));

  // ---------- Input ----------

  function canDrag(sq) {
    const s = current();
    if (isOver() || viewing !== null) return false;
    if (isBotTurn()) return s.board[sq]?.[0] === human; // a premove
    return s.board[sq]?.[0] === sideAt(s.ply);
  }

  function tap(sq, { dragStart } = {}) {
    if (viewing !== null) return showPosition(null); // a tap on an old position goes back to the game
    if (isOver()) return;
    if (isBotTurn()) return tapPremove(sq, dragStart);
    const s = current();
    const mover = sideAt(s.ply);

    if (selected !== null && !dragStart) {
      const m = findMove(s, selected, sq);
      if (m) return playMove(m);
      if (explain(selected, sq)) return;
    }

    const piece = s.board[sq];
    if (piece?.[0] === mover) {
      if (selected === sq && !dragStart) selected = null;
      else if (legalMoves(s).some((m) => m.from === sq)) selected = sq;
      else {
        selected = null;
        say('that ' + PIECE_NAMES[piece[1]] + ' has no legal move');
      }
    } else if (piece && selected === null) {
      say(vsBot ? 'you play ' + SIDE_NAMES[human] : SIDE_NAMES[mover] + ' to move');
    } else {
      selected = null;
    }
    render();
  }

  function drop(from, to) {
    if (viewing !== null) return; // the drag began before looking back
    if (isBotTurn()) {
      if (premoveTargets(from).has(to)) queuePremove(from, to);
      else premove = null;
      selected = null;
      return render();
    }
    const m = findMove(current(), from, to);
    if (m) return playMove(m);
    explain(from, to);
    selected = from;
    render();
  }

  // ---------- Premoves ----------
  // While the bot plays, you can pick your next move: select a piece and a
  // square as usual. It is played the moment your turn comes, if it is still
  // legal then. Tapping anywhere else cancels it.

  // Where `from` could go, as far as can be told now: your moves on the
  // current board, as if it were your turn.
  function premoveTargets(from) {
    const s = current();
    let ply = s.ply;
    while (sideAt(ply) !== human) ply++;
    const mine = fromBoard(s.board, ply, s.castle, null);
    return new Map(legalMoves(mine).filter((m) => m.from === from).map((m) => [m.to, m.captured ? 'capture' : 'move']));
  }

  function tapPremove(sq, dragStart) {
    const s = current();
    if (premove && !dragStart) {
      premove = null; // a tap with a premove queued only cancels it
      selected = null;
    } else if (selected !== null && !dragStart && premoveTargets(selected).has(sq)) {
      queuePremove(selected, sq);
      selected = null;
    } else if (s.board[sq]?.[0] === human && (selected !== sq || dragStart)) {
      selected = sq;
      premove = null;
    } else {
      selected = null;
      premove = null;
    }
    render();
  }

  function queuePremove(from, to) {
    premove = { from, to };
    if (!getPrefs().premoveTried) setPrefs({ premoveTried: true }); // stops the hint
  }

  // After the bot's move: play the queued move if it is your turn now.
  // Returns whether it was played.
  function playPremove() {
    if (!premove || isOver() || isBotTurn()) return false;
    const { from, to } = premove;
    premove = null;
    const m = findMove(current(), from, to);
    if (m) {
      playMove(m);
      return true;
    }
    say('premove cancelled: no longer legal');
    render();
    return false;
  }

  // Say why a move was refused, when it is one of this variant's rules.
  function explain(from, to) {
    const reason = illegalReason(current(), from, to);
    if (reason === 'check') say('that leaves your king in check');
    else if (reason === 'kings') say('kings must end a turn with two squares between them');
    return !!reason;
  }

  // ---------- Game flow ----------

  function playMove(m) {
    stopClock();
    if (isOver()) return; // out of time before this move
    if (game.clock) game.times[sideAt(current().ply)] += game.clock.inc;
    const before = current();
    const next = makeMove(before, m);
    states.push(next);
    sans.push(san(before, m, next));
    game.moves.push([m.from, m.to]);
    tookBack = false;
    if (next.winner) game.result = { winner: next.winner, reason: next.reason };
    selected = null;
    if (premove && next.board[premove.from]?.[0] !== human) {
      premove = null; // the bot took the piece you meant to move
      say('premove cancelled: that piece was taken');
    }
    saveGame(game);
    render(true);
    startClock();
    if (playPremove()) return;
    botTurn();
  }

  function botTurn() {
    if (!isBotTurn() || thinking) return;
    const started = Date.now();
    const pause = runPosition(current().ply) === 2 ? BOT_SECOND_MOVE_PAUSE_MS : BOT_PAUSE_MS;
    let timer = 0;
    const job = startJob({ type: 'move', moves: game.moves, level: game.level }, ({ move }) => {
      timer = setTimeout(() => {
        thinking = null;
        const m = move && findMove(current(), move[0], move[1]);
        if (m) playMove(m);
        else render();
      }, Math.max(0, pause - (Date.now() - started)));
    });
    thinking = { cancel: () => { job.cancel(); clearTimeout(timer); } };
    render();
  }

  function stopBot() {
    thinking?.cancel();
    thinking = null;
  }

  // Take back your last move. Against the bot, its replies since then go too,
  // so it is your turn again.
  function takeBack() {
    stopClock();
    if (isOver()) return;
    viewing = null;
    stopBot();
    premove = null;
    cancelTurn();
    const before = states.length;
    states.pop();
    while (states.length > 1 && isBotTurn()) states.pop();
    const removed = before - states.length;
    game.moves.length = sans.length = states.length - 1;
    selected = null;
    tookBack = true;
    saveGame(game);
    if (removed > 1) toast.show(`took back ${removed} moves: yours and the bot's`);
    render();
    startClock();
    botTurn();
  }

  function canTakeBack() {
    if (isOver() || states.length < 2) return false;
    if (!vsBot) return true;
    return game.moves.some((_, i) => sideAt(i) === human);
  }

  function resign() {
    stopClock();
    if (isOver()) return;
    stopBot();
    premove = null;
    const loser = vsBot ? human : sideAt(current().ply);
    game.result = { winner: other(loser), reason: 'resignation' };
    confirmingResign = false;
    saveGame(game);
    render();
  }

  // ---------- Clocks ----------
  // The side to move's time runs from the first move on (White's first move is
  // free), while this screen is open and visible. Time used is charged when
  // the clock stops: on a move, take back, resign, leaving or hiding the page.

  function startClock() {
    if (!game.clock || isOver() || states.length < 2 || document.hidden || running) return;
    running = { side: sideAt(current().ply), since: performance.now() };
    clockTimer = setInterval(tickClock, 100);
    drawClocks();
  }

  // Charge the running side for its time. If that runs it out, the game is
  // lost on time, whatever was about to happen (a move, hiding the page).
  function stopClock() {
    if (!running) return;
    clearInterval(clockTimer);
    const { side } = running;
    game.times[side] -= performance.now() - running.since;
    running = null;
    if (game.times[side] <= 0) {
      game.times[side] = 0;
      game.result = { winner: other(side), reason: 'time' };
      selected = null;
      premove = null;
      saveGame(game);
      render();
      return;
    }
    saveGame(game);
    drawClocks();
  }

  const timeLeft = (side) => game.times[side] - (running?.side === side ? performance.now() - running.since : 0);

  function tickClock() {
    if (timeLeft(running.side) > 0) drawClocks();
    else stopClock();
  }

  function drawClocks() {
    for (const side of ['w', 'b']) {
      const el = clockEls[side];
      if (!el) continue;
      const left = timeLeft(side);
      el.textContent = formatClock(left);
      el.classList.toggle('running', running?.side === side);
      el.classList.toggle('low', left < LOW_TIME_MS);
    }
  }

  const onVisibility = () => (document.hidden ? stopClock() : startClock());

  // ---------- Looking back ----------
  // Tap a move in the history (or use the arrow keys) to see the board as it
  // was then. The game carries on meanwhile; "back to game", or a tap on the
  // board, returns to it.

  function showPosition(index) {
    viewing = index === null || index >= states.length - 1 ? null : Math.max(0, index);
    if (viewing !== null) {
      cancelTurn(); // don't turn the board under an old position
      board.cancelDrag();
    }
    selected = null;
    render(true);
  }

  // ---------- Drawing ----------

  function render(animate = false) {
    const at = viewing ?? states.length - 1;
    const s = states[at];
    const live = viewing === null;
    let targets = new Map();
    if (live && selected !== null && isBotTurn()) targets = premoveTargets(selected);
    else if (live && selected !== null) {
      for (const m of legalMoves(s)) if (m.from === selected) targets.set(m.to, m.captured ? 'capture' : 'move');
    }
    const marks = live && premove ? new Map([[premove.from, 'premove'], [premove.to, 'premove']]) : null;
    const checks = new Set();
    if (!s.winner) {
      for (const side of ['w', 'b']) if (isInCheck(s.board, side)) checks.add(kingSquare(s.board, side));
    }
    // When the last two moves were one side's double move, show the first one too.
    const prevState = states[at - 1];
    const prev = prevState?.last && sideAt(prevState.ply - 1) === sideAt(s.ply - 1) ? prevState.last : null;
    // ...numbered, so the order is clear.
    const order = prev ? new Map([[prev.to, '1'], [s.last.to, '2']]) : null;
    if (live) turnToMover(animate);
    board.update({
      pieces: s.board, flipped, coords, last: s.last, prev, order, selected: live ? selected : null, targets, checks, marks, animate,
      mirror: view === 'mirror' ? topSide() : null,
    });
    topPlayer.classList.toggle('upside-down', view === 'mirror');
    table.classList.toggle('mirror', view === 'mirror');
    // Face to face, each player bar carries its own turn forecast instead.
    strip.hidden = view === 'mirror' && live; // looking back, it holds the way back
    const names = vsBot ? { [human]: 'you', [game.botSide]: 'bot' } : null;
    if (!live) {
      // The turns as they stood then, and the way back.
      strip.replaceChildren(turnStrip(s.ply, 6, names),
        h('div.viewing-row', {},
          h('span.turn-caption', {}, at === 0 ? 'start position' : `after move ${at} of ${states.length - 1}`),
          h('button.btn.back-to-game', { type: 'button', onclick: () => showPosition(null) }, 'back to game')));
    } else {
      strip.replaceChildren(...(isOver() || view === 'mirror' ? [] : [turnStrip(s.ply, 6, names), ...turnCaption(s)]));
    }
    renderPlayer(topPlayer, flipped ? 'w' : 'b');
    renderPlayer(bottomPlayer, flipped ? 'b' : 'w');
    renderHistory();
    renderFoot();
    drawClocks();
  }

  // 'to mover' view: turn the board when the side to move changes. After a
  // move, wait a moment first so the move itself is seen; redraws in the
  // meantime (a tap, a selection) leave that wait alone.
  function turnToMover(afterMove) {
    if (view !== 'turn' || isOver()) return;
    if (turnTimer && !afterMove) return;
    if (afterMove) cancelTurn(); // a newer move replaces any pending turn
    const want = sideAt(current().ply) === 'b';
    if (want === flipped) return;
    if (!afterMove) {
      flipped = want;
      return;
    }
    turnTimer = setTimeout(() => {
      turnTimer = 0;
      flipped = want;
      selected = null; // the board is about to turn under any selection
      render();
    }, TURN_BOARD_DELAY_MS);
  }

  function cancelTurn() {
    clearTimeout(turnTimer);
    turnTimer = 0;
  }

  function setView(next) {
    view = next;
    cancelTurn();
    game.view = view;
    saveGame(game);
    flipped = view === 'turn' && sideAt(current().ply) === 'b';
    render();
  }

  // Whose move it is, in words (and which of two moves), then one note: what
  // the bot just did, the queued premove, or the hint that premoves exist.
  function turnCaption(s) {
    const mover = sideAt(s.ply);
    const run = runPosition(s.ply);
    const who = vsBot
      ? mover === human ? 'your move' : thinking ? 'bot is thinking…' : 'bot to move'
      : SIDE_NAMES[mover] + ' to move';
    const lines = [h('p.turn-caption', {}, who + (run === 1 ? ' · 1st of 2' : run === 2 ? ' · 2nd of 2' : ''))];
    if (!vsBot) return lines;
    if (mover === human) {
      // What the bot just did, in words, so a double move doesn't go unnoticed.
      const botMoves = tookBack ? [] : states.slice(-2).filter((st) => st.last?.piece[0] === game.botSide).map((st) => inWords(st.last));
      if (botMoves.length) lines.push(h('p.turn-note', {}, 'bot: ' + botMoves.join(', then ')));
    } else if (premove) {
      const m = { piece: s.board[premove.from], to: premove.to, captured: s.board[premove.to] };
      lines.push(h('p.turn-note.premove-note', {}, 'premove: ' + inWords(m) + ' · tap the board to cancel'));
    } else if (!getPrefs().premoveTried) {
      lines.push(h('p.turn-note', {}, 'you can queue a move for your turn'));
    }
    return lines;
  }

  // A player bar. Captures and the lead are for the position on the board;
  // whose move it is (and the clock) are the game's, so looking back at an
  // earlier position shows no turn status.
  function renderPlayer(el, side) {
    const s = current();
    const at = viewing ?? states.length - 1;
    const shown = states[at];
    const mirror = view === 'mirror';
    let status = '';
    let tone = '';
    if (viewing !== null) {
      // no status: the bar is describing an earlier position
    } else if (isOver()) {
      // Face to face, the far player can't read the footer, so each bar says it.
      if (mirror) status = game.result.winner === 'draw' ? 'draw' : game.result.winner === side ? 'won' : 'lost';
    } else if (mirror && sideAt(s.ply) === side) {
      // Face to face (two players only) there is no shared turn strip, so
      // each bar says it.
      const run = runPosition(s.ply);
      status = 'to move' + (run === 1 ? ' · 1st of 2' : run === 2 ? ' · 2nd of 2' : '');
      tone = 'active';
    }
    if (viewing === null && !isOver() && isInCheck(s.board, side)) {
      status = (status ? status + ' · ' : '') + 'in check';
      tone = 'alert';
    }
    const lead = materialLead(shown.board, side);
    el.replaceChildren(
      sideMark(side),
      h('span.player-name', {}, nameOf(side)),
      h('span.captured', { 'aria-label': 'captured' }, capturedBy(states.slice(0, at + 1), side).map((p) =>
        h('img', { src: PIECE_SRC[p], alt: PIECE_NAMES[p[1]] }))),
      lead > 0 ? h('span.player-lead', {}, '+' + lead) : '',
      h('span.player-status', { class: tone }, status));
    const clock = game.clock ? (clockEls[side] = h('span.clock', { 'aria-label': nameOf(side) + ' time left' })) : '';
    // Face to face, a second row: this player's own turn strip, and the clock.
    if (mirror) el.append(h('div.player-row', {}, isOver() && viewing === null ? h('span') : turnStrip(shown.ply, 6), clock));
    else if (clock) el.append(clock);
  }

  // All moves so far, newest at the end, each with the piece that moved. Each
  // aligned pair of turns (one white, one black) sits together.
  function renderHistory() {
    const at = viewing ?? states.length - 1;
    const hadFocus = history.contains(document.activeElement); // keep keyboard users in place
    history.replaceChildren(...sans.map((text, i) =>
      h('li', { class: i % 2 ? 'pair-end' : '' },
        h('button.history-move', {
          type: 'button',
          'aria-current': String(i + 1 === at),
          'aria-label': `move ${i + 1}: ${text}, show this position`,
          onclick: () => showPosition(i + 1),
        },
        h('span.move-num', {}, i + 1),
        pieceMark(states[i + 1].last.piece, 'small'),
        withoutPieceLetter(text)))));
    scrollHistory();
    if (hadFocus) history.querySelector('[aria-current="true"]')?.focus({ preventScroll: true }); // live, that is the latest move
  }

  // Bring the move on the board into view: the newest one, live. (Also called
  // once the screen is on the page, since before that nothing has a width.)
  function scrollHistory() {
    if (viewing === null) historyScroll.scrollLeft = historyScroll.scrollWidth;
    else history.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // The footer is rebuilt on every redraw. Keyboard focus stays on the button
  // with the same label while the footer shows the same thing; when it
  // switches (to the resign confirmation, the view picker, the result), focus
  // goes to its first button: "keep playing", never "resign".
  const footMode = () => (isOver() ? 'over' : choosingView ? 'view' : confirmingResign ? 'resign' : 'tools');
  function renderFoot() {
    const focused = foot.contains(document.activeElement) ? document.activeElement.textContent : null;
    const before = foot.dataset.mode;
    buildFoot();
    foot.dataset.mode = footMode();
    if (focused === null) return;
    const buttons = [...foot.querySelectorAll('button:not(:disabled)')];
    const same = before === foot.dataset.mode && buttons.find((b) => b.textContent === focused);
    (same || buttons[0])?.focus();
  }

  function buildFoot() {
    if (isOver()) {
      const w = game.result.winner;
      const headline = !vsBot || w === 'draw' ? (w === 'draw' ? 'draw' : SIDE_NAMES[w] + ' won') : w === human ? 'you won' : 'you lost';
      foot.replaceChildren(
        h('div.result', {}, h('p.result-head', {}, headline), h('p.result-sub', {}, howItEnded(game.result, human))),
        h('div.foot-actions', {},
          h('button.btn.primary', { type: 'button', onclick: () => go('review/' + game.id) }, 'review game'),
          h('button.btn', { type: 'button', onclick: () => go('new') }, 'new game')));
      return;
    }
    if (choosingView) {
      const picker = choice('board view', VIEWS.map(([v, label]) => [v, label]), view, setView);
      foot.replaceChildren(
        picker.el,
        h('p.note', {}, VIEWS.find(([v]) => v === view)[2]),
        h('button.btn.wide', { type: 'button', onclick: () => { choosingView = false; render(); } }, 'done'));
      return;
    }
    if (confirmingResign) {
      const who = vsBot ? '' : ' as ' + SIDE_NAMES[sideAt(current().ply)];
      foot.replaceChildren(
        h('div.result', {}, h('p.result-head', {}, 'resign' + who + '?')),
        h('div.foot-actions', {},
          h('button.btn', { type: 'button', onclick: () => { confirmingResign = false; render(); } }, 'keep playing'),
          h('button.btn.danger', { type: 'button', onclick: resign }, 'resign')));
      return;
    }
    foot.replaceChildren(h('div.toolbar', {},
      toolButton('undo', 'take back', takeBack, { disabled: !canTakeBack() }),
      vsBot
        ? toolButton('flip', 'flip board', () => { flipped = !flipped; render(); })
        : toolButton('flip', 'board view', () => { choosingView = true; render(); }),
      toolButton(h('span.icon.text-icon', {}, 'a1'), 'coordinates', () => {
        coords = !coords;
        setPrefs({ coords });
        render();
      }, { 'aria-pressed': String(coords) }),
      toolButton('flag', 'resign', () => { confirmingResign = true; render(); })));
  }

  function onKey(e) {
    if (e.key === 'Escape' && confirmingResign) {
      confirmingResign = false;
      render();
    } else if (e.key === 'Escape' && selected !== null) {
      selected = null;
      render();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (e.target.closest?.('.board-grid')) return; // the board's own arrow keys move between squares
      const at = viewing ?? states.length - 1;
      showPosition(at + (e.key === 'ArrowLeft' ? -1 : 1));
    } else if (e.key === 'Escape' && viewing !== null) {
      showPosition(null);
    }
  }

  render();

  return {
    el,
    enter() {
      scrollHistory();
      document.addEventListener('keydown', onKey);
      document.addEventListener('visibilitychange', onVisibility);
      startClock();
      botTurn();
    },
    leave() {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVisibility);
      board.cancelDrag();
      stopClock(); // resumes when you come back
      cancelTurn();
      stopBot(); // resumes when you come back
    },
  };
}

function materialLead(board, side) {
  let diff = 0;
  for (const p of board) if (p) diff += (p[0] === side ? 1 : -1) * POINTS[p[1]];
  return diff;
}

// The pieces `side` has taken, read from the moves themselves (so promotions
// neither add nor hide captures), most valuable first.
function capturedBy(states, side) {
  return states
    .map((s) => s.last)
    .filter((m) => m?.captured && m.piece[0] === side)
    .map((m) => m.captured)
    .sort((a, b) => POINTS[b[1]] - POINTS[a[1]]);
}

// "knight to c6" / "pawn to e5, taking a bishop": for people who don't read notation.
function inWords(m) {
  const what = m.castle ? 'castled' : PIECE_NAMES[m.piece[1]] + ' to ' + squareName(m.to);
  return what + (m.captured ? ', taking a ' + PIECE_NAMES[m.captured[1]] : '');
}
