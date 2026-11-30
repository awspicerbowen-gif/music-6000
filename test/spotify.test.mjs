// The Spotify link, tested without a browser and without Spotify: fetch, storage, crypto and the
// clock are all handed in, so every request the app would make can be inspected here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createSpotify, MusicError, SCOPES, toPercent, fromPercent } from '../js/spotify.js';

function memoryStorage(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    dump: () => Object.fromEntries(m),
  };
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const empty = (status = 204) => new Response(null, { status });

/* A stand-in for fetch. `handler(call)` returns a Response; every call is recorded. */
function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const u = new URL(url);
    const call = {
      url, method: init.method || 'GET', path: u.pathname, query: Object.fromEntries(u.searchParams),
      headers: init.headers || {}, body: init.body,
    };
    if (typeof call.body === 'string' && call.headers['Content-Type'] === 'application/json') call.json = JSON.parse(call.body);
    if (typeof call.body === 'string' && call.headers['Content-Type'] === 'application/x-www-form-urlencoded') call.form = Object.fromEntries(new URLSearchParams(call.body));
    calls.push(call);
    return handler(call);
  };
  fn.calls = calls;
  return fn;
}

const LINKED = { 'music6000.tokens': JSON.stringify({ access: 'AT-1', refresh: 'RT-1', expires: 10_000_000 }) };

function make({ handler, seed = {}, clock = { t: 1_000_000 }, extra = {} } = {}) {
  const storage = memoryStorage(seed);
  const fetch = fakeFetch(handler || (() => empty()));
  const sp = createSpotify({
    clientId: 'client-123', redirectUri: 'https://example.test/app/', storage, fetch, crypto: webcrypto,
    now: () => clock.t, ...extra,
  });
  return { sp, storage, fetch, clock };
}

const track = (id, name, artist, explicit = false, extra = {}) => ({
  id, name, type: 'track', uri: 'spotify:track:' + id, duration_ms: 200_000, explicit, artists: [{ name: artist }], ...extra,
});
const device = (id, name, extra = {}) => ({ id, name, type: 'Speaker', is_active: false, is_restricted: false, supports_volume: true, volume_percent: 50, ...extra });

test('volume maps between 0-9 and 0-100', () => {
  assert.equal(toPercent(0), 0);
  assert.equal(toPercent(9), 100);
  assert.equal(toPercent(7), 78);
  assert.equal(toPercent(12), 100);
  for (let n = 0; n <= 9; n++) assert.equal(fromPercent(toPercent(n)), n);
});

test('login address carries a PKCE challenge that matches the stored verifier', async () => {
  const { sp, storage } = make();
  assert.equal(sp.linked(), false);
  assert.equal(sp.canLogin(), true);
  const url = new URL(await sp.loginUrl());
  assert.equal(url.origin + url.pathname, 'https://accounts.spotify.com/authorize');
  const q = Object.fromEntries(url.searchParams);
  assert.equal(q.client_id, 'client-123');
  assert.equal(q.response_type, 'code');
  assert.equal(q.redirect_uri, 'https://example.test/app/');
  assert.equal(q.code_challenge_method, 'S256');
  assert.equal(q.scope, SCOPES);
  const saved = JSON.parse(storage.dump()['music6000.pkce']);
  assert.equal(saved.state, q.state);
  assert.match(saved.verifier, /^[A-Za-z0-9\-_]{64}$/);
  const digest = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(saved.verifier));
  const expected = Buffer.from(digest).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.equal(q.code_challenge, expected);
  assert.doesNotMatch(q.code_challenge, /[+/=]/);
});

test('coming back with a code swaps it for tokens, with no secret', async () => {
  const { sp, storage, fetch } = make({
    handler: () => json({ access_token: 'AT-9', token_type: 'Bearer', expires_in: 3600, refresh_token: 'RT-9', scope: SCOPES }),
  });
  const login = new URL(await sp.loginUrl());
  const saved = JSON.parse(storage.dump()['music6000.pkce']);
  const result = await sp.finishLogin('?code=THE-CODE&state=' + login.searchParams.get('state'));
  assert.deepEqual(result, { status: 'linked' });
  assert.equal(sp.linked(), true);
  const call = fetch.calls[0];
  assert.equal(call.url, 'https://accounts.spotify.com/api/token');
  assert.equal(call.method, 'POST');
  assert.equal(call.headers.Authorization, undefined);
  assert.deepEqual(call.form, {
    grant_type: 'authorization_code', code: 'THE-CODE', redirect_uri: 'https://example.test/app/',
    client_id: 'client-123', code_verifier: saved.verifier,
  });
  assert.equal(storage.dump()['music6000.pkce'], undefined);
  assert.equal(JSON.parse(storage.dump()['music6000.tokens']).refresh, 'RT-9');
});

