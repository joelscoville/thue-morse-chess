// New game: pick the opponent and options, then start. Nothing happens until
// "start" is pressed.

import { h, choice } from '../ui/dom.js';
import { topBar, scrollFades } from '../ui/layout.js';
import { carousel } from '../ui/carousel.js';
import { miniBoard } from '../ui/board.js';
import { go, back } from '../router.js';
import { getPrefs, setPrefs, newGame, unfinishedGame } from '../store.js';
import { CLOCK_ROWS, clockFor } from '../clock.js';
import { VARIANTS, HILL, STANDARD_960, initialState, visibleSquares } from '../engine.js';

// Ways to show the board when two people share one device.
export const VIEWS = [
  ['turn', 'to mover', 'the board turns so whoever moves is at the bottom.'],
  ['mirror', 'face to face', 'for a phone lying flat between you: the far player’s pieces and info face them.'],
  ['fixed', 'fixed', 'white stays at the bottom.'],
];

// Bot strengths, described by what playing them is like (how each one plays
// is in LEVELS in search.js).
const LEVELS = [
  ['easy', 'easy', 'defends well but lets your mistakes go: good for getting to grips with the variant.'],
  ['normal', 'normal', 'defends as well as easy and punishes mistakes, but doesn’t chase a forced win.'],
  ['hard', 'hard', 'plays to win: finds forced wins a few moves ahead.'],
  ['expert', 'expert', 'the strongest: searches as far ahead as it can in its time.'],
];

// Variants, played on top of the Thue–Morse turn order. Each note says what
// changes (and how it meets double moves).
const VARIANT_NOTES = {
  standard: 'the rules from how to play.',
  crazyhouse: 'pieces you capture join your side: drop one on an empty square instead of moving. a piece dropped on the first of two moves can’t move on the second.',
  koth: 'also win by ending your turn with your king on one of the four centre squares.',
  fog: 'you only see the squares your pieces can reach. there is no check: any move is allowed, and taking the king wins.',
  horde: 'white has 36 pawns and no king, and wins by taking the king; black wins by taking every white piece. pawns on the first rank can move two squares.',
  racing: 'no pawns and no checks: race your king to the 8th rank. get there on the first move of a pair, and the other side has one move to get there too and draw.',
};
const C960_NOTE = 'the back rank is shuffled, the same for both sides (one of 960 setups). castle by moving the king onto its rook.';

// The variant cards: each variant from the usual back rank, then, where it
// allows one, from a Chess960 back rank. A card's value is "variant/start".
const CARDS = Object.entries(VARIANTS).flatMap(([variant, rules]) => [
  { variant, start: 'usual', title: rules.name },
  rules.allows960 && { variant, start: '960', title: variant === 'standard' ? 'chess960' : rules.name + ' + chess960' },
].filter(Boolean).map((card) => ({ ...card, value: card.variant + '/' + card.start })));

// A card's picture: the variant's starting position (a Chess960 card shows
// one of its shuffles), with what sets the variant apart marked on it.
function cardPicture({ variant, start }, shuffle) {
  const rules = VARIANTS[variant];
  const { board } = initialState({ variant, start: start === '960' ? shuffle : null });
  const seen = rules.fog ? visibleSquares(board, 'w') : null;
  return miniBoard({
    pieces: board,
    hidden: seen ? new Set(board.map((_, sq) => sq).filter((sq) => !seen[sq])) : null,
    goals: rules.hill ? new Set(HILL) : rules.race ? new Set([0, 1, 2, 3, 4, 5, 6, 7]) : null,
  });
}

// What a card's variant changes, for the note under the cards.
function cardNote({ variant, start }, vsBot) {
  return [
    variant === 'standard' && start === '960' ? null : VARIANT_NOTES[variant],
    variant === 'fog' && !vsBot ? 'pass the device between turns.' : null,
    start === '960' ? C960_NOTE : null,
  ].filter(Boolean).join(' ');
}

// A random Chess960 back rank that isn't the usual one.
const randomShuffle = () => (STANDARD_960 + 1 + Math.floor(Math.random() * 959)) % 960;
const SHUFFLE_MS = 2600;

