// The game screen.
//
//   top bar      back (the game is kept), what kind of game
//   turn strip   now + the next five turns, and whose move it is in words
//   the table    the two players with what they have captured (in crazyhouse,
//                the pieces in hand), the board, and the moves so far
//   footer       take back · flip board (vs bot) or board view (two players)
//                · coordinates · resign   (or the result, once over)
//
// The strip and footer share .play-side: above and below the board on a
// phone, a column beside it on wide screens; see style.css.
//
// Fog of war shows the board as one side sees it (see viewer()). Two players
// share the device, so between turns a curtain covers the board until the
// player to move taps it.

import { h, choice } from '../ui/dom.js';
import { topBar, toolButton, toaster } from '../ui/layout.js';
import { Board, PIECE_SRC, sideMark, pieceMark } from '../ui/board.js';
import { turnStrip } from '../ui/strip.js';
import { go, back } from '../router.js';
import { getGame, saveGame, getPrefs, setPrefs } from '../store.js';
import {
  replay, makeMove, findMove, findInputMove, legalMoves, sideAt, runPosition, isInCheck, kingSquare, isAttacked,
  moveRefusal, other, squareName, withPly, rulesOf, visibleSquares, HILL, HAND_TYPES,
  dropFrom, isDrop, DROP,
} from '../engine.js';
import { san, PIECE_NAMES, SIDE_NAMES, howItEnded, withoutPieceLetter, gameSetup } from '../notation.js';
import { formatClock, LOW_TIME_MS } from '../clock.js';
import { start as startJob } from '../jobs.js';
import { gameTitle } from './home.js';
import { VIEWS } from './setup.js';

// The bot waits at least this long before each move, so you see each one land.
// Its second move in a row waits longer, so the two don't blur together.
const BOT_PAUSE_MS = 450;
const BOT_SECOND_MOVE_PAUSE_MS = 1000;
const POINTS = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const TURN_BOARD_DELAY_MS = 700; // 'to mover' view: let the move land before the board turns
const ALL_SQUARES = Array.from({ length: 64 }, (_, i) => i);