test('a page load with nothing from Spotify changes nothing', async () => {
  const { sp, fetch } = make();
  assert.deepEqual(await sp.finishLogin(''), { status: 'none' });
  assert.deepEqual(await sp.finishLogin('?something=else'), { status: 'none' });
  assert.equal(fetch.calls.length, 0);
});

test('a refused login and a reply that does not match are both reported, not trusted', async () => {
  const a = make();
  await a.sp.loginUrl();
  assert.deepEqual(await a.sp.finishLogin('?error=access_denied&state=x'), { status: 'refused', detail: 'access_denied' });
  assert.equal(a.sp.linked(), false);

  const b = make();
  await b.sp.loginUrl();
  const r = await b.sp.finishLogin('?code=STOLEN&state=not-ours');
  assert.equal(r.status, 'failed');
  assert.equal(b.fetch.calls.length, 0);
  assert.equal(b.sp.linked(), false);

  const c = make({ handler: () => json({ error: 'invalid_client', error_description: 'Invalid redirect URI' }, 400) });
  const url = new URL(await c.sp.loginUrl());
  const failed = await c.sp.finishLogin('?code=X&state=' + url.searchParams.get('state'));
  assert.deepEqual(failed, { status: 'failed', detail: 'Invalid redirect URI' });
});

test('search asks for tracks, hides explicit songs and repeats, and keeps five', async () => {
  const items = [
    track('a', 'Yellow', 'Coldplay'), track('b', 'Yellow', 'Coldplay'), track('c', 'Rude One', 'Somebody', true),
    track('d', 'Yellow Submarine', 'The Beatles'), track('e', 'Three', 'X'), track('f', 'Four', 'X'),
    track('g', 'Five', 'X'), track('h', 'Six', 'X'), track('i', 'Gone', 'X', false, { is_playable: false }),
  ];
  const { sp, fetch } = make({ seed: LINKED, handler: () => json({ tracks: { items } }) });
  const found = await sp.search('yellow');
  const call = fetch.calls[0];
  assert.equal(call.url.split('?')[0], 'https://api.spotify.com/v1/search');
  assert.deepEqual(call.query, { q: 'yellow', type: 'track', limit: '10' });
  assert.equal(call.headers.Authorization, 'Bearer AT-1');
  assert.deepEqual(found.map((t) => t.title), ['Yellow', 'Yellow Submarine', 'Three', 'Four', 'Five']);
  assert.equal(found.hidden, 1);
  assert.deepEqual(found[0], { title: 'Yellow', artist: 'Coldplay', dur: 200, uri: 'spotify:track:a', explicit: false });
});

test('explicit songs come through when the block is off, and a market is passed when set', async () => {
  const items = [track('c', 'Rude One', 'Somebody', true)];
  const { sp, fetch } = make({ seed: LINKED, handler: () => json({ tracks: { items } }), extra: { blockExplicit: false, market: 'GB' } });
  const found = await sp.search('rude');
  assert.equal(found.length, 1);
  assert.equal(found.hidden, 0);
  assert.equal(fetch.calls[0].query.market, 'GB');
});

test('a token close to running out is refreshed first, and the old refresh token is kept', async () => {
  const clock = { t: 9_990_000 };              // ten seconds before AT-1 expires
  const { sp, storage, fetch } = make({
    seed: LINKED, clock,
    handler: (c) => (c.path === '/api/token' ? json({ access_token: 'AT-2', token_type: 'Bearer', expires_in: 3600 }) : json({ tracks: { items: [] } })),
  });
  await sp.search('x');
  assert.deepEqual(fetch.calls[0].form, { grant_type: 'refresh_token', refresh_token: 'RT-1', client_id: 'client-123' });
  assert.equal(fetch.calls[1].headers.Authorization, 'Bearer AT-2');
  const kept = JSON.parse(storage.dump()['music6000.tokens']);
  assert.equal(kept.refresh, 'RT-1');
  assert.equal(kept.expires, 9_990_000 + 3_600_000);
});

