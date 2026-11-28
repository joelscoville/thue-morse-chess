// Chess clocks for two-player games: each side has a time bank that runs while
// it is that side's move and gets an increment after each move it makes (both
// moves of a double move earn one). Run out and you lose.

// The time controls offered, one row per speed (none, bullet, blitz, rapid).
// A key is "minutes+seconds added per move"; "none" plays without a clock.
export const CLOCK_ROWS = [
  [['none', 'no clock']],
  [['1+0', '1 min'], ['1+1', '1 + 1'], ['2+1', '2 + 1']],
  [['3+0', '3 min'], ['3+2', '3 + 2'], ['5+0', '5 min']],
  [['10+0', '10 min'], ['10+5', '10 + 5'], ['15+10', '15 + 10']],
];
const KEYS = CLOCK_ROWS.flat().map(([k]) => k);

// { base, inc } in ms for an offered key; null for "none" or anything else.
export function clockFor(key) {
  if (!KEYS.includes(key) || key === 'none') return null;
  const [min, sec] = key.split('+').map(Number);
  return { base: min * 60_000, inc: sec * 1000 };
}

// "5 min" or "3 + 2", as on the buttons.
export const clockLabel = ({ base, inc }) => (inc ? `${base / 60_000} + ${inc / 1000}` : `${base / 60_000} min`);

export const LOW_TIME_MS = 20_000;

// 4:05, then 0:19 below a minute, then 9.4 below ten seconds.
export function formatClock(ms) {
  const t = Math.max(0, ms);
  if (t < 10_000) return (Math.floor(t / 100) / 10).toFixed(1);
  const s = Math.ceil(t / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
