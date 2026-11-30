// Cuts the downloaded recordings in sounds/src/ into the short clips the terminal plays, levels them,
// and writes sounds/pack.json and sounds/CREDITS.md. Run with `npm run pack`.
//
// The originals are not kept in the repository (they are large); CREDITS.md says where each came
// from. Every one is in the public domain (CC0). Cut points were placed from the waveforms, not by
// ear, so the times below are the place to adjust if a clip starts late or ends early.
import fs from 'node:fs';
import path from 'node:path';
import { root } from './chrome.mjs';
import { decodeAll } from './decode.mjs';
import { db, peak, rms, cut, fade, normalise, loopable, onsets, wav, lowpass, highpass, pitch } from './dsp.mjs';

const SR = 32000;
const COMMONS = 'https://commons.wikimedia.org/wiki/File:';
const ARCHIVE = 'https://archive.org/details/';
const USC = 'digitised by Craig Smith from the USC sound effects archive';

const SOURCES = {
  'model-m-typing.ogg': { title: 'Typing - Model M 1986', by: 'Raymangold22', from: 'Wikimedia Commons', url: COMMONS + 'Typing_-_Model_M_1986.ogg' },
  'crt-monitor-on.ogg': { title: 'CRT monitor turns on', by: 'Darklanlan', from: 'Wikimedia Commons', url: COMMONS + 'CRT_monitor_turns_on.ogg' },
  'floppy-drive.ogg': { title: 'Floppy drive sounds', by: 'AlepouTheFox', from: 'Wikimedia Commons', url: COMMONS + 'Floppy_drive_sounds.ogg' },
  'teletype.flac': { title: 'Teletype or printing machine', by: 'Sunset Editorial library, ' + USC, from: 'Internet Archive', url: ARCHIVE + 'SSE_Library_COMMUNICATIONS' },
  'scifi-computer.flac': { title: 'Electronic music; scifi computer of the future', by: 'Sunset Editorial library, ' + USC, from: 'Internet Archive', url: ARCHIVE + 'SSE_Library_SCIFI' },
  '8bit-beeps.flac': { title: 'Electronic 8 bit beeps and noises', by: 'Sunset Editorial library, ' + USC, from: 'Internet Archive', url: ARCHIVE + 'SSE_Library_MUSICAL' },
  'two-tone-buzz.flac': { title: 'Two tone 8 bit electronic buzz', by: 'Sunset Editorial library, ' + USC, from: 'Internet Archive', url: ARCHIVE + 'SSE_Library_MUSICAL' },
  'buzzer-bursts.flac': { title: 'G20-37 Buzzer Bursts', by: 'Gold library, ' + USC, from: 'Internet Archive', url: ARCHIVE + 'GOLD_TAPE_19_20_Bells_Buzzers' },
  'computer-overload.flac': { title: 'Computer overload & fail', by: 'Sunset Editorial library, ' + USC, from: 'Internet Archive', url: ARCHIVE + 'SSE_Library_SCIFI' },
  'electrical-buzz.flac': { title: 'G32-17 Electrical Buzz', by: 'Gold library, ' + USC, from: 'Internet Archive', url: ARCHIVE + 'GOLD_TAPE_32_Electricity' },
  'tape-recorder.flac': { title: 'R19-49 Old Tape Recorder On and Off', by: 'Red library, ' + USC, from: 'Internet Archive', url: ARCHIVE + 'Red_Library_Machines_2' },
  'ship-with-beeps.flac': { title: 'Space ship with beeps; loopable', by: 'Sunset Editorial library, ' + USC, from: 'Internet Archive', url: ARCHIVE + 'SSE_Library_SCIFI' },
};

const srcDir = path.join(root, 'sounds', 'src');
const missing = Object.keys(SOURCES).filter((f) => !fs.existsSync(path.join(srcDir, f)));
if (missing.length) {
  console.log('These originals are not in sounds/src/, so the pack cannot be rebuilt:\n  ' + missing.join('\n  ') + '\nSee sounds/CREDITS.md for where each one comes from.');
  process.exit(1);
}

const S = await decodeAll(Object.keys(SOURCES), SR);
const used = {};                                       // source file -> clip names cut from it
const piece = (src, from, to, fin = 0.004, fout = 0.03) => fade(cut(S[src], SR, from, to), SR, fin, fout);
const quiet = (sec) => new Float32Array(Math.round(sec * SR));
function join(...parts) {
  const y = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { y.set(p, at); at += p.length; }
  return y;
}
/* Halve the sample rate, for low, steady beds that need no top end. */
function halve(x) {
  const y = new Float32Array(Math.floor(x.length / 2));
  for (let i = 0; i < y.length; i++) y[i] = (x[2 * i] + x[2 * i + 1]) / 2;
  return y;
}

