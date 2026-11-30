/* A pretend music service, for trying the terminal with no Spotify link.
   It answers the same calls as the Spotify adapter in spotify.js. No music is ever sent. */

import { norm } from './glyphs.js';
import { lev, sleep } from './util.js';

/* Thirty songs: title, artist, seconds, and the album each is on with its year. */
const LIB = [
  ['YELLOW SUBMARINE', 'THE BEATLES', 158, 'REVOLVER', 1966], ['HERE COMES THE SUN', 'THE BEATLES', 185, 'ABBEY ROAD', 1969],
  ["OCTOPUS'S GARDEN", 'THE BEATLES', 171, 'ABBEY ROAD', 1969],
  ['YELLOW', 'COLDPLAY', 266, 'PARACHUTES', 2000], ['A SKY FULL OF STARS', 'COLDPLAY', 268, 'GHOST STORIES', 2014],
  ['SHAKE IT OFF', 'TAYLOR SWIFT', 219, '1989', 2014], ['HAPPY', 'PHARRELL WILLIAMS', 233, 'GIRL', 2014],
  ['LET IT GO', 'IDINA MENZEL', 224, 'FROZEN', 2013], ["HOW FAR I'LL GO", "AULI'I CRAVALHO", 163, 'MOANA', 2016],
  ["YOU'RE WELCOME", 'DWAYNE JOHNSON', 164, 'MOANA', 2016], ["WE DON'T TALK ABOUT BRUNO", 'ENCANTO CAST', 216, 'ENCANTO', 2021],
  ["CAN'T STOP THE FEELING!", 'JUSTIN TIMBERLAKE', 236, 'TROLLS', 2016],
  ["DON'T STOP ME NOW", 'QUEEN', 209, 'JAZZ', 1978], ['WE WILL ROCK YOU', 'QUEEN', 122, 'NEWS OF THE WORLD', 1977],
  ['BOHEMIAN RHAPSODY', 'QUEEN', 355, 'A NIGHT AT THE OPERA', 1975],
  ['SPACE ODDITY', 'DAVID BOWIE', 315, 'DAVID BOWIE', 1969],
  ['STARMAN', 'DAVID BOWIE', 254, 'THE RISE AND FALL OF ZIGGY STARDUST AND THE SPIDERS FROM MARS', 1972],
  ['ROCKET MAN', 'ELTON JOHN', 281, 'HONKY CHATEAU', 1972], ['MR. BLUE SKY', 'ELECTRIC LIGHT ORCHESTRA', 303, 'OUT OF THE BLUE', 1977],
  ['DANCING QUEEN', 'ABBA', 231, 'ARRIVAL', 1976], ['WALKING ON SUNSHINE', 'KATRINA AND THE WAVES', 238, 'KATRINA AND THE WAVES', 1985],
  ['EYE OF THE TIGER', 'SURVIVOR', 244, 'EYE OF THE TIGER', 1982], ['GHOSTBUSTERS', 'RAY PARKER JR.', 245, 'GHOSTBUSTERS', 1984],
  ['THE IMPERIAL MARCH', 'JOHN WILLIAMS', 182, 'THE EMPIRE STRIKES BACK', 1980], ['BABY SHARK', 'PINKFONG', 136, 'BABY SHARK', 2016],
  ['EVERYTHING IS AWESOME', 'TEGAN AND SARA', 163, 'THE LEGO MOVIE', 2014], ['UPTOWN FUNK', 'MARK RONSON', 270, 'UPTOWN SPECIAL', 2015],
  ['ROAR', 'KATY PERRY', 223, 'PRISM', 2013], ['BELIEVER', 'IMAGINE DRAGONS', 204, 'EVOLVE', 2017],
  ['COUNTING STARS', 'ONEREPUBLIC', 257, 'NATIVE', 2013],
].map(([title, artist, dur, album, year]) => ({ title, artist, dur, album, year }));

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

/* The artist in the demo archive that a typed name most likely means, or '' if none fits.
   Every word typed has to fit a word of the name. */
export function findArtist(q) {
  const want = words(q);
  if (!want.length) return '';
  let best = '', bestScore = 0;
  for (const artist of new Set(LIB.map((t) => t.artist))) {
    const have = words(artist);
    let total = 0, hits = 0;
    for (const w of want) {
      let fit = 0;
      for (const h of have) {
        if (h === w) fit = Math.max(fit, 3);
        else if (w.length >= 2 && h.startsWith(w)) fit = Math.max(fit, 2);
        else if (w.length >= 4 && lev(w, h) <= 1) fit = Math.max(fit, 1.5);
      }
      if (fit) hits++;
      total += fit;
    }
    if (hits < want.length) continue;
    if (have.join(' ') === want.join(' ')) total += 6;
    if (total > bestScore) { bestScore = total; best = artist; }
  }
  return best;
}

/* That artist's albums in the demo archive, newest first. */
export function albumsBy(artist) {
  const seen = new Map();
  for (const t of LIB) {
    if (t.artist !== artist) continue;
    if (!seen.has(t.album)) seen.set(t.album, { title: t.album, year: String(t.year), date: String(t.year), id: t.artist + '|' + t.album, count: 0 });
    seen.get(t.album).count++;
  }
  return [...seen.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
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
    async albums(q) {
      await sleep(180);
      const artist = findArtist(q);
      return { artist, albums: artist ? albumsBy(artist) : [] };
    },
    async albumTracks(album) {
      const out = LIB.filter((t) => album && t.artist + '|' + t.album === album.id);
      out.hidden = 0;
      return out;
    },
    async play(track) { st.track = track; st.pos = 0; st.at = now(); st.playing = true; return { name: st.speaker }; },
    /* A run of songs: the first plays now and the rest wait in line behind it. */
    async playList(tracks) {
      st.track = tracks[0] || null; st.queue = tracks.slice(1); st.pos = 0; st.at = now(); st.playing = !!st.track;
      return { name: st.speaker };
    },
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
