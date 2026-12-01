// The Spotify link, tested without a browser and without Spotify: fetch, storage, crypto and the
// clock are all handed in, so every request the app would make can be inspected here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createSpotify, MusicError, SCOPES, PLAYER_SCOPES, toPercent, fromPercent } from '../js/spotify.js';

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

/* ── Albums ── */
const artist = (id, name) => ({ id, name, type: 'artist', uri: 'spotify:artist:' + id });
const album = (id, name, date, extra = {}) => ({
  id, name, type: 'album', uri: 'spotify:album:' + id, release_date: date, release_date_precision: 'day', total_tracks: 12,
  album_type: 'album', artists: [{ name: 'Whoever' }], ...extra,
});
/* A stand-in catalogue: who a search finds, and which albums each artist has in which group. */
function catalogue({ artists = [], albums = {}, tracks = {} }) {
  return (call) => {
    if (call.path === '/v1/search') return json({ artists: { items: artists } });
    const ofArtist = /^\/v1\/artists\/([^/]+)\/albums$/.exec(call.path);
    if (ofArtist) {
      const all = (albums[ofArtist[1]] || {})[call.query.include_groups] || [];
      const offset = Number(call.query.offset), limit = Number(call.query.limit);
      return json({ items: all.slice(offset, offset + limit), total: all.length, limit, offset, next: offset + limit < all.length ? 'https://api.spotify.com/v1/next-page' : null });
    }
    const ofAlbum = /^\/v1\/albums\/([^/]+)\/tracks$/.exec(call.path);
    if (ofAlbum) return json({ items: tracks[ofAlbum[1]] || [] });
    if (call.path === '/v1/me/player/devices') return json({ devices: [device('k', 'Kitchen', { is_active: true })] });
    return empty();
  };
}

test('albums finds the artist that was typed and asks for their albums ten at a time', async () => {
  const records = Array.from({ length: 23 }, (_, i) => album('alb' + i, 'Record ' + (i + 1), String(1970 + i) + '-05-01'));
  const { sp, fetch } = make({
    seed: LINKED, extra: { market: 'GB' },
    handler: catalogue({ artists: [artist('ql', 'Queen Latifah'), artist('q', 'Queen')], albums: { q: { 'album,compilation': records } } }),
  });
  const found = await sp.albums('QUEEN');
  assert.equal(found.artist, 'Queen', 'the name that was typed wins over the first answer');
  const search = fetch.calls[0];
  assert.deepEqual([search.path, search.query.q, search.query.type, search.query.limit, search.query.market], ['/v1/search', 'QUEEN', 'artist', '5', 'GB']);
  const asked = fetch.calls.slice(1);
  assert.deepEqual(asked.map((c) => c.path), ['/v1/artists/q/albums', '/v1/artists/q/albums', '/v1/artists/q/albums']);
  assert.deepEqual(asked.map((c) => c.query.offset), ['0', '10', '20']);
  for (const c of asked) {
    assert.equal(c.query.limit, '10', 'never more than ten at a time');
    assert.equal(c.query.include_groups, 'album,compilation');
    assert.equal(c.query.market, 'GB');
    assert.equal(c.headers.Authorization, 'Bearer AT-1');
  }
  assert.equal(found.albums.length, 23);
  assert.deepEqual(found.albums.slice(0, 2).map((a) => [a.title, a.year, a.id]), [['Record 23', '1992', 'alb22'], ['Record 22', '1991', 'alb21']], 'newest first');
  assert.equal(found.albums[22].title, 'Record 1');
});

test('with no exact name, the first artist found is used; accents and capitals do not matter', async () => {
  const one = make({ seed: LINKED, handler: catalogue({ artists: [artist('p', 'P!nk'), artist('pf', 'Pink Floyd')], albums: { p: { 'album,compilation': [album('a1', 'Trustfall', '2023-02-17')] } } }) });
  assert.equal((await one.sp.albums('PINK')).artist, 'P!nk');
  const two = make({ seed: LINKED, handler: catalogue({ artists: [artist('x', 'Beyonce Tribute Band'), artist('b', 'Beyoncé')], albums: { b: { 'album,compilation': [album('a2', 'Lemonade', '2016-04-23')] } } }) });
  const found = await two.sp.albums('BEYONCE');
  assert.equal(found.artist, 'Beyoncé');
  assert.deepEqual(found.albums.map((a) => a.title), ['Lemonade']);
});

