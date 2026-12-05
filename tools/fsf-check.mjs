// Game review against an outside reference: Fairy-Stockfish.
//
//   node tools/fsf-check.mjs [--games 10] [--variants racing,koth] [--threads 8] [--out fsf-out] [--nodes 1000000]
//
// Fairy-Stockfish can't play the Thue–Morse turn order, but with alternating
// turns (setAlternatingTurns) our rules are normal chess and its variants, so
// it becomes a known-good reference for our evaluation and search. Fog of war
// has no counterpart there and is left out.
//
//  1. Rules: in positions from random games, our legal moves must equal
//     Fairy-Stockfish's (under-promotions aside: ours always queen). Any
//     difference is printed and stops the run, since the rest would be
//     comparing different games.
//  2. Games: bots (hard vs normal, sides swapped) play --games per variant.
//  3. Both review every position: ours with the app's review job, Fairy-
//     Stockfish with --nodes per search (best move, and the played move).
//  4. Report per variant: how often the grades agree (its scores put through
//     our grading, scaled to our score sizes per variant), how often they're
//     2+ levels apart, our blunders/mistakes it calls fine, and its
//     blunders/mistakes we call fine.
//
// Needs `fairy-stockfish` on the PATH (Homebrew: brew install fairy-stockfish).
// Results go to --out (games.json, ours.json, theirs.json), and a run picks up
// where an earlier one into the same folder stopped, as long as the engine
// files and the settings are the same (run.json records them; otherwise it
// stops and asks for a new folder, so results from different code never mix).

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { createHash } from 'node:crypto';
import * as E from '../src/engine.js';
import { chooseMove, isMateScore, MATE } from '../src/search.js';
import { gradeMoves } from '../src/classify.js';
import { replies } from '../src/jobs.js';

E.setAlternatingTurns(true);

const FSF_VARIANT = { standard: 'chess', crazyhouse: 'crazyhouse', koth: 'kingofthehill', horde: 'horde', racing: 'racingkings' };
const CHECKED = ['standard', 'standard960', 'crazyhouse', 'koth', 'horde', 'racing']; // fog of war has no counterpart

const sqName = (i) => 'abcdefgh'[i % 8] + (8 - (i >> 3));
function uciMove(state, [from, to]) {
  if (E.isDrop(from)) return E.HAND_TYPES[from - E.DROP].toUpperCase() + '@' + sqName(to);
  const p = state.board[from];
  return sqName(from) + sqName(to) + (p[1] === 'p' && (to >> 3 === 0 || to >> 3 === 7) ? 'q' : '');
}

// A FEN for our position (Chess960 starts need one; castling as rook files).
function fen(state) {
  const rows = [];
  for (let r = 0; r < 8; r++) {
    let row = '', empty = 0;
    for (let c = 0; c < 8; c++) {
      const p = state.board[r * 8 + c];
      if (!p) { empty++; continue; }
      if (empty) { row += empty; empty = 0; }
      row += p[0] === 'w' ? p[1].toUpperCase() : p[1];
    }
    rows.push(row + (empty || ''));
  }
  let castle = '';
  for (const side of ['w', 'b']) for (const wing of ['k', 'q']) {
    const sq = state.castle?.[side]?.[wing];
    if (sq != null) castle += (side === 'w' ? 'ABCDEFGH' : 'abcdefgh')[sq % 8];
  }
  let hand = '';
  if (state.hands) {
    for (const side of ['w', 'b']) for (const t of E.HAND_TYPES) hand += (side === 'w' ? t.toUpperCase() : t).repeat(state.hands[side][t]);
    hand = '[' + hand + ']';
  }
  return rows.join('/') + hand + ' ' + E.sideAt(state.ply) + ' ' + (castle || '-') + ' - 0 1';
}

class Fsf {
  constructor() {
    this.p = spawn('fairy-stockfish', [], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.buf = '';
    this.waiter = null;
    this.p.stdout.on('data', (d) => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        this.waiter?.(line);
      }
    });
  }
  send(s) { this.p.stdin.write(s + '\n'); }
  // Send `cmd` and collect lines until one matches `end`.
  ask(cmd, end) {
    return new Promise((done) => {
      const lines = [];
      this.waiter = (l) => { lines.push(l); if (end.test(l)) { this.waiter = null; done(lines); } };
      this.send(cmd);
    });
  }
  async start() {
    await this.ask('uci', /^uciok/);
    this.send('setoption name Threads value 1');
    this.send('setoption name Hash value 128');
    await this.ask('isready', /^readyok/);
  }
  async game(setup) {
    this.send(`setoption name UCI_Variant value ${FSF_VARIANT[setup.variant]}`);
    this.send(`setoption name UCI_Chess960 value ${setup.start != null}`);
    this.send('ucinewgame');
    await this.ask('isready', /^readyok/);
  }
  position(startFen, moves) {
    this.send(`position ${startFen ? 'fen ' + startFen : 'startpos'}${moves.length ? ' moves ' + moves.join(' ') : ''}`);
  }
  async legal() {
    const lines = await this.ask('go perft 1', /^Nodes searched/);
    return lines.filter((l) => /^[A-Za-z0-9@]+: \d+$/.test(l)).map((l) => l.split(':')[0]);
  }
  // The score from the side to move's view, as { cp } or { mate }.
  async search(nodes, only) {
    const lines = await this.ask(`go nodes ${nodes}${only ? ' searchmoves ' + only : ''}`, /^bestmove/);
    let score = null, any = null;
    for (const l of lines) {
      const m = l.match(/ score (cp|mate) (-?\d+)/);
      if (!m) continue;
      any = { [m[1]]: +m[2] };
      if (/ pv /.test(l) && !/ (lower|upper)bound/.test(l)) score = any;
    }
    return { score: score ?? any, best: lines.at(-1).split(' ')[1] };
  }
  quit() { this.send('quit'); }
}

