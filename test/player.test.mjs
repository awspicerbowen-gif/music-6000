// This screen as a speaker: the logic around Spotify's in-page player, tested with a stand-in for
// the player itself. Whether real music comes out can only be heard on a real device.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlayer, KIT_URL } from '../js/player.js';

/* A stand-in for Spotify's player kit. `connect` says how connecting goes: 'ready', 'never' (it
   connects but never says it is ready), 'throw', or the name of an error the player reports. */
function fakeKit({ connect = 'ready', deviceId = 'device-1' } = {}) {
  const made = [];
  const plan = { connect, deviceId };
  class Player {
    constructor(opts) { this.opts = opts; this.listeners = {}; this.calls = []; this.tokens = []; made.push(this); }
    addListener(name, fn) { (this.listeners[name] = this.listeners[name] || []).push(fn); return true; }
    emit(name, arg) { for (const fn of this.listeners[name] || []) fn(arg); }
    async connect() {
      this.calls.push('connect');
      this.tokens.push(await new Promise((hand) => this.opts.getOAuthToken(hand)));
      if (plan.connect === 'throw') throw new Error('the player fell over');
      if (plan.connect === 'ready') { queueMicrotask(() => this.emit('ready', { device_id: plan.deviceId })); return true; }
      if (plan.connect === 'never') return true;
      this.emit(plan.connect, { message: 'Spotify said ' + plan.connect });
      return false;
    }
    disconnect() { this.calls.push('disconnect'); }
    activateElement() { this.calls.push('activate'); return Promise.resolve(); }
    resume() { this.calls.push('resume'); return Promise.resolve(); }
  }
  return { kit: { Player }, made, plan };
}

function make(kitOptions = {}, extra = {}) {
  const fake = fakeKit(kitOptions);
  let loads = 0;
  const player = createPlayer({ name: 'MU/SIC 6000', getToken: async () => 'TOKEN-1', loadKit: async () => { loads++; return fake.kit; }, ...extra });
  return { player, fake, loads: () => loads };
}

test('starting makes this screen a speaker, once, under the terminal’s name', async () => {
  const { player, fake, loads } = make();
  assert.equal(player.ready, false);
  assert.equal(player.state, 'off');
  assert.equal(await player.start(500), true);
  assert.equal(player.ready, true);
  assert.equal(player.state, 'ready');
  assert.equal(player.deviceId, 'device-1');
  assert.equal(fake.made.length, 1);
  assert.equal(fake.made[0].opts.name, 'MU/SIC 6000');
  assert.deepEqual(fake.made[0].tokens, ['TOKEN-1'], 'Spotify’s player is handed a token when it asks for one');
  assert.equal(await player.start(500), true);
  assert.equal(await player.start(500), true);
  assert.equal(loads(), 1, 'the player is fetched once');
  assert.equal(fake.made.length, 1, 'and made once');
  assert.deepEqual(fake.made[0].calls, ['connect'], 'and not connected again while it is ready');
});

test('what Spotify’s player says went wrong becomes a reason the terminal can explain', async () => {
  for (const [event, reason] of [['authentication_error', 'LINK'], ['account_error', 'PREMIUM'], ['initialization_error', 'CANNOT']]) {
    const { player } = make({ connect: event });
    assert.equal(await player.start(500), false, event);
    assert.equal(player.ready, false);
    assert.equal(player.state, 'failed');
    assert.equal(player.error, reason);
    assert.equal(player.detail, 'Spotify said ' + event);
    assert.equal(player.deviceId, '');
  }
  const fell = make({ connect: 'throw' });
  assert.equal(await fell.player.start(500), false);
  assert.deepEqual([fell.player.error, fell.player.detail], ['CANNOT', 'the player fell over']);

  const unfetched = createPlayer({ name: 'X', getToken: async () => 'T', loadKit: async () => { throw new Error('the player could not be fetched'); } });
  assert.equal(await unfetched.start(500), false);
  assert.deepEqual([unfetched.state, unfetched.error, unfetched.detail], ['failed', 'CANNOT', 'the player could not be fetched']);
});

test('a player that is slow to be ready is waited for only so long, and is welcome when it turns up', async () => {
  const { player, fake } = make({ connect: 'never' });
  const t0 = Date.now();
  assert.equal(await player.start(40), false);
  assert.ok(Date.now() - t0 < 400, 'it gave up when told to');
  assert.equal(player.state, 'starting');
  assert.equal(player.error, '');
  assert.equal(player.ready, false);
  fake.made[0].emit('ready', { device_id: 'late-device' });
  assert.equal(player.ready, true);
  assert.equal(player.deviceId, 'late-device');
  assert.equal(await player.start(40), true);
});

