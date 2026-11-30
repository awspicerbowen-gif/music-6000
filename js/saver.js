/* The screen saver: a block of 3D pixels turning slowly, with a letter standing on each of its
   sides and a name underneath.

   The block is seven units across. Inside is a dark core, and on each of its four upright faces a
   letter is built from the terminal's own 5x7 character patterns, with every dot pushed out into a
   cube. Turning it shows the first letter, then the second, then each of them again, always the
   right way round.

   It is drawn as dots on the tube's own grid, so it gets the same scanlines and glow as the text,
   and brightness is made the old way: by how many dots are lit, not by shades of grey. */

import { FONT } from './glyphs.js';

/* An ordered-dither pattern: sixteen thresholds, laid out so that any brightness lights an even scatter. */
const SAVER_BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const SAVER_LIGHT = [-0.4, 0.74, -0.54];          // from above, to the left, and in front
const SAVER_FAR = 20;                             // how far away the eye is, in the block's own units

/* The lit dots of a letter, as [column, height from the bottom]. */
function saverDots(ch) {
  const rows = (FONT[ch] || FONT['?']).split('|'), out = [];
  for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (rows[r][c] === '#') out.push([c, 6 - r]);
  return out;
}

/* Every flat face to draw: four corners, the way it faces, and whether it belongs to the core.
   Faces that are pressed against a neighbouring cube or against the core are left out. */
export function saverModel(letters) {
  const first = letters[0] || 'L', second = letters[1] || first;
  const cells = new Set();
  const put = (x, y, z) => cells.add(x + ',' + y + ',' + z);
  for (const [c, y] of saverDots(first)) { put(1 + c, y, 0); put(5 - c, y, 6); }       // front, and back
  for (const [c, y] of saverDots(second)) { put(6, y, 1 + c); put(0, y, 5 - c); }      // right, and left
  const solid = (x, y, z) => cells.has(x + ',' + y + ',' + z) || (x >= 1 && x <= 5 && z >= 1 && z <= 5 && y >= 0 && y <= 6);

  const faces = [];
  /* `out` is the way the letter this cube belongs to is facing: that one face of the cube is its "cap". */
  const box = (x0, y0, z0, x1, y1, z1, core, open, out) => {
    const side = (n, p) => {
      if (!open(n)) return;
      const cap = !!out && n[0] === out[0] && n[1] === out[1] && n[2] === out[2];
      faces.push({ p: p.map((q) => [q[0] - 3.5, q[1] - 3.5, q[2] - 3.5]), n, core, cap });
    };
    side([0, 0, -1], [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]]);
    side([0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]);
    side([-1, 0, 0], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]]);
    side([1, 0, 0], [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]]);
    side([0, -1, 0], [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]);
    side([0, 1, 0], [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]]);
  };
  box(1, 0, 1, 6, 7, 6, true, () => true, null);
  for (const key of cells) {
    const [x, y, z] = key.split(',').map(Number);
    const out = z === 0 ? [0, 0, -1] : z === 6 ? [0, 0, 1] : x === 6 ? [1, 0, 0] : [-1, 0, 0];
    box(x, y, z, x + 1, y + 1, z + 1, false, (n) => !solid(x + n[0], y + n[1], z + n[2]), out);
  }
  return { faces, cubes: cells.size };
}

/* Where a point of the block lands on the grid, for a block turned by `angle` and tipped by `tilt`.
   Returns [across, down, depth]. `view` is { angle, tilt, cx, cy, size }: size is the block's height in dots. */
export function saverPoint(p, view) {
  const sa = Math.sin(view.angle), ca = Math.cos(view.angle), st = Math.sin(view.tilt), ct = Math.cos(view.tilt);
  const x = p[0] * ca + p[2] * sa, z1 = -p[0] * sa + p[2] * ca;
  const y = p[1] * ct + z1 * st, z = -p[1] * st + z1 * ct;
  const k = view.size * SAVER_FAR / 7 / (z + SAVER_FAR);
  return [view.cx + x * k, view.cy - y * k, z + SAVER_FAR];
}
function saverTurn(n, view) {
  const sa = Math.sin(view.angle), ca = Math.cos(view.angle), st = Math.sin(view.tilt), ct = Math.cos(view.tilt);
  const x = n[0] * ca + n[2] * sa, z1 = -n[0] * sa + n[2] * ca;
  return [x, n[1] * ct + z1 * st, -n[1] * st + z1 * ct];
}