test('each album name is listed once, and entries that are not sound are left out', async () => {
  const items = [
    album('jazz2', 'Jazz', '2011-06-27'), album('jazz1', 'JAZZ', '1978-11-10'),          // the same album in two editions
    album('plus', '+', '2011-09-09'), album('equals', '=', '2021-10-29'),                 // names that are all symbols are different albums
    album('../../me', 'Path Trick', '2020-01-01'), album('ok/slash', 'Slash Trick', '2020-01-01'),
    { ...album('noname', '', '2020-01-01') }, null, 'nonsense',
    album('undated', 'No Date', undefined),
  ];
  const { sp, fetch } = make({ seed: LINKED, handler: catalogue({ artists: [artist('q', 'Queen')], albums: { q: { 'album,compilation': items } } }) });
  const found = await sp.albums('queen');
  assert.deepEqual(found.albums.map((a) => a.id), ['equals', 'plus', 'jazz2', 'undated']);
  assert.deepEqual(found.albums.map((a) => a.year), ['2021', '2011', '2011', '']);
  assert.ok(fetch.calls.every((c) => !c.url.includes('..')), 'nothing odd was put into an address');
});

test('an artist with no albums has their singles listed; no artist, nothing; fifty albums at most', async () => {
  const singles = make({ seed: LINKED, handler: catalogue({ artists: [artist('n', 'Newcomer')], albums: { n: { single: [album('s1', 'First Song', '2026-05-01', { album_type: 'single' })] } } }) });
  const found = await singles.sp.albums('newcomer');
  assert.deepEqual(found.albums.map((a) => a.title), ['First Song']);
  assert.deepEqual(singles.fetch.calls.slice(1).map((c) => c.query.include_groups), ['album,compilation', 'single']);

  const nobody = make({ seed: LINKED, handler: catalogue({ artists: [] }) });
  assert.deepEqual(await nobody.sp.albums('zzzz'), { artist: '', albums: [] });
  assert.equal(nobody.fetch.calls.length, 1, 'with nobody found, no albums are asked for');

  const odd = make({ seed: LINKED, handler: catalogue({ artists: [artist('../me', 'Trick'), { name: 'No Id' }, null] }) });
  assert.deepEqual(await odd.sp.albums('trick'), { artist: '', albums: [] }, 'an artist whose id is not sound is not an artist');

  const many = Array.from({ length: 80 }, (_, i) => album('m' + i, 'Volume ' + i, '2000-01-01'));
  const prolific = make({ seed: LINKED, handler: catalogue({ artists: [artist('v', 'Various')], albums: { v: { 'album,compilation': many } } }) });
  assert.equal((await prolific.sp.albums('various')).albums.length, 50);
  assert.equal(prolific.fetch.calls.length, 6, 'one search and five pages of ten');
});

test('the songs on an album come in order, without the explicit ones or any that cannot be played', async () => {
  const songs = [
    track('t1', 'Opening', 'Queen'), track('t2', 'Rude One', 'Queen', true), track('t3', 'Closing', 'Queen'),
    track('t4', 'Not Here', 'Queen', false, { is_playable: false }), { name: 'No Address' }, track('t5', 'Bad Address', 'Queen', false, { uri: 'https://evil.example/x' }),
  ];
  const { sp, fetch } = make({ seed: LINKED, extra: { market: 'GB' }, handler: catalogue({ tracks: { abc123: songs } }) });
  const list = await sp.albumTracks({ id: 'abc123', title: 'An Album' });
  assert.deepEqual(list.map((t) => [t.title, t.artist, t.dur, t.uri]), [['Opening', 'Queen', 200, 'spotify:track:t1'], ['Closing', 'Queen', 200, 'spotify:track:t3']]);
  assert.equal(list.hidden, 1);
  assert.deepEqual([fetch.calls[0].path, fetch.calls[0].query.limit, fetch.calls[0].query.market], ['/v1/albums/abc123/tracks', '50', 'GB']);

  const all = make({ seed: LINKED, extra: { blockExplicit: false }, handler: catalogue({ tracks: { abc123: songs } }) });
  const open = await all.sp.albumTracks({ id: 'abc123' });
  assert.deepEqual(open.map((t) => t.title), ['Opening', 'Rude One', 'Closing']);
  assert.equal(open.hidden, 0);

  for (const id of ['../me/player', 'abc/def', 'abc?x=1', '', undefined, 42]) {
    const bad = make({ seed: LINKED, handler: catalogue({}) });
    await assert.rejects(bad.sp.albumTracks({ id }), (err) => err instanceof MusicError && err.code === 'FAULT');
    assert.equal(bad.fetch.calls.length, 0, 'nothing may be sent for ' + String(id));
  }
});