test('after a failure, starting again tries again with the same player', async () => {
  const { player, fake, loads } = make({ connect: 'account_error' });
  assert.equal(await player.start(200), false);
  fake.plan.connect = 'ready';
  assert.equal(await player.start(200), true);
  assert.equal(player.error, '');
  assert.equal(loads(), 1);
  assert.equal(fake.made.length, 1);
  assert.deepEqual(fake.made[0].calls, ['connect', 'connect']);
});

test('a lost connection stops it being a speaker until it comes back', async () => {
  const { player, fake } = make();
  await player.start(200);
  fake.made[0].emit('not_ready', { device_id: 'device-1' });
  assert.equal(player.ready, false);
  assert.equal(player.deviceId, '');
  fake.made[0].emit('ready', { device_id: 'device-2' });
  assert.equal(player.ready, true);
  assert.equal(player.deviceId, 'device-2', 'Spotify may give it a new id');
});

test('a key press is passed on, and starts the music if the browser had held it back', async () => {
  const { player, fake } = make();
  player.activate();                                    // before there is a player: nothing to do, and no error
  await player.start(200);
  player.activate();
  assert.deepEqual(fake.made[0].calls, ['connect', 'activate']);
  assert.equal(player.blocked, false);
  fake.made[0].emit('autoplay_failed', null);
  assert.equal(player.blocked, true);
  player.activate();
  assert.deepEqual(fake.made[0].calls, ['connect', 'activate', 'activate', 'resume']);
  assert.equal(player.blocked, false);
  player.activate();
  assert.deepEqual(fake.made[0].calls.slice(-1), ['activate'], 'only the once');
});

test('stopping disconnects, and starting again connects again', async () => {
  const { player, fake } = make();
  await player.start(200);
  player.stop();
  assert.deepEqual([player.state, player.ready, player.deviceId], ['off', false, '']);
  assert.deepEqual(fake.made[0].calls, ['connect', 'disconnect']);
  assert.equal(await player.start(200), true);
  assert.deepEqual(fake.made[0].calls, ['connect', 'disconnect', 'connect']);
});

test('with no token to give, Spotify’s player is handed nothing rather than left waiting', async () => {
  const { player, fake } = make({}, { getToken: async () => { throw new Error('not linked'); } });
  await player.start(200);
  assert.deepEqual(fake.made[0].tokens, ['']);
  const none = make({}, { getToken: async () => null });
  await none.player.start(200);
  assert.deepEqual(none.fake.made[0].tokens, ['']);
});

test('what Spotify’s player says is kept, newest last, for the report', async () => {
  let t = 1000;
  const { player, fake } = make({}, { now: () => t });
  assert.deepEqual(player.report(), []);
  await player.start(200);
  const p = fake.made[0];
  const playing = (paused, position, name = 'Starman') => ({ paused, position, track_window: { current_track: { uri: 'spotify:track:' + name, name } } });
  t = 2000; p.emit('player_state_changed', playing(false, 0));
  t = 3000; p.emit('player_state_changed', playing(false, 2500));     // the same song, still playing: not worth a line
  t = 7000; p.emit('player_state_changed', playing(true, 5200));
  t = 7100; p.emit('playback_error', { message: 'Playback error' });
  t = 7200; p.emit('account_error', { message: 'This functionality is restricted to premium users only' });
  t = 8000; p.emit('player_state_changed', null);
  assert.deepEqual(player.report(), [
    { at: 1000, text: 'READY' },
    { at: 2000, text: 'PLAYING AT 00:00 Starman' },
    { at: 7000, text: 'PAUSED AT 00:05 Starman' },
    { at: 7100, text: 'PLAYBACK ERROR: Playback error' },
    { at: 7200, text: 'ACCOUNT REFUSED: This functionality is restricted to premium users only' },
    { at: 8000, text: 'NOT PLAYING ON THIS SCREEN' },
  ]);
  assert.deepEqual([player.state, player.error, player.ready], ['failed', 'PREMIUM', false], 'an account refused part-way stops this screen being a speaker');
  player.report()[0].text = 'changed by the caller';
  assert.equal(player.report()[0].text, 'READY', 'the record handed out is a copy');
});

