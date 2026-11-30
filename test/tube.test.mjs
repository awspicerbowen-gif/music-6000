// The tube's interference: how strong it is over its course, and where its rolling bar is.
// These are the parts that can be checked without a screen; the picture itself is checked in the browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { interferenceAt, interferenceNow, barAt, glitch } from '../js/tube.js';

test('interference starts hard, dies away, and is over at the end', () => {
  assert.equal(interferenceAt(0), 1);
  assert.equal(interferenceAt(1), 0);
  for (const outside of [-0.01, 1.2, Infinity, NaN, undefined]) assert.equal(interferenceAt(outside), 0);
  for (let p = 0; p < 1; p += 0.01) {
    const k = interferenceAt(p);
    assert.ok(k > 0 && k <= 1, `between nothing and full at ${p.toFixed(2)}`);
  }
  assert.ok(interferenceAt(0.1) > interferenceAt(0.25) && interferenceAt(0.25) > interferenceAt(0.45), 'it falls away');
  assert.ok(interferenceAt(0.9) < 0.05 && interferenceAt(0.99) < 0.001, 'and has all but gone before it stops');
});

test('it kicks once more, late, before it settles', () => {
  const plainFall = (p) => Math.pow(1 - p, 1.6);
  assert.ok(interferenceAt(0.58) > plainFall(0.58) + 0.12, 'stronger at the kick than the fall alone');
  assert.ok(interferenceAt(0.58) > interferenceAt(0.5), 'it rises into the kick');
  assert.ok(interferenceAt(0.58) > interferenceAt(0.68), 'and falls out of it');
  assert.ok(Math.abs(interferenceAt(0.3) - plainFall(0.3)) < 0.001 && Math.abs(interferenceAt(0.85) - plainFall(0.85)) < 0.001, 'away from the kick it is the plain fall');
});

test('the rolling bar comes in over the top, travels down, and comes round again', () => {
  assert.equal(barAt(0), -0.12, 'it starts just above the top edge');
  assert.ok(Math.abs(barAt(425) - (0.5 * 1.12 - 0.12)) < 1e-9, 'half way through its travel it is a little above the middle');
  assert.ok(barAt(849) > 0.99 && barAt(849) < 1, 'it leaves at the bottom');
  assert.equal(barAt(850), -0.12, 'and starts again');
  for (let ms = 0; ms < 840; ms += 10) assert.ok(barAt(ms + 10) > barAt(ms), 'always downwards within one pass');
  assert.equal(barAt(0, 0.3), -0.3, 'a taller bar starts further above the edge');
});

test('with no interference started, the picture is steady', () => {
  assert.equal(interferenceNow(), 0);
  glitch(400);
  const k = interferenceNow();
  assert.ok(k > 0.9 && k <= 1, 'starting it takes effect at once');
  glitch(400, 0.5);
  assert.ok(Math.abs(interferenceNow() - interferenceAt(0.5)) < 0.05, 'it can be started part of the way through');
  glitch(400, 1);
  assert.equal(interferenceNow(), 0, 'and started at its end it is over');
});