// Its score, in our units from White's view (mate scores as MATE minus the ply).
function ours(score, state) {
  let v;
  if (score.mate != null) {
    const plies = score.mate > 0 ? 2 * score.mate - 1 : -2 * score.mate;
    v = (score.mate > 0 ? 1 : -1) * (MATE - (state.ply + plies));
  } else v = score.cp;
  return E.sideAt(state.ply) === 'w' ? v : -v;
}

// ---------- Workers: one game at a time ----------

if (!isMainThread) {
  const { task, game, nodes } = workerData;
  if (task === 'ours') {
    const evals = [];
    for (const msg of replies({ type: 'review', moves: game.moves, setup: game.setup })) {
      if (msg.index != null) { const { index, ...e } = msg; evals[index] = e; }
    }
    parentPort.postMessage(evals);
  } else if (task === 'theirs') {
    const fsf = new Fsf();
    await fsf.start();
    const states = E.replay(game.moves, game.setup);
    const startFen = game.setup.start != null ? fen(states[0]) : null;
    await fsf.game(game.setup);
    const ucis = game.moves.map((m, i) => uciMove(states[i], m));
    const evals = [];
    for (let i = 0; i < game.moves.length; i++) {
      fsf.position(startFen, ucis.slice(0, i));
      const best = await fsf.search(nodes);
      const played = best.best === ucis[i] ? best : await fsf.search(nodes, ucis[i]);
      evals.push({ score: ours(best.score, states[i]), playedScore: ours(played.score, states[i]) });
    }
    fsf.quit();
    parentPort.postMessage(evals);
  }
} else {
  await main();
}

// ---------- Main ----------

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function seeded(seed) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}

async function rulesCheck(variants) {
  const fsf = new Fsf();
  await fsf.start();
  const rand = seeded(99);
  let checked = 0;
  for (const v of variants) {
    for (let g = 0; g < 4; g++) {
      const setup = { variant: v.replace('960', ''), start: v.endsWith('960') ? Math.floor(rand() * 960) : null };
      let s = E.initialState(setup);
      const startFen = setup.start != null ? fen(s) : null;
      await fsf.game(setup);
      const moves = [];
      while (!s.winner && moves.length < 100) {
        fsf.position(startFen, moves);
        const theirs = new Set((await fsf.legal()).filter((m) => !/[nbr]$/.test(m)));
        const legal = E.legalMoves(s);
        const mine = new Set(legal.map((m) => uciMove(s, [m.from, m.to])));
        checked++;
        const onlyTheirs = [...theirs].filter((m) => !mine.has(m)), onlyOurs = [...mine].filter((m) => !theirs.has(m));
        if (onlyTheirs.length || onlyOurs.length) {
          fsf.quit();
          throw new Error(`rules differ in ${v} at ${fen(s)}: only Fairy-Stockfish ${onlyTheirs.join(' ')}, only ours ${onlyOurs.join(' ')}`);
        }
        if (!legal.length) break;
        const m = legal[Math.floor(rand() * legal.length)];
        moves.push(uciMove(s, [m.from, m.to]));
        s = E.makeMove(s, m);
      }
    }
  }
  fsf.quit();
  console.log(`rules: ${checked} positions, our legal moves match Fairy-Stockfish's`);
}

function play(variants, perVariant) {
  const rand = seeded(12345);
  const games = [];
  for (const v of variants) for (let g = 0; g < perVariant; g++) {
    const setup = { variant: v.replace('960', ''), start: v.endsWith('960') ? Math.floor(rand() * 960) : null };
    let s = E.initialState(setup);
    const moves = [];
    const level = g % 2 ? { w: 'normal', b: 'hard' } : { w: 'hard', b: 'normal' };
    while (!s.winner && moves.length < 100) {
      const m = chooseMove(s, level[E.sideAt(s.ply)], rand);
      if (!m) break;
      moves.push([m.from, m.to]);
      s = E.makeMove(s, m);
    }
    games.push({ id: `${v}-${g}`, variant: v, setup, moves });
  }
  return games;
}

