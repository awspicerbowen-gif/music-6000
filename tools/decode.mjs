// Turns the downloaded recordings (OGG, FLAC) into plain samples, using headless Chrome as the
// decoder so no audio tools need installing. Used by make-pack.mjs.
import { launch } from './chrome.mjs';
import { serveProject } from './serve.mjs';

/* Returns { name: Float32Array } at `rate` samples a second, mixed to mono. */
export async function decodeAll(names, rate = 32000) {
  const server = serveProject({
    extra: { '/decode.html': () => ({ type: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><title>decode</title>' }) },
  });
  const port = await server.listen();
  const page = await launch();
  const out = {};
  try {
    await page.goto(`http://127.0.0.1:${port}/decode.html`, 300);
    for (const name of names) {
      const b64 = await page.js(`(async () => {
        const bytes = await fetch('/sounds/src/' + ${JSON.stringify(name)}).then((r) => { if (!r.ok) throw new Error('missing ' + ${JSON.stringify(name)}); return r.arrayBuffer(); });
        const audio = await new OfflineAudioContext(1, 1, ${rate}).decodeAudioData(bytes);
        const n = audio.length, mono = new Float32Array(n);
        for (let c = 0; c < audio.numberOfChannels; c++) { const d = audio.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / audio.numberOfChannels; }
        const pcm = new Int16Array(n);
        for (let i = 0; i < n; i++) pcm[i] = Math.max(-1, Math.min(1, mono[i])) * 32767;
        const u8 = new Uint8Array(pcm.buffer);
        let bin = '';
        for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
        return btoa(bin);
      })()`, true);
      const buf = Buffer.from(b64, 'base64');
      const pcm = new Int16Array(buf.buffer, buf.byteOffset, buf.length / 2);
      const x = new Float32Array(pcm.length);
      for (let i = 0; i < pcm.length; i++) x[i] = pcm[i] / 32767;
      out[name] = x;
    }
  } finally {
    await page.close();
    await server.close();
  }
  return out;
}
