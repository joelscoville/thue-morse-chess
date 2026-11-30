// A chess board of any size (8×8 for play, smaller for the rules lessons).
//
// Squares are numbered like the engine: 0 is the top-left square from White's
// side (a8 on 8×8), counting along each rank. `flipped` only changes how the
// board is drawn, never the square numbers.
//
// The board knows nothing about the rules. It draws what `update(view)` gives
// it and reports input through callbacks:
//   onTap(sq)            a square was tapped or clicked (or Enter on a square)
//   onDrop(from, to)     a piece was dragged from one square to another
//   canDrag(sq)          may the piece on sq be picked up?
// A piece can also be dragged in from outside the board (a crazyhouse
// pocket): see dragIn.

import { h } from './dom.js';

const PIECE_FILES = import.meta.glob('../pieces/*.svg', { eager: true, query: '?url', import: 'default' });
export const PIECE_SRC = {};
for (const [path, url] of Object.entries(PIECE_FILES)) {
  PIECE_SRC[path.slice(-6, -4).toLowerCase()] = url; // '../pieces/wN.svg' -> 'wn'
}

const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

// A piece on a light tile, like a square of the board, so it reads the same in
// light and dark mode. Move lists show the piece that moved; player bars and
// the turn strip mark a side with its pawn (sideMark).
export function pieceMark(piece, size = '') {
  return h('span.side-mark', { class: [piece[0], size].join(' ') }, h('img', { src: PIECE_SRC[piece], alt: '' }));
}
export const sideMark = (side, size = '') => pieceMark(side + 'p', size);
const DRAG_START_PX = 6;
const MOVE_MS = 180;
// Arrows and the grade badge, in squares (style.css sets the same sizes: an
// arrow's line is 0.16 wide; the badge pokes 12% past its square's top and
// right, or left, edge; its own size is measured, as it grows with the text).
const ARROW_HALF_WIDTH = 0.08;
const ARROW_HEAD_HALF_WIDTH = 0.22;
const BADGE_OUT = 0.12;
const BADGE_SIZE = 0.46; // before it's laid out
const BADGE_SAMPLES = 10; // points across the badge, each way, minus one

function distanceToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function inTriangle(x, y, [ax, ay], [bx, by], [cx, cy]) {
  const side = (px, py, qx, qy) => (qx - px) * (y - py) - (qy - py) * (x - px);
  const d1 = side(ax, ay, bx, by), d2 = side(bx, by, cx, cy), d3 = side(cx, cy, ax, ay);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

export class Board {
  constructor({ files = 8, ranks = 8, onTap, onDrop, canDrag, label = 'Chess board', interactive = true } = {}) {
    this.files = files;
    this.ranks = ranks;
    this.onTap = onTap;
    this.onDrop = onDrop;
    this.canDrag = canDrag || (() => false);
    this.view = { pieces: [], flipped: false };
    // The user's own arrows and circles (right mouse button), by square.
    this.drawn = { arrows: [], circles: [] };
    this.cancelDrag = () => {}; // set up with the pointer handlers
    this.cancelDragIn = () => {}; // set while a piece is dragged in (dragIn)
    this.drawing = false; // see setDrawing
    this.drawFrom = null;
    this.cells = [];
    this.focusIndex = (ranks - 1) * files; // bottom-left

    this.grid = h('div.board-grid', {
      role: 'grid',
      'aria-label': label,
      style: { gridTemplateColumns: `repeat(${files}, 1fr)`, gridTemplateRows: `repeat(${ranks}, 1fr)` },
    });
    for (let i = 0; i < files * ranks; i++) {
      const dark = ((i / files | 0) + (i % files)) % 2 === 1;
      const cell = {
        el: h('button.sq', {
          type: 'button', class: dark ? 'dark' : 'light', tabindex: i === this.focusIndex ? '0' : '-1', dataset: { i },
          style: dark ? hatchStyle(i) : {},
        }),
        img: h('img.piece', { alt: '', draggable: 'false', hidden: true }),
        file: h('span.coord.file'),
        rank: h('span.coord.rank'),
        badge: h('span.badge', { hidden: true }),
        order: h('span.order', { hidden: true }),
      };
      cell.el.append(cell.img, cell.file, cell.rank, cell.badge, cell.order);
      this.grid.append(cell.el);
      this.cells.push(cell);
    }
    this.arrows = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.arrows.setAttribute('class', 'arrows');
    this.arrows.setAttribute('viewBox', `0 0 ${files} ${ranks}`);
    this.arrows.setAttribute('aria-hidden', 'true');
    this.el = h('div.board', { class: interactive ? '' : 'static' }, this.grid, this.arrows);
    // The badge's size against its square changes with the board's (its text
    // has a minimum size), so its corner is chosen again.
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => this.placeBadge()).observe(this.el);

    if (interactive) {
      this.bindPointer();
      this.bindKeys();
    } else {
      this.cells.forEach((c) => { c.el.tabIndex = -1; c.el.disabled = true; });
    }
  }

  sqAt(i) { return this.view.flipped ? this.cells.length - 1 - i : i; }
  indexOf(sq) { return this.view.flipped ? this.cells.length - 1 - sq : sq; }

  name(sq) {
    return 'abcdefgh'[sq % this.files] + (this.ranks - Math.floor(sq / this.files));
  }

  // view: { pieces, flipped, coords, last: {from, to}, prev: {from, to} (the move before
  //         `last`, when both were one side's double move), selected, targets: Map(sq -> 'move'|'capture'),
  //         checks: Set(sq), marks: Map(sq -> class), badge: {sq, kind, symbol},
  //         arrows: [{from, to, kind}], order: Map(sq -> '1' | '2') numbering a double move,
  //         mirror: 'w' | 'b' (draw that side's pieces upside down), animate: boolean,
  //         secondSlide: { from, to } (the rook during castling),
  //         hidden: Set(sq) squares in fog (drawn blank), goals: Set(sq) squares to reach,
  //         hints: Set(sq) squares ringed to draw the eye (over any mark, move dot or capture ring) }
  update(view) {
    const before = this.view;
    this.view = view;
    if (view.pieces !== before.pieces) this.drawn = { arrows: [], circles: [] }; // a new position
    if (view.pieces !== before.pieces || view.flipped !== before.flipped) {
      this.cancelDrag(); // its squares would change under it
      this.setDrawFrom(null); // a half-drawn arrow, likewise
    }
    // Face to face: the far player's pieces are drawn upside down, facing them.
    this.el.classList.toggle('mirror-w', view.mirror === 'w');
    this.el.classList.toggle('mirror-b', view.mirror === 'b');
    const n = this.cells.length;
    for (let i = 0; i < n; i++) {
      const sq = this.sqAt(i);
      const cell = this.cells[i];
      const fogged = !!view.hidden?.has(sq);
      const piece = fogged ? null : view.pieces[sq] || null;
      if (piece) {
        if (cell.img.dataset.piece !== piece) {
          cell.img.src = PIECE_SRC[piece];
          cell.img.dataset.piece = piece;
        }
        cell.img.hidden = false;
      } else {
        cell.img.hidden = true;
        delete cell.img.dataset.piece;
        cell.img.removeAttribute('src'); // a square in fog keeps no trace of what was there
      }
      const row = Math.floor(i / this.files), col = i % this.files;
      const name = this.name(sq);
      cell.file.textContent = view.coords && row === this.ranks - 1 ? name[0] : '';
      cell.rank.textContent = view.coords && col === 0 ? name.slice(1) : '';
      cell.el.setAttribute('aria-label', name + (fogged ? ', out of sight' : piece ? ', ' + (piece[0] === 'w' ? 'white ' : 'black ') + NAMES[piece[1]] : ''));

      const target = view.targets?.get(sq);
      const cls = cell.el.classList;
      const isLast = !!view.last && (view.last.from === sq || view.last.to === sq);
      cls.toggle('last', isLast);
      cls.toggle('prev', !isLast && !!view.prev && (view.prev.from === sq || view.prev.to === sq));
      cls.toggle('sel', view.selected === sq);
      cls.toggle('target', target === 'move');
      cls.toggle('capture', target === 'capture');
      cls.toggle('check', !!view.checks?.has(sq));
      cls.toggle('fog', fogged);
      cls.toggle('goal', !!view.goals?.has(sq));
      cls.toggle('hint', !!view.hints?.has(sq));
      cell.el.dataset.mark = view.marks?.get(sq) || '';

      const order = view.order?.get(sq);
      cell.order.hidden = !order;
      cell.order.textContent = order || '';

      const badge = view.badge && view.badge.sq === sq ? view.badge : null;
      cell.badge.hidden = !badge;
      if (badge) {
        cell.badge.textContent = badge.symbol;
        cell.badge.dataset.kind = badge.kind;
      }
    }
    this.drawOverlay();

    const moved = view.last && (!before.last || before.last.from !== view.last.from || before.last.to !== view.last.to);
    if (view.animate && moved && before.flipped === view.flipped) {
      this.slide(view.last.from, view.last.to);
      if (view.secondSlide) this.slide(view.secondSlide.from, view.secondSlide.to);
    }
  }

  // Draw the piece that just arrived at `to` starting from `from`, then let it
  // glide. (Not for a drop, which comes from off the board, or a square not
  // on the board view.)
  slide(from, to) {
    const n = this.cells.length;
    if (!(from >= 0 && from < n && to >= 0 && to < n)) return;
    const img = this.cells[this.indexOf(to)].img;
    const a = this.cells[this.indexOf(from)].el.getBoundingClientRect();
    const b = this.cells[this.indexOf(to)].el.getBoundingClientRect();
    if (!a.width) return;
    img.style.transition = 'none';
    img.style.transform = `translate(${a.left - b.left}px, ${a.top - b.top}px)`;
    img.getBoundingClientRect(); // apply the start position before transitioning
    img.style.transition = `transform ${MOVE_MS}ms ease-out`;
    img.style.transform = '';
  }

  // Arrows from the screen (view.arrows), then the user's arrows and circles.
  drawOverlay() {
    const svg = this.arrows;
    svg.replaceChildren();
    const center = (sq) => {
      const i = this.indexOf(sq);
      return [i % this.files + 0.5, Math.floor(i / this.files) + 0.5];
    };
    for (const sq of this.drawn.circles) {
      const [cx, cy] = center(sq);
      const c = document.createElementNS(svg.namespaceURI, 'circle');
      Object.entries({ cx, cy, r: 0.43, class: 'drawn-circle' }).forEach(([k, v]) => c.setAttribute(k, v));
      svg.append(c);
    }
    const drawnArrows = this.drawn.arrows.map(([from, to]) => ({ from, to, kind: 'drawn' }));
    const shapes = []; // what each arrow covers: its shaft, then its head
    for (const { from, to, kind = 'hint' } of [...(this.view.arrows || []), ...drawnArrows]) {
      const [x1, y1] = center(from), [x2, y2] = center(to);
      const len = Math.hypot(x2 - x1, y2 - y1);
      const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
      const head = 0.32;
      const ex = x2 - ux * head, ey = y2 - uy * head;
      const g = document.createElementNS(svg.namespaceURI, 'g');
      g.setAttribute('class', 'arrow ' + kind);
      const line = document.createElementNS(svg.namespaceURI, 'line');
      Object.entries({ x1: x1 + ux * 0.2, y1: y1 + uy * 0.2, x2: ex, y2: ey }).forEach(([k, v]) => line.setAttribute(k, v));
      const tip = document.createElementNS(svg.namespaceURI, 'polygon');
      const px = -uy * ARROW_HEAD_HALF_WIDTH, py = ux * ARROW_HEAD_HALF_WIDTH;
      tip.setAttribute('points', `${x2},${y2} ${ex + px},${ey + py} ${ex - px},${ey - py}`);
      g.append(line, tip);
      svg.append(g);
      shapes.push(
        (x, y) => distanceToSegment(x, y, x1 + ux * 0.2, y1 + uy * 0.2, ex, ey) <= ARROW_HALF_WIDTH,
        (x, y) => inTriangle(x, y, [x2, y2], [ex + px, ey + py], [ex - px, ey - py]),
      );
    }
    this.placeBadge(shapes);
  }

  // The grade badge sits on its square's top-right corner, unless an arrow
  // runs over it there: then on the top-left one, if less of it is covered.
  // Covered at both, it is drawn over the arrows. Measured, so it is redone
  // when the board changes size.
  placeBadge(shapes = this.shapes) {
    this.shapes = shapes;
    const badge = this.view.badge;
    if (!badge || !shapes) return;
    const i = this.indexOf(badge.sq);
    const { el, badge: mark } = this.cells[i];
    const square = el.offsetWidth;
    const w = square ? mark.offsetWidth / square : BADGE_SIZE, h = square ? mark.offsetHeight / square : BADGE_SIZE;
    const col = i % this.files, top = Math.floor(i / this.files) - BADGE_OUT;
    // How much of the badge an arrow covers there: points on a grid finer
    // than an arrow is wide, counted when under one.
    const covered = (left) => {
      let n = 0;
      for (let a = 0; a <= BADGE_SAMPLES; a++) {
        for (let b = 0; b <= BADGE_SAMPLES; b++) {
          const x = left + (w * a) / BADGE_SAMPLES, y = top + (h * b) / BADGE_SAMPLES;
          if (shapes.some((covers) => covers(x, y))) n++;
        }
      }
      return n;
    };
    const right = covered(col + 1 + BADGE_OUT - w);
    const left = right > 0 ? covered(col - BADGE_OUT) : Infinity;
    mark.classList.toggle('left', left < right);
    mark.classList.toggle('above', Math.min(left, right) > 0);
  }

  // ---------- Input ----------

  cellIndexAt(x, y) {
    const el = document.elementFromPoint(x, y)?.closest('.sq');
    return el && this.grid.contains(el) ? Number(el.dataset.i) : -1;
  }

  // Right mouse button: click a square to circle it, drag to draw an arrow;
  // the same again removes it. A left click clears them all.
  toggleDrawn(from, to) {
    const d = this.drawn;
    if (from === to) {
      d.circles = d.circles.includes(from) ? d.circles.filter((s) => s !== from) : [...d.circles, from];
    } else {
      const same = ([a, b]) => a === from && b === to;
      d.arrows = d.arrows.some(same) ? d.arrows.filter((x) => !same(x)) : [...d.arrows, [from, to]];
    }
    this.drawOverlay();
  }

  // Drawing without a right button (touch, keyboard): in draw mode a tap picks
  // a square, and a second tap circles it (same square) or draws an arrow to
  // the second one.
  setDrawing(on) {
    this.drawing = on;
    this.setDrawFrom(null);
  }

  setDrawFrom(sq) {
    this.grid.querySelector('.draw-from')?.classList.remove('draw-from'); // wherever it is, even after a flip
    this.drawFrom = sq;
    if (sq != null) this.cells[this.indexOf(sq)].el.classList.add('draw-from');
  }

  tapped(sq) {
    if (!this.drawing) return this.onTap?.(sq, {});
    if (this.drawFrom == null) return this.setDrawFrom(sq);
    const from = this.drawFrom;
    this.setDrawFrom(null);
    this.toggleDrawn(from, sq);
  }

  // A tap is handled on pointerup, and the browser's click follows. If the
  // tap changed what is under the finger (a move covered the board with the
  // fog of war curtain, or ended the game and moved things), that click would
  // land on whatever is there now. Swallow it: the next click, if it comes
  // from the same press (same spot, soon after), and isn't on the board.
  swallowNextClick(x, y) {
    const stop = () => document.removeEventListener('click', swallow, true);
    const swallow = (e) => {
      stop(); // only that one click
      const samePress = e.detail > 0 && Math.abs(e.clientX - x) < 12 && Math.abs(e.clientY - y) < 12;
      if (!samePress || this.grid.contains(e.target)) return;
      e.stopPropagation();
      e.preventDefault();
    };
    document.addEventListener('click', swallow, true);
    setTimeout(stop, 400);
  }

  bindPointer() {
    let press = null; // { i, x, y, pointerId, dragging, ghost }
    let drawFrom = -1; // right button held on this cell

    this.grid.addEventListener('contextmenu', (e) => e.preventDefault());
    this.grid.addEventListener('pointerdown', (e) => {
      if (e.button === 2) {
        const el = e.target.closest('.sq');
        drawFrom = el ? Number(el.dataset.i) : -1;
        return;
      }
      if (e.button !== 0 || press) return; // one pointer at a time; a second finger is ignored
      if (!this.drawing && (this.drawn.arrows.length || this.drawn.circles.length)) {
        this.drawn = { arrows: [], circles: [] };
        this.drawOverlay();
      }
      const el = e.target.closest('.sq');
      if (!el) return;
      press = { i: Number(el.dataset.i), x: e.clientX, y: e.clientY, pointerId: e.pointerId, dragging: false };
    });

    this.grid.addEventListener('pointermove', (e) => {
      if (!press || e.pointerId !== press.pointerId) return;
      const sq = this.sqAt(press.i);
      if (!press.dragging) {
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_START_PX || !this.canDrag(sq)) return;
        press.dragging = true;
        this.grid.setPointerCapture(e.pointerId);
        const img = this.cells[press.i].img;
        const rect = img.getBoundingClientRect();
        press.ghost = h('img.piece.ghost', {
          src: img.src,
          alt: '',
          style: { width: rect.width + 'px', height: rect.height + 'px', rotate: getComputedStyle(img).rotate },
        });
        document.body.append(press.ghost);
        img.classList.add('lifted');
        this.onTap?.(sq, { dragStart: true }); // select it, so the targets show
      }
      const g = press.ghost;
      g.style.transform = `translate(${e.clientX - g.offsetWidth / 2}px, ${e.clientY - g.offsetHeight / 2}px)`;
    });

    // Drop a drag in progress without a move (e.g. the screen is leaving).
    this.cancelDrag = () => {
      this.cancelDragIn();
      if (!press?.dragging) return void (press = null);
      press.ghost.remove();
      this.cells[press.i].img.classList.remove('lifted');
      press = null;
    };

    const finish = (e, cancelled) => {
      if (!press || e.pointerId !== press.pointerId) return;
      const p = press;
      press = null;
      if (!cancelled) this.swallowNextClick(e.clientX, e.clientY);
      if (!p.dragging) {
        if (!cancelled) this.tapped(this.sqAt(p.i));
        return;
      }
      p.ghost.remove();
      this.cells[p.i].img.classList.remove('lifted');
      const to = cancelled ? -1 : this.cellIndexAt(e.clientX, e.clientY);
      if (to >= 0 && to !== p.i) this.onDrop?.(this.sqAt(p.i), this.sqAt(to));
    };
    this.grid.addEventListener('pointerup', (e) => {
      if (e.button === 2) {
        const to = this.cellIndexAt(e.clientX, e.clientY);
        if (drawFrom >= 0 && to >= 0) this.toggleDrawn(this.sqAt(drawFrom), this.sqAt(to));
        drawFrom = -1;
        return;
      }
      finish(e, false);
    });
    this.grid.addEventListener('pointercancel', (e) => finish(e, true));
  }

  // A press on something outside the board that holds a piece (a crazyhouse
  // pocket). A small movement is a tap: onTap(source, {}). Further, it drags
  // the piece: onTap(source, { dragStart: true }) to select it, then on
  // release over a square, onDrop(source, sq). `source` is whatever the
  // caller uses to name it (a drop code).
  dragIn(e, source, src) {
    if (e.button !== 0) return;
    e.preventDefault(); // no text selection or native image drag
    const start = { x: e.clientX, y: e.clientY };
    let ghost = null;
    const size = this.cells[0].el.getBoundingClientRect().width * 0.88;
    // On the window, not the pressed element: selecting the piece redraws its
    // pocket, which replaces that element mid-drag.
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      if (!ghost) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_START_PX) return;
        ghost = h('img.piece.ghost', { src, alt: '', style: { width: size + 'px', height: size + 'px' } });
        document.body.append(ghost);
        this.onTap?.(source, { dragStart: true });
      }
      ghost.style.transform = `translate(${ev.clientX - size / 2}px, ${ev.clientY - size / 2}px)`;
    };
    const end = (ev, cancelled) => {
      if (ev.pointerId !== e.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      this.cancelDragIn = () => {};
      if (!cancelled) this.swallowNextClick(ev.clientX, ev.clientY);
      if (!ghost) {
        if (!cancelled) this.onTap?.(source, {});
        return;
      }
      ghost.remove();
      const i = cancelled ? -1 : this.cellIndexAt(ev.clientX, ev.clientY);
      if (i >= 0) this.onDrop?.(source, this.sqAt(i));
    };
    const up = (ev) => end(ev, false);
    const cancel = (ev) => end(ev, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    // Leaving the screen mid-drag: drop it without a move.
    this.cancelDragIn = () => end({ pointerId: e.pointerId }, true);
  }

  bindKeys() {
    // Keyboard: arrows move between squares, Enter/Space taps. Arrow keys start
    // from whichever square has focus, including one just clicked.
    this.grid.addEventListener('focusin', (e) => {
      const el = e.target.closest('.sq');
      if (!el) return;
      this.cells[this.focusIndex].el.tabIndex = -1;
      this.focusIndex = Number(el.dataset.i);
      el.tabIndex = 0;
    });
    this.grid.addEventListener('click', (e) => {
      if (e.detail !== 0) return; // mouse and touch are handled by pointer events
      const el = e.target.closest('.sq');
      if (el) this.tapped(this.sqAt(Number(el.dataset.i)));
    });
    this.grid.addEventListener('keydown', (e) => {
      const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      const r = Math.floor(this.focusIndex / this.files) + d[0];
      const c = (this.focusIndex % this.files) + d[1];
      if (r < 0 || r >= this.ranks || c < 0 || c >= this.files) return;
      this.cells[this.focusIndex].el.tabIndex = -1;
      this.focusIndex = r * this.files + c;
      this.cells[this.focusIndex].el.tabIndex = 0;
      this.cells[this.focusIndex].el.focus();
    });
  }
}