export default function setup() {
  const saved = getPrefs().setup;

  const pictures = CARDS.map((card) => h('span.card-art', {}, cardPicture(card, randomShuffle())));
  const descriptions = CARDS.map(() => document.createTextNode(''));
  const savedCard = saved.variant + '/' + (VARIANTS[saved.variant]?.allows960 && saved.start === '960' ? '960' : 'usual');
  const variant = carousel({
    label: 'variant',
    items: CARDS.map((card, i) => ({ ...card, art: pictures[i], description: descriptions[i] })),
    value: savedCard,
    onChange: refresh,
  });
  const card = () => CARDS.find((c) => c.value === variant.value());
  const variantNote = h('p.note.variant-note');
  const variantGroup = h('div.setup-group', {}, variant.el, variantNote);

  // While a Chess960 card is chosen, its picture keeps reshuffling: each
  // game draws its own back rank.
  let shuffler = 0;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  function reshuffle() {
    clearInterval(shuffler);
    const i = CARDS.indexOf(card());
    if (CARDS[i].start !== '960' || reducedMotion.matches) return;
    shuffler = setInterval(() => pictures[i].replaceChildren(cardPicture(CARDS[i], randomShuffle())), SHUFFLE_MS);
  }
  reducedMotion.addEventListener('change', reshuffle);

  const opponent = choice('opponent', [['bot', 'the bot'], ['friend', 'a friend']], saved.opponent, refresh);
  const you = choice('you play', [['w', 'white'], ['b', 'black'], ['random', 'random']], saved.you);
  const level = choice('bot strength', LEVELS.map(([v, label]) => [v, label]), saved.level, refresh);
  const levelNote = h('p.note');
  const botOptions = h('div.setup-group', {}, you.el, level.el, levelNote);
  const view = choice('board view', VIEWS.map(([v, label]) => [v, label]), saved.view, refresh);
  const viewNote = h('p.note');
  const viewGroup = h('div.setup-group', {}, view.el, viewNote);
  const clock = choice('clock', CLOCK_ROWS, saved.clock ?? 'none', refresh);
  const clockNote = h('p.note');
  const friendOptions = h('div.setup-group', {}, viewGroup, clock.el, clockNote);

  const unfinished = unfinishedGame();
  const keepNote = unfinished
    ? h('p.note', {}, 'your unfinished game stays in past games.')
    : null;

  function refresh() {
    const vsBot = opponent.value() === 'bot';
    const v = card().variant;
    variantNote.textContent = cardNote(card(), vsBot);
    CARDS.forEach((c, i) => { descriptions[i].textContent = cardNote(c, vsBot); });
    reshuffle();
    botOptions.hidden = !vsBot;
    friendOptions.hidden = vsBot;
    // Fog of war between two players always turns the board to the mover.
    viewGroup.hidden = v === 'fog';
    viewNote.textContent = VIEWS.find(([v]) => v === view.value())[2];
    levelNote.textContent = LEVELS.find(([v]) => v === level.value())[2];
    const c = clockFor(clock.value());
    // The button says the time; the one thing it can't say is how the
    // increment meets double moves.
    clockNote.hidden = !c?.inc;
    if (c?.inc) clockNote.textContent = `+${c.inc / 1000} s after every move, so twice for a double move.`;
  }
  refresh();

  function start() {
    const picked = {
      opponent: opponent.value(), you: you.value(), level: level.value(), view: view.value(), clock: clock.value(),
      variant: card().variant, start: card().start,
    };
    setPrefs({ setup: picked });
    const yourSide = picked.you === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : picked.you;
    const c960 = VARIANTS[picked.variant].allows960 && picked.start === '960';
    const game = newGame({
      variant: picked.variant,
      start: c960 ? Math.floor(Math.random() * 960) : null,
      opponent: picked.opponent,
      botSide: yourSide === 'w' ? 'b' : 'w',
      level: picked.level,
      view: picked.variant === 'fog' ? 'turn' : picked.view,
      clock: picked.opponent === 'friend' ? clockFor(picked.clock) : null,
    });
    // Replace this screen in history: going back from the game should not
    // land on a setup form that has already been used.
    go('play/' + game.id, { replace: true });
  }

  const el = h('section.screen.setup', {},
    topBar({ title: 'new game', onBack: () => back('') }),
    scrollFades(h('div.screen-body.scroll', {}, variantGroup, opponent.el, botOptions, friendOptions)),
    h('footer.screen-foot', {},
      keepNote,
      h('button.btn.primary.wide', { type: 'button', onclick: start }, 'start')));
  return {
    el,
    leave() {
      clearInterval(shuffler);
      reducedMotion.removeEventListener('change', reshuffle);
    },
  };
}
