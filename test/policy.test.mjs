// Rules the page must keep, checked against the files themselves. These exist so that a later
// edit cannot quietly loosen them: if one fails, the change that broke it needs a second look.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCOPES, PLAYER_SCOPES } from '../js/spotify.js';
import { KIT_URL } from '../js/player.js';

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
  /* Every part of the policy is pinned here, so that adding one, or widening one, fails this test. */
  assert.deepEqual(Object.keys(p).sort(), ['base-uri', 'connect-src', 'default-src', 'form-action', 'frame-src', 'img-src', 'manifest-src', 'require-trusted-types-for', 'script-src', 'style-src', 'trusted-types']);
  assert.deepEqual(p['default-src'], ["'none'"]);
  /* Its own scripts, and Spotify's in-page player, which lives at this one address. */
  assert.deepEqual(p['script-src'], ["'self'", 'https://sdk.scdn.co']);
  assert.deepEqual(p['style-src'], ["'self'"]);
  assert.deepEqual(p['img-src'], ["'self'"]);
  assert.deepEqual(p['manifest-src'], ["'self'"]);
  assert.deepEqual(p['connect-src'], ["'self'", 'https://api.spotify.com', 'https://accounts.spotify.com']);
  /* The player keeps its workings in a hidden frame from the same address. No other frame is allowed. */
  assert.deepEqual(p['frame-src'], ['https://sdk.scdn.co']);
  assert.deepEqual(p['base-uri'], ["'none'"]);
  assert.deepEqual(p['form-action'], ["'none'"]);
  assert.deepEqual(p['require-trusted-types-for'], ["'script'"]);
  /* One named policy may exist, and no second copy of it: the one that vouches for the player's address. */
  assert.deepEqual(p['trusted-types'], ['music6000-player']);
  assert.equal(new URL(KIT_URL).origin, 'https://sdk.scdn.co', 'the player is fetched from the address the policy allows');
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
    for (const m of src.matchAll(/https?:\/\/[A-Za-z0-9.-]+/g)) {
      /* Spotify's player address belongs in the one file that fetches it, and nowhere else. */
      if (name === 'js/player.js' && m[0] === 'https://sdk.scdn.co') continue;
      assert.ok(allowed.has(m[0]), name + ' mentions ' + m[0]);
    }
  }
});

test('Spotify’s player is the only outside code, and there is one way in for it', () => {
  const player = read('js/player.js'), app = read('js/app.js');
  assert.equal(KIT_URL, 'https://sdk.scdn.co/spotify-player.js');
  /* The page itself names no outside script: the player is fetched by code, and only when wanted. */
  assert.doesNotMatch(html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '').replace(/<!--[\s\S]*?-->/g, ''), /scdn|spotify\.com/i);
  for (const [name, src] of scripts) {
    if (name === 'js/player.js') continue;
    assert.doesNotMatch(src, /createElement\(\s*['"]script['"]\s*\)/, name + ' must not add scripts to the page');
    assert.doesNotMatch(src, /trustedTypes|createPolicy/, name + ' must not make a content policy of its own');
  }
  assert.equal((player.match(/createElement\(\s*'script'\s*\)/g) || []).length, 1, 'one place adds a script');
  assert.equal((player.match(/createPolicy\(/g) || []).length, 1, 'one policy is made');
  assert.match(player, /createPolicy\('music6000-player'/, 'and it is the one the page allows');
  assert.match(player, /if \(asked === vouchedFor\) return asked; throw/, 'which vouches for one address and refuses every other');
  /* The address can be swapped only for a test on this machine, and nothing is fetched without the switch. */
  assert.match(app, /const kitUrl = onLoopback && CFG\.sdkUrl \? String\(CFG\.sdkUrl\) : KIT_URL;/);
  assert.match(app, /if \(Music\.kind === 'spotify' && CFG\.playHere\) \{/);
  assert.match(app, /playHere: false,/, 'the switch is off unless config.js turns it on');
});

test('the login asks Spotify for playback control and nothing else', () => {
  assert.deepEqual(SCOPES.split(' ').sort(), ['user-modify-playback-state', 'user-read-currently-playing', 'user-read-playback-state']);
});

test('playing through this screen asks for what Spotify’s player insists on, and the code never uses the rest', () => {
  assert.deepEqual(PLAYER_SCOPES.split(' ').sort(), ['streaming', 'user-read-email', 'user-read-private']);
  /* Two of those would let a program read the account's email and subscription. Nothing here does:
     the only part of an account this code ever asks Spotify about is its player. */
  for (const [name, src] of scripts) {
    for (const m of src.matchAll(/['"`]\/me\b([^'"`]*)/g)) assert.match(m[1], /^\/player/, name + ' asks Spotify about the account: /me' + m[1]);
    assert.doesNotMatch(src, /\/users\//, name + ' asks Spotify about a user');
  }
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
