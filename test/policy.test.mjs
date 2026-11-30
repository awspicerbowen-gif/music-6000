// Rules the page must keep, checked against the files themselves. These exist so that a later
// edit cannot quietly loosen them: if one fails, the change that broke it needs a second look.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCOPES } from '../js/spotify.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const html = read('index.html');
const scripts = fs.readdirSync(path.join(root, 'js')).filter((f) => f.endsWith('.js')).map((f) => ['js/' + f, read('js/' + f)]);
scripts.push(['config.js', read('config.js')]);

function policy() {
  const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(m, 'index.html must carry a Content-Security-Policy');
  const out = {};
  for (const part of m[1].split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) out[name] = values;
  }
  return out;
}

test('the page may load and fetch only its own files, and talk only to Spotify', () => {
  const p = policy();
  assert.deepEqual(p['default-src'], ["'none'"]);
  assert.deepEqual(p['script-src'], ["'self'"]);
  assert.deepEqual(p['style-src'], ["'self'"]);
  assert.deepEqual(p['img-src'], ["'self'"]);
  assert.deepEqual(p['manifest-src'], ["'self'"]);
  assert.deepEqual(p['connect-src'], ["'self'", 'https://api.spotify.com', 'https://accounts.spotify.com']);
  assert.deepEqual(p['base-uri'], ["'none'"]);
  assert.deepEqual(p['form-action'], ["'none'"]);
  assert.deepEqual(p['require-trusted-types-for'], ["'script'"]);
  assert.deepEqual(p['trusted-types'], ["'none'"]);
  for (const [name, values] of Object.entries(p)) {
    for (const v of values) {
      assert.ok(!/unsafe-inline|unsafe-eval|unsafe-hashes|^\*$|^data:|^blob:|^https?:$/.test(v), name + ' must not allow ' + v);
    }
  }
});

test('the policy comes before anything the page loads', () => {
  const at = html.indexOf('http-equiv="Content-Security-Policy"');
  for (const tag of ['<link', '<script', '<style', '<img']) {
    const first = html.indexOf(tag);
    assert.ok(first === -1 || first > at, tag + ' appears before the policy');
  }
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
});

test('the page has no inline script, no inline handlers, and loads nothing from another site', () => {
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    assert.match(m[1], /\bsrc="[^"]+"/, 'every script must come from a file');
    assert.equal(m[2].trim(), '', 'no script text in the page');
  }
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'no inline event handlers');
  assert.doesNotMatch(html, /\sstyle\s*=/i, 'no inline styles');
  assert.doesNotMatch(html, /<style\b/i, 'no style blocks');
  for (const m of html.matchAll(/\b(?:src|href)="([^"]+)"/g)) {
    assert.doesNotMatch(m[1], /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i, 'only the project’s own files may be loaded: ' + m[1]);
  }
  const css = read('style.css');
  assert.doesNotMatch(css, /@import/i);
  assert.doesNotMatch(css, /url\(/i, 'the stylesheet loads nothing');
});

test('no code builds HTML or code from text', () => {
  const banned = [/\binnerHTML\b/, /\bouterHTML\b/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /new\s+Function\b/, /\bsetAttribute\(\s*['"]on/, /javascript:/i, /\bsrcdoc\b/];
  for (const [name, src] of scripts) {
    for (const rule of banned) assert.doesNotMatch(src, rule, name + ' must not use ' + rule);
    assert.doesNotMatch(src, /setTimeout\(\s*['"`]/, name + ' must not pass text to setTimeout');
  }
});

test('the only outside addresses in the code are Spotify’s', () => {
  const allowed = new Set(['https://accounts.spotify.com', 'https://api.spotify.com', 'https://developer.spotify.com']);
  for (const [name, src] of scripts) {
    for (const m of src.matchAll(/https?:\/\/[A-Za-z0-9.-]+/g)) assert.ok(allowed.has(m[0]), name + ' mentions ' + m[0]);
  }
});

test('the login asks Spotify for playback control and nothing else', () => {
  assert.deepEqual(SCOPES.split(' ').sort(), ['user-modify-playback-state', 'user-read-currently-playing', 'user-read-playback-state']);
});

test('the settings file holds no secret', () => {
  const config = read('config.js');
  const settings = config.replace(/\/\*[\s\S]*?\*\//g, '');       // the settings themselves, without the comments
  assert.doesNotMatch(settings, /secret|token|password|refresh/i);
  const id = config.match(/clientId:\s*'([^']*)'/);
  assert.ok(id, 'config.js must set clientId');
  assert.match(id[1], /^(?:[0-9a-f]{32})?$/, 'clientId is either empty or a Spotify client id, never anything else');
});

test('nothing but the page’s own storage keys is ever written', () => {
  const keys = new Set();
  for (const [, src] of scripts) for (const m of src.matchAll(/'(music6000\.[a-z]+)'/g)) keys.add(m[1]);
  assert.deepEqual([...keys].sort(), ['music6000.pkce', 'music6000.probe', 'music6000.sound', 'music6000.speaker', 'music6000.tokens', 'music6000.voice']);
});
