// The sound pack: reading its list safely, and checking that what is shipped in sounds/ is whole.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPack, packAddress, SOUND_ROLES } from '../js/pack.js';

const dir = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'sounds');

test('a well-formed list is read as written', () => {
  const got = readPack({
    name: 'Test pack',
    sounds: {
      key: { gain: 0.5, jitter: 0.05, files: ['key-1.wav', { file: 'key-2.wav', gain: 0.8 }] },
      print2: { files: ['print-2.wav'], via: 'speaker' },
    },
  });
  assert.equal(got.name, 'Test pack');
  assert.deepEqual(got.roles.key, { gain: 0.5, jitter: 0.05, via: 'dry', files: [{ file: 'key-1.wav', gain: 1 }, { file: 'key-2.wav', gain: 0.8 }] });
  assert.deepEqual(got.roles.print2, { gain: 1, jitter: 0, via: 'speaker', files: [{ file: 'print-2.wav', gain: 1 }] });
});

test('anything that is not a plain clip name in the pack’s own folder is dropped', () => {
  const bad = [
    'https://evil.example/a.wav', '//evil.example/a.wav', '../secret.wav', 'sub/a.wav', '/etc/a.wav', 'a.wav?x=1', 'a.wav#x',
    'A.WAV', 'a.exe', 'a.js', 'a', '.wav', '-a.wav', 'a b.wav', 'data:audio/wav;base64,AAAA', 42, null, {}, { file: '../a.wav' },
  ];
  /* A list holds twelve files at most, so the bad names are tried a few at a time beside a good one. */
  for (let i = 0; i < bad.length; i += 5) {
    const got = readPack({ sounds: { key: { files: ['good.wav', ...bad.slice(i, i + 5)] }, feed: { files: bad.slice(i, i + 5) } } });
    assert.deepEqual(got.roles.key.files, [{ file: 'good.wav', gain: 1 }], 'one of these got through: ' + JSON.stringify(bad.slice(i, i + 5)));
    assert.equal(got.roles.feed, undefined, 'a sound left with no usable file is dropped altogether');
  }
});

test('unknown sounds, wild numbers and odd shapes are ignored or reined in', () => {
  const got = readPack({
    name: 'x'.repeat(200),
    sounds: {
      selfDestruct: { files: ['a.wav'] },
      __proto__: { files: ['a.wav'] },
      key22: { files: ['a.wav'] },
      key: { gain: 9999, jitter: -3, via: 'https://evil.example', files: [{ file: 'a.wav', gain: Infinity }, { file: 'b.wav', gain: 'loud' }] },
      ok: 'ok.wav',
      deny: { files: 'deny.wav' },
      error: { files: Array.from({ length: 40 }, (_, i) => 'e-' + i + '.wav') },
    },
  });
  assert.equal(got.name.length, 60);
  assert.deepEqual(Object.keys(got.roles).sort(), ['error', 'key']);
  assert.deepEqual(got.roles.key, { gain: 4, jitter: 0, via: 'dry', files: [{ file: 'a.wav', gain: 1 }, { file: 'b.wav', gain: 1 }] });
  assert.equal(got.roles.error.files.length, 12);
  for (const junk of [null, undefined, 7, 'pack', [], { sounds: [] }, { sounds: null }]) assert.deepEqual(readPack(junk), { name: '', roles: {} });
});

test('a pack can only be named by a plain path inside the page’s own folders', () => {
  assert.equal(packAddress('sounds/pack.json'), 'sounds/pack.json');
  assert.equal(packAddress('pack.json'), 'pack.json');
  for (const bad of ['https://evil.example/pack.json', '//evil.example/pack.json', '/pack.json', '../pack.json', 'sounds/../../pack.json', 'sounds//pack.json', 'sounds/pack.txt', 'sounds/pack.json?x', 'javascript:alert(1)//.json', '', null, 3]) {
    assert.equal(packAddress(bad), '', String(bad));
  }
});

test('the pack that is shipped is whole: every clip listed is there, and nothing else is', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'pack.json'), 'utf8'));
  const got = readPack(raw);
  assert.deepEqual(Object.keys(got.roles).sort(), Object.keys(raw.sounds).sort(), 'no sound in the shipped list should be dropped');
  for (const name of Object.keys(got.roles)) assert.ok(SOUND_ROLES.includes(name.replace(/2$/, '')));
  const listed = new Set();
  for (const [name, role] of Object.entries(got.roles)) {
    assert.equal(role.files.length, raw.sounds[name].files.length, name + ' lost a file');
    assert.ok(role.gain > 0 && role.gain <= 1.5, name + ' has an unlikely gain of ' + role.gain);
    for (const f of role.files) listed.add(f.file);
  }
  const present = fs.readdirSync(dir).filter((f) => /\.(wav|mp3|m4a)$/.test(f));
  assert.deepEqual(present.sort(), [...listed].sort());
  let total = 0;
  for (const f of present) {
    const b = fs.readFileSync(path.join(dir, f));
    total += b.length;
    assert.equal(b.toString('latin1', 0, 4), 'RIFF', f);
    assert.equal(b.toString('latin1', 8, 12), 'WAVE', f);
    assert.equal(b.readUInt16LE(20), 1, f + ' should be plain PCM');
    assert.equal(b.readUInt16LE(22), 1, f + ' should be mono');
    assert.equal(b.readUInt16LE(34), 16, f + ' should be 16-bit');
    assert.equal(b.readUInt32LE(40), b.length - 44, f + ' has a length that does not match its header');
    assert.ok(b.length < 600 * 1024, f + ' is larger than a clip should be');
  }
  assert.ok(total < 2.5 * 1024 * 1024, 'the pack has grown to ' + Math.round(total / 1024) + ' KB');
});

test('every recording used is credited, with its licence', () => {
  const credits = fs.readFileSync(path.join(dir, 'CREDITS.md'), 'utf8');
  assert.match(credits, /CC0 1\.0/);
  assert.match(credits, /creativecommons\.org\/publicdomain\/zero\/1\.0/);
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.wav'))) assert.ok(credits.includes('`' + f + '`'), f + ' is not in CREDITS.md');
  const sources = credits.split('\n').filter((l) => /^\| \[/.test(l));
  assert.equal(sources.length, 12);
  for (const row of sources) assert.match(row, /\]\(https:\/\/(commons\.wikimedia\.org|archive\.org)\//);
});
