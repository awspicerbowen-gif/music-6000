/* A pretend music service, for trying the terminal with no Spotify link.
   It answers the same calls as the Spotify adapter in spotify.js. No music is ever sent. */

import { norm } from './glyphs.js';
import { lev, sleep } from './util.js';

const LIB = [
  ['YELLOW SUBMARINE', 'THE BEATLES', 158], ['HERE COMES THE SUN', 'THE BEATLES', 185], ["OCTOPUS'S GARDEN", 'THE BEATLES', 171],
  ['YELLOW', 'COLDPLAY', 266], ['A SKY FULL OF STARS', 'COLDPLAY', 268], ['SHAKE IT OFF', 'TAYLOR SWIFT', 219],
  ['HAPPY', 'PHARRELL WILLIAMS', 233], ['LET IT GO', 'IDINA MENZEL', 224], ["HOW FAR I'LL GO", "AULI'I CRAVALHO", 163],
  ["YOU'RE WELCOME", 'DWAYNE JOHNSON', 164], ["WE DON'T TALK ABOUT BRUNO", 'ENCANTO CAST', 216], ["CAN'T STOP THE FEELING!", 'JUSTIN TIMBERLAKE', 236],
  ["DON'T STOP ME NOW", 'QUEEN', 209], ['WE WILL ROCK YOU', 'QUEEN', 122], ['BOHEMIAN RHAPSODY', 'QUEEN', 355],
  ['SPACE ODDITY', 'DAVID BOWIE', 315], ['STARMAN', 'DAVID BOWIE', 254], ['ROCKET MAN', 'ELTON JOHN', 281],
  ['MR. BLUE SKY', 'ELECTRIC LIGHT ORCHESTRA', 303], ['DANCING QUEEN', 'ABBA', 231], ['WALKING ON SUNSHINE', 'KATRINA AND THE WAVES', 238],
  ['EYE OF THE TIGER', 'SURVIVOR', 244], ['GHOSTBUSTERS', 'RAY PARKER JR.', 245], ['THE IMPERIAL MARCH', 'JOHN WILLIAMS', 182],
  ['BABY SHARK', 'PINKFONG', 136], ['EVERYTHING IS AWESOME', 'TEGAN AND SARA', 163], ['UPTOWN FUNK', 'MARK RONSON', 270],
  ['ROAR', 'KATY PERRY', 223], ['BELIEVER', 'IMAGINE DRAGONS', 204], ['COUNTING STARS', 'ONEREPUBLIC', 257],
].map(([title, artist, dur]) => ({ title, artist, dur }));

const words = (s) => norm(s).replace(/[^A-Z0-9 ]/g, '').split(' ').filter(Boolean);

/* How well a typed request matches a song. Zero means not at all. */
export function score(q, track) {
  const want = words(q), have = words(track.title + ' ' + track.artist);
  if (!want.length) return 0;
  let total = 0, hits = 0;
  for (const w of want) {
    let best = 0;
    for (const h of have) {
      if (h === w) best = Math.max(best, 3);
      else if (w.length >= 2 && h.startsWith(w)) best = Math.max(best, 2);
      else if (w.length >= 4 && lev(w, h) <= 1) best = Math.max(best, 1.5);
    }
    if (best) hits++;
    total += best;
  }
  if (hits < Math.ceil(want.length / 2)) return 0;
  const title = words(track.title).join(' '), asked = want.join(' ');
  if (title === asked) total += 6; else if (title.startsWith(asked)) total += 3;
  return total - (want.length - hits);
}

export function searchLibrary(q) {
  return LIB.map((t) => [score(q, t), t]).filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0]).slice(0, 5).map((x) => x[1]);
}

export function createDemo({ now = () => Date.now() } = {}) {
  const st = { track: null, playing: false, pos: 0, at: 0, volume: 5, queue: [], speaker: 'PLAYROOM' };
  const rooms = [{ id: 'demo-1', name: 'PLAYROOM' }, { id: 'demo-2', name: 'KITCHEN' }];

  /* Move the pretend playhead on to the present, rolling into the queue when a song ends. */
  function settle() {
    if (!st.track || !st.playing) return;
    const t = now();
    st.pos += (t - st.at) / 1000;
    st.at = t;
    while (st.track && st.pos >= st.track.dur) {
      const over = st.pos - st.track.dur;
      st.track = st.queue.shift() || null;
      st.pos = st.track ? over : 0;
      if (!st.track) st.playing = false;
    }
  }

  return {
    kind: 'demo',
    pollMs: 1000,
    linked: () => true,
    async search(q) {
      await sleep(180);
      const found = searchLibrary(q);
      const out = found.length ? found : [{ title: norm(q), artist: 'SIMULATED RESULT', dur: 180 }];
      out.hidden = 0;
      return out;
    },
    async play(track) { st.track = track; st.pos = 0; st.at = now(); st.playing = true; return { name: st.speaker }; },
    async enqueue(track) { settle(); st.queue.push(track); return st.queue.length; },
    async pause() { settle(); st.playing = false; },
    async resume() { if (st.track) { st.at = now(); st.playing = true; } },
    async next() { settle(); st.track = st.queue.shift() || null; st.pos = 0; st.at = now(); st.playing = !!st.track; },
    async volume(n) { st.volume = n; },
    async state() {
      settle();
      return { track: st.track, playing: st.playing, pos: Math.floor(st.pos), volume: st.volume, device: { name: st.speaker, supportsVolume: true } };
    },
    async queue() { settle(); return st.queue.slice(0, 5); },
    async speakers() {
      return rooms.map((r) => ({ ...r, type: 'speaker', active: r.name === st.speaker, chosen: r.name === st.speaker, supportsVolume: true }));
    },
    async useSpeaker(d) { st.speaker = d.name; },
  };
}