/* ── Keys: the cleanest single strikes from the typing run, found by their gaps. ── */
const typing = S['model-m-typing.ogg'];
const strikes = onsets(typing, SR, { rise: 3, floor: 0.012, gap: 0.03 });
const clean = strikes
  .map((t, i) => ({ t, before: t - (strikes[i - 1] ?? -1), after: (strikes[i + 1] ?? t + 1) - t, level: db(peak(cut(typing, SR, t - 0.004, t + 0.05))) }))
  .filter((k) => k.before > 0.07 && k.after >= 0.17 && k.level > -16)
  .sort((a, b) => b.after - a.after)
  .slice(0, 8)
  .sort((a, b) => a.t - b.t);
if (clean.length < 5) throw new Error('found only ' + clean.length + ' clean key strikes');

/* ── The clips. [file, source(s), samples, sample rate] ── */
const clips = [];
const add = (file, sources, samples, rate = SR) => {
  clips.push({ file, samples: normalise(samples, 0.7), rate });
  for (const s of [].concat(sources)) (used[s] = used[s] || []).push(file);
};

clean.forEach((k, i) => add(`key-${i + 1}.wav`, 'model-m-typing.ogg', piece('model-m-typing.ogg', k.t - 0.004, k.t + Math.min(k.after - 0.015, 0.17), 0.002, 0.025)));

/* Power on: the switch, then the tube's degauss buzz, then its relay letting go. The recording
   leaves seconds between them; they are closed up here so the whole thing fits the wake-up.
   The switch is loud on the recording and the buzz is barely above its hiss, so each piece is
   levelled on its own, and the buzz is filtered down to the low band it lives in. */
const crtClick = normalise(piece('crt-monitor-on.ogg', 1.13, 1.58, 0.003, 0.1), 0.62);
const degaussRaw = piece('crt-monitor-on.ogg', 3.78, 4.5, 0.01, 0.2);
const degaussLow = highpass(lowpass(lowpass(degaussRaw, SR, 900), SR, 900), SR, 45);
const crtRelay = normalise(piece('crt-monitor-on.ogg', 7.8, 8.05, 0.005, 0.08), 0.32);
console.log(`degauss buzz: raw rms ${db(rms(degaussRaw)).toFixed(1)} dB, low band ${db(rms(degaussLow)).toFixed(1)} dB, about ${Math.round(pitch(degaussLow, SR))} Hz; hiss beside it ${db(rms(cut(S['crt-monitor-on.ogg'], SR, 2.4, 3.4))).toFixed(1)} dB, low band ${db(rms(lowpass(lowpass(cut(S['crt-monitor-on.ogg'], SR, 2.4, 3.4), SR, 900), SR, 900))).toFixed(1)} dB`);
add('power-on.wav', 'crt-monitor-on.ogg', join(crtClick, normalise(degaussLow, 0.7), quiet(0.06), crtRelay));
add('power-off.wav', 'tape-recorder.flac', piece('tape-recorder.flac', 74.5, 75.25, 0.01, 0.12));
add('feed.wav', 'tape-recorder.flac', piece('tape-recorder.flac', 6.69, 6.83, 0.002, 0.04));

/* The drive hunting: its start-up run, and two stretches of it grinding over bad sectors. */
add('seek-1.wav', 'floppy-drive.ogg', piece('floppy-drive.ogg', 0.05, 1.45, 0.005, 0.14));
add('seek-2.wav', 'floppy-drive.ogg', piece('floppy-drive.ogg', 15.4, 16.8, 0.005, 0.14));
add('seek-3.wav', 'floppy-drive.ogg', piece('floppy-drive.ogg', 17.15, 18.55, 0.005, 0.14));

/* Text arriving: a loop that is let through only while characters are printing. Two to choose from. */
add('print.wav', 'teletype.flac', loopable(cut(S['teletype.flac'], SR, 13.1, 15.85), SR, 0.15));
add('print-2.wav', 'scifi-computer.flac', loopable(cut(S['scifi-computer.flac'], SR, 14.95, 17.7), SR, 0.2));

/* Tones: a rising pair of beeps to confirm, a short low buzz to refuse, a buzzer for a mistake. */
add('ok.wav', '8bit-beeps.flac', piece('8bit-beeps.flac', 55.27, 55.63, 0.003, 0.03));
add('ok-2.wav', '8bit-beeps.flac', piece('8bit-beeps.flac', 11.7, 12.06, 0.003, 0.03));
add('deny.wav', 'two-tone-buzz.flac', piece('two-tone-buzz.flac', 0.04, 0.19, 0.003, 0.05));
add('error.wav', 'buzzer-bursts.flac', piece('buzzer-bursts.flac', 0.82, 1.16, 0.004, 0.04));
add('error-2.wav', 'two-tone-buzz.flac', join(piece('two-tone-buzz.flac', 0.04, 0.34, 0.004, 0.03), piece('two-tone-buzz.flac', 0.66, 0.96, 0.004, 0.03)));
add('fault.wav', 'computer-overload.flac', piece('computer-overload.flac', 0.05, 2.45, 0.01, 0.4));

/* Beds that run while the terminal is idle. */
add('hum.wav', 'electrical-buzz.flac', loopable(cut(S['electrical-buzz.flac'], SR, 21.8, 25.15), SR, 0.15));
add('ambience.wav', 'ship-with-beeps.flac', halve(loopable(cut(S['ship-with-beeps.flac'], SR, 8.15, 16.45), SR, 0.3)), SR / 2);

