/* What the operator may type, and how forgiving the machine is about it. */

import { lev } from './util.js';

/* Other words that mean the same command. */
export const ALIAS = {
  COMMANDS: 'HELP', ADD: 'QUEUE', NEXT: 'SKIP', STOP: 'PAUSE', HOLD: 'PAUSE', GO: 'RESUME', CONTINUE: 'RESUME',
  VOL: 'VOLUME', WHAT: 'STATUS', NOW: 'STATUS', CLS: 'CLEAR', DIAG: 'TEST', HI: 'HELLO', GOODNIGHT: 'SLEEP',
  THANKS: 'THANK', SPEAKERS: 'SPEAKER', DEVICE: 'SPEAKER', DEVICES: 'SPEAKER', LOGIN: 'LINK', CONNECT: 'LINK',
  LOGOUT: 'UNLINK', DISCONNECT: 'UNLINK', SAVER: 'LOGO', SCREENSAVER: 'LOGO',
  ALBUM: 'ALBUMS', ARTIST: 'ALBUMS', ARTISTS: 'ALBUMS', OPEN: 'ALBUMS', BROWSE: 'ALBUMS',
};

/* Whole lines that mean a command. */
export const PHRASE = {
  'GOOD NIGHT': 'SLEEP', 'THANK YOU': 'THANK', 'WHO ARE YOU': 'WHO', 'WHAT IS PLAYING': 'STATUS', 'HELP MORE': 'HELP 2',
};

/* Commands worth suggesting when a word is nearly right. */
export const KNOWN = ['HELP', 'PLAY', 'ALBUMS', 'QUEUE', 'PAUSE', 'RESUME', 'SKIP', 'VOLUME', 'STATUS', 'SPEAKER', 'SOUND', 'VOICE', 'CLEAR', 'LINK'];

const letters = (w) => [...w].sort().join('');

/* One letter out, or the right letters in the wrong order (PLYA). */
export function nearest(word) {
  return KNOWN.find((k) => lev(word, k) <= 1 || (word.length === k.length && letters(word) === letters(k))) || null;
}

/* Split a typed line into the command word and the rest. Input is already upper case. */
export function parse(raw) {
  let text = String(raw).trim().replace(/ +/g, ' ');
  let polite = false;
  if (/(^| )PLEASE( |$)/.test(text)) {
    polite = true;
    text = text.replace(/(^| )PLEASE(?= |$)/g, ' ').replace(/ +/g, ' ').trim();
  }
  text = PHRASE[text] || text;
  const sp = text.indexOf(' ');
  const typed = sp < 0 ? text : text.slice(0, sp);
  return {
    text,
    typed,
    word: ALIAS[typed] || typed,
    rest: sp < 0 ? '' : text.slice(sp + 1).trim(),
    polite,
    more: sp > 0,
  };
}
