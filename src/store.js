// Saved games and preferences, kept in this browser's localStorage.
// Storage can be missing or full (private mode), so every access is guarded
// and the app works without it, just without memory between visits.
//
// Only the newest MAX_GAMES games are kept. A game record:
//   { id, started, opponent: 'friend' | 'bot', botSide, level, view (friend games),
//     variant: a key of VARIANTS in engine.js (missing in older games: standard),
//     start: a Chess960 position number, or null for the usual back rank,
//     clock: { base, inc } | null and times: { w, b } (ms left; clocked games),
//     moves: [[from, to], ...], result: null | { winner, reason },
//     reviewedWith: string | undefined, // review version and engine commit (review.js)
//     evals: [{ score, playedScore, best, depth, provisional, settled, pass, reach? }] | undefined }

const GAMES = 'tmchess.games';
const PREFS = 'tmchess.prefs';
const MAX_GAMES = 40;

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not saved. The game still plays.
  }
}

// In-memory copy, so a game survives moving between screens even when
// storage is unavailable.
let games = read(GAMES, []);

export function listGames() {
  return games.slice().sort((a, b) => b.started - a.started);
}

export function getGame(id) {
  return games.find((g) => g.id === id) || null;
}

export function saveGame(game) {
  games = [game, ...games.filter((g) => g.id !== game.id)].sort((a, b) => b.started - a.started).slice(0, MAX_GAMES);
  write(GAMES, games);
}

export function newGame(setup) {
  const game = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    started: Date.now(),
    opponent: setup.opponent,
    botSide: setup.opponent === 'bot' ? setup.botSide : null,
    level: setup.opponent === 'bot' ? setup.level : null,
    view: setup.opponent === 'friend' ? setup.view : null,
    variant: setup.variant || 'standard',
    start: setup.start ?? null,
    // { base, inc } in ms, and each side's time left (see clock.js).
    clock: setup.clock || null,
    times: setup.clock ? { w: setup.clock.base, b: setup.clock.base } : null,
    moves: [],
    result: null,
  };
  saveGame(game);
  return game;
}

export function unfinishedGame() {
  return listGames().find((g) => !g.result) || null;
}

const DEFAULT_PREFS = {
  coords: true,
  learnSeen: false, // opened how to play (home stops pointing newcomers to it)
  setup: { opponent: 'bot', you: 'w', level: 'normal', view: 'turn', clock: 'none', variant: 'standard', start: 'usual' },
};

// Kept in memory as well, so a change holds for this visit even if storage fails.
let prefs = (() => {
  const saved = read(PREFS, {});
  return { ...DEFAULT_PREFS, ...saved, setup: { ...DEFAULT_PREFS.setup, ...saved.setup } };
})();

export function getPrefs() {
  return prefs;
}

export function setPrefs(patch) {
  prefs = { ...prefs, ...patch };
  write(PREFS, prefs);
}
