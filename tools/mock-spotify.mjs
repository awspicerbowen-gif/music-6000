// A stand-in for Spotify, for testing only. It plays both parts: the login server
// (accounts.spotify.com) and the Web API (api.spotify.com/v1), following Spotify's reference:
// it checks the PKCE proof, hands out expiring tokens, wants a Bearer token on every call, answers
// CORS preflights like the real thing, and keeps a log of every request for the test to inspect.
// It is only as true as that reading of the documentation; it is no substitute for a real account.
import http from 'node:http';
import crypto from 'node:crypto';

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const TRACKS = [
  { id: 'yellow1', name: 'Yellow', artists: ['Coldplay'], ms: 266000, explicit: false },
  { id: 'yellow2', name: 'Yellow', artists: ['Coldplay'], ms: 269000, explicit: false },      // the same song on another album
  { id: 'rude', name: 'Yellow Fever (Late Night Mix)', artists: ['Somebody'], ms: 200000, explicit: true },
  { id: 'sub', name: 'Yellow Submarine', artists: ['The Beatles'], ms: 158000, explicit: false },
  { id: 'grown', name: 'Grown Folks Business', artists: ['Somebody Else'], ms: 210000, explicit: true },
  { id: 'starman', name: 'Starman', artists: ['David Bowie'], ms: 254000, explicit: false },
];

const trackObject = (t) => ({
  id: t.id, name: t.name, type: 'track', uri: 'spotify:track:' + t.id, href: 'https://api.spotify.com/v1/tracks/' + t.id,
  duration_ms: t.ms, explicit: t.explicit, is_local: false, disc_number: 1, track_number: 1,
  artists: t.artists.map((name) => ({ name, type: 'artist' })), album: { name: 'An Album', album_type: 'album' },
});

