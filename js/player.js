/* The terminal as its own speaker.

   The rest of the terminal talks to Spotify's Web API, which is a remote control and carries no
   sound. For music to come out of this screen, the page has to run Spotify's own in-page player
   (Spotify calls it the Web Playback SDK). With that running, the page is a speaker like any
   other: Spotify lists it by name and the terminal sends music to it in the usual way.

   It is the one piece of somebody else's code this terminal ever loads, so it sits behind a switch
   (`playHere` in config.js) and is fetched only once the terminal is linked and allowed to stream.
   It comes from Spotify's own address, and the page's content policy allows that address alone.

   `loadPlayerKit` fetches the script. Everything else here is plain logic, tested without a
   browser by handing in a stand-in for the script. */

export const KIT_URL = 'https://sdk.scdn.co/spotify-player.js';

/* What Spotify's player may say went wrong, as reasons the terminal can explain. */
const REASONS = { initialization_error: 'CANNOT', authentication_error: 'LINK', account_error: 'PREMIUM' };
/* The same, as headings for the record that PLAYER prints. */
const HEADINGS = { initialization_error: 'CANNOT START', authentication_error: 'LOGIN REFUSED', account_error: 'ACCOUNT REFUSED', playback_error: 'PLAYBACK ERROR' };
const brief = (e) => String((e && e.message) || e || '').slice(0, 80);
const playhead = (ms) => { const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };

/* name: what this speaker is called in Spotify's own apps.
   getToken(): resolves to a Spotify access token that is good now.
   loadKit(): resolves to Spotify's player kit, the object that has `Player` on it. */
export function createPlayer({ name, getToken, loadKit, timeout = 6000, now = () => Date.now() }) {
  let player = null, attempt = 0, busy = false, began = 0, lastPlayback = '';
  const waiting = [];
  const st = { state: 'off', deviceId: '', error: '', detail: '', blocked: false };
  /* A short record of what Spotify's player has said, newest last, for the PLAYER command. Music
     that stops by itself is otherwise a mystery: this is where the reason ends up. */
  const record = [];
  function note(text) {
    if (record.length && record[record.length - 1].text === text) { record[record.length - 1].at = now(); return; }
    record.push({ at: now(), text });
    if (record.length > 12) record.shift();
  }
  /* What is playing here has changed. Only the changes that matter are kept: starting, stopping,
     another song, or the music leaving this screen. */
  function heard(state) {
    const track = state && state.track_window && state.track_window.current_track;
    const key = !state ? 'gone' : (state.paused ? 'held ' : 'going ') + ((track && track.uri) || '');
    if (key === lastPlayback) return;
    lastPlayback = key;
    if (!state) { note('NOT PLAYING ON THIS SCREEN'); return; }
    note((state.paused ? 'PAUSED AT ' : 'PLAYING AT ') + playhead(state.position) + (track && track.name ? ' ' + String(track.name).slice(0, 40) : ''));
  }

  function set(changes) {
    Object.assign(st, changes);
    for (const look of waiting.splice(0)) look();
  }

  function build(kit) {
    const made = new kit.Player({
      name,
      /* Asked for when connecting, and again whenever the last token has run out. */
      getOAuthToken: (hand) => { Promise.resolve().then(getToken).then((t) => hand(t || ''), () => hand('')); },
      volume: 1,
    });
    made.addListener('ready', (e) => { note('READY'); set({ state: 'ready', deviceId: String((e && e.device_id) || ''), error: '', detail: '' }); });
    made.addListener('not_ready', () => { note('CONNECTION LOST'); set({ state: 'starting', deviceId: '' }); });
    for (const [event, reason] of Object.entries(REASONS)) {
      made.addListener(event, (e) => { note(HEADINGS[event] + ': ' + brief(e)); set({ state: 'failed', deviceId: '', error: reason, detail: brief(e) }); });
    }
    made.addListener('playback_error', (e) => { note(HEADINGS.playback_error + ': ' + brief(e)); set({ detail: brief(e) }); });
    /* The browser would not let sound begin by itself. The next key press can put that right. */
    made.addListener('autoplay_failed', () => { note('SOUND HELD BACK BY THE BROWSER'); set({ blocked: true }); });
    made.addListener('player_state_changed', heard);
    return made;
  }

  /* Resolves true as soon as this screen is ready to play, false once it has failed or `ms` is up. */
  function settled(ms) {
    return new Promise((done) => {
      let over = false;
      const finish = (answer) => { if (!over) { over = true; clearTimeout(timer); done(answer); } };
      const look = () => {
        if (over) return;
        if (st.state === 'ready' && st.deviceId) finish(true);
        else if (st.state === 'failed') finish(false);
        else waiting.push(look);
      };
      const timer = setTimeout(() => finish(false), ms);
      look();
    });
  }

  /* One try at connecting. Only the latest try may say how it went: an older one that finishes late
     has nothing to say about the one that replaced it. */
  function begin() {
    const mine = ++attempt;
    busy = true;
    began = Date.now();
    set({ state: 'starting', error: '', detail: '' });
    (async () => {
      try {
        if (!player) player = build(await loadKit());
        const connected = await player.connect();
        if (mine === attempt && connected === false && st.state === 'starting') set({ state: 'failed', error: 'CANNOT' });
      } catch (e) {
        if (mine === attempt) set({ state: 'failed', deviceId: '', error: 'CANNOT', detail: brief(e) });
      } finally {
        if (mine === attempt) busy = false;
      }
    })();
  }

  /* Make this screen a speaker. Safe to call again at any time: it never makes a second player. It
     tries again after a failure, after being stopped, and when a connection has gone unanswered for
     a quarter of a minute; while a try is still under way it only waits for that one. */
  function start(ms = timeout) {
    if (st.state === 'ready' && st.deviceId) return Promise.resolve(true);
    const underWay = st.state === 'starting' && (busy || Date.now() - began < 15000);
    if (!underWay) begin();
    return settled(ms);
  }

  /* Phones and tablets only let sound begin from a key press or a tap. Call this from inside one,
     before music is sent here, and the player may then start when Spotify tells it to. If the
     browser has already refused once, the same key press is used to start the music. */
  function activate() {
    if (!player) return;
    const quiet = (p) => { if (p && typeof p.catch === 'function') p.catch(() => {}); };
    try { if (typeof player.activateElement === 'function') quiet(player.activateElement()); } catch (e) { /* not needed in this browser */ }
    if (st.blocked) {
      st.blocked = false;
      try { quiet(player.resume()); } catch (e) { /* nothing to resume */ }
    }
  }

  function stop() {
    try { if (player) player.disconnect(); } catch (e) { /* already gone */ }
    set({ state: 'off', deviceId: '', blocked: false });
  }

  return {
    name, start, stop, activate,
    get ready() { return st.state === 'ready' && !!st.deviceId; },
    get state() { return st.state; },
    get deviceId() { return st.deviceId; },
    get error() { return st.error; },
    get detail() { return st.detail; },
    get blocked() { return st.blocked; },
    /* What Spotify's player has said lately: [{ at, text }], newest last. */
    report: () => record.map((r) => ({ ...r })),
  };
}

