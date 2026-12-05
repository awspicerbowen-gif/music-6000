/* The operator's side of the terminal: what each command does, the keys, and the power switch.
   Everything is driven from the keyboard. Nothing here needs a tap except, on some devices,
   one touch to let the browser play sound. */

import { MASK, BLOCK, SHADE, NOTE, HOLD, norm } from './glyphs.js';
import { Sound } from './sound.js';
import { sleep } from './util.js';
import { T, N, DIM, ALERT, INV, cells, say, addLine, touch, resetBlink, initTube, logLine, isReduced, setScene, glitch, glitchShownFor } from './tube.js';
import { createSaver } from './saver.js';
import { parse, nearest } from './commands.js';
import { createDemo } from './music-demo.js';
import { createSpotify, MusicError } from './spotify.js';
import { createPlayer, loadPlayerKit, KIT_URL } from './player.js';
import { packAddress } from './pack.js';

const $ = (id) => document.getElementById(id);
const NAME = 'MU/SIC 6000';

const CFG = Object.assign({
  clientId: '',            // Spotify Client ID. Empty means demo unit.
  redirectUri: '',         // Leave empty to use the address the app is opened at.
  market: '',              // Two-letter country, e.g. 'GB'. Empty uses the account's own.
  blockExplicit: true,     // Leave out songs Spotify marks as explicit.
  playHere: false,         // Play the music out of this screen itself, using Spotify's in-page player.
  maxVolume: 9,            // Loudest the VOLUME command will go, 0 to 9.
  keyClicks: true,         // Key sounds when typing.
  soundPack: '',           // Where the recorded sounds are, e.g. 'sounds/pack.json'. Empty: all synthesised.
  logoLetters: 'LE',       // The two letters on the turning block of the screen saver.
  logoName: 'L.E. SPICER CORP',  // The line under it.
  keepAwake: true,         // Ask the device not to dim while the terminal is awake.
  sleepAfterMinutes: 15,   // Back to standby after this long with no typing. 0 means never.
  screenKeys: false,       // Show an on-screen keyboard. Off: a connected keyboard is expected.
  keysToggle: false,       // Three quick taps on the screen show or hide the on-screen keyboard. For the demo page.
}, window.MUSIC6000 || {});

/* Storage that never throws: private windows and locked-down browsers fall back to memory. */
function safeStorage() {
  const mem = new Map();
  let ls = null;
  try { ls = window.localStorage; ls.setItem('music6000.probe', '1'); ls.removeItem('music6000.probe'); } catch (e) { ls = null; }
  return {
    getItem(k) { try { if (ls) return ls.getItem(k); } catch (e) { /* fall through */ } return mem.has(k) ? mem.get(k) : null; },
    setItem(k, v) { mem.set(k, v); try { if (ls) ls.setItem(k, v); } catch (e) { /* memory only */ } },
    removeItem(k) { mem.delete(k); try { if (ls) ls.removeItem(k); } catch (e) { /* memory only */ } },
  };
}
const store = safeStorage();

/* ═════════ Music ═════════ */
/* Two guards on where the Spotify link may run and whom it may talk to.
   Inside someone else's frame it does not run at all. And the addresses of Spotify's servers can
   only be swapped (for the stand-in used by the tests) when the page is served from this machine. */
const framed = (() => { try { return window.top !== window.self; } catch (e) { return true; } })();
const onLoopback = location.hostname === '127.0.0.1' || location.hostname === '[::1]';
const SPOTIFY = { authBase: 'https://accounts.spotify.com', apiBase: 'https://api.spotify.com/v1' };
const redirectUri = CFG.redirectUri || (location.origin + location.pathname.replace(/index\.html$/, ''));
/* This screen as a speaker, when `playHere` is on. Made just below, once there is a link for it to use. */
let Player = null;
const Music = CFG.clientId && !framed
  ? createSpotify({
    clientId: String(CFG.clientId), redirectUri, market: CFG.market, blockExplicit: CFG.blockExplicit !== false,
    authBase: onLoopback && CFG.authBase ? CFG.authBase : SPOTIFY.authBase,
    apiBase: onLoopback && CFG.apiBase ? CFG.apiBase : SPOTIFY.apiBase,
    storage: store, fetch: (...args) => window.fetch(...args), crypto: window.crypto,
    playHere: !!CFG.playHere,
    here: () => (Player && Player.ready ? { id: Player.deviceId, name: Player.name } : null),
  })
  : createDemo();
/* Spotify's player is fetched from Spotify's own address. Like the addresses above, that can be
   swapped for a stand-in only when the page is served from this machine, which is how it is tested. */
if (Music.kind === 'spotify' && CFG.playHere) {
  const kitUrl = onLoopback && CFG.sdkUrl ? String(CFG.sdkUrl) : KIT_URL;
  Player = createPlayer({ name: NAME, getToken: () => Music.token(), loadKit: () => loadPlayerKit(window, kitUrl) });
}
/* Can this screen be the speaker right now? It has to be linked, with a login that may stream. */
const playsHere = () => !!Player && Music.linked() && Music.canStream();
/* Was this screen meant to be the speaker, and has Spotify's player given up? */
const hereFault = () => playsHere() && Player.state === 'failed';
/* What the page's own content policy has refused, counted, for the PLAYER report. If Spotify's
   player ever needs something the policy does not allow, this is where it shows. */
const refused = { count: 0, last: '' };
document.addEventListener('securitypolicyviolation', (e) => {
  let what = String(e.blockedURI || '');
  try { what = new URL(what).host || what; } catch (err) { /* not an address: 'inline', 'eval' and so on */ }
  refused.count++;
  refused.last = (String(e.violatedDirective || '') + ' ' + what).slice(0, 60);
});
/* Is music coming out of this screen at this moment? */
const soundingHere = () => !!Player && Player.ready && P.playing && !!P.device && P.device.id === Player.deviceId;

/* If this page load is Spotify sending the operator back from its login, finish the link. */
let linkNote = null;
const arrival = (async () => {
  if (Music.kind !== 'spotify') return;
  try {
    const result = await Music.finishLogin(location.search);
    if (result.status === 'none') return;
    linkNote = result;
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* cosmetic */ }
  } catch (err) { linkNote = { status: 'failed', detail: String((err && err.message) || err) }; }
})();
/* When this screen is the speaker, the page's sound is the music itself, and the device is told so
   before the first sound is made. Otherwise the terminal's sounds sit beside whatever else is playing. */
const chooseSession = () => { Sound.session = playsHere() ? 'playback' : 'ambient'; };
chooseSession();
arrival.then(chooseSession);

/* The terminal's reading of what is playing. `pos` was true at time `at`. */
const P = { track: null, playing: false, pos: 0, at: Date.now(), volume: null, device: null };
const S = {
  mode: 'standby',         // standby, boot, command, song, artist, pick, confirm
  busy: false,             // the machine is writing; keys are not taken
  intent: 'play', pick: null, confirm: null,
  toldDemo: false, armed: false,
  epoch: 0,                // bumped by every command that changes playback
  history: [], hIndex: 0, lastKey: Date.now(), lastPull: 0,
};

