// The screen saver's turning block: that it is built from the right letters, and that each side
// shows its letter the right way round.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FONT } from '../js/glyphs.js';
import { saverModel, saverPoint, saverFrame, saverText, saverTextWidth, saverReach, createSaver } from '../js/saver.js';

const grid = (w = 220, h = 170) => ({ w, h, px: new Uint8Array(w * h), z: new Float32Array(w * h).fill(Infinity) });
const dotsOf = (ch) => FONT[ch].split('|').map((row) => [...row].map((c) => c === '#'));

/* Draw the block turned to `angle`, facing the eye squarely, and read back the 5x7 pattern on the
   side that now faces front. `where(c, y)` gives the middle of that side's cell in the block's own space. */
function facePattern(model, angle, where) {
  const fb = grid(), view = { angle, tilt: 0, cx: 110, cy: 85, size: 110 };
  saverFrame(model, fb, view);
  const seen = [], across = [];
  for (let r = 0; r < 7; r++) {
    seen.push([]);
    for (let c = 0; c < 5; c++) {
      const p = saverPoint(where(c, 6 - r), view);
      /* Brightness is dithered, so judge a small patch at the middle of the cube rather than one dot. */
      let full = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (fb.px[(Math.round(p[1]) + dy) * fb.w + Math.round(p[0]) + dx] === 2) full++;
      seen[r].push(full >= 6);
      if (r === 0) across.push(p[0]);
    }
  }
  return { seen, across };
}

test('the block is a core with a letter of cubes on each of its four sides', () => {
  const model = saverModel('LE');
  const count = (ch) => dotsOf(ch).flat().filter(Boolean).length;
  assert.equal(count('L'), 11);
  assert.equal(count('E'), 18);
  assert.equal(model.cubes, 2 * 11 + 2 * 18);
  assert.equal(model.faces.filter((f) => f.core).length, 6);
  assert.equal(model.faces.filter((f) => f.cap).length, model.cubes, 'every cube shows exactly one outward face');
  const sides = model.faces.filter((f) => !f.core && !f.cap).length;
  assert.ok(sides > 0 && sides < model.cubes * 4, 'faces pressed against a neighbour or the core are left out');
  for (const f of model.faces) for (const p of f.p) for (const v of p) assert.ok(Math.abs(v) <= 3.5);
});

test('from the front it shows the first letter', () => {
  const { seen, across } = facePattern(saverModel('LE'), 0, (c, y) => [1 + c + 0.5 - 3.5, y + 0.5 - 3.5, -3.5]);
  assert.deepEqual(seen, dotsOf('L'));
  assert.ok(across[0] < across[4], 'reading left to right');
});

test('a quarter turn on it shows the second letter', () => {
  const { seen, across } = facePattern(saverModel('LE'), Math.PI / 2, (c, y) => [3.5, y + 0.5 - 3.5, 1 + c + 0.5 - 3.5]);
  assert.deepEqual(seen, dotsOf('E'));
  assert.ok(across[0] < across[4], 'reading left to right');
});

test('the far sides show the same two letters again, the right way round, not mirrored', () => {
  const back = facePattern(saverModel('LE'), Math.PI, (c, y) => [5 - c + 0.5 - 3.5, y + 0.5 - 3.5, 3.5]);
  assert.deepEqual(back.seen, dotsOf('L'));
  assert.ok(back.across[0] < back.across[4]);
  const left = facePattern(saverModel('LE'), 3 * Math.PI / 2, (c, y) => [-3.5, y + 0.5 - 3.5, 5 - c + 0.5 - 3.5]);
  assert.deepEqual(left.seen, dotsOf('E'));
  assert.ok(left.across[0] < left.across[4]);
});

test('other letters can be put on the block', () => {
  const { seen } = facePattern(saverModel('AZ'), 0, (c, y) => [1 + c + 0.5 - 3.5, y + 0.5 - 3.5, -3.5]);
  assert.deepEqual(seen, dotsOf('A'));
  const one = saverModel('X');
  assert.equal(one.cubes, 4 * dotsOf('X').flat().filter(Boolean).length, 'a single letter goes on all four sides');
});

test('nearer points are drawn larger, and the eye looks down on the block a little', () => {
  const view = { angle: 0, tilt: 0.36, cx: 100, cy: 80, size: 70 };
  const nearTop = saverPoint([0, 3.5, -3.5], view), farTop = saverPoint([0, 3.5, 3.5], view);
  assert.ok(nearTop[2] < farTop[2], 'the front edge is nearer');
  assert.ok(farTop[1] < nearTop[1], 'so the top face is visible, its far edge higher on the screen');
  const reach = saverReach(0.36);
  assert.ok(reach.up > 0.5 && reach.down > 0.5 && reach.side > 0.6 && reach.side < 0.95);
  const flat = saverReach(0);
  assert.ok(Math.abs(flat.up - flat.down) < 1e-9);
});

test('text is stamped centred, at either size, and never outside the grid', () => {
  const fb = grid(60, 30);
  const width = saverText(fb, 'L', 30, 10, 1, 2);
  assert.equal(width, 5);
  const left = Math.round(30 - 5 / 2);
  for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) assert.equal(fb.px[(10 + r) * 60 + left + c] === 2, dotsOf('L')[r][c]);
  const big = grid(60, 30);
  assert.equal(saverText(big, 'L', 30, 10, 2, 1), 10);
  assert.equal(big.px.filter((v) => v === 1).length, 11 * 4);
  const edge = grid(20, 10);
  saverText(edge, 'L.E. SPICER CORP', 10, 6, 2, 2);        // far too wide and too low: must simply be clipped
  assert.ok(edge.px.some((v) => v === 2));
});