export function createMock({ clientId, redirectUris }) {
  const st = {
    log: [],                         // every request: { method, path, query, body }
    codes: new Map(), access: new Set(), refresh: new Set(), n: 0,
    devices: [
      { id: 'kitchen', name: 'Kitchen Echo', type: 'Speaker', volume_percent: 40 },
      { id: 'playroom', name: 'Playroom', type: 'Speaker', volume_percent: 50 },
    ],
    activeId: null, item: null, playing: false, startedAt: 0, heldAt: 0, queue: [],
  };

  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' };
  const send = (res, status, body, type = 'application/json') => {
    const text = body == null ? '' : typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, { ...cors, ...(text ? { 'Content-Type': type } : {}) });
    res.end(text);
  };
  const playerError = (res, status, message, reason) => send(res, status, { error: { status, message, reason } });
  const deviceObject = (d) => ({ ...d, is_active: d.id === st.activeId, is_private_session: false, is_restricted: false, supports_volume: true });
  const progress = () => (st.item ? Math.min(st.item.ms, st.playing ? Date.now() - st.startedAt : st.heldAt) : 0);
  const issue = () => { const t = 'access-' + (++st.n); st.access.add(t); return t; };

  function token(res, form) {
    if (form.client_id !== clientId) return send(res, 400, { error: 'invalid_client', error_description: 'Invalid client' });
    if (form.grant_type === 'authorization_code') {
      const code = st.codes.get(form.code);
      st.codes.delete(form.code);
      if (!code) return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid authorization code' });
      if (form.redirect_uri !== code.redirect_uri) return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid redirect URI' });
      const proof = b64url(crypto.createHash('sha256').update(String(form.code_verifier || '')).digest());
      if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(String(form.code_verifier || '')) || proof !== code.challenge) {
        return send(res, 400, { error: 'invalid_grant', error_description: 'code_verifier was incorrect' });
      }
      const refresh = 'refresh-' + (++st.n);
      st.refresh.add(refresh);
      return send(res, 200, { access_token: issue(), token_type: 'Bearer', scope: code.scope, expires_in: 3600, refresh_token: refresh });
    }
    if (form.grant_type === 'refresh_token') {
      if (!st.refresh.has(form.refresh_token)) return send(res, 400, { error: 'invalid_grant', error_description: 'Refresh token revoked' });
      return send(res, 200, { access_token: issue(), token_type: 'Bearer', scope: 'x', expires_in: 3600 });   // no new refresh token: the old one stays good
    }
    return send(res, 400, { error: 'unsupported_grant_type' });
  }

  function api(res, method, route, query, body) {
    if (method === 'GET' && route === '/search') {
      const limit = Number(query.limit || 5);
      if (!query.q || query.type !== 'track' || !(limit >= 0 && limit <= 10)) return send(res, 400, { error: { status: 400, message: 'Invalid search' } });
      const want = query.q.toLowerCase().split(/\s+/).filter(Boolean);
      const items = TRACKS.filter((t) => want.every((w) => (t.name + ' ' + t.artists.join(' ')).toLowerCase().includes(w))).slice(0, limit).map(trackObject);
      return send(res, 200, { tracks: { href: '', items, limit, offset: 0, total: items.length, next: null, previous: null } });
    }
    if (method === 'GET' && route === '/me/player/devices') return send(res, 200, { devices: st.devices.map(deviceObject) });
    if (method === 'GET' && route === '/me/player') {
      if (!st.activeId) return send(res, 204);
      return send(res, 200, {
        device: deviceObject(st.devices.find((d) => d.id === st.activeId)), repeat_state: 'off', shuffle_state: false, context: null,
        timestamp: Date.now(), progress_ms: progress(), is_playing: st.playing, item: st.item ? trackObject(st.item) : null,
        currently_playing_type: 'track', actions: { disallows: {} },
      });
    }
    if (method === 'GET' && route === '/me/player/queue') {
      return send(res, 200, { currently_playing: st.item ? trackObject(st.item) : null, queue: st.queue.map(trackObject) });
    }
    /* Everything below is a command. A named device becomes the active one; with none, there must already be one. */
    if (query.device_id) {
      if (!st.devices.some((d) => d.id === query.device_id)) return playerError(res, 404, 'Device not found', 'DEVICE_NOT_FOUND');
      st.activeId = query.device_id;
    }
    const needActive = () => (st.activeId ? false : (playerError(res, 404, 'Player command failed: No active device found', 'NO_ACTIVE_DEVICE'), true));
    if (method === 'PUT' && route === '/me/player/play') {
      if (needActive()) return undefined;
      if (body && Array.isArray(body.uris) && body.uris.length) {
        const t = TRACKS.find((x) => 'spotify:track:' + x.id === body.uris[0]);
        if (!t) return send(res, 400, { error: { status: 400, message: 'Invalid track uri' } });
        st.item = t; st.startedAt = Date.now(); st.playing = true;
      } else if (st.item) { st.startedAt = Date.now() - st.heldAt; st.playing = true; }
      return send(res, 204);
    }
    if (method === 'PUT' && route === '/me/player/pause') {
      if (needActive()) return undefined;
      st.heldAt = progress(); st.playing = false;
      return send(res, 200, 'cmd-id-0123 not json', 'text/plain');       // the real thing sometimes answers like this
    }
    if (method === 'POST' && route === '/me/player/next') {
      if (needActive()) return undefined;
      st.item = st.queue.shift() || null; st.startedAt = Date.now(); st.heldAt = 0; st.playing = !!st.item;
      return send(res, 204);
    }
    if (method === 'POST' && route === '/me/player/queue') {
      if (needActive()) return undefined;
      const t = TRACKS.find((x) => 'spotify:track:' + x.id === query.uri);
      if (!t) return send(res, 400, { error: { status: 400, message: 'Invalid track uri' } });
      st.queue.push(t);
      return send(res, 204);
    }
    if (method === 'PUT' && route === '/me/player/volume') {
      if (needActive()) return undefined;
      const v = Number(query.volume_percent);
      if (!Number.isInteger(v) || v < 0 || v > 100) return send(res, 400, { error: { status: 400, message: 'Invalid volume' } });
      st.devices.find((d) => d.id === st.activeId).volume_percent = v;
      return send(res, 204);
    }
    if (method === 'PUT' && route === '/me/player') {
      const ids = body && body.device_ids;
      if (!Array.isArray(ids) || ids.length !== 1) return send(res, 400, { error: { status: 400, message: 'Exactly one device_id is supported' } });
      if (!st.devices.some((d) => d.id === ids[0])) return playerError(res, 404, 'Device not found', 'DEVICE_NOT_FOUND');
      st.activeId = ids[0];
      if (body.play === true && st.item) { st.startedAt = Date.now() - st.heldAt; st.playing = true; }
      return send(res, 204);
    }
    return send(res, 404, { error: { status: 404, message: 'Service not found' } });
  }

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://mock');
    const query = Object.fromEntries(u.searchParams);
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (req.method === 'OPTIONS') return send(res, 204);

      if (req.method === 'GET' && u.pathname === '/authorize') {
        st.log.push({ method: 'GET', path: '/authorize', query, body: null });
        const bad = (why) => send(res, 400, 'INVALID_CLIENT: ' + why, 'text/plain');
        if (query.client_id !== clientId) return bad('Invalid client');
        if (!redirectUris.includes(query.redirect_uri)) return bad('Invalid redirect URI');
        if (query.response_type !== 'code' || query.code_challenge_method !== 'S256' || !query.code_challenge) return bad('PKCE is required');
        const code = 'code-' + (++st.n);
        st.codes.set(code, { challenge: query.code_challenge, redirect_uri: query.redirect_uri, scope: query.scope || '' });
        const back = new URL(query.redirect_uri);
        back.searchParams.set('code', code);
        if (query.state) back.searchParams.set('state', query.state);
        res.writeHead(302, { Location: back.toString() });      // the stand-in user always says yes
        return res.end();
      }

      if (req.method === 'POST' && u.pathname === '/api/token') {
        const form = Object.fromEntries(new URLSearchParams(raw));
        st.log.push({ method: 'POST', path: '/api/token', query, body: { ...form, code_verifier: form.code_verifier ? '(sent)' : undefined } });
        if (!/application\/x-www-form-urlencoded/.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'invalid_request' });
        return token(res, form);
      }

      if (u.pathname.startsWith('/v1/')) {
        const route = u.pathname.slice(3);
        let body = null;
        if (raw) { try { body = JSON.parse(raw); } catch { body = raw; } }
        st.log.push({ method: req.method, path: u.pathname, query, body });
        const auth = req.headers.authorization || '';
        if (!auth.startsWith('Bearer ') || !st.access.has(auth.slice(7))) return send(res, 401, { error: { status: 401, message: 'The access token expired' } });
        return api(res, req.method, route, query, body);
      }
      return send(res, 404, 'not found', 'text/plain');
    });
  });

  return {
    st,
    listen: () => new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server.address().port))),
    close: () => new Promise((ok) => server.close(ok)),
    /* As if an hour had passed: every access token stops working, refresh tokens still do. */
    expireTokens: () => st.access.clear(),
    sent: (method, path) => st.log.filter((r) => r.method === method && r.path === path),
  };
}
