import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Which commit this build is, for the hidden #/build page (the deploy
// checks out full history so the engine's last commit can be found). Local builds with
// uncommitted changes say so ("+ local changes").
function git(cmd) {
  try { return execSync('git ' + cmd, { cwd: fileURLToPath(new URL('.', import.meta.url)), stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; }
}
// The engine (rules, search, grading, review jobs): its last commit, so the
// build page can say which engine is running without a hand-bumped number.
const ENGINE_FILES = 'src/engine.js src/search.js src/classify.js src/jobs.js src/worker.js';
const BUILD = {
  commit: git('rev-parse HEAD'),
  engine: git('log -1 --format=%H -- ' + ENGINE_FILES),
  engineDate: git('log -1 --format=%cI -- ' + ENGINE_FILES),
  // The engine files' contents, so saved reviews are redone after any engine
  // change, committed or not. (The dev server reads them once, at start: restart
  // it after editing the engine.)
  engineHash: createHash('sha1').update(ENGINE_FILES.split(' ').map((f) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8')).join('\0')).digest('hex').slice(0, 12),
  date: git('log -1 --format=%cI'),
  dirty: git('status --porcelain') !== '',
  // Only the deploy builds on GitHub Actions; anything else is a local build,
  // whose commit may not be on GitHub.
  local: process.env.GITHUB_ACTIONS !== 'true',
  built: new Date().toISOString(),
};

// Relative asset paths so the build works from any folder (for example a GitHub Pages project URL).
export default defineConfig({
  base: './',
  define: { __BUILD__: JSON.stringify(BUILD) },
});