export default function play(id) {
  const game = getGame(id);
  if (!game) {
    go('', { replace: true });
    return null;
  }

  const vsBot = game.opponent === 'bot';
  const human = vsBot ? other(game.botSide) : null;
  const setup = gameSetup(game);
  const states = replay(game.moves, setup);
  const rules = rulesOf(states[0]);
  const sans = states.slice(1).map((s, i) => san(states[i], s.last, s));
  const final = states[states.length - 1];
  if (!game.result && final.winner) game.result = { winner: final.winner, reason: final.reason };
  // Squares to reach: the hill, or the 8th rank in racing kings.
  const goals = rules.hill ? new Set(HILL) : rules.race ? new Set(ALL_SQUARES.slice(0, 8)) : null;
  // Fog of war between two people on one device: the board turns to whoever
  // moves, and is covered while the device changes hands.
  const fogPair = !!rules.fog && !vsBot;

  let selected = null; // a square, or a drop code (crazyhouse) for a piece in hand
  let thinking = null; // { cancel } while the bot works
  let confirmingResign = false;
  let choosingView = false;
  // Friend games choose how the board faces two people (see VIEWS in setup.js);
  // bot games put your side at the bottom and have a plain flip.
  let view = vsBot ? null : fogPair ? 'turn' : game.view || 'fixed';
  let flipped = vsBot ? human === 'b' : view === 'turn' && sideAt(final.ply) === 'b';
  let turnTimer = 0;
  let tookBack = false; // just after a take back, the bot's last moves are not news
  let premove = null; // { from, to }: your move, queued while the bot plays
  let viewing = null; // index into states of an earlier position on show, or null for the game
  let curtain = fogPair && !game.result; // the board is covered until the player to move taps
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

  // ---------- Fog of war ----------
  // Whose eyes the board is drawn with: null shows everything (not fog, or
  // the game is over), 'nobody' hides it all (behind the curtain).
  function viewer() {
    if (!rules.fog || isOver()) return null;
    if (vsBot) return human;
    return curtain ? 'nobody' : sideAt(current().ply);
  }
  // The squares out of sight in a position, and the board as seen: hidden
  // squares empty. Cached per position, so redraws hand the board the same
  // array (a new one would count as a new position and end a drag).
  const sightCache = new WeakMap();
  function sight(s) {
    const who = viewer();
    if (!who) return { hidden: null, board: s.board };
    const cached = sightCache.get(s);
    if (cached?.who === who) return cached;
    const seen = who === 'nobody' ? [] : visibleSquares(s.board, who);
    const hidden = new Set(ALL_SQUARES.filter((i) => !seen[i]));
    const result = { who, hidden, board: s.board.map((p, i) => (hidden.has(i) ? null : p)) };
    sightCache.set(s, result);
    return result;
  }
  // A move as far as it can be seen: the opponent's squares that are out of
  // sight become -1. Your own moves you know.
  const seenMove = (m, hidden) => m && hidden && m.piece[0] !== viewer()
    ? { ...m, from: hidden.has(m.from) ? -1 : m.from, to: hidden.has(m.to) ? -1 : m.to }
    : m;

  // ---------- Elements ----------

  const board = new Board({ onTap: tap, onDrop: drop, canDrag });
  const toast = toaster();
  const strip = h('div.strip-slot');
  const topPlayer = h('div.player');
  const bottomPlayer = h('div.player');
  const history = h('ol.history', { 'aria-label': 'Moves' });
  const foot = h('footer.screen-foot.play-foot');
  const curtainEl = h('div.curtain', { hidden: true });

  // A mouse wheel scrolls the history line sideways (it only scrolls that way).
  const historyScroll = h('div.history-scroll', {
    onwheel: (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return; // already sideways (trackpad)
      e.preventDefault();
      historyScroll.scrollLeft += e.deltaY;
    },
  }, history);
  const table = h('div.table', {}, topPlayer, board.el, bottomPlayer, historyScroll, toast.el, curtainEl);

  // On a phone the side panel's parts sit above and below the board; on a
  // wide screen they form a column beside it, so the board can use the height.
  const el = h('section.screen.play', {},
    topBar({ ...gameTitle(game), onBack: () => back('') }),
    table,
    h('div.play-side', {}, strip, foot));

  // ---------- Input ----------

  function canDrag(sq) {
    const s = current();
    if (isOver() || viewing !== null || curtain) return false;
    if (isBotTurn()) return s.board[sq]?.[0] === human; // a premove
    return s.board[sq]?.[0] === sideAt(s.ply);
  }

  function tap(sq, { dragStart } = {}) {
    if (viewing !== null) return showPosition(null); // a tap on an old position goes back to the game
    if (isOver() || curtain) return;
    if (isDrop(sq)) return tapPocket(sq, dragStart);
    if (isBotTurn()) return tapPremove(sq, dragStart);
    const s = current();
    const mover = sideAt(s.ply);

    if (selected !== null && !dragStart) {
      const m = findInputMove(s, selected, sq);
      if (m) return playMove(m);
      if (!isDrop(selected) && explain(selected, sq)) return;
    }

    const piece = sight(s).board[sq]; // in fog, only what can be seen
    if (piece?.[0] === mover) {
      if (selected === sq && !dragStart) selected = null;
      else if (legalMoves(s).some((m) => m.from === sq)) selected = sq;
      else {
        selected = null;
        say(sq === s.dropped ? 'a piece dropped this turn can move next turn' : 'that ' + PIECE_NAMES[piece[1]] + ' has no legal move');
        // Pinned (or held by the kings rule): show what holds it.
        for (let to = 0; sq !== s.dropped && to < 64; to++) {
          const refusal = moveRefusal(s, sq, to);
          if (refusal?.board) { showRefusal(refusal, sq); break; }
        }
      }
    } else if (piece && selected === null) {
      say(vsBot ? 'you play ' + SIDE_NAMES[human] : SIDE_NAMES[mover] + ' to move');
    } else {
      selected = null;
    }
    render();
  }

  // Crazyhouse: a piece in hand was tapped (or picked up). Select it; then a
  // tap on an empty square drops it there.
  function tapPocket(code, dragStart) {
    if (isBotTurn()) {
      premove = null;
      selected = selected === code && !dragStart ? null : code;
      return render();
    }
    if (selected === code && !dragStart) selected = null;
    else if (legalMoves(current()).some((m) => m.from === code)) selected = code;
    else {
      selected = null;
      say('no square to drop that ' + PIECE_NAMES[HAND_TYPES[code - DROP]] + ' on');
    }
    render();
  }

  function drop(from, to) {
    if (viewing !== null || curtain || isOver()) return; // the drag began before looking back
    if (isBotTurn()) {
      if (premoveTargets(from).has(to)) queuePremove(from, to);
      else premove = null;
      selected = null;
      return render();
    }
    const m = findInputMove(current(), from, to);
    if (m) return playMove(m);
    if (!isDrop(from)) explain(from, to);
    selected = isDrop(from) ? null : from;
    render();
  }

  // ---------- Premoves ----------
  // While the bot plays, you can pick your next move: select a piece and a
  // square as usual. It is played the moment your turn comes, if it is still
  // legal then. Tapping anywhere else cancels it.

  // Where `from` could go, as far as can be told now: your moves on the
  // current board (in fog, the board as you see it), as if it were your turn.
  function premoveTargets(from) {
    const s = current();
    let ply = s.ply;
    while (sideAt(ply) !== human) ply++;
    const mine = withPly(s, ply, sight(s).board);
    const targets = new Map();
    for (const m of legalMoves(mine)) {
      if (m.from !== from) continue;
      targets.set(m.to, m.captured ? 'capture' : 'move');
      if (m.castle && mine.c960 && m.castle.kingTo !== m.from) targets.set(m.castle.kingTo, 'move');
    }
    return targets;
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
    const m = findInputMove(current(), from, to);
    if (m) {
      playMove(m);
      return true;
    }
    say('premove cancelled: no longer legal');
    render();
    return false;
  }

  // Say why a move was refused, when it is one of this variant's rules, and
  // show it on the board for a moment.
  function explain(from, to) {
    const refusal = moveRefusal(current(), from, to);
    const reason = refusal?.reason;
    if (reason === 'check') say('that leaves your king in check');
    else if (reason === 'kings') say('kings must end a turn with two squares between them');
    else if (reason === 'gives-check') say('no checks in racing kings');
    else if (reason === 'dropped') say('a piece dropped this turn can move next turn');
    if (refusal?.board) showRefusal(refusal, to);
    return !!reason;
  }

  // The refused move on the board: a square marked (where it would go, or the
  // piece held in place), and either the red zone around the other king (too
  // close) or arrows from whatever would attack the king (check). Gone after
  // a moment, or at the next move.
  let flash = null;
  let flashTimer = 0;
  function showRefusal({ reason, board: after }, markAt) {
    const mover = sideAt(current().ply);
    const marks = new Map();
    const arrows = [];
    if (reason === 'kings') {
      const k = kingSquare(after, other(mover));
      for (let i = 0; i < 64; i++) {
        if (i !== k && Math.max(Math.abs((i >> 3) - (k >> 3)), Math.abs((i & 7) - (k & 7))) <= 2) marks.set(i, 'zone');
      }
    } else {
      const victim = reason === 'check' ? mover : other(mover);
      const by = other(victim);
      const k = kingSquare(after, victim);
      for (let sq = 0; sq < 64; sq++) {
        if (after[sq]?.[0] !== by) continue;
        // That piece alone: the attacker's other pieces still block, as pawns of the victim's.
        const alone = after.map((p, i) => (p?.[0] === by && i !== sq ? victim + 'p' : p));
        if (isAttacked(alone, k, by)) arrows.push({ from: sq, to: k, kind: 'bad' });
      }
    }
    marks.set(markAt, 'refused');
    flash = { marks, arrows };
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { flash = null; render(); }, 1800);
    render();
  }

  // ---------- Game flow ----------

  function playMove(m) {
    flash = null;
    clearTimeout(flashTimer);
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
    if (premove && !isDrop(premove.from) && next.board[premove.from]?.[0] !== human) {
      premove = null; // the bot took the piece you meant to move
      say('premove cancelled: that piece was taken');
    }
    // Fog of war, two players: when the turn passes, cover the board.
    if (fogPair && !isOver() && sideAt(next.ply) !== m.piece[0]) curtain = true;
    saveGame(game);
    render(true);
    if (next.race && !isOver()) announceRace(next);
    startClock();
    if (playPremove()) return;
    botTurn();
  }

  // Racing kings: a king got to the 8th rank on the first move of a pair.
  // Face to face, where there is no caption, a message says what that means.
  function announceRace(s) {
    if (view !== 'mirror') return; // otherwise the caption under the turn strip says it
    const first = s.race;
    if (vsBot) say(first === human ? 'the bot has one move to reach the 8th rank too' : 'one move to reach the 8th rank too, or the bot wins');
    else say(SIDE_NAMES[other(first)] + ' has one move to reach the 8th rank too');
  }

  function botTurn() {
    if (!isBotTurn() || thinking) return;
    const started = Date.now();
    const pause = runPosition(current().ply) === 2 ? BOT_SECOND_MOVE_PAUSE_MS : BOT_PAUSE_MS;
    let timer = 0;
    const job = startJob({ type: 'move', moves: game.moves, setup, level: game.level }, ({ move }) => {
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
    if (fogPair) curtain = true; // whoever plays next sees their own board
    saveGame(game);
    if (removed > 1) toast.show(`took back ${removed} moves: yours and the bot's`);
    render();
    startClock();
    botTurn();
  }

  function canTakeBack() {
    if (isOver() || states.length < 2 || curtain) return false;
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
    curtain = false;
    saveGame(game);
    render();
  }

  // Fog of war, two players: the player to move has the device.
  function reveal() {
    curtain = false;
    flipped = sideAt(current().ply) === 'b';
    render();
    startClock();
  }

  // ---------- Clocks ----------
  // The side to move's time runs from the first move on (White's first move is
  // free), while this screen is open and visible, and not behind the fog of
  // war curtain (handing the device over is free). Time used is charged when
  // the clock stops: on a move, take back, resign, leaving or hiding the page.

  function startClock() {
    if (!game.clock || isOver() || states.length < 2 || document.hidden || running || curtain) return;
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
      curtain = false;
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
    if (curtain) return;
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
    const { hidden, board: seenBoard } = sight(s);
    let targets = new Map();
    if (live && selected !== null && isBotTurn()) targets = premoveTargets(selected);
    else if (live && selected !== null) {
      for (const m of legalMoves(s)) {
        if (m.from !== selected) continue;
        targets.set(m.to, m.captured ? 'capture' : 'move');
        // Chess960: the king's castling square works as well as its rook.
        if (m.castle && s.c960 && m.castle.kingTo !== m.from && !targets.has(m.castle.kingTo)) targets.set(m.castle.kingTo, 'move');
      }
    }
    let marks = live && premove && !isDrop(premove.from) ? new Map([[premove.from, 'premove'], [premove.to, 'premove']])
      : live && premove ? new Map([[premove.to, 'premove']]) : null;
    if (live && flash) marks = new Map([...(marks || []), ...flash.marks]);
    const checks = new Set();
    if (!s.winner && !hidden) { // in fog, check is not shown: it would give away what attacks
      for (const side of ['w', 'b']) if (isInCheck(s.board, side)) checks.add(kingSquare(s.board, side));
    }
    // When the last two moves were one side's double move, show the first one too.
    const prevState = states[at - 1];
    const prev = prevState?.last && sideAt(prevState.ply - 1) === sideAt(s.ply - 1) ? prevState.last : null;
    const last = seenMove(s.last, hidden), first = seenMove(prev, hidden);
    // ...numbered, so the order is clear.
    const order = first ? new Map([[first.to, '1'], [last.to, '2']]) : null;
    order?.delete(-1);
    if (live) turnToMover(animate);
    board.update({
      pieces: seenBoard, flipped, coords, last, prev: first, order, selected: live ? selected : null, targets, checks, marks, animate,
      mirror: view === 'mirror' ? topSide() : null, hidden, goals, arrows: live && flash ? flash.arrows : [],
    });
    topPlayer.classList.toggle('upside-down', view === 'mirror');
    table.classList.toggle('mirror', view === 'mirror');
    table.classList.toggle('drops', !!rules.drops);
    // Face to face, each player bar carries its own turn forecast instead; once
    // the game is over there are no turns to show, and the board takes the room.
    strip.hidden = (view === 'mirror' || isOver()) && live; // looking back, it holds the way back
    const names = vsBot ? { [human]: 'you', [game.botSide]: 'bot' } : null;
    if (!live) {
      // The turns as they stood then, and the way back.
      strip.replaceChildren(turnStrip(s.ply, 6, names, { last: !!s.race }),
        h('div.viewing-row', {},
          h('span.turn-caption', {}, at === 0 ? 'start position' : `after move ${at} of ${states.length - 1}`),
          h('button.btn.back-to-game', { type: 'button', onclick: () => showPosition(null) }, 'back to game')));
    } else {
      // Behind the fog of war curtain, the curtain itself says whose move it is.
      strip.replaceChildren(...(isOver() || view === 'mirror' ? [] : [turnStrip(s.ply, 6, names, { last: !!s.race }), ...(curtain ? [] : turnCaption(s))]));
    }
    renderPlayer(topPlayer, flipped ? 'w' : 'b');
    renderPlayer(bottomPlayer, flipped ? 'b' : 'w');
    renderHistory();
    renderCurtain();
    renderFoot();
    drawClocks();
  }

  function renderCurtain() {
    curtainEl.hidden = !curtain;
    table.classList.toggle('covered', !!curtain); // nothing of the table shows past the curtain
    if (!curtain) return;
    const mover = SIDE_NAMES[sideAt(current().ply)];
    const started = states.length > 1;
    curtainEl.replaceChildren(
      h('p.curtain-head', {}, mover + ' to move'),
      h('p.curtain-sub', {}, started ? 'pass the device to ' + mover + '. the board stays hidden until they tap.' : 'each player sees only what their pieces see. hand the device over between turns.'),
      h('button.btn.primary', { type: 'button', onclick: reveal }, 'show ' + mover + '’s board'));
  }

  // 'to mover' view: turn the board when the side to move changes. After a
  // move, wait a moment first so the move itself is seen; redraws in the
  // meantime (a tap, a selection) leave that wait alone.
  function turnToMover(afterMove) {
    if (view !== 'turn' || isOver()) return;
    const want = sideAt(current().ply) === 'b';
    if (fogPair) return void (flipped = curtain ? flipped : want); // the curtain covers the turn
    if (turnTimer && !afterMove) return;
    if (afterMove) cancelTurn(); // a newer move replaces any pending turn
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
    // (Racing kings' reply is the last move, double or not.)
    const lines = [h('p.turn-caption', {}, who + (s.race ? ' · last move' : run === 1 ? ' · 1st of 2' : run === 2 ? ' · 2nd of 2' : ''))];
    if (s.race) {
      // Racing kings: the other side got to the 8th rank and this is the reply.
      const text = vsBot
        ? mover === human ? 'the bot reached the 8th rank: get there too to draw' : 'you reached the 8th rank: the bot has one move to get there too'
        : SIDE_NAMES[s.race] + ' reached the 8th rank: ' + SIDE_NAMES[mover] + ' can get there too to draw';
      return [...lines, h('p.turn-note', {}, text)];
    }
    if (!vsBot) return lines;
    if (mover === human) {
      // What the bot just did, in words, so a double move doesn't go unnoticed.
      // In fog of war only how many: the moves themselves are out of sight.
      const botMoves = tookBack ? [] : states.slice(-2).filter((st) => st.last?.piece[0] === game.botSide).map((st) => inWords(st.last));
      if (botMoves.length && rules.fog) lines.push(h('p.turn-note', {}, botMoves.length > 1 ? 'the bot moved twice' : 'the bot moved'));
      else if (botMoves.length) lines.push(h('p.turn-note', {}, 'bot: ' + botMoves.join(', then ')));
    } else if (premove) {
      const m = isDrop(premove.from)
        ? { piece: human + HAND_TYPES[premove.from - DROP], to: premove.to, drop: true }
        : { piece: s.board[premove.from], to: premove.to, captured: sight(s).board[premove.to] };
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
      // The run part can give way on a narrow screen: the bar's strip shows it too.
      // Racing kings' reply says only that it is the last chance to draw.
      status = s.race ? 'last chance' : ['to move', h('span.status-run', {}, run === 1 ? ' · 1st of 2' : run === 2 ? ' · 2nd of 2' : '')];
      tone = 'active';
    }
    // (Crazyhouse leaves this out to make room for the pocket: the board shows check.)
    if (viewing === null && !isOver() && !rules.fog && !rules.drops && isInCheck(s.board, side)) {
      status = status ? [status, ' · in check'] : 'in check';
      tone = 'alert';
    }
    let parts;
    if (rules.drops) {
      // The pocket takes the place of the name and the captures: the side's
      // pawn says whose it is, and the name is there for screen readers.
      parts = [
        sideMark(side),
        h('span.visually-hidden', {}, nameOf(side)),
        pocket(shown, side, viewing === null),
        h('span.player-status', { class: tone }, status)];
    } else {
      // In fog of war the lead counts captures only, so an unseen promotion
      // doesn't show.
      const lead = rules.fog ? captureLead(states.slice(0, at + 1), side) : materialLead(shown, side);
      parts = [
        sideMark(side),
        h('span.player-name', {}, nameOf(side)),
        capturedList(capturedBy(states.slice(0, at + 1), side)),
        lead > 0 ? h('span.player-lead', {}, '+' + lead) : '',
        h('span.player-status', { class: tone }, status)];
    }
    // Face to face the bar has two rows; the first stays one line, whatever fits.
    el.replaceChildren(...(mirror ? [h('div.player-top', {}, parts)] : parts));
    const clock = game.clock ? (clockEls[side] = h('span.clock', { 'aria-label': nameOf(side) + ' time left' })) : '';
    // Face to face, a second row: this player's own turn strip, and the clock.
    if (mirror) el.append(h('div.player-row', {}, isOver() && viewing === null ? h('span') : turnStrip(shown.ply, 6, null, { last: !!shown.race }), clock));
    else if (clock) el.append(clock);
  }

  // Crazyhouse: the pieces `side` holds, one button per kind with a count.
  // The player to move (or you, for a premove) picks one up to drop it.
  function pocket(s, side, live) {
    const hand = s.hands[side];
    const usable = live && !isOver() && !curtain && side === (vsBot ? human : sideAt(s.ply));
    const kinds = HAND_TYPES.filter((t) => hand[t] > 0);
    return h('span.pocket', { 'aria-label': nameOf(side) + ' in hand' + (kinds.length ? '' : ': nothing') },
      kinds.map((t) => {
        const code = dropFrom(t);
        const piece = side + t;
        return h('button.pocket-piece', {
          type: 'button',
          disabled: !usable,
          class: premove?.from === code ? 'premove' : '',
          'aria-pressed': usable ? String(selected === code) : null,
          'aria-label': PIECE_NAMES[t] + (hand[t] > 1 ? ' × ' + hand[t] : '') + (usable ? ', to drop' : ''),
          onpointerdown: (e) => { if (usable) board.dragIn(e, code, PIECE_SRC[piece]); },
          onclick: (e) => { if (usable && e.detail === 0) tap(code); }, // keyboard; pointers go through dragIn
        }, h('img', { src: PIECE_SRC[piece], alt: '' }), hand[t] > 1 ? h('span.pocket-count', {}, hand[t]) : null);
      }));
  }

  // All moves so far, newest at the end, each with the piece that moved. Each
  // aligned pair of turns (one white, one black) sits together. In fog of war,
  // the opponent's moves are out of sight until the game is over.
  function renderHistory() {
    const at = viewing ?? states.length - 1;
    const who = viewer();
    const hadFocus = history.contains(document.activeElement); // keep keyboard users in place
    history.replaceChildren(...sans.map((text, i) => {
      const m = states[i + 1].last;
      const unseen = who && m.piece[0] !== who;
      const shownText = who ? text.replace(/[+#]$/, '') : text; // a check you can't see isn't news
      return h('li', { class: i % 2 ? 'pair-end' : '' },
        h('button.history-move', {
          type: 'button',
          'aria-current': String(i + 1 === at),
          'aria-label': `move ${i + 1}: ${unseen ? 'out of sight' : shownText}, show this position`,
          onclick: () => showPosition(i + 1),
        },
        h('span.move-num', {}, i + 1),
        unseen ? h('span.side-mark.small.unseen', { class: m.piece[0] }) : pieceMark(m.piece, 'small'),
        unseen ? '?' : withoutPieceLetter(shownText)));
    }));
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
      // A sheet over the bottom of the screen (beside the board on wide
      // screens), so the board keeps its size while you choose.
      const picker = choice('board view', VIEWS.map(([v, label]) => [v, label]), view, setView);
      foot.replaceChildren(
        h('div.view-sheet', { role: 'dialog', 'aria-label': 'board view' },
          picker.el,
          h('p.note', {}, VIEWS.find(([v]) => v === view)[2]),
          h('button.btn.wide', { type: 'button', onclick: () => { choosingView = false; render(); } }, 'done')),
        toolbar());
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
    foot.replaceChildren(toolbar());
  }

  function toolbar() {
    return h('div.toolbar', {},
      toolButton('undo', 'take back', takeBack, { disabled: !canTakeBack() }),
      // Fog of war between two players always turns to the mover.
      vsBot
        ? toolButton('flip', 'flip board', () => { flipped = !flipped; render(); })
        : fogPair ? null : toolButton('flip', 'board view', () => { choosingView = true; render(); }),
      toolButton(h('span.icon.text-icon', {}, 'a1'), 'coordinates', () => {
        coords = !coords;
        setPrefs({ coords });
        render();
      }, { 'aria-pressed': String(coords) }),
      toolButton('flag', 'resign', () => { confirmingResign = true; render(); }, { disabled: curtain }));
  }

  function onKey(e) {
    if (curtain) return;
    if (e.key === 'Escape' && choosingView) {
      choosingView = false;
      render();
    } else if (e.key === 'Escape' && confirmingResign) {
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
      clearTimeout(flashTimer);
      cancelTurn();
      stopBot(); // resumes when you come back
    },
  };
}

// Material on the board, plus in crazyhouse the pieces in hand: `side`'s
// total less the other side's, in pawns.
function materialLead(s, side) {
  let diff = 0;
  for (const p of s.board) if (p) diff += (p[0] === side ? 1 : -1) * POINTS[p[1]];
  if (s.hands) for (const t of HAND_TYPES) diff += (s.hands[side][t] - s.hands[other(side)][t]) * POINTS[t];
  return diff;
}

// What `side` has taken less what it has lost, in pawns.
function captureLead(states, side) {
  let diff = 0;
  for (const s of states) {
    const m = s.last;
    if (m?.captured) diff += (m.piece[0] === side ? 1 : -1) * POINTS[m.captured[1]];
  }
  return diff;
}

// Captured pieces, one of each kind with a count: "♟×3 ♞", so a long list
// still fits.
function capturedList(pieces) {
  const kinds = [...new Set(pieces)];
  const label = kinds.map((p) => {
    const n = pieces.filter((x) => x === p).length;
    return n + ' ' + PIECE_NAMES[p[1]] + (n > 1 ? 's' : '');
  }).join(', ');
  return h('span.captured', { 'aria-label': 'captured: ' + (label || 'nothing') }, kinds.map((p) => {
    const n = pieces.filter((x) => x === p).length;
    return h('span.cap', {}, h('img', { src: PIECE_SRC[p], alt: '' }), n > 1 ? h('span.cap-count', {}, '×' + n) : null);
  }));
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

// "knight to c6" / "pawn to e5, taking a bishop" / "dropped a knight on f3":
// for people who don't read notation.
function inWords(m) {
  if (m.drop) return 'dropped a ' + PIECE_NAMES[m.piece[1]] + ' on ' + squareName(m.to);
  const what = m.castle ? 'castled' : PIECE_NAMES[m.piece[1]] + ' to ' + squareName(m.to);
  return what + (m.captured ? ', taking a ' + PIECE_NAMES[m.captured[1]] : '');
}