const clock = (s) => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const wallClock = () => { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const posNow = () => (P.track ? Math.min(P.track.dur || 0, P.pos + (P.playing ? (Date.now() - P.at) / 1000 : 0)) : 0);
const idOf = (t) => (t ? t.uri || t.title : '');
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new MusicError('OFFLINE')), ms))]);
/* With no housing there are no lamps. These states (pwr, link, play, snd) are kept on the tube
   element as data attributes, and the operator reads them in the status bar. */
function lamp(id, state) { tubeEl.dataset[id] = state; }

function refreshStatus(force) {
  let left, right, brief, prog = null;
  /* With no lamps, the status bar is where the terminal shows that its own sound is off. */
  const mute = Sound.on ? '' : 'MUTE  ';
  if (S.mode === 'standby') { left = NAME; right = brief = 'STANDBY'; }
  else if (P.track) {
    const pos = posNow();
    left = (P.playing ? NOTE : HOLD) + ' ' + norm(P.track.title + (P.track.artist ? ' - ' + P.track.artist : ''));
    right = mute + (P.playing ? clock(pos) + '/' + clock(P.track.dur) : 'ON HOLD ' + clock(pos));
    brief = mute + (P.playing ? clock(pos) : 'ON HOLD');
    prog = P.track.dur ? Math.min(1, pos / P.track.dur) : null;
  } else {
    left = NAME + '  ' + (Music.kind === 'demo' ? 'DEMO' : !Music.linked() ? 'NOT LINKED' : hereFault() ? 'SPEAKER FAULT' : 'READY');
    const volume = P.volume == null ? '' : 'VOL ' + P.volume;
    brief = mute + (volume || wallClock());
    right = mute + (volume ? volume + '  ' : '') + wallClock();
  }
  const q = prog == null ? -1 : Math.round(prog * T.cols * 6);
  if (force || left !== T.status.left || right !== T.status.right || q !== T.status.q) {
    T.status = { left, right, brief, q };
    touch();
  }
}

function sync() {
  lamp('here', !Player ? 'off' : Player.ready ? 'go' : 'warn');
  lamp('play', P.playing ? 'go' : 'off');
  lamp('link', Music.kind === 'spotify' && Music.linked() ? 'go' : 'warn');
  lamp('snd', Sound.on ? 'go' : 'off');
  Sound.quiet(P.playing || S.mode === 'standby');
  refreshStatus();
}

function applyState(st) {
  P.track = st.track || null;
  P.playing = !!st.playing;
  P.pos = st.pos || 0;
  P.at = Date.now();
  P.volume = st.volume == null ? null : st.volume;
  P.device = st.device || null;
  sync();
}

/* The regular look at what is playing. A reading that a command has since overtaken is dropped. */
async function pull() {
  /* At rest nothing is asked of Spotify, unless this screen is the speaker: then the terminal has to
     know when the music stops, so that it can let the screen sleep. */
  if ((S.mode === 'standby' && !(Player && Player.ready)) || S.mode === 'boot' || document.hidden || !Music.linked()) return;
  const epoch = S.epoch;
  S.lastPull = Date.now();
  try { const st = await Music.state(); if (epoch === S.epoch) applyState(st); }
  catch (e) { sync(); }
}

/* Before acting on what is playing, ask, rather than trust a reading that may be seconds old. */
async function freshen() {
  if (!Music.linked()) return;
  const epoch = S.epoch;
  try { const st = await withTimeout(Music.state(), 4000); if (epoch === S.epoch) applyState(st); }
  catch (e) { /* act on the last reading */ }
}

/* A command changed playback: ignore readings already in flight, and look again shortly. */
function changed() { S.epoch++; setTimeout(pull, 900); setTimeout(pull, 2600); }

/* ═════════ Faults, in the machine's own words ═════════ */
const FAULTS = {
  NOT_LINKED: ['ARCHIVE NOT LINKED.', 'TYPE LINK TO CONNECT SPOTIFY.'],
  NO_SPEAKER: ['NO SPEAKER FOUND.', 'OPEN SPOTIFY ON A SPEAKER, THEN TRY AGAIN.'],
  CHOOSE_SPEAKER: ['MORE THAN ONE SPEAKER FOUND.', 'TYPE SPEAKER TO CHOOSE ONE.'],
  PREMIUM: ['SPOTIFY PREMIUM IS NEEDED FOR THIS.', null],
  NOT_ALLOWED: ['THIS ACCOUNT IS NOT ON THE CREW LIST.', 'ADD IT IN THE SPOTIFY DASHBOARD.'],
  BUSY: ['THE ARCHIVE IS BUSY.', 'WAIT A MOMENT AND TRY AGAIN.'],
  OFFLINE: ['NO SIGNAL TO THE ARCHIVE.', 'CHECK THE WI-FI.'],
  VOLUME_FIXED: ['THIS SPEAKER SETS ITS OWN VOLUME.', 'USE ITS BUTTONS.'],
  RESTRICTED: ['THE SPEAKER REFUSED THAT.', null],
  FAULT: ['ARCHIVE FAULT.', 'TRY AGAIN.'],
};

async function fault(err) {
  const code = err instanceof MusicError && FAULTS[err.code] ? err.code : 'FAULT';
  if (code === 'FAULT') console.error(err);
  Sound.error();
  await say(FAULTS[code][0], { a: ALERT });
  if (FAULTS[code][1]) await say(FAULTS[code][1]);
  sync();
}
async function attempt(fn) {
  try { return { ok: true, value: await fn() }; }
  catch (err) { await fault(err); return { ok: false }; }
}
const unlinked = () => fault(new MusicError('NOT_LINKED'));

/* ═════════ Power ═════════ */
const tubeEl = $('tube'), deck = $('deck');

/* What the tube shows while the terminal rests: a turning block with a letter on each side. */
const Saver = createSaver({
  letters: norm(String(CFG.logoLetters || 'LE')).replace(/[^A-Z0-9]/g, '').slice(0, 2) || 'LE',
  name: norm(String(CFG.logoName || '')).slice(0, 24),
  still: isReduced(),
});

function standby() {
  /* Going to rest from a working screen: the tube clunks off and the picture tears briefly as it changes. */
  if (tubeEl.dataset.power === 'on') { Sound.powerDown(); glitch(450); }
  leavePick();
  S.mode = 'standby'; S.busy = false; S.confirm = null;
  tubeEl.dataset.power = 'standby';
  lamp('pwr', 'warn');
  T.lines = [];
  T.input = null; T.head = false;
  setScene(Saver.render, 24);
  logLine('STANDING BY. PRESS ANY KEY TO WAKE.');
  sync();
  refreshStatus(true);
}

/* The device is asked not to dim while the terminal is awake. At rest it may sleep, except while
   music is coming out of this screen: a sleeping device would stop the song. */
let wakeLock = null;
async function stayAwake() {
  if (!CFG.keepAwake || !navigator.wakeLock || (wakeLock && !wakeLock.released)) return;
  if (S.mode === 'standby' && !soundingHere()) return;
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { wakeLock = null; }
}
function restNow() { try { if (wakeLock) wakeLock.release(); } catch (e) { /* already gone */ } wakeLock = null; }
/* Going to rest: let the screen sleep, unless it is the one playing. */
function restUnlessPlaying() { if (!soundingHere()) restNow(); }