test('a new refresh token replaces the old one when Spotify sends one', async () => {
  const { sp, storage } = make({
    seed: LINKED, clock: { t: 9_999_000 },
    handler: (c) => (c.path === '/api/token' ? json({ access_token: 'AT-2', expires_in: 3600, refresh_token: 'RT-2' }) : empty()),
  });
  await sp.pause();
  assert.equal(JSON.parse(storage.dump()['music6000.tokens']).refresh, 'RT-2');
});

test('a 401 means refresh once and try again', async () => {
  let n = 0;
  const { sp, fetch } = make({
    seed: LINKED,
    handler: (c) => {
      if (c.path === '/api/token') return json({ access_token: 'AT-2', expires_in: 3600 });
      n++;
      return n === 1 ? json({ error: { status: 401, message: 'The access token expired' } }, 401) : empty();
    },
  });
  await sp.pause();
  assert.deepEqual(fetch.calls.map((c) => c.path), ['/v1/me/player/pause', '/api/token', '/v1/me/player/pause']);
  assert.equal(fetch.calls[2].headers.Authorization, 'Bearer AT-2');
});

test('a dead refresh token unlinks the terminal', async () => {
  const { sp, storage } = make({
    seed: LINKED, clock: { t: 20_000_000 },
    handler: () => json({ error: 'invalid_grant', error_description: 'Refresh token revoked' }, 400),
  });
  await assert.rejects(sp.pause(), (err) => err instanceof MusicError && err.code === 'NOT_LINKED');
  assert.equal(sp.linked(), false);
  assert.equal(storage.dump()['music6000.tokens'], undefined);
});

test('a refresh that fails for another reason does not throw the link away', async () => {
  const { sp } = make({ seed: LINKED, clock: { t: 20_000_000 }, handler: () => json({ error: 'server_error' }, 503) });
  await assert.rejects(sp.pause(), (err) => err instanceof MusicError && err.code === 'LINK_FAILED');
  assert.equal(sp.linked(), true);
});

test('several calls waiting on a refresh share one', async () => {
  const { sp, fetch } = make({
    seed: LINKED, clock: { t: 20_000_000 },
    handler: (c) => (c.path === '/api/token' ? json({ access_token: 'AT-2', expires_in: 3600 }) : empty()),
  });
  await Promise.all([sp.pause(), sp.next(), sp.pause()]);
  assert.equal(fetch.calls.filter((c) => c.path === '/api/token').length, 1);
});

test('with no link, nothing is sent', async () => {
  const { sp, fetch } = make();
  await assert.rejects(sp.search('x'), (err) => err.code === 'NOT_LINKED');
  assert.equal(fetch.calls.length, 0);
});

test('play goes to the chosen speaker, then the active one, then the only one', async () => {
  const run = async (devices, seed = {}) => {
    const { sp, fetch } = make({
      seed: { ...LINKED, ...seed },
      handler: (c) => (c.path === '/v1/me/player/devices' ? json({ devices }) : empty()),
    });
    const where = await sp.play({ uri: 'spotify:track:a', title: 'A' });
    return { where, play: fetch.calls.find((c) => c.path === '/v1/me/player/play') };
  };

  const chosen = await run([device('k', 'Kitchen', { is_active: true }), device('p', 'Playroom')], { 'music6000.speaker': JSON.stringify({ id: 'p', name: 'Playroom' }) });
  assert.equal(chosen.play.query.device_id, 'p');
  assert.equal(chosen.play.method, 'PUT');
  assert.deepEqual(chosen.play.json, { uris: ['spotify:track:a'] });
  assert.equal(chosen.where.name, 'Playroom');

  const byName = await run([device('new-id', 'Playroom'), device('k', 'Kitchen', { is_active: true })], { 'music6000.speaker': JSON.stringify({ id: 'old-id', name: 'Playroom' }) });
  assert.equal(byName.play.query.device_id, 'new-id');

  const active = await run([device('k', 'Kitchen'), device('p', 'Playroom', { is_active: true })]);
  assert.equal(active.play.query.device_id, 'p');

  const only = await run([device('k', 'Kitchen')]);
  assert.equal(only.play.query.device_id, 'k');
});