test('the record stays short: a line said twice running is one line, and old lines drop off', async () => {
  let t = 0;
  const { player, fake } = make({}, { now: () => t });
  await player.start(200);
  const p = fake.made[0];
  t = 10; p.emit('not_ready', {});
  t = 20; p.emit('not_ready', {});
  assert.deepEqual(player.report().slice(-1), [{ at: 20, text: 'CONNECTION LOST' }]);
  assert.equal(player.report().length, 2);
  t = 30; p.emit('autoplay_failed', null);
  assert.equal(player.report().slice(-1)[0].text, 'SOUND HELD BACK BY THE BROWSER');
  t = 40; p.emit('initialization_error', { message: 'x'.repeat(300) });
  assert.equal(player.report().slice(-1)[0].text, 'CANNOT START: ' + 'x'.repeat(80), 'a long message is cut short');
  t = 50; p.emit('authentication_error', { message: 'Authentication failed' });
  assert.equal(player.report().slice(-1)[0].text, 'LOGIN REFUSED: Authentication failed');
  for (let i = 0; i < 30; i++) { t = 100 + i; p.emit('player_state_changed', { paused: i % 2 === 0, position: i * 1000, track_window: { current_track: { uri: 'spotify:track:a', name: 'A'.repeat(90) } } }); }
  const kept = player.report();
  assert.equal(kept.length, 12);
  assert.equal(kept[11].at, 129);
  assert.ok(kept.every((r) => r.text.length <= 60), 'and a long title is cut short too');
  p.emit('player_state_changed', { paused: true, position: 61000 });
  assert.equal(player.report().slice(-1)[0].text, 'PAUSED AT 01:01', 'a state with no song named is still a line');
});

/* ── Fetching the script ── */
function fakeWindow({ trusted = true } = {}) {
  const tags = [], policies = [];
  const win = {
    document: {
      head: { appendChild: (tag) => tags.push(tag) },
      createElement: (kind) => ({ kind, src: '', heard: {}, addEventListener(event, fn) { this.heard[event] = fn; } }),
    },
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (t) => clearTimeout(t),
  };
  if (trusted) {
    win.trustedTypes = {
      createPolicy: (name, rules) => {
        if (policies.some((p) => p.name === name)) throw new TypeError('a policy of that name exists already');
        policies.push({ name, rules });
        return { createScriptURL: (asked) => ({ vouched: rules.createScriptURL(asked) }) };
      },
    };
  }
  return { win, tags, policies };
}
/* Each of these needs the module fresh, since it remembers that it has fetched. */
let copy = 0;
const freshModule = () => import('../js/player.js?copy=' + (++copy));

test('the script is fetched once, from Spotify’s address, vouched for by the one policy', async () => {
  const { loadPlayerKit } = await freshModule();
  const { win, tags, policies } = fakeWindow();
  const first = loadPlayerKit(win), second = loadPlayerKit(win);
  assert.equal(first, second, 'asking twice is one fetch');
  assert.equal(tags.length, 1);
  assert.equal(tags[0].kind, 'script');
  assert.deepEqual(tags[0].src, { vouched: KIT_URL });
  assert.equal(policies.length, 1);
  assert.equal(policies[0].name, 'music6000-player');
  assert.throws(() => policies[0].rules.createScriptURL('https://evil.example/player.js'), /not the player/);
  assert.throws(() => policies[0].rules.createScriptURL(KIT_URL + '?x'), /not the player/);
  assert.equal(policies[0].rules.createScriptURL(KIT_URL), KIT_URL);
  win.Spotify = { Player: class {} };
  win.onSpotifyWebPlaybackSDKReady();
  assert.equal(await first, win.Spotify);
});

test('a script that will not load is reported, and can be tried again without a second policy', async () => {
  const { loadPlayerKit } = await freshModule();
  const { win, tags, policies } = fakeWindow();
  const attempt = loadPlayerKit(win);
  tags[0].heard.error();
  await assert.rejects(attempt, /could not be fetched/);
  const again = loadPlayerKit(win);
  assert.notEqual(again, attempt);
  assert.equal(tags.length, 2);
  assert.equal(policies.length, 1);
  win.Spotify = { Player: class {} };
  win.onSpotifyWebPlaybackSDKReady();
  assert.equal(await again, win.Spotify);
});

test('a script that arrives without a player in it is refused', async () => {
  const { loadPlayerKit } = await freshModule();
  const { win } = fakeWindow();
  const attempt = loadPlayerKit(win);
  win.onSpotifyWebPlaybackSDKReady();
  await assert.rejects(attempt, /not in the script/);
});

test('in a browser without that kind of policy the address is used as it is, and a player already there is not fetched again', async () => {
  const plain = await freshModule();
  const { win, tags } = fakeWindow({ trusted: false });
  const attempt = plain.loadPlayerKit(win, 'http://127.0.0.1:9999/stand-in.js');
  assert.equal(tags[0].src, 'http://127.0.0.1:9999/stand-in.js');
  win.Spotify = { Player: class {} };
  win.onSpotifyWebPlaybackSDKReady();
  await attempt;

  const there = await freshModule();
  const second = fakeWindow();
  second.win.Spotify = { Player: class {} };
  assert.equal(await there.loadPlayerKit(second.win), second.win.Spotify);
  assert.equal(second.tags.length, 0);
});