async function wake() {
  if (S.mode !== 'standby') return;
  S.mode = 'boot'; S.busy = true; S.lastKey = Date.now();
  /* The picture loses its horizontal hold as the tube changes over, from the moment of the key
     press. The saver breaks up first, then the terminal's own screen arrives and its first lines
     are written through the last of the interference. */
  glitch(1500);
  await Promise.race([Sound.start(), sleep(300)]);
  for (let i = 0; i < 8 && !Sound.running; i++) await sleep(40);
  Sound.power(); Sound.humOn();
  /* If this screen is to be the speaker, start making it one now; start-up reports how it went. */
  if (playsHere()) Player.start();
  /* Let the saver be seen breaking up for a moment before the screen changes over. */
  for (let i = 0; i < 40 && !isReduced() && glitchShownFor() < 300; i++) await sleep(20);
  tubeEl.dataset.power = 'on';
  lamp('pwr', 'go');
  setScene(null);
  T.lines = []; T.input = null;
  sync();
  refreshStatus(true);
  stayAwake();
  await sleep(isReduced() ? 80 : 320);
  S.mode = 'command';
  turn(bootSequence);
}

/* Why this screen could not be made a speaker, in the machine's words. Music can still be sent to
   any other speaker. */
const HERE_FAULTS = {
  CANNOT: 'THIS SCREEN CANNOT PLAY MUSIC ITSELF.',
  LINK: 'TYPE UNLINK, THEN LINK, TO CONNECT IT AGAIN.',
  PREMIUM: 'SPOTIFY PREMIUM IS NEEDED FOR THAT.',
  SLOW: 'STILL CONNECTING. TRY PLAY IN A MOMENT.',
};

/* Is the archive really there? Checked for real, not for show. */
async function linkState() {
  const relink = 'TYPE LINK TO CONNECT SPOTIFY.';
  if (Music.kind === 'demo') return { label: 'DEMO UNIT', ok: false, hint: null };
  if (!Music.linked()) return { label: 'NOT LINKED', ok: false, hint: relink };
  try { applyState(await withTimeout(Music.state(), 4000)); return { label: 'LINKED', ok: true, hint: null }; }
  catch (err) {
    const code = err instanceof MusicError ? err.code : '';
    if (code === 'NOT_LINKED') return { label: 'NOT LINKED', ok: false, hint: relink };
    if (code === 'NOT_ALLOWED') return { label: 'REFUSED', ok: false, hint: FAULTS.NOT_ALLOWED[0] };
    if (code === 'PREMIUM') return { label: 'REFUSED', ok: false, hint: FAULTS.PREMIUM[0] };
    return { label: 'NO SIGNAL', ok: false, hint: 'CHECK THE WI-FI.' };
  }
}

async function bootSequence() {
  await arrival;
  const h = new Date().getHours();
  const greeting = h < 12 ? 'GOOD MORNING' : h < 18 ? 'GOOD AFTERNOON' : 'GOOD EVENING';
  await say(NAME, { cps: 60 });
  await say('AUDIO CONTROL TERMINAL', { a: DIM });
  await say([['MEMORY ........ ', DIM], ['OK', N]], { gap: 110 });
  await say([['SOUND ......... ', DIM], Sound.on ? ['OK', N] : ['OFF', ALERT]], { gap: 110 });
  const link = await linkState();
  await say([['ARCHIVE ....... ', DIM], [link.label, link.ok ? N : ALERT]], { gap: 160 });
  /* With playHere on: is this screen ready to be the speaker? */
  let speakerNote = null;
  if (Player && link.ok) {
    if (!Music.canStream()) {
      await say([['SPEAKER ....... ', DIM], ['NEEDS A NEW LINK', ALERT]], { gap: 110 });
      speakerNote = 'TYPE LINK TO LET THIS SCREEN PLAY MUSIC.';
    } else if (await Player.start(5000)) {
      await say([['SPEAKER ....... ', DIM], ['THIS SCREEN', N]], { gap: 110 });
    } else {
      await say([['SPEAKER ....... ', DIM], ['NOT READY', ALERT]], { gap: 110 });
      speakerNote = HERE_FAULTS[Player.error] || HERE_FAULTS.SLOW;
    }
    sync();
  }
  await say('');
  await say(greeting + ', CREW.');
  if (linkNote) {
    const note = linkNote;
    linkNote = null;
    if (note.status === 'linked') await say('SPOTIFY LINK COMPLETE.');
    else {
      Sound.error();
      await say(note.status === 'refused' ? 'SPOTIFY LINK WAS REFUSED.' : 'SPOTIFY LINK FAILED.', { a: ALERT });
      if (note.status === 'failed' && note.detail) await say(String(note.detail).slice(0, 70), { a: DIM });
    }
  }
  if (speakerNote) await say(speakerNote);
  if (link.hint) await say(link.hint);
  else await say('TYPE HELP TO SEE COMMANDS.', { a: DIM });
  if (Sound.on && !Sound.running) await say('SOUND IS LOCKED. TAP THE SCREEN ONCE.', { a: DIM });
  sync();
}

/* ═════════ Taking a line ═════════ */
function openPrompt() {
  const prompt = S.mode === 'song' ? 'SONG> ' : S.mode === 'artist' ? 'ARTIST> ' : S.mode === 'pick' ? 'NUMBER> ' : S.mode === 'confirm' ? 'YES OR NO> ' : '> ';
  T.input = { prompt, text: '' };
  S.hIndex = S.history.length;
  resetBlink();
}

async function turn(fn) {
  S.busy = true; T.input = null; T.head = true; touch();
  try { await fn(); }
  catch (err) {
    console.error(err);
    leavePick();
    S.mode = 'command';
    Sound.fault();
    await say('SYSTEM FAULT. TRY AGAIN.', { a: ALERT });
  }
  T.head = false; S.busy = false;
  if (S.mode === 'standby') touch(); else openPrompt();
}

function submit() {
  const prompt = T.input.prompt;
  let raw = T.input.text.trim().replace(/ +/g, ' ');
  if (S.mode === 'pick' && raw === '' && S.pick && S.pick.sel >= 0) raw = String(S.pick.start + S.pick.sel + 1);
  if (S.mode === 'command' && raw && S.history[S.history.length - 1] !== raw) {
    S.history.push(raw);
    if (S.history.length > 30) S.history.shift();
  }
  addLine([...cells(prompt, DIM), ...cells(raw)]);
  T.input = null;
  logLine(prompt + raw);
  Sound.feed();
  turn(() => handle(raw));
}