// Run `task` for every game not yet in `file`, `threads` at a time, saving as each finishes.
async function each(task, games, file, threads, nodes) {
  const done = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const todo = games.filter((g) => !done[g.id]);
  let next = 0, finished = 0;
  async function lane() {
    while (next < todo.length) {
      const game = todo[next++];
      const t0 = Date.now();
      const evals = await new Promise((ok, fail) => {
        const w = new Worker(new URL(import.meta.url), { workerData: { task, game, nodes } });
        w.once('message', ok);
        w.once('error', fail);
      });
      done[game.id] = { evals, ms: Date.now() - t0 };
      writeFileSync(file, JSON.stringify(done));
      console.log(`${task}: ${game.id} (${++finished}/${todo.length}) ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    }
  }
  await Promise.all(Array.from({ length: threads }, lane));
  return done;
}

function report(games, mine, theirs) {
  const LEVEL = { brilliant: 0, best: 0, forced: 0, excellent: 1, good: 2, inaccuracy: 3, mistake: 4, blunder: 5 };
  // Its scores run on a different scale per variant (crazyhouse's far larger):
  // scale them by the ratio of typical sizes, outside mate scores.
  const sizes = {};
  for (const g of games) {
    const z = (sizes[g.variant] ||= { o: [], t: [] });
    mine[g.id].evals.forEach((e, i) => {
      const t = theirs[g.id].evals[i];
      if (!t || isMateScore(e.score) || isMateScore(t.score)) return;
      z.o.push(Math.abs(e.score));
      z.t.push(Math.abs(t.score));
    });
  }
  const median = (x) => x.sort((a, b) => a - b)[x.length >> 1] || 1;
  const rows = {};
  for (const g of games) {
    const k = median(sizes[g.variant].t) / median(sizes[g.variant].o);
    const scaled = theirs[g.id].evals.map((e) => ({ ...e, score: isMateScore(e.score) ? e.score : e.score / k, playedScore: isMateScore(e.playedScore) ? e.playedScore : e.playedScore / k }));
    const states = E.replay(g.moves, g.setup);
    const a = gradeMoves(states, mine[g.id].evals), b = gradeMoves(states, scaled);
    const r = (rows[g.variant] ||= { moves: 0, same: 0, off2: 0, falseBad: 0, oursBad: 0, missed: 0, theirsBad: 0, ms: 0, games: 0 });
    r.ms += mine[g.id].ms;
    r.games++;
    for (let i = 0; i < g.moves.length; i++) {
      const x = LEVEL[a[i]?.kind], y = LEVEL[b[i]?.kind];
      if (x == null || y == null) continue;
      r.moves++;
      if (x === y) r.same++;
      if (Math.abs(x - y) >= 2) r.off2++;
      if (x >= 4) { r.oursBad++; if (y <= 2) r.falseBad++; }
      if (y >= 4) { r.theirsBad++; if (x <= 2) r.missed++; }
    }
  }
  const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '-');
  console.log('\nvariant       moves  same  off 2+  ours bad, it says fine  its bad, we say fine  review s/game');
  for (const [v, r] of Object.entries(rows)) {
    console.log(v.padEnd(13), String(r.moves).padStart(5), pct(r.same, r.moves).padStart(5), pct(r.off2, r.moves).padStart(7),
      `${r.falseBad}/${r.oursBad}`.padStart(24), `${r.missed}/${r.theirsBad}`.padStart(21), String(Math.round(r.ms / r.games / 1000)).padStart(14));
  }
}

async function main() {
  const variants = arg('variants', CHECKED.join(',')).split(',');
  const perVariant = Number(arg('games', 10));
  const threads = Number(arg('threads', Math.max(1, cpus().length / 2)));
  const nodes = Number(arg('nodes', 1_000_000));
  const out = arg('out', 'fsf-out');
  mkdirSync(out, { recursive: true });
  const engineFiles = ['engine.js', 'search.js', 'classify.js', 'jobs.js'].map((f) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8'));
  const run = { engine: createHash('sha1').update(engineFiles.join('\0')).digest('hex'), variants, perVariant, nodes };
  const runFile = out + '/run.json';
  const results = ['games.json', 'ours.json', 'theirs.json'].some((f) => existsSync(out + '/' + f));
  const same = existsSync(runFile) && readFileSync(runFile, 'utf8') === JSON.stringify(run);
  if (results && !same) throw new Error(`${out} holds results from other engine code or settings: use a new --out`);
  writeFileSync(runFile, JSON.stringify(run));

  await rulesCheck(variants);
  const gamesFile = out + '/games.json';
  let games = existsSync(gamesFile) ? JSON.parse(readFileSync(gamesFile, 'utf8')) : null;
  if (!games) {
    games = play(variants, perVariant);
    writeFileSync(gamesFile, JSON.stringify(games));
  }
  games = games.filter((g) => variants.includes(g.variant));
  console.log(`games: ${games.length}`);
  const mine = await each('ours', games, out + '/ours.json', threads, nodes);
  const theirs = await each('theirs', games, out + '/theirs.json', threads, nodes);
  report(games, mine, theirs);
}
