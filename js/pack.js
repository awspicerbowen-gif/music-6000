/* Reading a sound pack's list: which recording plays for which of the terminal's sounds.
   The list is a file like any other, so it is not trusted: anything that is not exactly what is
   expected is dropped. A damaged or tampered list can make the terminal quieter. It cannot make it
   fetch from somewhere else or do anything other than play a sound. */

/* The sounds the terminal makes. A name with 2 on the end (print2, ok2) is the same sound's
   second version, used when the terminal is set to VOICE 2. */
export const SOUND_ROLES = ['key', 'keyBig', 'feed', 'seek', 'print', 'ok', 'deny', 'error', 'fault', 'powerOn', 'powerOff', 'hum', 'ambience'];

const PACK_FILE = /^[a-z0-9][a-z0-9-]{0,40}\.(wav|mp3|m4a)$/;
const clampNumber = (v, fallback, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback);

/* Returns { name, roles: { role: { gain, jitter, via, files: [{ file, gain }] } } }. */
export function readPack(json) {
  const out = { name: '', roles: {} };
  if (!json || typeof json !== 'object' || Array.isArray(json)) return out;
  if (typeof json.name === 'string') out.name = json.name.slice(0, 60);
  const sounds = json.sounds && typeof json.sounds === 'object' && !Array.isArray(json.sounds) ? json.sounds : {};
  for (const key of Object.keys(sounds)) {
    const spec = sounds[key];
    if (!SOUND_ROLES.includes(key.replace(/2$/, '')) || !spec || typeof spec !== 'object' || !Array.isArray(spec.files)) continue;
    const files = [];
    for (const f of spec.files.slice(0, 12)) {
      const file = typeof f === 'string' ? f : f && typeof f === 'object' ? f.file : null;
      if (typeof file !== 'string' || !PACK_FILE.test(file)) continue;
      files.push({ file, gain: clampNumber(f && f.gain, 1, 0, 4) });
    }
    if (!files.length) continue;
    out.roles[key] = {
      gain: clampNumber(spec.gain, 1, 0, 4),
      jitter: clampNumber(spec.jitter, 0, 0, 0.3),
      via: spec.via === 'speaker' ? 'speaker' : 'dry',
      files,
    };
  }
  return out;
}

/* A pack must sit in the page's own folders: a plain relative path ending in .json. */
export function packAddress(value) {
  const s = typeof value === 'string' ? value : '';
  return /^[A-Za-z0-9][A-Za-z0-9/_-]*\.json$/.test(s) && !s.includes('//') ? s : '';
}
