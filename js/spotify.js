/* The Spotify link.
   Login is the Authorization Code flow with PKCE, which needs no server and no secret: the Client ID
   in config.js is public by design, and the tokens live only in this browser's storage.
   Everything the browser provides (fetch, storage, crypto, clock) is passed in, so this file can be
   tested without a browser and without Spotify.

   Calls used, all on https://api.spotify.com/v1:
     GET  /search?q&type=track&limit         find songs (limit is capped at 10 for personal apps)
     GET  /search?q&type=artist&limit        find an artist by name
     GET  /artists/{id}/albums                that artist's albums, ten at a time (include_groups, limit, offset)
     GET  /albums/{id}/tracks?limit           the songs on an album, fifty at most
     GET  /me/player                          what is playing, and where (204 when nothing is)
     GET  /me/player/devices                  speakers that can be controlled right now
     PUT  /me/player/play?device_id           start a song, or a run of songs (body {uris:[...]}), or resume (no body)
     PUT  /me/player/pause
     POST /me/player/next
     POST /me/player/queue?uri&device_id      play a song after the current one
     GET  /me/player/queue
     PUT  /me/player/volume?volume_percent
     PUT  /me/player                          move the music to another speaker (body {device_ids:[id]})
   Playback control only works on a Spotify Premium account.

   With `playHere` on, the terminal is also a speaker (see player.js). That needs three more
   permissions at login, which Spotify's own player insists on: to stream, and to read the account's
   email and subscription. This file never asks Spotify for either of the last two. */

export class MusicError extends Error {
  constructor(code, detail = '') {
    super(detail ? code + ': ' + detail : code);
    this.name = 'MusicError';
    this.code = code;
    this.detail = detail;
  }
}

/* The least the terminal needs: see what is playing and where, and control it. Nothing about the
   account itself (name, email, subscription) is asked for. */
export const SCOPES = 'user-read-playback-state user-read-currently-playing user-modify-playback-state';
/* Asked for as well, only when this screen is to play the music itself. */
export const PLAYER_SCOPES = 'streaming user-read-email user-read-private';

const TOKENS = 'music6000.tokens', PKCE = 'music6000.pkce', SPEAKER = 'music6000.speaker';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const PLAYABLE = /^spotify:(track|episode):[A-Za-z0-9]{1,64}$/;

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/* Volume on the terminal runs 0 to 9. Spotify's runs 0 to 100. */
export const toPercent = (n) => Math.round(Math.max(0, Math.min(9, n)) * 100 / 9);
export const fromPercent = (p) => Math.round(Math.max(0, Math.min(100, p)) * 9 / 100);