/* Fetch Spotify's player script, once. Under the page's content policy a script's address has to
   be vouched for. The one policy this page ever makes vouches for exactly one address: the one it
   was first asked to fetch, which is Spotify's unless a test on this machine has swapped it. */
let fetching = null, vouch = null, vouchedFor = '';

export function loadPlayerKit(win, url = KIT_URL) {
  if (fetching) return fetching;
  fetching = new Promise((ok, no) => {
    if (win.Spotify && win.Spotify.Player) { ok(win.Spotify); return; }
    let address = url;
    if (win.trustedTypes && win.trustedTypes.createPolicy) {
      if (!vouch) {
        vouchedFor = url;
        vouch = win.trustedTypes.createPolicy('music6000-player', {
          createScriptURL: (asked) => { if (asked === vouchedFor) return asked; throw new TypeError('not the player'); },
        });
      }
      address = vouch.createScriptURL(url);
    }
    const late = win.setTimeout(() => no(new Error('the player did not arrive')), 15000);
    /* Spotify's script calls this when it has finished setting itself up. */
    win.onSpotifyWebPlaybackSDKReady = () => {
      win.clearTimeout(late);
      if (win.Spotify && win.Spotify.Player) ok(win.Spotify); else no(new Error('the player was not in the script'));
    };
    const tag = win.document.createElement('script');
    tag.addEventListener('error', () => { win.clearTimeout(late); no(new Error('the player could not be fetched')); });
    tag.src = address;
    win.document.head.appendChild(tag);
  });
  fetching.catch(() => { fetching = null; });        // a fetch that failed may be tried again
  return fetching;
}
