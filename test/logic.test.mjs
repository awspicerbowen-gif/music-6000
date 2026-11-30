// The parts with no screen and no network: the character set, the command reader, and the demo search.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FONT, MASK, norm, BLOCK, NOTE } from '../js/glyphs.js';
import { lev } from '../js/util.js';
import { parse, nearest, KNOWN, ALIAS } from '../js/commands.js';
import { searchLibrary, createDemo } from '../js/music-demo.js';

test('every glyph is seven rows of five dots, held as nine six-bit rows', () => {
  for (const [ch, rows] of Object.entries(FONT)) {
    const parts = rows.split('|');
    assert.equal(parts.length, 7, 'rows in ' + JSON.stringify(ch));
    for (const p of parts) assert.match(p, /^[.#]{5}$/, 'row of ' + JSON.stringify(ch));
    assert.equal(MASK[ch].length, 9);
    assert.equal(MASK[ch][0], 0);
    assert.equal(MASK[ch][8], 0);
    for (const bits of MASK[ch]) assert.equal(bits & 1, 0, 'right-hand column of ' + JSON.stringify(ch) + ' must stay clear');
  }
  for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789') assert.ok(MASK[ch], 'missing ' + ch);
  assert.deepEqual(MASK[BLOCK].slice(1, 8), [62, 62, 62, 62, 62, 62, 62]);
});

test('glyphs that should differ do differ', () => {
  const seen = new Map();
  for (const [ch, rows] of Object.entries(FONT)) {
    assert.ok(!seen.has(rows), JSON.stringify(ch) + ' is drawn the same as ' + JSON.stringify(seen.get(rows)));
    seen.set(rows, ch);
  }
});

test('outside text is folded into what the tube can draw', () => {
  assert.equal(norm('Beyoncé'), 'BEYONCE');
  assert.equal(norm('Don’t Stop Me Now'), "DON'T STOP ME NOW");
  assert.equal(norm('Sigur Rós – Hoppípolla'), 'SIGUR ROS - HOPPIPOLLA');
  assert.equal(norm('RØD Æ'), 'ROD AE');
  assert.equal(norm('wait…'), 'WAIT...');
  assert.equal(norm('tab\there'), 'TAB HERE');
  assert.equal(norm('日本 ~ {x}'), '?? ? ?X?');
  assert.equal(norm(NOTE + ' ok'), NOTE + ' OK');
  for (const c of norm('Any old string: 100% café & crème brûlée!')) assert.ok(MASK[c]);
});

test('edit distance is small for near misses and large for strangers', () => {
  assert.equal(lev('PLAY', 'PLAY'), 0);
  assert.equal(lev('PLAY', 'PLAT'), 1);
  assert.equal(lev('PLAY', 'PLA'), 1);
  assert.equal(lev('PLAY', 'PLAYS'), 1);
  assert.equal(lev('PLAY', 'VOLUME'), 9);
});

test('a line is split into a command and the rest', () => {
  assert.deepEqual(parse('PLAY YELLOW SUBMARINE'), { text: 'PLAY YELLOW SUBMARINE', typed: 'PLAY', word: 'PLAY', rest: 'YELLOW SUBMARINE', polite: false, more: true });
  assert.deepEqual(parse('  VOLUME   7 '), { text: 'VOLUME 7', typed: 'VOLUME', word: 'VOLUME', rest: '7', polite: false, more: true });
  assert.equal(parse('HELP').rest, '');
  assert.equal(parse('HELP').more, false);
});

test('other words for the same thing are understood', () => {
  assert.equal(parse('NEXT').word, 'SKIP');
  assert.equal(parse('ADD STARMAN').word, 'QUEUE');
  assert.equal(parse('STOP').word, 'PAUSE');
  assert.equal(parse('GOOD NIGHT').word, 'SLEEP');
  assert.equal(parse('WHAT IS PLAYING').word, 'STATUS');
  assert.equal(parse('SPEAKERS').word, 'SPEAKER');
  const more = parse('HELP MORE');
  assert.equal(more.word, 'HELP');
  assert.equal(more.rest, '2');
  for (const target of Object.values(ALIAS)) assert.equal(typeof target, 'string');
});

test('PLEASE is noticed and then set aside', () => {
  const a = parse('PLAY STARMAN PLEASE');
  assert.equal(a.polite, true);
  assert.equal(a.word, 'PLAY');
  assert.equal(a.rest, 'STARMAN');
  const b = parse('PLEASE PLAY PLEASE PLEASE ME');
  assert.equal(b.polite, true);
  assert.equal(b.word, 'PLAY');
  assert.equal(parse('PLEASE').text, '');
  assert.equal(parse('PLAY PLEASED TO MEET YOU').polite, false);
});

test('a near miss gets a suggestion and a stranger does not', () => {
  assert.equal(nearest('PLYA'), 'PLAY');
  assert.equal(nearest('PLAU'), 'PLAY');
  assert.equal(nearest('PAUS'), 'PAUSE');
  assert.equal(nearest('VOLUMEE'), 'VOLUME');
  assert.equal(nearest('SKPI'), 'SKIP');
  assert.equal(nearest('BANANA'), null);
  assert.equal(nearest('X'), null);
  for (const k of KNOWN) assert.equal(nearest(k), k);
});

test('the demo archive finds songs the way a child would ask for them', () => {
  const titles = (q) => searchLibrary(q).map((t) => t.title);
  assert.deepEqual(titles('yellow'), ['YELLOW', 'YELLOW SUBMARINE']);
  assert.equal(titles('yellow submarine')[0], 'YELLOW SUBMARINE');
  assert.equal(titles('dont stop me now')[0], "DON'T STOP ME NOW");
  assert.equal(titles('bohemian rapsody')[0], 'BOHEMIAN RHAPSODY');
  assert.equal(titles('queen').length, 4);
  assert.deepEqual(titles('zzzz'), []);
  assert.ok(titles('the').length <= 5);
});

test('the demo unit plays, queues, skips and runs out like the real thing', async () => {
  const clock = { t: 0 };
  const demo = createDemo({ now: () => clock.t });
  assert.equal(demo.linked(), true);
  const [first] = await demo.search('starman');
  assert.equal(first.title, 'STARMAN');
  const made = await demo.search('no such song anywhere');
  assert.equal(made.length, 1);
  assert.equal(made[0].artist, 'SIMULATED RESULT');

  await demo.play(first);
  clock.t = 10_000;
  let st = await demo.state();
  assert.equal(st.playing, true);
  assert.equal(st.pos, 10);

  const [second] = await demo.search('rocket man');
  assert.equal(await demo.enqueue(second), 1);
  assert.deepEqual((await demo.queue()).map((t) => t.title), ['ROCKET MAN']);

  await demo.pause();
  clock.t = 60_000;
  st = await demo.state();
  assert.equal(st.playing, false);
  assert.equal(st.pos, 10);

  await demo.resume();
  clock.t = 60_000 + (first.dur - 10 + 5) * 1000;      // five seconds into the next song
  st = await demo.state();
  assert.equal(st.track.title, 'ROCKET MAN');
  assert.equal(st.pos, 5);

  await demo.next();
  st = await demo.state();
  assert.equal(st.track, null);
  assert.equal(st.playing, false);

  await demo.volume(3);
  assert.equal((await demo.state()).volume, 3);
  const rooms = await demo.speakers();
  await demo.useSpeaker(rooms[1]);
  assert.equal((await demo.state()).device.name, rooms[1].name);
});