export function createSpotify(opts) {
  const {
    clientId, redirectUri, storage, market = '', blockExplicit = true,
    authBase = 'https://accounts.spotify.com', apiBase = 'https://api.spotify.com/v1',
    now = () => Date.now(),
    playHere = false,                 // this screen is to be a speaker: ask for the permissions that needs
    here = null,                      // () => { id, name } while this screen is ready to play, else null
  } = opts;
  const scope = playHere ? SCOPES + ' ' + PLAYER_SCOPES : SCOPES;
  const fetchFn = opts.fetch, cryptoObj = opts.crypto;

  function read(key) { try { return JSON.parse(storage.getItem(key) || 'null'); } catch (e) { return null; } }
  function write(key, value) {
    try { if (value == null) storage.removeItem(key); else storage.setItem(key, JSON.stringify(value)); }
    catch (e) { /* storage blocked or full: carry on with what is in memory */ }
  }

  let tokens = read(TOKENS), refreshing = null;

  /* ── Login ── */

  const canLogin = () => !!(cryptoObj && cryptoObj.subtle && cryptoObj.getRandomValues);

  function randomString(n) {
    const bytes = new Uint8Array(n);
    cryptoObj.getRandomValues(bytes);
    let s = '';
    for (const b of bytes) s += ALPHABET[b & 63];
    return s;
  }

  /* The address to send the browser to. Spotify sends it back to redirectUri with ?code=… */
  async function loginUrl() {
    const verifier = randomString(64), state = randomString(16);
    const digest = await cryptoObj.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    write(PKCE, { verifier, state });
    const q = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope,
      code_challenge_method: 'S256',
      code_challenge: b64url(new Uint8Array(digest)),
      state,
    });
    return authBase + '/authorize?' + q;
  }

  async function tokenRequest(params) {
    let res;
    try {
      res = await fetchFn(authBase + '/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(params).toString(),
      });
    } catch (e) { throw new MusicError('OFFLINE'); }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok || !data || !data.access_token) {
      const why = (data && (data.error_description || data.error)) || 'status ' + res.status;
      throw new MusicError(data && data.error === 'invalid_grant' ? 'NOT_LINKED' : 'LINK_FAILED', String(why));
    }
    return data;
  }

  /* A refresh does not always hand back a new refresh token; when it does not, the old one stays good.
     What the login was allowed to do is kept too, as Spotify states it. A fresh login starts from
     nothing; a refresh that does not say keeps what was known. */
  function keep(data, fresh = false) {
    const said = typeof data.scope === 'string' ? data.scope.trim() : '';
    tokens = {
      access: data.access_token,
      refresh: data.refresh_token || (tokens && tokens.refresh) || null,
      expires: now() + (Number(data.expires_in) || 3600) * 1000,
      scope: said || (fresh ? '' : (tokens && tokens.scope) || ''),
    };
    write(TOKENS, tokens);
  }
  /* May this login send music to a player in this page? Only if Spotify said so when it was made. */
  const canStream = () => !!tokens && typeof tokens.scope === 'string' && tokens.scope.split(/\s+/).includes('streaming');

  /* Call on every page load with location.search. Says what, if anything, came back from Spotify. */
  async function finishLogin(search) {
    const q = new URLSearchParams(search || '');
    if (!q.has('code') && !q.has('error')) return { status: 'none' };
    const saved = read(PKCE);
    write(PKCE, null);
    /* The reason comes from the address bar, which anyone can write. Only pass on a plain error code. */
    const why = q.get('error') || '';
    if (q.has('error')) return { status: 'refused', detail: /^[a-z_]{1,40}$/.test(why) ? why : '' };
    if (!saved || !saved.state || saved.state !== q.get('state')) return { status: 'failed', detail: 'the reply did not match the request' };
    try {
      keep(await tokenRequest({
        grant_type: 'authorization_code',
        code: q.get('code'),
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: saved.verifier,
      }), true);
      return { status: 'linked' };
    } catch (err) {
      return { status: 'failed', detail: err.detail || err.code || 'unknown' };
    }
  }

  function unlink() { tokens = null; write(TOKENS, null); }

  /* One refresh at a time, however many calls are waiting on it. */
  function refresh() {
    if (!tokens || !tokens.refresh) { unlink(); return Promise.reject(new MusicError('NOT_LINKED')); }
    if (!refreshing) {
      refreshing = tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refresh, client_id: clientId })
        .then((data) => keep(data), (err) => { if (err.code === 'NOT_LINKED') unlink(); throw err; })
        .finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  async function accessToken() {
    if (!tokens) throw new MusicError('NOT_LINKED');
    if (tokens.expires - now() < 60000) await refresh();
    return tokens.access;
  }

  /* ── Calls ── */

  function fault(status, data, text, path = '') {
    const e = data && data.error && typeof data.error === 'object' ? data.error : {};
    const reason = String(e.reason || '').toUpperCase();
    const msg = String(e.message || text || '').toLowerCase().slice(0, 200);
    if (status === 401) return new MusicError('NOT_LINKED', msg);
    if (status === 429) return new MusicError('BUSY', msg);
    if (reason === 'NO_ACTIVE_DEVICE' || reason === 'DEVICE_NOT_FOUND' || (status === 404 && /device/.test(msg))) return new MusicError('NO_SPEAKER', msg);
    if (reason === 'PREMIUM_REQUIRED' || /premium/.test(msg)) return new MusicError('PREMIUM', msg);
    if (reason === 'VOLUME_CONTROL_DISALLOW' || /volume/.test(msg)) return new MusicError('VOLUME_FIXED', msg);
    if (status === 403 && /not registered|developer dashboard/.test(msg)) return new MusicError('NOT_ALLOWED', msg);
    if (status === 403) return new MusicError('RESTRICTED', msg);
    /* Not found: from the player that means no speaker; from the catalogue, that the thing asked for has gone. */
    if (status === 404 && path.startsWith('/me/player')) return new MusicError('NO_SPEAKER', msg);
    return new MusicError('FAULT', status + ' ' + msg);
  }

  async function api(method, path, { query, body } = {}, again = true) {
    const token = await accessToken();
    const headers = { Authorization: 'Bearer ' + token };
    if (body) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await fetchFn(apiBase + path + (query ? '?' + new URLSearchParams(query) : ''), {
        method, headers, body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) { throw new MusicError('OFFLINE'); }
    if (res.status === 401 && again) {
      /* The token went stale early. Get a fresh one and try once more. */
      await refresh();
      return api(method, path, { query, body }, false);
    }
    /* Player commands answer with no body, and sometimes with one that is not JSON. Both are fine. */
    let text = '';
    try { text = await res.text(); } catch (e) { text = ''; }
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
    if (res.ok) return data;
    throw fault(res.status, data, text, path);
  }

  const toTrack = (t) => ({
    title: t.name || '',
    artist: (t.artists || []).map((a) => a && a.name).filter(Boolean).join(', ') || (t.show && t.show.name) || '',
    dur: Math.round((t.duration_ms || 0) / 1000),
    uri: t.uri,
    explicit: !!t.explicit,
  });

  /* Up to five songs. `hidden` on the result counts songs left out for explicit lyrics. */
  async function search(q) {
    const query = { q, type: 'track', limit: '10' };
    if (market) query.market = market;
    const data = await api('GET', '/search', { query });
    const items = ((data && data.tracks && data.tracks.items) || []).filter((t) => t && t.uri && t.is_playable !== false);
    const clean = blockExplicit ? items.filter((t) => !t.explicit) : items;
    const seen = new Set(), out = [];
    for (const t of clean.map(toTrack)) {
      const key = (t.title + '|' + t.artist).toLowerCase();
      if (seen.has(key)) continue;       // the same recording on another album
      seen.add(key);
      out.push(t);
      if (out.length === 5) break;
    }
    out.hidden = items.length - clean.length;
    return out;
  }

  /* Only ever put into an address an id that looks like one of Spotify's own. */
  const ID = /^[A-Za-z0-9]{1,64}$/;
  /* A name as the terminal's keyboard would type it: no accents, no punctuation, no capitals. */
  const fold = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  /* One artist's albums, newest first, each name once. Spotify hands them out ten at a time;
     this stops at fifty. */
  async function albumsOf(artistId, groups) {
    const out = [], seen = new Set();
    for (let offset = 0; offset < 50; offset += 10) {
      const query = { include_groups: groups, limit: '10', offset: String(offset) };
      if (market) query.market = market;
      const data = await api('GET', '/artists/' + artistId + '/albums', { query });
      const items = data && Array.isArray(data.items) ? data.items : [];
      for (const a of items) {
        if (!a || typeof a.id !== 'string' || !ID.test(a.id) || !a.name) continue;
        const key = fold(a.name) || String(a.name);     // a name that is all symbols is kept as it is
        if (seen.has(key)) continue;                     // the same album in another edition
        seen.add(key);
        const date = typeof a.release_date === 'string' ? a.release_date : '';
        out.push({ title: String(a.name), year: /^\d{4}/.test(date) ? date.slice(0, 4) : '', date, id: a.id, count: Number(a.total_tracks) || 0 });
      }
      if (!data || !data.next || items.length < 10) break;
    }
    return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }

  /* Find an artist by name and list their albums; with no albums to their name, their singles.
     The artist is the one whose name is exactly what was typed, or else Spotify's first answer. */
  async function albums(q) {
    const query = { q, type: 'artist', limit: '5' };
    if (market) query.market = market;
    const data = await api('GET', '/search', { query });
    const found = ((data && data.artists && data.artists.items) || []).filter((a) => a && typeof a.id === 'string' && ID.test(a.id) && a.name);
    if (!found.length) return { artist: '', albums: [] };
    const want = fold(q);
    const artist = found.find((a) => fold(a.name) === want) || found[0];
    let list = await albumsOf(artist.id, 'album,compilation');
    if (!list.length) list = await albumsOf(artist.id, 'single');
    return { artist: String(artist.name), albums: list };
  }

  /* The songs on an album, in order. `hidden` on the result counts songs left out for explicit lyrics. */
  async function albumTracks(album) {
    const id = album && album.id;
    if (typeof id !== 'string' || !ID.test(id)) throw new MusicError('FAULT', 'not an album address');
    const query = { limit: '50' };
    if (market) query.market = market;
    const data = await api('GET', '/albums/' + id + '/tracks', { query });
    const items = ((data && data.items) || []).filter((t) => t && typeof t.uri === 'string' && PLAYABLE.test(t.uri) && t.is_playable !== false);
    const clean = blockExplicit ? items.filter((t) => !t.explicit) : items;
    const out = clean.map(toTrack);
    out.hidden = items.length - clean.length;
    return out;
  }

  /* This screen, if it is a speaker and ready to play right now. */
  const thisScreen = () => {
    const mine = typeof here === 'function' ? here() : null;
    return mine && typeof mine.id === 'string' && mine.id ? mine : null;
  };

  async function speakers() {
    const data = await api('GET', '/me/player/devices');
    const chosen = read(SPEAKER), mine = thisScreen();
    return ((data && data.devices) || []).filter((d) => d && d.id && !d.is_restricted).map((d) => ({
      id: d.id,
      name: d.name || 'UNNAMED',
      type: d.type || '',
      active: !!d.is_active,
      chosen: !!chosen && (chosen.id === d.id || chosen.name === d.name),
      here: !!mine && mine.id === d.id,
      supportsVolume: d.supports_volume !== false,
    }));
  }

  /* Where a new song should go: the chosen speaker if it is around; else this screen, if it is one;
     else whatever is playing now; else the only speaker there is. This screen comes before whatever
     is playing so that a song asked for here does not land on somebody else's speaker. */
  async function target() {
    const list = await speakers();
    const mine = thisScreen();
    /* Spotify can take a moment to list a player that has only just connected. It is there all the same. */
    const mineListed = mine && (list.find((d) => d.here) || { id: mine.id, name: mine.name || '', type: 'Computer', active: false, chosen: false, here: true, supportsVolume: true });
    const pick = list.find((d) => d.chosen) || mineListed || list.find((d) => d.active) || (list.length === 1 ? list[0] : null);
    if (pick) return pick;
    throw new MusicError(list.length ? 'CHOOSE_SPEAKER' : 'NO_SPEAKER');
  }

  async function useSpeaker(d) {
    write(SPEAKER, { id: d.id, name: d.name });
    try { await api('PUT', '/me/player', { body: { device_ids: [d.id], play: false } }); }
    catch (err) {
      /* With nothing playing there may be nothing to move. The choice is remembered either way. */
      if (!(err instanceof MusicError) || err.code === 'OFFLINE' || err.code === 'NOT_LINKED' || err.code === 'BUSY') throw err;
    }
  }

  /* Only ever send Spotify an address that looks like one of its own songs. */
  const uriOf = (track) => {
    const uri = track && track.uri;
    if (typeof uri !== 'string' || !PLAYABLE.test(uri)) throw new MusicError('FAULT', 'not a song address');
    return uri;
  };

  async function play(track) {
    const uri = uriOf(track);
    const d = await target();
    await api('PUT', '/me/player/play', { query: { device_id: d.id }, body: { uris: [uri] } });
    return d;
  }
  /* Play a run of songs one after another: an album, or what is left of one. Fifty at most. */
  async function playList(tracks) {
    const uris = (Array.isArray(tracks) ? tracks : []).slice(0, 50).map(uriOf);
    if (!uris.length) throw new MusicError('FAULT', 'nothing to play');
    const d = await target();
    await api('PUT', '/me/player/play', { query: { device_id: d.id }, body: { uris } });
    return d;
  }
  async function enqueue(track) {
    const uri = uriOf(track);
    const d = await target();
    await api('POST', '/me/player/queue', { query: { uri, device_id: d.id } });
    return null;                         // Spotify does not say where in the line it landed
  }
  async function pause() { await api('PUT', '/me/player/pause'); }
  async function resume() {
    const d = await target();
    await api('PUT', '/me/player/play', { query: { device_id: d.id } });
  }
  async function next() { await api('POST', '/me/player/next'); }

  async function state() {
    const data = await api('GET', '/me/player');
    if (!data) return { track: null, playing: false, pos: 0, volume: null, device: null };
    const dev = data.device || null;
    return {
      track: data.item ? toTrack(data.item) : null,
      playing: !!data.is_playing,
      pos: Math.round((data.progress_ms || 0) / 1000),
      volume: dev && typeof dev.volume_percent === 'number' ? fromPercent(dev.volume_percent) : null,
      device: dev ? { id: dev.id, name: dev.name || '', supportsVolume: dev.supports_volume !== false } : null,
    };
  }

  async function volume(n) {
    const st = await state();
    if (!st.device) throw new MusicError('NO_SPEAKER');
    if (!st.device.supportsVolume) throw new MusicError('VOLUME_FIXED');
    await api('PUT', '/me/player/volume', { query: { volume_percent: String(toPercent(n)) } });
  }

  async function queue() {
    const data = await api('GET', '/me/player/queue');
    return ((data && data.queue) || []).filter(Boolean).slice(0, 5).map(toTrack);
  }

  return {
    kind: 'spotify',
    pollMs: 5000,
    linked: () => !!tokens,
    canStream,
    /* An access token that is good now, for Spotify's own player and nobody else. */
    token: () => accessToken(),
    canLogin, loginUrl, finishLogin, unlink,
    search, albums, albumTracks, play, playList, enqueue, pause, resume, next, volume, state, queue, speakers, useSpeaker,
  };
}