test('a run of songs is sent as one list, to the speaker a single song would go to', async () => {
  const { sp, fetch } = make({ seed: LINKED, handler: catalogue({}) });
  const run = [{ uri: 'spotify:track:a1' }, { uri: 'spotify:track:b2' }, { uri: 'spotify:track:c3' }];
  const where = await sp.playList(run);
  assert.equal(where.name, 'Kitchen');
  const sent = fetch.calls[fetch.calls.length - 1];
  assert.deepEqual([sent.method, sent.path, sent.query.device_id], ['PUT', '/v1/me/player/play', 'k']);
  assert.deepEqual(sent.json, { uris: ['spotify:track:a1', 'spotify:track:b2', 'spotify:track:c3'] });

  const long = make({ seed: LINKED, handler: catalogue({}) });
  await long.sp.playList(Array.from({ length: 70 }, (_, i) => ({ uri: 'spotify:track:n' + i })));
  assert.equal(long.fetch.calls[long.fetch.calls.length - 1].json.uris.length, 50, 'fifty at most');

  for (const bad of [[], null, [{ uri: 'spotify:track:ok' }, { uri: 'https://evil.example/song' }], [{ uri: 'spotify:album:abc' }]]) {
    const none = make({ seed: LINKED, handler: catalogue({}) });
    await assert.rejects(none.sp.playList(bad), (err) => err instanceof MusicError && err.code === 'FAULT');
    assert.equal(none.fetch.calls.length, 0, 'one bad address and nothing is sent at all');
  }
});

test('an album that has gone is a fault of the archive, not a missing speaker', async () => {
  const gone = () => json({ error: { status: 404, message: 'Resource not found' } }, 404);
  const { sp } = make({ seed: LINKED, handler: gone });
  await assert.rejects(sp.albumTracks({ id: 'abc123' }), (err) => err instanceof MusicError && err.code === 'FAULT');
  await assert.rejects(sp.next(), (err) => err instanceof MusicError && err.code === 'NO_SPEAKER', 'from the player it still means no speaker');
});

/* ── This screen as a speaker ── */
test('the login asks for streaming only when this screen is to play the music', async () => {
  const plain = make();
  assert.equal(new URL(await plain.sp.loginUrl()).searchParams.get('scope'), SCOPES);
  const here = make({ extra: { playHere: true } });
  assert.equal(new URL(await here.sp.loginUrl()).searchParams.get('scope'), SCOPES + ' ' + PLAYER_SCOPES);
  assert.deepEqual(PLAYER_SCOPES.split(' '), ['streaming', 'user-read-email', 'user-read-private']);
});

test('what Spotify allowed at login is remembered, and decides whether this screen may play', async () => {
  const reply = (scope) => json({ access_token: 'AT-NEW', token_type: 'Bearer', expires_in: 3600, refresh_token: 'RT-NEW', ...(scope === undefined ? {} : { scope }) });
  const linkWith = async (scope) => {
    const made = make({ extra: { playHere: true }, handler: () => reply(scope) });
    const state = new URL(await made.sp.loginUrl()).searchParams.get('state');
    assert.deepEqual(await made.sp.finishLogin('?code=abc&state=' + state), { status: 'linked' });
    return made;
  };
  const full = await linkWith(SCOPES + ' ' + PLAYER_SCOPES);
  assert.equal(full.sp.canStream(), true);
  assert.equal(JSON.parse(full.storage.dump()['music6000.tokens']).scope, SCOPES + ' ' + PLAYER_SCOPES);
  assert.equal((await linkWith(SCOPES)).sp.canStream(), false, 'a login without the streaming permission may not');
  assert.equal((await linkWith(undefined)).sp.canStream(), false, 'nor one where Spotify did not say');
  assert.equal((await linkWith('user-streaming-almost streamingx')).sp.canStream(), false, 'a near miss is not the permission');

  const old = make({ seed: LINKED, extra: { playHere: true } });
  assert.equal(old.sp.linked(), true);
  assert.equal(old.sp.canStream(), false, 'a link made before the switch was on has to be made again');
  assert.equal(make().sp.canStream(), false, 'and with no link there is nothing to ask');
});

