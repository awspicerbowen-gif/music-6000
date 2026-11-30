// Renders every terminal sound without playing it, prints how loud each one is, and writes them
// one after another to tools/shots/sounds.wav so they can be listened to outside the app.
// Run with `npm run sounds`.
import fs from 'node:fs';
import path from 'node:path';
import { launch, here } from './chrome.mjs';
import { serveProject } from './serve.mjs';

const server = serveProject({
  extra: { '/sound-check.html': () => ({ type: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><title>sound check</title>' }) },
});
const port = await server.listen();
const page = await launch();
let failed = false;
try {
  /* Swap the live audio clock for one that renders to memory, as fast as it can. */
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const Real = window.OfflineAudioContext;
    class Fake extends Real {
      constructor() { super(1, 48000 * 20, 48000); window.__off = this; }
      get state() { return 'running'; }
      resume() { return Promise.resolve(); }
    }
    window.AudioContext = Fake; window.webkitAudioContext = Fake;
  })();` });
  await page.goto(`http://127.0.0.1:${port}/sound-check.html`, 400);
  const result = await page.js(`(async () => {
    const { Sound } = await import('/js/sound.js');
    const packed = await Sound.usePack('/sounds/pack.json', (u) => fetch(u));
    await Sound.start();
    await Sound.settle();
    const off = window.__off, resume = OfflineAudioContext.prototype.resume;
    const print = () => { for (let i = 0; i < 44; i++) if (i % 6 !== 5) Sound.chatter(i / 78); };
    const plan = [
      [0.0, 'power on (idle bed starting)', () => { Sound.power(); Sound.humOn(); Sound.quiet(false); }],
      [2.2, 'typing, six keys', () => Sound.key(false)],
      [2.35, null, () => Sound.key(false)], [2.52, null, () => Sound.key(false)],
      [2.66, null, () => Sound.key(false)], [2.8, null, () => Sound.key(true)], [3.05, null, () => Sound.key(true)],
      [3.6, 'print, 44 characters', print],
      [4.4, 'end of line', () => Sound.feed()],
      [4.9, 'confirm', () => Sound.okTone()],
      [5.6, 'refuse', () => Sound.deny()],
      [6.2, 'mistake', () => Sound.error()],
      [7.0, 'drive hunting', () => Sound.seek(1.1)],
      [8.8, 'breakdown', () => Sound.fault()],
      [11.6, 'set 2: print', () => { Sound.voice = 2; print(); }],
      [12.4, 'set 2: confirm', () => Sound.okTone()],
      [13.1, 'set 2: mistake', () => Sound.error()],
      [14.2, 'power off', () => { Sound.voice = 1; Sound.powerDown(); }],
      [15.4, 'idle bed alone', () => {}],
      [17.4, 'idle bed while music plays', () => Sound.quiet(true)],
    ];
    for (const [t, , fn] of plan) { if (t === 0) fn(); else off.suspend(t).then(() => { fn(); resume.call(off); }); }
    const buf = await off.startRendering();
    const d = buf.getChannelData(0), sr = buf.sampleRate;
    const db = (x) => (x > 1e-9 ? 20 * Math.log10(x) : -Infinity);
    const named = plan.filter((p) => p[1]);
    const report = named.map(([t, name], i) => {
      const end = i + 1 < named.length ? named[i + 1][0] : 19.5;
      const a = Math.floor((name.startsWith('idle bed while') ? t + 1.2 : t) * sr), b = Math.min(d.length, Math.floor(end * sr));
      let peak = 0, sum = 0;
      for (let k = a; k < b; k++) { const v = Math.abs(d[k]); if (v > peak) peak = v; sum += v * v; }
      return { name, peak: db(peak), rms: db(Math.sqrt(sum / Math.max(1, b - a))) };
    });
    let clipped = 0;
    const pcm = new Int16Array(d.length);
    for (let i = 0; i < d.length; i++) { if (Math.abs(d[i]) >= 0.999) clipped++; pcm[i] = Math.max(-1, Math.min(1, d[i])) * 32767; }
    const bytes = new Uint8Array(pcm.buffer);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return { report, sr, clipped, pcm: btoa(bin), packed, pack: Sound.pack };
  })()`, true);

  console.log(result.packed ? 'using the recordings in sounds/ (' + result.pack.sounds.length + ' sounds), synthesis for the rest\n' : 'no sound pack found: everything synthesised\n');
  console.log('sound'.padEnd(30) + 'peak dBFS'.padStart(10) + 'rms dBFS'.padStart(10));
  for (const r of result.report) {
    const f = (x) => (Number.isFinite(x) ? x.toFixed(1) : 'silent').padStart(10);
    console.log(r.name.padEnd(30) + f(r.peak) + f(r.rms));
    if (!r.name.startsWith('idle bed while') && !Number.isFinite(r.peak)) { failed = true; console.log('  ^ this should not be silent'); }
    if (r.peak > -3) { failed = true; console.log('  ^ too loud'); }
  }
  if (result.clipped) { failed = true; console.log(result.clipped + ' samples clipped'); }

  const data = Buffer.from(result.pcm, 'base64');
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(result.sr, 24); head.writeUInt32LE(result.sr * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40);
  const out = path.join(here, 'shots', 'sounds.wav');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.concat([head, data]));
  console.log('\nwrote ' + out + ' (' + (data.length / 2 / result.sr).toFixed(1) + ' seconds)');
  if (page.errors.length) { failed = true; console.log('page errors:\n  ' + [...new Set(page.errors)].join('\n  ')); }
} catch (err) {
  failed = true;
  console.log('CRASH ' + err.message);
} finally {
  await page.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