test('full stops are set close to the letter before, so initials read as initials', () => {
  assert.equal(saverTextWidth('LE', 1), 11);
  assert.equal(saverTextWidth('L.E.', 1), 17, 'two letters and two stops, not four full characters');
  assert.equal(saverTextWidth('L.E. SPICER CORP', 2), 2 * (14 * 6 + 2 * 3 - 1));
  assert.equal(saverTextWidth('', 2), 0);
  const fb = grid(40, 12);
  assert.equal(saverText(fb, 'L.E', 20, 2, 1, 2), 14);
  const left = Math.round(20 - 14 / 2);
  const lit = (r, c) => fb.px[(2 + r) * 40 + left + c] === 2;
  for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) assert.equal(lit(r, c), dotsOf('L')[r][c], 'the L is whole');
  for (let r = 0; r < 7; r++) assert.equal(lit(r, 5), false, 'one clear column after the L');
  assert.ok(lit(5, 6) && lit(6, 6) && lit(5, 7) && lit(6, 7), 'then the stop, hard against it');
  for (let r = 0; r < 7; r++) assert.equal(lit(r, 8), false, 'one clear column after the stop');
  for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) assert.equal(lit(r, 9 + c), dotsOf('E')[r][c], 'and the E is whole');
});

test('the whole picture fits the screen, and holds still when asked', () => {
  for (const [w, h] of [[246, 167], [168, 300], [120, 77], [312, 140]]) {
    const saver = createSaver({ letters: 'LE', name: 'L.E. SPICER CORP' });
    for (const seconds of [0, 3.3, 11, 57, 400]) {
      const fb = grid(w, h);
      fb.px.fill(0);
      saver.render(fb, seconds);
      assert.ok(fb.px.filter((v) => v > 0).length > 200, `something is drawn at ${w}x${h}`);
      let edge = 0;
      for (let x = 0; x < w; x++) edge += fb.px[x] + fb.px[(h - 1) * w + x];
      for (let y = 0; y < h; y++) edge += fb.px[y * w] + fb.px[y * w + w - 1];
      assert.equal(edge, 0, `nothing touches the edge at ${w}x${h}, t=${seconds}`);
    }
  }
  const draw = (saver, seconds) => { const fb = grid(246, 167); saver.render(fb, seconds); return fb.px.join(''); };
  const turning = createSaver();
  assert.notEqual(draw(turning, 1), draw(turning, 2));
  turning.hold = 0;
  assert.equal(draw(turning, 1), draw(turning, 2));
  const calm = createSaver({ still: true });
  assert.equal(draw(calm, 1), draw(calm, 40));
});

test('it turns on the spot: nothing travels across the screen', () => {
  const w = 246, h = 167;
  const saver = createSaver({ letters: 'LE', name: 'L.E. SPICER CORP' });
  /* The name is the lowest thing drawn at full brightness (the hint under it is dim), and at this
     size it is fourteen rows of dots tall. Read back where it is and exactly which dots it lights. */
  const look = (seconds) => {
    const fb = grid(w, h);
    saver.render(fb, seconds);
    let bottom = h - 1;
    while (bottom > 0 && !fb.px.subarray(bottom * w, bottom * w + w).includes(2)) bottom--;
    const name = [...fb.px.subarray((bottom - 13) * w, (bottom + 1) * w)].map((v) => (v === 2 ? '#' : '.')).join('');
    /* Everything above the name is the block: where its lit dots sit on average. */
    let n = 0, sx = 0, sy = 0;
    for (let y = 0; y < bottom - 16; y++) for (let x = 0; x < w; x++) if (fb.px[y * w + x]) { n++; sx += x; sy += y; }
    return { bottom, name, n, x: sx / n, y: sy / n };
  };
  const first = look(0);
  assert.ok(first.name.includes('#') && first.n > 500);
  const lit = [...first.name].map((c, i) => (c === '#' ? i % w : -1)).filter((x) => x >= 0);
  assert.ok(Math.abs(Math.min(...lit) + Math.max(...lit) - (w - 1)) <= 2, 'the name is centred');
  for (let seconds = 0; seconds <= 600; seconds += 7.3) {
    const now = look(seconds);
    assert.equal(now.bottom, first.bottom, `the name is on the same rows after ${seconds.toFixed(1)} s`);
    assert.equal(now.name, first.name, `and lights exactly the same dots after ${seconds.toFixed(1)} s`);
  }
  /* One turn takes eight seconds, so these all show the block at the same angle. */
  const start = look(1);
  for (const later of [9, 25, 57, 401, 3601]) {
    const now = look(later);
    assert.ok(Math.abs(now.x - start.x) < 1.5, `the block has not moved sideways after ${later} s (${(now.x - start.x).toFixed(2)} dots)`);
    assert.ok(Math.abs(now.y - start.y) < 2.5, `nor up or down (${(now.y - start.y).toFixed(2)} dots)`);
  }
  assert.ok(Math.abs(start.x - (w - 1) / 2) < 6, 'and it sits over the middle of the screen');
});