test('play says so when it cannot tell where to play', async () => {
  const none = make({ seed: LINKED, handler: () => json({ devices: [] }) });
  await assert.rejects(none.sp.play({ uri: 'spotify:track:u' }), (err) => err.code === 'NO_SPEAKER');

  const many = make({ seed: LINKED, handler: () => json({ devices: [device('k', 'Kitchen'), device('p', 'Playroom')] }) });
  await assert.rejects(many.sp.play({ uri: 'spotify:track:u' }), (err) => err.code === 'CHOOSE_SPEAKER');
  assert.equal(many.fetch.calls.some((c) => c.path === '/v1/me/player/play'), false);

  const restricted = make({ seed: LINKED, handler: () => json({ devices: [device('k', 'Car', { is_restricted: true })] }) });
  await assert.rejects(restricted.sp.play({ uri: 'spotify:track:u' }), (err) => err.code === 'NO_SPEAKER');
});

test('queue, pause, resume and skip use the documented calls', async () => {
  const { sp, fetch } = make({
    seed: LINKED,
    handler: (c) => (c.path === '/v1/me/player/devices' ? json({ devices: [device('k', 'Kitchen', { is_active: true })] }) : empty()),
  });
  assert.equal(await sp.enqueue({ uri: 'spotify:track:q' }), null);
  await sp.pause();
  await sp.resume();
  await sp.next();
  const sent = fetch.calls.filter((c) => c.path !== '/v1/me/player/devices').map((c) => [c.method, c.path, c.query, c.body]);
  assert.deepEqual(sent, [
    ['POST', '/v1/me/player/queue', { uri: 'spotify:track:q', device_id: 'k' }, undefined],
    ['PUT', '/v1/me/player/pause', {}, undefined],
    ['PUT', '/v1/me/player/play', { device_id: 'k' }, undefined],
    ['POST', '/v1/me/player/next', {}, undefined],
  ]);
});

test('a player command answered with something that is not JSON still counts as done', async () => {
  const { sp } = make({ seed: LINKED, handler: () => new Response('\u001f�\b\u0000 not json', { status: 200 }) });
  await sp.pause();
});

test('what is playing is read into the terminal’s own terms', async () => {
  const playing = {
    is_playing: true, progress_ms: 61_500,
    item: track('a', 'Starman', 'David Bowie', false, { duration_ms: 254_000 }),
    device: device('k', 'Kitchen Echo', { is_active: true, volume_percent: 78 }),
  };
  const { sp, fetch } = make({ seed: LINKED, handler: () => json(playing) });
  assert.deepEqual(await sp.state(), {
    track: { title: 'Starman', artist: 'David Bowie', dur: 254, uri: 'spotify:track:a', explicit: false },
    playing: true, pos: 62, volume: 7,
    device: { id: 'k', name: 'Kitchen Echo', supportsVolume: true },
  });
  assert.equal(fetch.calls[0].path, '/v1/me/player');

  const idle = make({ seed: LINKED, handler: () => empty(204) });
  assert.deepEqual(await idle.sp.state(), { track: null, playing: false, pos: 0, volume: null, device: null });
});

test('volume is sent as a percentage, and refused cleanly where the speaker sets its own', async () => {
  const ok = make({
    seed: LINKED,
    handler: (c) => (c.method === 'GET' ? json({ is_playing: true, item: null, device: device('k', 'Kitchen', { is_active: true }) }) : empty()),
  });
  await ok.sp.volume(7);
  const put = ok.fetch.calls.find((c) => c.path === '/v1/me/player/volume');
  assert.equal(put.method, 'PUT');
  assert.deepEqual(put.query, { volume_percent: '78' });

  const fixed = make({ seed: LINKED, handler: () => json({ is_playing: true, device: device('i', 'iPad', { supports_volume: false, volume_percent: null }) }) });
  await assert.rejects(fixed.sp.volume(3), (err) => err.code === 'VOLUME_FIXED');
  assert.equal(fixed.fetch.calls.some((c) => c.path === '/v1/me/player/volume'), false);

  const nothing = make({ seed: LINKED, handler: () => empty(204) });
  await assert.rejects(nothing.sp.volume(3), (err) => err.code === 'NO_SPEAKER');
});

test('choosing a speaker remembers it and moves the music there', async () => {
  const { sp, storage, fetch } = make({ seed: LINKED });
  await sp.useSpeaker({ id: 'p', name: 'Playroom' });
  assert.deepEqual(JSON.parse(storage.dump()['music6000.speaker']), { id: 'p', name: 'Playroom' });
  const call = fetch.calls[0];
  assert.equal(call.method, 'PUT');
  assert.equal(call.path, '/v1/me/player');
  assert.deepEqual(call.json, { device_ids: ['p'], play: false });

  const quiet = make({ seed: LINKED, handler: () => json({ error: { status: 404, message: 'Device not found', reason: 'DEVICE_NOT_FOUND' } }, 404) });
  await quiet.sp.useSpeaker({ id: 'p', name: 'Playroom' });        // nothing to move is not a failure
  assert.ok(quiet.storage.dump()['music6000.speaker']);
});