// Each dark square is hatched a little differently, like by hand: the lines
// stay roughly diagonal but vary in angle (about 33° to 57°), spacing and
// offset. Fixed per square, so the board looks the same every time.
function hatchStyle(i) {
  const r = (k) => { const x = Math.sin((i + 1) * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
  return {
    '--hatch-angle': (-45 + (r(1) - 0.5) * 24).toFixed(1) + 'deg',
    '--hatch-gap': (4.6 + r(2) * 2).toFixed(2) + 'px',
    '--hatch-shift': (r(3) * 4).toFixed(1) + 'px', // under the smallest gap
  };
}

// Board-position helpers for the small lesson boards: { a1: 'wk', ... } <-> array.
export function piecesFrom(map, files, ranks) {
  const pieces = new Array(files * ranks).fill(null);
  for (const [name, piece] of Object.entries(map)) pieces[squareIndex(name, files, ranks)] = piece;
  return pieces;
}

export function squareIndex(name, files, ranks) {
  return (ranks - Number(name.slice(1))) * files + (name.charCodeAt(0) - 97);
}

// A small picture of an 8×8 position, not a control (the variant tiles on the
// new game screen): plain squares, so a tile can be one button. `hidden` and
// `goals` are as in Board.update.
export function miniBoard({ pieces, hidden = null, goals = null }) {
  return h('div.board.mini', { 'aria-hidden': 'true' },
    h('div.board-grid', { style: { gridTemplateColumns: 'repeat(8, 1fr)', gridTemplateRows: 'repeat(8, 1fr)' } },
      pieces.map((piece, i) => {
        const dark = ((i >> 3) + (i & 7)) % 2 === 1;
        const fogged = !!hidden?.has(i);
        return h('span.sq', {
          class: [dark ? 'dark' : 'light', fogged && 'fog', goals?.has(i) && 'goal'].filter(Boolean).join(' '),
          style: dark ? hatchStyle(i) : {},
        }, piece && !fogged ? h('img.piece', { src: PIECE_SRC[piece], alt: '', draggable: 'false' }) : null);
      })));
}
