// A developer page, linked from nowhere: open #/build to see which commit the
// running site was built from.

import { h } from '../ui/dom.js';
import { topBar } from '../ui/layout.js';
import { back } from '../router.js';
import { REVIEW_VERSION } from './review.js';

const REPO = 'https://github.com/joelscoville/thue-morse-chess';
/* global __BUILD__ */
const BUILD = typeof __BUILD__ === 'object' ? __BUILD__ : {};

// "2026-11-30 21:44" in the viewer's time zone.
const when = (iso) => {
  const d = new Date(iso);
  if (!iso || isNaN(d)) return 'unknown';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const link = (sha) => (sha ? h('a', { href: REPO + '/commit/' + sha }, sha.slice(0, 7)) : 'unknown');

export default function build() {
  const row = (label, ...value) => h('p', {}, h('strong', {}, label + ' '), ...value);
  return {
    el: h('section.screen.build', {},
      topBar({ title: 'build', onBack: () => back() }),
      h('div.screen-body', {},
        BUILD.local ? h('p', {}, h('strong', {}, 'local build'), ': its commit may not be on GitHub') : null,
        row('commit', link(BUILD.commit), BUILD.dirty ? ' + local changes' : '', ' · ', when(BUILD.date)),
        // The last commit that changed the engine: changes only when the engine does.
        row('engine', link(BUILD.engine), ' · ', when(BUILD.engineDate)),
        // Bumping it makes saved reviews analyse again.
        row('saved reviews', 'v' + REVIEW_VERSION),
        row('built', when(BUILD.built)))),
  };
}