async function handle(raw) {
  if (S.mode === 'song') {
    S.mode = 'command';
    if (!raw) { await say('CANCELLED.'); return; }
    return findSong(raw, S.intent);
  }
  if (S.mode === 'artist') {
    S.mode = 'command';
    if (!raw) { await say('CANCELLED.'); return; }
    return findAlbums(raw);
  }
  if (S.mode === 'pick') return pick(raw);
  if (S.mode === 'confirm') {
    const go = S.confirm;
    S.confirm = null; S.mode = 'command';
    if (go && (raw === 'YES' || raw === 'Y')) return go();
    await say('CANCELLED.');
    return;
  }
  if (!raw) return;

  const cmd = parse(raw);
  if (!cmd.text) { await say('PLEASE WHAT?'); return; }

  switch (cmd.word) {
    case 'HELP': return cmd.rest === '2' || cmd.rest === 'MORE' ? helpMore() : help();
    case 'PLAY':
    case 'QUEUE': {
      const intent = cmd.word === 'QUEUE' ? 'queue' : 'play';
      if (!Music.linked()) return unlinked();
      if (cmd.polite) await say('SINCE YOU ASKED NICELY.', { a: DIM });
      if (cmd.rest) return findSong(cmd.rest, intent);
      S.mode = 'song'; S.intent = intent;
      await say(intent === 'queue' ? 'WHICH SONG SHALL I LINE UP?' : 'WHICH SONG?');
      return;
    }
    case 'ALBUMS': {
      if (!Music.linked()) return unlinked();
      if (cmd.polite) await say('SINCE YOU ASKED NICELY.', { a: DIM });
      /* OPEN ALBUMS, ALBUMS BY QUEEN and ALBUMS QUEEN all come to the same thing. */
      const who = cmd.rest.replace(/^ALBUMS?( |$)/, '').replace(/^(BY|FOR|OF|FROM)( |$)/, '').trim();
      if (who) return findAlbums(who);
      S.mode = 'artist';
      await say('WHICH ARTIST?');
      return;
    }
    case 'PAUSE': {
      if (!Music.linked()) return unlinked();
      await freshen();
      if (!P.playing) { await say(P.track ? 'ALREADY ON HOLD.' : 'NOTHING IS PLAYING.'); return; }
      if (!(await attempt(() => Music.pause())).ok) return;
      P.pos = posNow(); P.at = Date.now(); P.playing = false;
      changed(); sync();
      Sound.okTone();
      await say('MUSIC ON HOLD.');
      return;
    }
    case 'RESUME': {
      if (!Music.linked()) return unlinked();
      await freshen();
      if (P.playing) { await say('ALREADY PLAYING.'); return; }
      if (!P.track) { await say('NOTHING TO RESUME. TYPE PLAY.'); return; }
      if (!(await attempt(() => Music.resume())).ok) return;
      P.at = Date.now(); P.playing = true;
      changed(); sync();
      Sound.okTone();
      await say('PLAYBACK RESUMED.');
      return;
    }
    case 'SKIP': {
      if (!Music.linked()) return unlinked();
      await freshen();
      if (!P.track) { await say('NOTHING IS PLAYING.'); return; }
      const before = idOf(P.track);
      if (!(await attempt(() => Music.next())).ok) return;
      S.epoch++;
      /* The speaker takes a moment to move on. Ask until it has, three times at most. */
      for (let i = 0; i < 3; i++) {
        await sleep(Music.kind === 'demo' ? 30 : 700);
        await freshen();
        if (idOf(P.track) !== before) break;
      }
      changed();
      Sound.okTone();
      if (P.track && P.playing && idOf(P.track) !== before) await say([['NOW PLAYING: ', DIM], [P.track.title, N]]);
      else await say(P.track ? 'SKIPPED.' : 'SKIPPED. NOTHING ELSE IN LINE.');
      return;
    }
    case 'VOLUME': return volume(cmd.rest);
    case 'LOUDER': return volume('UP');
    case 'QUIETER': return volume('DOWN');
    case 'STATUS': return status();
    case 'SPEAKER': return speaker();
    case 'SOUND': {
      const on = cmd.rest === 'ON' ? true : cmd.rest === 'OFF' ? false : !Sound.on;
      setSound(on);
      await say(on ? 'TERMINAL SOUND ON.' : 'TERMINAL SOUND OFF.');
      return;
    }
    case 'VOICE': {
      /* Where the pack has two versions of a sound, choose which set is used. */
      const n = cmd.rest === '1' ? 1 : cmd.rest === '2' ? 2 : Sound.voice === 2 ? 1 : 2;
      Sound.voice = n;
      store.setItem('music6000.voice', String(n));
      Sound.okTone();
      await say('SOUND SET ' + n + ' SELECTED.');
      return;
    }
    case 'CLEAR': T.lines = []; touch(); return;
    case 'TEST': return test();
    case 'SLEEP':
      await say('GOOD NIGHT, CREW.');
      await sleep(500);
      if (P.playing) {
        try { await Music.pause(); P.pos = posNow(); P.playing = false; S.epoch++; } catch (e) { /* the music can stay on */ }
      }
      restUnlessPlaying();
      standby();
      return;
    case 'LOGO':
      /* Straight to the screen saver. Unlike GOOD NIGHT, the music carries on. */
      await say('STANDING BY.');
      await sleep(400);
      restUnlessPlaying();
      standby();
      return;
    case 'LINK': {
      if (Music.kind === 'demo') {
        await say('THIS IS A DEMO UNIT.', { a: ALERT });
        await say('PUT A CLIENT ID IN CONFIG.JS. SEE THE README.');
        return;
      }
      /* Linked already, unless this screen is to be the speaker and the link was made before it could be:
         then logging in again is how it gets the permission to play. */
      if (Music.linked() && !(Player && !Music.canStream())) { await say('ALREADY LINKED.'); return; }
      if (!Music.canLogin()) {
        Sound.error();
        await say('LINK NEEDS A SECURE ADDRESS.', { a: ALERT });
        await say('OPEN THIS PAGE OVER HTTPS.');
        return;
      }
      await say('OPENING SPOTIFY. LOG IN THERE.');
      await sleep(700);
      location.assign(await Music.loginUrl());
      await sleep(6000);               // the page is on its way out
      return;
    }
    case 'UNLINK':
      if (Music.kind === 'demo' || !Music.linked()) { await say('NOTHING IS LINKED.'); return; }
      S.mode = 'confirm';
      S.confirm = async () => {
        if (Player) Player.stop();
        Music.unlink();
        P.track = null; P.playing = false; P.volume = null; P.device = null; S.epoch++;
        sync();
        await say('LINK REMOVED.');
      };
      await say('REMOVE THE SPOTIFY LINK?', { a: ALERT });
      await say('TYPE YES TO REMOVE IT.', { a: DIM });
      return;
    case 'PLAYER': return playerReport();
    case 'HELLO': await say('HELLO, CREW.'); return;
    case 'THANK': await say('YOU ARE WELCOME.'); return;
    case 'WHO': await say('I AM ' + NAME + '. I LOOK AFTER THE MUSIC.'); return;
    default: {
      Sound.error();
      const guess = nearest(cmd.typed);
      await say('UNKNOWN COMMAND: ' + cmd.typed + '.', { a: ALERT });
      if (guess) await say('DID YOU MEAN ' + guess + '?');
      else if (cmd.more) await say('TO PLAY A SONG, TYPE PLAY FIRST.');
      else await say('TYPE HELP TO SEE COMMANDS.');
    }
  }
}

/* ═════════ Commands ═════════ */
async function table(title, rows) {
  await say(title, { a: DIM });
  for (const [c, d] of rows) await say([[' ' + c.padEnd(9), N], [d, DIM]], { cps: 150, gap: 30 });
}