test('a fresh login does not inherit what an older one was allowed', async () => {
  const seed = { 'music6000.tokens': JSON.stringify({ access: 'AT-1', refresh: 'RT-1', expires: 10_000_000, scope: SCOPES + ' ' + PLAYER_SCOPES }) };
  const made = make({ seed, handler: () => json({ access_token: 'AT-2', expires_in: 3600, refresh_token: 'RT-2' }) });
  assert.equal(made.sp.canStream(), true);
  const state = new URL(await made.sp.loginUrl()).searchParams.get('state');
  await made.sp.finishLogin('?code=abc&state=' + state);
  assert.equal(made.sp.canStream(), false);
});

test('a renewed token keeps its permissions unless Spotify says otherwise', async () => {
  const seed = (scope) => ({ 'music6000.tokens': JSON.stringify({ access: 'AT-OLD', refresh: 'RT-1', expires: 1_000_000 + 30_000, scope }) });
  const silent = make({ seed: seed('streaming user-read-playback-state'), handler: (c) => (c.path === '/api/token' ? json({ access_token: 'AT-2', expires_in: 3600 }) : json({ devices: [] })) });
  assert.equal(await silent.sp.token(), 'AT-2', 'a token close to running out is renewed before it is handed over');
  assert.equal(silent.sp.canStream(), true);
  const narrowed = make({ seed: seed('streaming user-read-playback-state'), handler: () => json({ access_token: 'AT-3', expires_in: 3600, scope: 'user-read-playback-state' }) });
  await narrowed.sp.token();
  assert.equal(narrowed.sp.canStream(), false, 'Spotify’s word is taken when it gives it');
  const fresh = make({ seed: LINKED });
  assert.equal(await fresh.sp.token(), 'AT-1', 'a token that is still good is handed over as it is');
  assert.equal(fresh.fetch.calls.length, 0);
  await assert.rejects(make().sp.token(), (err) => err instanceof MusicError && err.code === 'NOT_LINKED');
});

test('a song asked for here plays here, unless another speaker was chosen', async () => {
  const kitchen = device('k', 'Kitchen', { is_active: true }), hall = device('h', 'Hall'), screen = device('me-1', 'MU/SIC 6000', { type: 'Computer' });
  const sentTo = async ({ devices, here, seed = LINKED }) => {
    const made = make({ seed, extra: { playHere: true, here }, handler: (c) => (c.path === '/v1/me/player/devices' ? json({ devices }) : empty()) });
    const where = await made.sp.play({ uri: 'spotify:track:abc' });
    return [where.id, made.fetch.calls[made.fetch.calls.length - 1].query.device_id];
  };
  const here = () => ({ id: 'me-1', name: 'MU/SIC 6000' });
  assert.deepEqual(await sentTo({ devices: [kitchen, hall, screen], here }), ['me-1', 'me-1'], 'this screen comes before the speaker that is playing');
  assert.deepEqual(await sentTo({ devices: [kitchen, hall], here }), ['me-1', 'me-1'], 'even before Spotify has listed it');
  assert.deepEqual(await sentTo({ devices: [], here }), ['me-1', 'me-1'], 'and when it is the only speaker there is');
  const chose = { ...LINKED, 'music6000.speaker': JSON.stringify({ id: 'h', name: 'Hall' }) };
  assert.deepEqual(await sentTo({ devices: [kitchen, hall, screen], here, seed: chose }), ['h', 'h'], 'a speaker that was chosen still wins');
  assert.deepEqual(await sentTo({ devices: [kitchen, hall, screen], here: () => null }), ['k', 'k'], 'when this screen is not ready, things are as they were');
  assert.deepEqual(await sentTo({ devices: [kitchen, hall, screen], here: () => ({ id: '', name: 'x' }) }), ['k', 'k'], 'and a player with no id is not a speaker');
  const picked = { ...LINKED, 'music6000.speaker': JSON.stringify({ id: 'old-id', name: 'MU/SIC 6000' }) };
  assert.deepEqual(await sentTo({ devices: [kitchen, screen], here, seed: picked }), ['me-1', 'me-1'], 'choosing this screen by name survives Spotify giving it a new id');
});

test('the speaker list says which one is this screen', async () => {
  const devices = [device('k', 'Kitchen', { is_active: true }), device('me-1', 'MU/SIC 6000', { type: 'Computer' })];
  const made = make({ seed: LINKED, extra: { here: () => ({ id: 'me-1', name: 'MU/SIC 6000' }) }, handler: () => json({ devices }) });
  assert.deepEqual((await made.sp.speakers()).map((d) => [d.name, d.here, d.active]), [['Kitchen', false, true], ['MU/SIC 6000', true, false]]);
  const none = make({ seed: LINKED, handler: () => json({ devices }) });
  assert.deepEqual((await none.sp.speakers()).map((d) => d.here), [false, false]);
});