/* ── Levels. Each sound has a target at the terminal's output, and the gain to reach it is worked
   out from the clip itself: by peak for one-off sounds, by average loudness for the loops. ── */
const MASTER = 0.9;                                    // the output stage in js/sound.js
const by = (file) => clips.find((c) => c.file === file);
const toPeak = (file, target) => +(10 ** ((target - db(peak(by(file).samples))) / 20) / MASTER).toFixed(3);
const toRms = (file, target) => +(10 ** ((target - db(rms(by(file).samples))) / 20) / MASTER).toFixed(3);
const keyFiles = clips.filter((c) => c.file.startsWith('key-')).map((c) => c.file);

const pack = {
  name: 'Period hardware',
  note: 'Cut from public-domain recordings by tools/make-pack.mjs. See CREDITS.md. A sound with a second version (print2, ok2, error2) is used when the terminal is set to VOICE 2.',
  sounds: {
    key: { gain: toPeak(keyFiles[0], -11), jitter: 0.05, files: keyFiles },
    feed: { gain: toPeak('feed.wav', -19), jitter: 0.04, files: ['feed.wav'] },
    seek: { gain: toPeak('seek-1.wav', -11), files: ['seek-1.wav', 'seek-2.wav', 'seek-3.wav'] },
    print: { gain: toRms('print.wav', -27), files: ['print.wav'] },
    print2: { gain: toRms('print-2.wav', -27), files: ['print-2.wav'] },
    ok: { gain: toPeak('ok.wav', -12), files: ['ok.wav'] },
    ok2: { gain: toPeak('ok-2.wav', -13), files: ['ok-2.wav'] },
    deny: { gain: toPeak('deny.wav', -14), files: ['deny.wav'] },
    error: { gain: toPeak('error.wav', -11), files: ['error.wav'] },
    error2: { gain: toPeak('error-2.wav', -11), files: ['error-2.wav'] },
    fault: { gain: toPeak('fault.wav', -9), files: ['fault.wav'] },
    powerOn: { gain: toPeak('power-on.wav', -8), files: ['power-on.wav'] },
    powerOff: { gain: toPeak('power-off.wav', -10), files: ['power-off.wav'] },
    hum: { gain: toRms('hum.wav', -42), files: ['hum.wav'] },
    ambience: { gain: toRms('ambience.wav', -40), files: ['ambience.wav'] },
  },
};

/* ── Write everything. Old clips are cleared first so a renamed one cannot linger. ── */
const outDir = path.join(root, 'sounds');
for (const f of fs.readdirSync(outDir)) if (/\.wav$/.test(f)) fs.unlinkSync(path.join(outDir, f));
let bytes = 0;
console.log('clip'.padEnd(16) + 'seconds'.padStart(8) + 'peak dB'.padStart(9) + 'rms dB'.padStart(8) + 'KB'.padStart(6));
for (const c of clips) {
  const buf = wav(c.samples, c.rate);
  fs.writeFileSync(path.join(outDir, c.file), buf);
  bytes += buf.length;
  console.log(c.file.padEnd(16) + (c.samples.length / c.rate).toFixed(2).padStart(8) + db(peak(c.samples)).toFixed(1).padStart(9) + db(rms(c.samples)).toFixed(1).padStart(8) + String(Math.round(buf.length / 1024)).padStart(6));
}
fs.writeFileSync(path.join(outDir, 'pack.json'), JSON.stringify(pack, null, 2) + '\n');

const credits = [
  '# Where the sounds come from',
  '',
  'Every recording here is in the public domain: each was released by its author under',
  '[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/), which asks for nothing in return.',
  'They are credited anyway, because the people who recorded and preserved them deserve it.',
  '',
  'The clips in this folder are short pieces cut from the recordings below by `tools/make-pack.mjs`.',
  'The originals are not kept in this repository.',
  '',
  '| Recording | By | From | Clips cut from it |',
  '|---|---|---|---|',
  ...Object.entries(SOURCES).map(([file, s]) => `| [${s.title}](${s.url}) | ${s.by} | ${s.from} | ${(used[file] || []).map((c) => '`' + c + '`').join(', ')} |`),
  '',
  'The Internet Archive recordings are from the',
  '[USC sound effects archive](https://archive.org/details/usc-sound-effect-archive): three working libraries',
  'of film and television sound editors (the Gold and Red libraries of the 1930s to 1950s, and that of',
  'Sunset Editorial, active 1964 to 1987), digitised and released by Craig Smith.',
  '',
  'Nothing here is taken from any film or game. Sounds with no recording are synthesised in `js/sound.js`.',
  '',
].join('\n');
fs.writeFileSync(path.join(outDir, 'CREDITS.md'), credits);

console.log(`\n${clips.length} clips, ${Math.round(bytes / 1024)} KB, written to sounds/ with pack.json and CREDITS.md`);
console.log('key strikes taken at: ' + clean.map((k) => k.t.toFixed(3)).join(', '));
console.log('gains: ' + Object.entries(pack.sounds).map(([k, v]) => k + ' ' + v.gain).join(', '));