async function help() {
  if (T.rows < 11) {
    await say('COMMANDS', { a: DIM });
    await say(' PLAY  ALBUMS  QUEUE  PAUSE', { cps: 150, gap: 30 });
    await say(' RESUME  SKIP  VOLUME  STATUS', { cps: 150, gap: 30 });
    return;
  }
  await table('COMMANDS', [
    ['PLAY', 'FIND AND PLAY A SONG'], ['ALBUMS', "LIST AN ARTIST'S ALBUMS"], ['QUEUE', 'PLAY A SONG NEXT'], ['PAUSE', 'HOLD THE MUSIC'], ['RESUME', 'CARRY ON'],
    ['SKIP', 'GO TO THE NEXT SONG'], ['VOLUME', 'SET LOUDNESS, 0 TO 9'], ['STATUS', 'SHOW WHAT IS PLAYING'],
  ]);
  await say('FOR MORE, TYPE HELP 2.', { a: DIM });
}

async function helpMore() {
  if (T.rows < 10) {
    await say('MORE COMMANDS', { a: DIM });
    await say(' SPEAKER  SOUND  VOICE  CLEAR  TEST', { cps: 150, gap: 30 });
    await say(' LOGO  LINK  UNLINK  GOOD NIGHT' + (Player ? '  PLAYER' : ''), { cps: 150, gap: 30 });
    return;
  }
  await table('MORE COMMANDS', [
    ['SPEAKER', 'CHOOSE WHERE MUSIC PLAYS'], ['SOUND', 'TERMINAL SOUND ON OR OFF'], ['VOICE', 'SWAP SOUND SET, 1 OR 2'], ['CLEAR', 'WIPE THE SCREEN'],
    ['TEST', 'CHECK SCREEN AND SOUND'], ['LOGO', 'SHOW THE SCREEN SAVER'], ['LINK', 'CONNECT SPOTIFY'], ['UNLINK', 'DISCONNECT SPOTIFY'],
    ...(Player ? [['PLAYER', 'REPORT ON THIS SPEAKER']] : []),
  ]);
  await say('GOOD NIGHT PUTS ME TO SLEEP.', { a: DIM });
}

function clip(s, n) { s = norm(s); return s.length <= n ? s.padEnd(n) : s.slice(0, Math.max(0, n - 2)) + '..'; }

/* The number at the start of a row in a list: two places wide once the list passes nine. */
const numberCell = (i, total) => [' ' + String(i + 1).padStart(total > 9 ? 2 : 1) + ' ', INV];

/* Print a numbered list and wait for a choice: a number, or the arrow keys and ENTER.
   A list too long for the screen is shown a page at a time, under `heading` if there is one:
   MORE turns the page, BACK turns it back, and the numbers run on from page to page.
   toRow(item, index) and onPick(item, index) are given the place in the whole list.
   heading(room) returns the heading's parts, given how many columns it may fill. */
async function offer(items, toRow, hint, onPick, heading = null) {
  S.mode = 'pick';
  S.pick = { all: items, per: Math.max(2, T.rows - (heading ? 3 : 2)), toRow, hint, onPick, heading, start: 0, items: [], rows: [], sel: -1 };
  await page(0);
}

async function page(start) {
  const pk = S.pick;
  settleRows(pk);
  const end = Math.min(pk.all.length, start + pk.per), paged = pk.all.length > pk.per;
  const range = paged ? '  ' + (start + 1) + '-' + end + ' OF ' + pk.all.length : '';
  if (pk.heading) await say([...pk.heading(T.cols - range.length), [range, DIM]]);
  const rows = [];
  for (let i = start; i < end; i++) {
    const line = await say(pk.toRow(pk.all[i], i), { cps: 170, gap: 30 });
    while (line.length < T.cols) line.push({ c: ' ', a: N });      // so a highlight bar spans the row
    for (const cell of line) cell.base = cell.a;
    rows.push(line);
  }
  await say(!paged ? pk.hint : end < pk.all.length ? 'TYPE A NUMBER. MORE SHOWS MORE.' : 'TYPE A NUMBER. BACK GOES BACK.', { a: DIM });
  pk.start = start; pk.items = pk.all.slice(start, end); pk.rows = rows; pk.sel = -1;
}

/* Rows that are no longer being chosen from go back to how they were printed. */
function settleRows(pk) {
  for (const row of pk.rows) {
    for (const cell of row) cell.a = cell.base;
    while (row.length && row[row.length - 1].c === ' ') row.pop();
  }
  pk.rows = [];
}

function highlight(index) {
  const pk = S.pick;
  if (!pk) return;
  pk.rows.forEach((row, i) => { for (const cell of row) cell.a = i === index ? INV : cell.base; });
  pk.sel = index;
  touch();
}

function leavePick() {
  const pk = S.pick;
  if (!pk) return;
  settleRows(pk);
  S.pick = null;
  touch();
}

async function pick(raw) {
  const pk = S.pick;
  if (!pk) { S.mode = 'command'; return; }
  if (raw === '' || raw === '0' || raw === 'CANCEL' || raw === 'NO') {
    leavePick(); S.mode = 'command';
    await say('CANCELLED.');
    return;
  }
  const total = pk.all.length, paged = total > pk.per;
  if (paged && (raw === 'MORE' || raw === 'M' || raw === 'NEXT')) {
    if (pk.start + pk.per >= total) { await say('THAT IS ALL OF THEM.', { a: DIM }); return; }
    return page(pk.start + pk.per);
  }
  if (paged && (raw === 'BACK' || raw === 'B')) {
    if (pk.start === 0) { await say('THAT IS THE FIRST PAGE.', { a: DIM }); return; }
    return page(Math.max(0, pk.start - pk.per));
  }
  const n = parseInt(raw, 10);
  if (String(n) !== raw || n < 1 || n > total) {
    Sound.error();
    await say('TYPE A NUMBER FROM 1 TO ' + total + '.', { a: ALERT });
    await say(paged ? 'TYPE MORE FOR MORE, OR 0 TO CANCEL.' : 'TYPE 0 TO CANCEL.', { a: DIM });
    return;                              // still choosing
  }
  leavePick(); S.mode = 'command';
  await pk.onPick(pk.all[n - 1], n - 1);
}

/* Ask the archive something, printing dots for as long as it takes. Answers { ok, v } or { ok, e }. */
async function seek(asking) {
  const line = addLine(cells('SEARCHING ARCHIVE '));
  logLine('SEARCHING ARCHIVE');
  touch();
  Sound.seek(1.1);
  let settled = false;
  const pending = asking.then((v) => ({ ok: true, v }), (e) => ({ ok: false, e })).finally(() => { settled = true; });
  /* Nine dots at least; more while the archive is still thinking. */
  for (let i = 0; i < 9 || (!settled && line.length < T.cols - 1); i++) {
    line.push({ c: '.', a: DIM });
    touch();
    await sleep(isReduced() ? 20 : 120);
  }
  Sound.feed();
  return pending;
}

