// Screenshot every screen and state of the app, for design review.
//
// Usage: node tools/screenshots.mjs <outDir> [baseUrl=http://localhost:5173/]
//
// Drives headless Chrome over the DevTools protocol (no extra packages).
// Saved games are generated here with the real engine and written into the
// page's localStorage, so states like "in check" or "game over" are exact.

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { initialState, makeMove, legalMoves, isInCheck, sideAt, runPosition } from '../src/engine.js';
import { chooseMove } from '../src/search.js';

const outDir = process.argv[2];
const base = process.argv[3] || 'http://localhost:5173/';
if (!outDir) throw new Error('usage: node tools/screenshots.mjs <outDir> [baseUrl]');
mkdirSync(outDir, { recursive: true });

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9333;

// ---------- Game records ----------

// Seeded random so the screenshots are the same every run.
function rng(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function playGame({ plies, stop, seed = 7 }) {
  const random = rng(seed);
  let s = initialState();
  const moves = [];
  while (!s.winner && moves.length < plies) {
    if (stop?.(s, moves)) break;
    const m = chooseMove(s, 'easy', random) || legalMoves(s)[0];
    moves.push([m.from, m.to]);
    s = makeMove(s, m);
  }
  return { moves, state: s };
}

// A game still in progress after `plies` moves.
function ongoing(plies, seed) {
  for (;; seed++) {
    const { moves, state } = playGame({ plies, seed });
    if (!state.winner && moves.length === plies) return moves;
  }
}

function record(id, moves, extra = {}) {
  return { id, started: Date.now() - 3600e3, opponent: 'bot', botSide: 'b', level: 'normal', moves, result: null, ...extra };
}

// A game where White (you) is to move, in check, on the first of two moves.
function checkGame() {
  for (let seed = 1; seed < 400; seed++) {
    const { moves, state } = playGame({
      plies: 60, seed,
      stop: (s) => s.ply > 6 && sideAt(s.ply) === 'w' && isInCheck(s.board, 'w') && runPosition(s.ply) === 1,
    });
    if (!state.winner && isInCheck(state.board, 'w') && sideAt(state.ply) === 'w') return moves;
  }
  return playGame({ plies: 20 }).moves;
}

const finished = playGame({ plies: 200, seed: 3 });
const fin = record('finished', finished.moves, {
  result: { winner: finished.state.winner || 'draw', reason: finished.state.reason || 'move limit' },
});
const midgame = record('midgame', ongoing(14, 5), { started: Date.now() - 600e3 });
const check = record('check', checkGame(), { started: Date.now() - 300e3 });
// A 5 min + 3 s clock with Black low on time.
const clocked = { clock: { base: 300_000, inc: 3_000 }, times: { w: 187_000, b: 14_600 } };
const friend = record('friend', ongoing(9, 9), { opponent: 'friend', botSide: null, level: null, started: Date.now() - 900e3 });

// ---------- Chrome ----------

const profile = mkdtempSync(join(tmpdir(), 'tmchess-shots-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });

async function connect() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(200);
  }
  throw new Error('Chrome did not start');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, nextId = 1;
const pending = new Map();
function send(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

const VIEWPORTS = {
  phone: { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
  small: { width: 375, height: 667, deviceScaleFactor: 2, mobile: true },
  desktop: { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
};

async function setup({ viewport = 'phone', dark = false, storage }) {
  await send('Emulation.setDeviceMetricsOverride', VIEWPORTS[viewport]);
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
  await send('Page.navigate', { url: base });
  await sleep(600);
  await evaluate(`localStorage.clear(); ${storage ? `Object.entries(${JSON.stringify(storage)}).forEach(([k, v]) => localStorage.setItem(k, JSON.stringify(v)));` : ''} true`);
}

// A fresh page load each time (the query string changes), so the app reads
// the storage written by setup().
let loads = 0;
async function open(hash, wait = 800) {
  await send('Page.navigate', { url: `${base}?load=${++loads}#/${hash}` });
  await sleep(wait);
}

async function shot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(outDir, name + '.png'), Buffer.from(data, 'base64'));
  console.log('saved', name);
}

// Helpers that run in the page.
const PAGE = `
  window.$btn = (t) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === t);
  window.$cell = (n) => [...document.querySelectorAll('.table .sq')].find((c) => c.getAttribute('aria-label').split(',')[0] === n);
  window.$right = (a, b) => { const c = (el) => { const r = el.getBoundingClientRect(); return { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerId: 1, button: 2 }; }; a.dispatchEvent(new PointerEvent('pointerdown', c(a))); b.dispatchEvent(new PointerEvent('pointerup', c(b))); };
  window.$tap = (el) => { const r = el.getBoundingClientRect(); const o = { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerId: 1, button: 0 }; el.dispatchEvent(new PointerEvent('pointerdown', o)); el.dispatchEvent(new PointerEvent('pointerup', o)); };
  true`;

const seen = { coords: true, introSeen: true, setup: { opponent: 'bot', you: 'w', level: 'normal' } };

// ---------- Scenarios ----------

async function run() {
  ws = new WebSocket(await connect());
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    }
  };
  await send('Page.enable');
  await send('Runtime.enable');

  // First visit: the lessons.
  await setup({});
  await open('', 2900);
  await shot('01-learn-take-the-king');
  for (const [i, name] of [[1, 'turn-order'], [2, 'check-in-between'], [3, 'kings-apart'], [4, 'no-ending-close'], [5, 'everything-else']]) {
    await evaluate(`[...document.querySelectorAll('.dot')][${i}].click(); true`);
    await sleep(3600);
    await shot(`0${i + 1}-learn-${name}`);
  }

  // Home: empty, then with games.
  await setup({ storage: { 'tmchess.prefs': seen } });
  await open('');
  await shot('10-home-new-player');
  await setup({ storage: { 'tmchess.prefs': seen, 'tmchess.games': [midgame, fin, friend] } });
  await open('');
  await shot('11-home-with-unfinished-game');

  await open('new');
  await shot('12-new-game-bot');
  await evaluate(`${PAGE}; $btn('a friend').click(); true`);
  await shot('13-new-game-friend');

  // Playing against the bot.
  await setup({ storage: { 'tmchess.prefs': seen, 'tmchess.games': [record('fresh', [])] } });
  await open('play/fresh');
  await shot('20-play-start');
  await evaluate(`${PAGE}; $tap($cell('g1')); true`);
  await sleep(200);
  await shot('21-play-knight-selected');
  await evaluate(`${PAGE}; $tap($cell('f3')); true`);
  await sleep(250);
  await shot('22-play-bot-thinking');
  await evaluate(`${PAGE}; $tap($cell('e2')); $tap($cell('e4')); true`);
  await sleep(300); // past any piece still sliding (180 ms)
  await shot('22b-play-premove-while-bot-thinks');
  await sleep(3500);
  await shot('23-play-after-bot-double-move');
  await evaluate(`document.querySelectorAll('.history-move')[0].click(); true`);
  await sleep(300);
  await shot('23b-play-looking-back-at-move-1');
  await evaluate(`document.querySelector('.back-to-game').click(); true`);
  await sleep(300);
  await evaluate(`${PAGE}; $tap($cell('a8')); true`);
  await sleep(150);
  await shot('24-play-tapped-opponent-piece');

  await setup({ storage: { 'tmchess.prefs': seen, 'tmchess.games': [check] } });
  await open('play/check');
  await shot('25-play-in-check-first-of-two');

  await setup({ storage: { 'tmchess.prefs': seen, 'tmchess.games': [midgame] } });
  await open('play/midgame');
  await evaluate(`${PAGE}; $btn('resign').click(); true`);
  await sleep(150);
  await shot('26-play-resign-confirm');
  await evaluate(`${PAGE}; [...document.querySelectorAll('.btn')].find((b) => b.textContent === 'resign').click(); true`);
  await sleep(200);
  await shot('27-play-game-over');

  await setup({ storage: { 'tmchess.prefs': { ...seen, coords: false }, 'tmchess.games': [friend] } });
  await open('play/friend');
  await shot('28-play-friend-no-coordinates');
  await evaluate(`${PAGE}; $btn('board view').click(); true`); // opens the board-view picker
  await sleep(200);
  await shot('29-play-friend-view-picker');

  // Two players, face to face and turning to the mover.
  // Ply 13 is Black's (13 = 1101 in binary: three 1-bits).
  const blackToMove = (seed) => ongoing(13, seed);
  await setup({ storage: { 'tmchess.prefs': seen, 'tmchess.games': [{ ...friend, id: 'mirror', view: 'mirror', moves: blackToMove(11), ...clocked }] } });
  await open('play/mirror');
  await shot('29b-play-friend-face-to-face');
  await evaluate(`${PAGE}; $tap($cell('a1')); true`);
  await sleep(200);
  await shot('29c-play-friend-face-to-face-message-for-far-player');
  await setup({ storage: { 'tmchess.prefs': seen, 'tmchess.games': [{ ...friend, id: 'turn', view: 'turn', moves: blackToMove(21), ...clocked }] } });
  await open('play/turn');
  await shot('29d-play-friend-board-turned-to-black');

  // Review.
  await setup({ storage: { 'tmchess.prefs': seen, 'tmchess.games': [fin] } });
  await open('review/finished', 1500);
  await shot('30-review-analysing');
  await sleep(Math.min(60000, fin.moves.length * 330 + 2000));
  await shot('31-review-start-position');
  await evaluate(`${PAGE}; const b = [...document.querySelectorAll('.move')].find((m) => m.querySelector('[data-kind="blunder"],[data-kind="mistake"]')); (b || document.querySelectorAll('.move')[5]).click(); true`);
  await sleep(400);
  await shot('32-review-a-mistake');
  await evaluate(`${PAGE}; $right($cell('e2'), $cell('e4')); $right($cell('d5'), $cell('d5')); true`);
  await sleep(100);
  await shot('32b-review-drawn-arrow-and-circle');
  await evaluate(`${PAGE}; $btn('end').click(); true`);
  await sleep(400);
  await shot('33-review-final-position');
  const evals = await evaluate(`JSON.parse(localStorage.getItem('tmchess.games'))[0].evals`);
  fin.evals = evals;

  await setup({ storage: { 'tmchess.prefs': seen, 'tmchess.games': [midgame, fin, friend, check] } });
  await open('games');
  await shot('40-past-games');

  // Small phone.
  await setup({ viewport: 'small', storage: { 'tmchess.prefs': seen, 'tmchess.games': [midgame, fin] } });
  await open('');
  await shot('50-small-home');
  await open('play/midgame');
  await shot('51-small-play');
  await open('review/finished', 1200);
  await shot('52-small-review');
  await open('learn', 2300);
  await evaluate(`[...document.querySelectorAll('.dot')][3].click(); true`);
  await sleep(2300);
  await shot('53-small-learn');
  await setup({ viewport: 'small', storage: { 'tmchess.prefs': { ...seen, setup: { opponent: 'friend', view: 'turn', clock: '3+2' } } } });
  await open('new');
  await shot('54-small-new-game-friend-with-clock');

  // Desktop.
  await setup({ viewport: 'desktop', storage: { 'tmchess.prefs': seen, 'tmchess.games': [midgame, fin] } });
  await open('');
  await shot('60-desktop-home');
  await open('play/midgame');
  await shot('61-desktop-play');
  await open('review/finished', 1200);
  await shot('62-desktop-review');

  // Dark mode.
  await setup({ dark: true, storage: { 'tmchess.prefs': seen, 'tmchess.games': [midgame, fin] } });
  await open('');
  await shot('70-dark-home');
  await open('play/midgame');
  await shot('71-dark-play');
  await open('review/finished', 1200);
  await shot('72-dark-review');
}

try {
  await run();
} finally {
  ws?.close();
  chrome.kill();
}