/* Fill one triangle, nearest surface winning. `value` is its brightness from 0 to 1. Cube faces get a
   darker rim so that each cube can be told from the next. */
function saverTriangle(fb, a, b, c, ua, ub, uc, value, rim) {
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) < 1e-6) return;
  const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(fb.w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
  const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(fb.h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
  for (let y = y0; y <= y1; y++) {
    const py = y + 0.5;
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5;
      const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
      const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const i = y * fb.w + x, depth = w0 * a[2] + w1 * b[2] + w2 * c[2];
      if (depth >= fb.z[i]) continue;
      fb.z[i] = depth;
      let v = value;
      if (rim) {
        const u = w0 * ua[0] + w1 * ub[0] + w2 * uc[0], t = w0 * ua[1] + w1 * ub[1] + w2 * uc[1];
        if (u < 0.1 || u > 0.9 || t < 0.1 || t > 0.9) v *= 0.3;
      }
      /* Two inks, dim and full. Brightness picks between none, dim and full, dithered in between. */
      const steps = Math.min(1.999, Math.max(0, v) * 2), whole = Math.floor(steps);
      fb.px[i] = whole + (steps - whole > SAVER_BAYER[(y & 3) * 4 + (x & 3)] ? 1 : 0);
    }
  }
}

/* Draw the block into the grid. */
export function saverFrame(model, fb, view) {
  for (const f of model.faces) {
    const n = saverTurn(f.n, view);
    const p = f.p.map((q) => saverPoint(q, view));
    /* Faces turned away from the eye are skipped. */
    const mx = (f.p[0][0] + f.p[2][0]) / 2, my = (f.p[0][1] + f.p[2][1]) / 2, mz = (f.p[0][2] + f.p[2][2]) / 2;
    const sa = Math.sin(view.angle), ca = Math.cos(view.angle), st = Math.sin(view.tilt), ct = Math.cos(view.tilt);
    const cx = mx * ca + mz * sa, cz1 = -mx * sa + mz * ca, cy = my * ct + cz1 * st, cz = -my * st + cz1 * ct;
    if (n[0] * cx + n[1] * cy + n[2] * (cz + SAVER_FAR) >= 0) continue;
    const lit = Math.max(0, n[0] * SAVER_LIGHT[0] + n[1] * SAVER_LIGHT[1] + n[2] * SAVER_LIGHT[2]);
    const facing = Math.max(0, -n[2]);
    /* A letter's outward face is bright, most of all when it faces the eye. The other sides of its
       cubes are dim, the way the sides of raised lettering are, so the letter reads from any angle. */
    const value = f.core ? 0.04 + 0.1 * lit : f.cap ? Math.min(1, 0.2 + 0.3 * lit + 0.62 * facing) : 0.09 + 0.3 * lit;
    saverTriangle(fb, p[0], p[1], p[2], [0, 0], [1, 0], [1, 1], value, !f.core);
    saverTriangle(fb, p[0], p[2], p[3], [0, 0], [1, 1], [0, 1], value, !f.core);
  }
}

/* How far the block reaches from its centre over a whole turn, for a block one dot high:
   up, down, and to either side. Used to lay the picture out so nothing ever overlaps. */
export function saverReach(tilt) {
  let up = 0, down = 0, side = 0;
  for (let angle = 0; angle < Math.PI * 2; angle += 0.05) {
    for (const x of [-3.5, 3.5]) for (const y of [-3.5, 3.5]) for (const z of [-3.5, 3.5]) {
      const q = saverPoint([x, y, z], { angle, tilt, cx: 0, cy: 0, size: 1 });
      up = Math.max(up, -q[1]); down = Math.max(down, q[1]); side = Math.max(side, Math.abs(q[0]));
    }
  }
  return { up, down, side };
}