async function findSong(q, intent) {
  const res = await seek(Music.search(q));
  if (!res.ok) { await fault(res.e); return; }
  const found = res.v;
  if (!found.length) {
    Sound.error();
    if (found.hidden) { await say('THAT ONE IS FOR GROWN-UPS ONLY.', { a: ALERT }); return; }
    await say('NOTHING FOUND FOR ' + q + '.', { a: ALERT });
    await say('CHECK THE SPELLING AND TRY AGAIN.');
    return;
  }
  if (found.length === 1) return commit(found[0], intent);
  if (found.length + 3 <= T.rows) await say(found.length + ' FOUND.', { a: DIM });
  const aw = Math.max(8, Math.min(16, Math.floor(T.cols * 0.3))), tw = T.cols - 6 - aw;
  await offer(
    found,
    (t, i) => [numberCell(i, found.length), [' ' + clip(t.title, tw) + '  ', N], [clip(t.artist, aw).trimEnd(), DIM]],
    'TYPE THE NUMBER OF YOUR SONG.',
    (t) => commit(t, intent),
  );
}

/* ALBUMS: find an artist, list their albums, open the one chosen, and play from the song chosen. */
async function findAlbums(q) {
  const res = await seek(Music.albums(q));
  if (!res.ok) { await fault(res.e); return; }
  const { artist, albums } = res.v;
  if (!artist) {
    Sound.error();
    await say('NO ARTIST FOUND FOR ' + q + '.', { a: ALERT });
    await say(Music.kind === 'demo' ? 'THE DEMO UNIT KNOWS QUEEN AND A FEW MORE.' : 'CHECK THE SPELLING AND TRY AGAIN.');
    return;
  }
  if (!albums.length) {
    Sound.error();
    await say('NO ALBUMS FOUND FOR ' + artist + '.', { a: ALERT });
    return;
  }
  if (albums.length === 1) {
    await say([['ONE ALBUM BY ', DIM], [artist, N]]);
    return openAlbum(albums[0]);
  }
  const tw = Math.max(8, T.cols - (albums.length > 9 ? 4 : 3) - 7);
  await offer(
    albums,
    (a, i) => [numberCell(i, albums.length), [' ' + clip(a.title, tw) + '  ', N], [a.year, DIM]],
    'TYPE THE NUMBER OF AN ALBUM.',
    (a) => openAlbum(a),
    (room) => [['ALBUMS BY ', DIM], [clip(artist, Math.max(6, room - 10)).trimEnd(), N]],
  );
}

async function openAlbum(album) {
  const res = await attempt(() => Music.albumTracks(album));
  if (!res.ok) return;
  const tracks = res.value;
  if (!tracks.length) {
    Sound.error();
    await say([[album.title, N]]);
    await say(tracks.hidden ? 'THAT ONE IS FOR GROWN-UPS ONLY.' : 'NO SONGS FOUND ON IT.', { a: ALERT });
    return;
  }
  if (tracks.length === 1) return playRun(tracks, 0, album);
  const tw = Math.max(8, T.cols - (tracks.length > 9 ? 4 : 3) - 8);
  await offer(
    tracks,
    (t, i) => [numberCell(i, tracks.length), [' ' + clip(t.title, tw) + '  ', N], [clock(t.dur), DIM]],
    'TYPE A NUMBER TO PLAY FROM THERE.',
    (t, i) => playRun(tracks, i, album),
    (room) => [[clip(album.title, Math.max(6, room)).trimEnd(), N]],
  );
}

/* Play an album from one of its songs through to its end. */
async function playRun(tracks, from, album) {
  const run = tracks.slice(from);
  await say([['LOADING ', DIM], [from === 0 ? album.title : run[0].title, N]]);
  await hereAgain();
  if (!(await attempt(() => Music.playList(run))).ok) return;
  P.track = run[0]; P.playing = true; P.pos = 0; P.at = Date.now();
  changed(); sync();
  Sound.okTone();
  await say('PLAYBACK STARTED.');
  if (run.length > 1) await say(run.length === 2 ? '1 MORE SONG TO FOLLOW.' : (run.length - 1) + ' MORE SONGS TO FOLLOW.', { a: DIM });
  if (Music.kind === 'demo' && !S.toldDemo) { S.toldDemo = true; await say('DEMO UNIT. NO MUSIC IS SENT.', { a: DIM }); }
}

/* If this screen is meant to be the speaker and is not one just now (the device slept, the
   connection dropped, Spotify's player gave up), try once more before the song is sent. */
async function hereAgain() {
  if (playsHere() && !Player.ready) { await Player.start(3000); sync(); }
}

async function commit(track, intent) {
  if (intent === 'queue') await freshen();
  if (intent === 'queue' && P.track && P.playing) {
    const r = await attempt(() => Music.enqueue(track));
    if (!r.ok) return;
    changed();
    Sound.okTone();
    await say([['LINED UP: ', DIM], [track.title, N]]);
    if (r.value) await say('NUMBER ' + r.value + ' IN LINE.', { a: DIM });
    return;
  }
  await say([['LOADING ', DIM], [track.title, N]]);
  await hereAgain();
  if (!(await attempt(() => Music.play(track))).ok) return;
  P.track = track; P.playing = true; P.pos = 0; P.at = Date.now();
  changed(); sync();
  Sound.okTone();
  await say('PLAYBACK STARTED.');
  if (Music.kind === 'demo' && !S.toldDemo) { S.toldDemo = true; await say('DEMO UNIT. NO MUSIC IS SENT.', { a: DIM }); }
}

async function volume(rest) {
  if (!Music.linked()) return unlinked();
  await freshen();
  let n = P.volume == null ? 5 : P.volume;
  if (rest === '') {
    await say(P.volume == null ? 'VOLUME IS NOT KNOWN YET.' : 'VOLUME IS ' + n + '.');
    await say('TYPE VOLUME AND A NUMBER, 0 TO 9.', { a: DIM });
    return;
  }
  if (rest === 'UP') n++;
  else if (rest === 'DOWN') n--;
  else if (/^[0-9]$/.test(rest)) n = +rest;
  else { Sound.error(); await say('VOLUME GOES FROM 0 TO 9.', { a: ALERT }); return; }
  const cap = Math.max(0, Math.min(9, Number(CFG.maxVolume)));
  n = Math.max(0, Math.min(9, n));
  if (n > cap) { n = cap; await say('LOUDEST ALLOWED IS ' + cap + '.', { a: ALERT }); }
  if (!(await attempt(() => Music.volume(n))).ok) return;
  P.volume = n;
  changed(); refreshStatus(true);
  Sound.okTone();
  await say([['VOLUME ' + n + '  ', N], [BLOCK.repeat(n), N], [SHADE.repeat(9 - n), DIM]]);
}

async function status() {
  if (!Music.linked()) return unlinked();
  await freshen();
  if (!P.track) {
    await say('NOTHING IS PLAYING.');
    if (hereFault()) await say([['THIS SCREEN: ', DIM], [HERE_FAULTS[Player.error] || HERE_FAULTS.CANNOT, ALERT]]);
    await say('TYPE PLAY TO CHOOSE A SONG.', { a: DIM });
    return;
  }
  await say([[P.playing ? 'NOW PLAYING: ' : 'ON HOLD: ', DIM], [P.track.title, N]]);
  if (P.track.artist) await say([['BY ', DIM], [P.track.artist, N]]);
  await say(clock(posNow()) + ' OF ' + clock(P.track.dur) + (P.volume == null ? '' : '   VOLUME ' + P.volume), { a: DIM });
  if (P.device && P.device.name) await say([['ON ', DIM], [P.device.name, N]]);
  if (hereFault()) await say([['THIS SCREEN: ', DIM], [HERE_FAULTS[Player.error] || HERE_FAULTS.CANNOT, ALERT]]);
  let coming = [];
  try { coming = await withTimeout(Music.queue(), 4000); } catch (e) { coming = []; }
  if (coming.length) await say([['NEXT IN LINE: ', DIM], [coming[0].title, N]]);
}