test('speakers lists what can be controlled and marks the chosen one', async () => {
  const { sp } = make({
    seed: { ...LINKED, 'music6000.speaker': JSON.stringify({ id: 'p', name: 'Playroom' }) },
    handler: () => json({ devices: [device('k', 'Kitchen', { is_active: true }), device('p', 'Playroom'), device('c', 'Car', { is_restricted: true }), device(null, 'Ghost')] }),
  });
  assert.deepEqual((await sp.speakers()).map((d) => [d.name, d.active, d.chosen]), [['Kitchen', true, false], ['Playroom', false, true]]);
});

test('the queue is read as a short list of songs', async () => {
  const { sp } = make({ seed: LINKED, handler: () => json({ currently_playing: track('a', 'A', 'X'), queue: [track('b', 'B', 'Y'), null, track('c', 'C', 'Z')] }) });
  assert.deepEqual((await sp.queue()).map((t) => t.title), ['B', 'C']);
});

test('Spotify’s refusals are turned into reasons the terminal can explain', async () => {
  const cases = [
    [json({ error: { status: 404, message: 'Player command failed: No active device found', reason: 'NO_ACTIVE_DEVICE' } }, 404), 'NO_SPEAKER'],
    [json({ error: { status: 403, message: 'Player command failed: Premium required', reason: 'PREMIUM_REQUIRED' } }, 403), 'PREMIUM'],
    [json({ error: { status: 403, message: 'Player command failed: Cannot control device volume', reason: 'VOLUME_CONTROL_DISALLOW' } }, 403), 'VOLUME_FIXED'],
    [json({ error: { status: 403, message: 'Player command failed: Restriction violated', reason: 'UNKNOWN' } }, 403), 'RESTRICTED'],
    [new Response('User not registered in the Developer Dashboard', { status: 403 }), 'NOT_ALLOWED'],
    [json({ error: { status: 429, message: 'API rate limit exceeded' } }, 429), 'BUSY'],
    [json({ error: { status: 500, message: 'Server error' } }, 500), 'FAULT'],
    [empty(404), 'NO_SPEAKER'],
  ];
  for (const [response, code] of cases) {
    const { sp } = make({ seed: LINKED, handler: () => response });
    await assert.rejects(sp.next(), (err) => err instanceof MusicError && err.code === code, 'expected ' + code);
  }
  const offline = make({ seed: LINKED, handler: () => { throw new TypeError('Failed to fetch'); } });
  await assert.rejects(offline.sp.next(), (err) => err.code === 'OFFLINE');
});

test('unlink forgets the tokens', () => {
  const { sp, storage } = make({ seed: LINKED });
  assert.equal(sp.linked(), true);
  sp.unlink();
  assert.equal(sp.linked(), false);
  assert.equal(storage.dump()['music6000.tokens'], undefined);
});

test('a song address that is not one of Spotify’s is never sent on', async () => {
  for (const uri of ['https://evil.example/song', 'spotify:track:abc&device_id=other', 'spotify:playlist:abc', '', undefined, 42]) {
    const { sp, fetch } = make({ seed: LINKED, handler: () => json({ devices: [device('k', 'Kitchen', { is_active: true })] }) });
    await assert.rejects(sp.play({ uri }), (err) => err instanceof MusicError && err.code === 'FAULT');
    await assert.rejects(sp.enqueue({ uri }), (err) => err instanceof MusicError && err.code === 'FAULT');
    assert.equal(fetch.calls.length, 0, 'nothing may be sent for ' + String(uri));
  }
});

test('a refusal reason from the address bar is passed on only if it is a plain code', async () => {
  for (const [planted, kept] of [['access_denied', 'access_denied'], ['<b>PHONE 0800</b>', ''], ['CALL NOW', ''], ['a'.repeat(60), '']]) {
    const { sp } = make();
    assert.deepEqual(await sp.finishLogin('?error=' + encodeURIComponent(planted)), { status: 'refused', detail: kept });
  }
});