/* Full stops and their like are set close to the letter before, so that initials read as initials.
   For each: how many empty columns to drop from the left of its pattern, and how far to move on. */
const SAVER_NARROW = { '.': [1, 3], ',': [1, 3], ':': [1, 3], "'": [1, 3], '!': [2, 2] };

/* How many dots wide a line of text is at a given size. */
export function saverTextWidth(text, scale) {
  let dots = 0;
  for (const ch of text) dots += SAVER_NARROW[ch] ? SAVER_NARROW[ch][1] : 6;
  return Math.max(0, dots - 1) * scale;
}

/* Write a line of text into the grid, centred on `cx`, each character dot `scale` dots across. */
export function saverText(fb, text, cx, top, scale, level) {
  const width = saverTextWidth(text, scale);
  let x0 = Math.round(cx - width / 2);
  for (const ch of text) {
    const rows = (FONT[ch] || FONT['?']).split('|');
    const [skip, step] = SAVER_NARROW[ch] || [0, 6];
    for (let r = 0; r < 7; r++) for (let c = skip; c < 5; c++) {
      if (rows[r][c] !== '#') continue;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
        const x = x0 + (c - skip) * scale + dx, y = top + r * scale + dy;
        if (x >= 0 && x < fb.w && y >= 0 && y < fb.h) fb.px[y * fb.w + x] = level;
      }
    }
    x0 += step * scale;
  }
  return width;
}

/* letters: the two letters on the block. name: the line underneath. still: do not turn (for people
   who have asked their device for less motion). */
export function createSaver({ letters = 'LE', name = 'L.E. SPICER CORP', hint = 'PRESS ANY KEY', still = false } = {}) {
  const model = saverModel(letters);
  const TILT = 0.36, SWAY = 0.05;
  const reach = saverReach(TILT + SWAY);
  const saver = {
    model,
    hold: null,                  // an angle to stop the block at; the checks use this to look at one side
    /* Called by the tube for every frame, with the grid to draw on and the time in seconds. */
    render(fb, seconds) {
      fb.z.fill(Infinity);
      const scale = saverTextWidth(name, 2) + 8 <= fb.w ? 2 : 1;
      const gap = 6 * scale, words = (name ? 7 * scale + gap : 0) + 7;
      /* The block is as large as leaves room for the words under it and a margin all round. */
      const size = Math.max(14, Math.floor(Math.min((fb.h - words - gap - 8) / (reach.up + reach.down), (fb.w - 16) / (reach.side * 2))));
      const blockH = Math.ceil((reach.up + reach.down) * size);
      const contentH = blockH + gap + words;
      const contentW = Math.max(reach.side * 2 * size, saverTextWidth(name, scale));
      /* The whole picture wanders slowly, so that nothing sits on the same dots for hours. */
      const moving = saver.hold == null && !still;
      const roomX = Math.max(0, Math.floor((fb.w - contentW) / 2) - 2), roomY = Math.max(0, Math.floor((fb.h - contentH) / 2) - 1);
      const dx = moving ? Math.round(Math.sin(seconds / 17) * roomX * 0.85) : 0;
      const dy = moving ? Math.round(Math.cos(seconds / 23) * roomY * 0.85) : 0;
      const cx = Math.floor(fb.w / 2) + dx, top = Math.floor((fb.h - contentH) / 2) + dy;
      const angle = saver.hold != null ? saver.hold : still ? 0.6 : seconds * (Math.PI * 2 / 8);
      const tilt = TILT + (moving ? SWAY * Math.sin(seconds / 2.7) : 0);
      saverFrame(model, fb, { angle, tilt, cx, cy: top + Math.round(reach.up * size), size });
      let y = top + blockH + gap;
      if (name) { saverText(fb, name, cx, y, scale, 2); y += 7 * scale + gap; }
      if (!moving || Math.floor(seconds / 0.9) % 3 !== 2) saverText(fb, hint, cx, y, 1, 1);
    },
  };
  return saver;
}