/* PLAYER: what this screen, as a speaker, has to say for itself. For when music stops and nobody
   knows why: the reason Spotify's player gave is kept, and printed here. */
async function playerReport() {
  if (!Player) {
    await say('THIS SCREEN IS NOT SET UP AS A SPEAKER.');
    await say(Music.kind === 'demo' ? 'A DEMO UNIT PLAYS NO MUSIC.' : 'PLAYHERE IS OFF IN CONFIG.JS.', { a: DIM });
    return;
  }
  const fast = { cps: 150, gap: 30 };
  const row = (label, text, a = N) => say([[' ' + label.padEnd(10), DIM], [text, a]], fast);
  await say('PLAYER REPORT', { a: DIM });
  if (!Music.linked()) await row('LINK', 'NOT LINKED', ALERT);
  else if (!Music.canStream()) await row('LINK', 'MAY NOT STREAM. TYPE LINK.', ALERT);
  await row('STATE', Player.ready ? 'READY' : Player.state === 'failed' ? 'FAILED' : Player.state === 'starting' ? 'CONNECTING' : 'OFF', Player.ready ? N : ALERT);
  if (Player.error) await row('REASON', HERE_FAULTS[Player.error] || Player.error, ALERT);
  await freshen();
  await row('MUSIC', !P.track ? 'NOTHING' : (P.playing ? 'PLAYING' : 'ON HOLD') + (P.device && P.device.name ? ' ON ' + P.device.name : ''));
  await row('HERE', soundingHere() ? 'YES' : 'NO');
  if (Player.blocked) await row('SOUND', 'HELD BACK. PRESS A KEY.', ALERT);
  await row('DEVICE', deviceHint());
  await row('REFUSED', refused.count ? refused.count + ': ' + refused.last : 'NOTHING', refused.count ? ALERT : N);
  /* The last few things Spotify's player said, oldest first, each timed from the same moment. */
  const said = Player.report().slice(-6), from = Date.now();
  if (said.length) {
    await say(' LATEST FROM SPOTIFY\u2019S PLAYER', { a: DIM });
    for (const e of said) await say('  ' + ago(e.at, from).padStart(7) + '  ' + e.text, fast);
  }
}
const ago = (at, from) => { const s = Math.max(0, Math.round((from - at) / 1000)); return s < 90 ? s + 'S AGO' : s < 5400 ? Math.round(s / 60) + 'M AGO' : Math.round(s / 3600) + 'H AGO'; };
/* What kind of device and browser this is, in a few words, from what the browser says of itself. */
function deviceHint() {
  const ua = navigator.userAgent || '';
  const pad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const kind = pad ? 'IPAD' : /iPhone/.test(ua) ? 'IPHONE' : /Android/.test(ua) ? 'ANDROID' : /Macintosh/.test(ua) ? 'MAC' : /Windows/.test(ua) ? 'WINDOWS' : 'OTHER';
  const browser = /Edg\//.test(ua) ? 'EDGE' : /CriOS|Chrome\//.test(ua) ? 'CHROME' : /FxiOS|Firefox\//.test(ua) ? 'FIREFOX' : /Safari\//.test(ua) ? 'SAFARI' : 'BROWSER';
  const home = navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  return kind + ' ' + browser + (home ? ', HOME SCREEN' : '');
}

async function speaker() {
  if (!Music.linked()) return unlinked();
  const res = await attempt(() => Music.speakers());
  if (!res.ok) return;
  const list = res.value;
  if (!list.length) { await fault(new MusicError('NO_SPEAKER')); return; }
  await say('SPEAKERS', { a: DIM });
  await offer(
    list,
    (d, i) => [numberCell(i, list.length), [' ' + clip(d.name, Math.max(8, T.cols - 18)) + ' ', N], [d.here ? 'THIS SCREEN' : d.chosen ? 'CHOSEN' : d.active ? 'PLAYING' : '', DIM]],
    'TYPE THE NUMBER OF THE SPEAKER.',
    async (d) => {
      if (!(await attempt(() => Music.useSpeaker(d))).ok) return;
      changed();
      Sound.okTone();
      await say([['MUSIC WILL PLAY ON ', DIM], [d.name, N]]);
    },
  );
}

/* The specimen sheet: every glyph, every attribute, every sound, on request. */
async function test() {
  await say('DISPLAY TEST', { a: DIM });
  await say('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  await say('0123456789 .,:;!?\'"-+/()<>=*#&%$@');
  await say([['NORMAL ', N], ['DIM ', DIM], ['ALERT ', ALERT], [' INVERSE ', INV]]);
  await say([[BLOCK.repeat(6), N], [SHADE.repeat(6), DIM], [' ' + NOTE + ' ' + HOLD, N]]);
  await say('SOUND TEST', { a: DIM });
  const run = [
    ['KEY', 600, () => { Sound.key(false); setTimeout(() => Sound.key(true), 240); }],
    ['PRINT', 800, () => { for (let i = 0; i < 44; i++) if (i % 6 !== 5) Sound.chatter(i / 78); }],
    ['DRIVE', 1250, () => Sound.seek(1.0)],
    ['CONFIRM', 550, () => Sound.okTone()], ['REFUSE', 550, () => Sound.deny()], ['FAULT', 700, () => Sound.error()],
    ['POWER ON', 1700, () => Sound.power()], ['POWER OFF', 900, () => Sound.powerDown()],
    ['BREAKDOWN', 2700, () => Sound.fault()],
  ];
  for (const [label, wait, fn] of run) {
    await say(' ' + label, { gap: 250 });
    fn();
    await sleep(wait);
  }
  await say('TEST COMPLETE.');
}

function setSound(on) {
  Sound.set(on);
  store.setItem('music6000.sound', on ? '1' : '0');
  sync();
  refreshStatus(true);
}

/* ═════════ Keys ═════════ */
const keyEl = {};

function press(k) {
  S.lastKey = Date.now();
  /* A key press is the moment a tablet will let sound begin. If this screen is the speaker, tell its
     player so, here and now, before anything is asked of Spotify. */
  if (Player && (k === 'ENTER' || Player.blocked || S.mode === 'standby')) Player.activate();
  if (S.mode === 'standby') { wake(); return; }
  if (CFG.keyClicks && k !== 'UP' && k !== 'DOWN') Sound.key(k === ' ' || k === 'ENTER');
  if (S.busy || !T.input) return;
  const inp = T.input, max = T.cols - inp.prompt.length - 1;
  if (k === 'ENTER') { submit(); return; }
  if (k === 'UP' || k === 'DOWN') { arrow(k === 'UP' ? -1 : 1); return; }
  if (k === 'RUBOUT') { if (inp.text) inp.text = inp.text.slice(0, -1); else Sound.deny(); }
  else if (k === 'CLR') inp.text = '';
  else if (inp.text.length < max) inp.text += k;
  else Sound.deny();
  resetBlink();
}

/* Up and down: move through a list when one is offered, otherwise through earlier commands. */
function arrow(step) {
  if (S.mode === 'pick' && S.pick) {
    const n = S.pick.items.length;
    highlight(S.pick.sel < 0 ? (step > 0 ? 0 : n - 1) : (S.pick.sel + step + n) % n);
    if (CFG.keyClicks) Sound.feed();
    return;
  }
  if (S.mode !== 'command' || !S.history.length) { Sound.deny(); return; }
  S.hIndex = Math.max(0, Math.min(S.history.length, S.hIndex + step));
  T.input.text = S.hIndex < S.history.length ? S.history[S.hIndex] : '';
  resetBlink();
}

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const name = e.key || '';
  if (S.mode === 'standby') {
    if (name === 'Shift' || name === 'CapsLock' || name === 'Meta' || name === 'Control' || name === 'Alt') return;
    e.preventDefault();
    Sound.start();
    press('ENTER');
    return;
  }
  let k = null;
  if (name === 'Enter') k = 'ENTER';
  else if (name === 'Backspace' || name === 'Delete') k = 'RUBOUT';
  else if (name === 'Escape') k = 'CLR';
  else if (name === 'ArrowUp') k = 'UP';
  else if (name === 'ArrowDown') k = 'DOWN';
  else if (name === 'Tab') { e.preventDefault(); return; }
  else if (name.length === 1 && name !== BLOCK && name !== SHADE && MASK[name.toUpperCase()]) k = name.toUpperCase();
  if (!k) return;
  e.preventDefault();
  if (e.repeat && k !== 'RUBOUT' && k !== 'UP' && k !== 'DOWN') return;
  const b = keyEl[k];
  if (b) { b.classList.add('down'); setTimeout(() => b.classList.remove('down'), 90); }
  Sound.start();
  press(k);
});

/* Any key release or touch is another chance to unlock sound, should the browser have held it back. */
window.addEventListener('keyup', () => { Sound.start(); });
window.addEventListener('touchend', () => { Sound.start(); }, { passive: true });
window.addEventListener('click', () => { Sound.start(); if (Player) Player.activate(); });
tubeEl.addEventListener('click', () => { if (S.mode === 'standby') wake(); });

/* The on-screen keyboard is a fallback for when no keyboard is connected. Built only if asked for. */
const held = new Map();
function buildDeck() {
  if (deck.childNodes.length) return;
  const rows = [[...'1234567890'], [...'QWERTYUIOP'], [...'ASDFGHJKL'], ['CLR', ...'ZXCVBNM', 'RUBOUT'], [' ', 'ENTER']];
  const label = { CLR: 'CLR', RUBOUT: 'RUB OUT', ' ': 'SPACE', ENTER: 'ENTER' };
  const spoken = { CLR: 'Clear line', RUBOUT: 'Rub out', ' ': 'Space', ENTER: 'Enter' };
  const kind = { CLR: 'wide clr', RUBOUT: 'wide rub', ' ': 'wide', ENTER: 'wide go' };
  for (const row of rows) for (const k of row) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'key' + (kind[k] ? ' ' + kind[k] : '');
    b.dataset.key = k;
    b.tabIndex = -1;
    b.textContent = label[k] || k;
    b.setAttribute('aria-label', spoken[k] || k);
    deck.appendChild(b);
    keyEl[k] = b;
  }
  deck.addEventListener('pointerdown', (e) => {
    const b = e.target.closest ? e.target.closest('.key') : null;
    if (!b) return;
    e.preventDefault();
    b.classList.add('down');
    const h = { el: b, timer: 0, rep: 0 };
    held.set(e.pointerId, h);
    /* A touch only unlocks sound when the finger lifts, so the wake-up waits for that. */
    if (S.mode === 'standby') { S.armed = true; return; }
    const k = b.dataset.key;
    press(k);
    if (k === 'RUBOUT') h.timer = setTimeout(() => { h.rep = setInterval(() => press(k), 75); }, 420);
  });
  deck.addEventListener('contextmenu', (e) => e.preventDefault());
}
function lift(e) {
  const h = held.get(e.pointerId);
  if (h) {
    held.delete(e.pointerId);
    h.el.classList.remove('down');
    clearTimeout(h.timer);
    clearInterval(h.rep);
    if (S.mode !== 'standby' && S.mode !== 'boot' && CFG.keyClicks) { Sound.start(); Sound.keyUp(); }
  }
  if (S.armed) { S.armed = false; wake(); }
}
window.addEventListener('pointerup', lift);
window.addEventListener('pointercancel', lift);

function showDeck(on) {
  if (on) buildDeck();
  deck.hidden = !on;
}

/* Fewer, larger characters when the tube has the whole screen; more when it shares it with keys. */
const wantColumns = (width) => (deck.hidden
  ? (width >= 880 ? 40 : width >= 520 ? 34 : 28)
  : (width >= 880 ? 48 : width >= 520 ? 38 : 30));

/* ═════════ Switch on ═════════ */
if (store.getItem('music6000.sound') === '0') Sound.set(false);
if (store.getItem('music6000.voice') === '2') Sound.voice = 2;
/* The recordings are fetched now and made ready at the first key press. Without them, or until
   they arrive, every sound is synthesised instead. */
const packUrl = packAddress(CFG.soundPack);
if (packUrl) Sound.usePack(packUrl, (u) => window.fetch(u));
showDeck(!!CFG.screenKeys);
/* On the demo page only, for anyone trying it without a keyboard: the first touch of a finger on
   the screen brings the on-screen keyboard up, and three quick taps put it away or bring it back.
   Nothing is drawn on the tube for it. */
if (CFG.keysToggle) {
  let taps = [], offered = false;
  tubeEl.addEventListener('pointerup', (e) => {
    const now = Date.now();
    taps = taps.filter((at) => now - at < 700);
    taps.push(now);
    if (taps.length >= 3) { taps = []; offered = true; showDeck(deck.hidden); }
    else if (e.pointerType === 'touch' && !offered) { offered = true; showDeck(true); }
  });
}
initTube({ stage: $('stage'), core: $('crt-core'), bloom: $('crt-bloom'), rast: $('crt-raster'), log: $('sr-log') }, wantColumns);
standby();

setInterval(() => {
  refreshStatus();
  /* A song has run out by our reckoning: look now rather than wait for the next regular reading. */
  if (P.track && P.playing && P.track.dur && posNow() >= P.track.dur && Date.now() - S.lastPull > 1500) pull();
}, 500);
setInterval(pull, Music.pollMs);
setInterval(() => {
  const limit = Number(CFG.sleepAfterMinutes) * 60000;
  if (limit > 0 && S.mode !== 'standby' && S.mode !== 'boot' && !S.busy && Date.now() - S.lastKey > limit) { restUnlessPlaying(); standby(); }
  /* At rest with the music over: the screen no longer needs holding awake. */
  if (S.mode === 'standby' && wakeLock && !soundingHere()) restNow();
}, 15000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  /* Back in view. The device may have dropped this screen's connection to Spotify while it slept. */
  if (playsHere() && S.mode !== 'standby') Player.start();
  stayAwake();
  pull();
});
