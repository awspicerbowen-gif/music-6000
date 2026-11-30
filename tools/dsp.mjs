// Small signal helpers for cutting recordings into clips. Samples are plain Float32Arrays, -1 to 1.

export const db = (x) => (x > 1e-9 ? 20 * Math.log10(x) : -120);

export function peak(x, a = 0, b = x.length) {
  let p = 0;
  for (let i = a; i < b; i++) { const v = Math.abs(x[i]); if (v > p) p = v; }
  return p;
}
export function rms(x, a = 0, b = x.length) {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, b - a));
}
/* Loudness in consecutive windows of `hop` seconds. */
export function frames(x, sr, hop) {
  const n = Math.max(1, Math.round(sr * hop)), out = [];
  for (let i = 0; i + n <= x.length; i += n) out.push(rms(x, i, i + n));
  return out;
}
/* Moments where the sound jumps up: key strikes, clicks, the start of a beep. Times in seconds. */
export function onsets(x, sr, { hop = 0.004, rise = 3.2, floor = 0.01, gap = 0.06 } = {}) {
  const e = frames(x, sr, hop), out = [];
  let last = -1e9;
  for (let i = 3; i < e.length; i++) {
    const before = (e[i - 1] + e[i - 2] + e[i - 3]) / 3;
    const t = i * hop;
    if (e[i] > floor && e[i] > rise * (before + 1e-5) && t - last >= gap) { out.push(t); last = t; }
  }
  return out;
}
/* Stretches louder than `floor`, joined across gaps shorter than `join`. Returns [start, end] pairs in seconds. */
export function events(x, sr, { hop = 0.005, floor = 0.02, join = 0.04, least = 0.02 } = {}) {
  const e = frames(x, sr, hop), out = [];
  let start = -1, quiet = 0;
  for (let i = 0; i <= e.length; i++) {
    const loud = i < e.length && e[i] > floor;
    if (loud) { if (start < 0) start = i; quiet = 0; }
    else if (start >= 0) {
      quiet++;
      if (quiet * hop >= join || i === e.length) {
        const end = i - quiet + 1;
        if ((end - start) * hop >= least) out.push([start * hop, end * hop]);
        start = -1; quiet = 0;
      }
    }
  }
  return out;
}
export function cut(x, sr, from, to) {
  return x.slice(Math.max(0, Math.round(from * sr)), Math.min(x.length, Math.round(to * sr)));
}
export function fade(x, sr, fin, fout) {
  const y = Float32Array.from(x), a = Math.round(fin * sr), b = Math.round(fout * sr);
  for (let i = 0; i < a && i < y.length; i++) y[i] *= i / a;
  for (let i = 0; i < b && i < y.length; i++) y[y.length - 1 - i] *= i / b;
  return y;
}
export function normalise(x, to = 0.7) {
  const p = peak(x), y = new Float32Array(x.length);
  if (p < 1e-6) return y;
  const g = to / p;
  for (let i = 0; i < x.length; i++) y[i] = x[i] * g;
  return y;
}
/* Makes a stretch that can repeat without a click: its end is folded over its beginning. */
export function loopable(x, sr, cross = 0.08) {
  const n = Math.min(Math.round(cross * sr), Math.floor(x.length / 3)), L = x.length - n, y = new Float32Array(L);
  for (let i = 0; i < L; i++) y[i] = x[i];
  for (let i = 0; i < n; i++) {
    const w = (i / n) * Math.PI / 2;
    y[i] = x[i] * Math.sin(w) + x[L + i] * Math.cos(w);
  }
  return y;
}
/* Start time of the most even stretch of `len` seconds: the best candidate for a loop. */
export function steadiest(x, sr, len, { hop = 0.05, from = 0, to = x.length / sr, least = 0 } = {}) {
  const e = frames(x, sr, hop), w = Math.round(len / hop);
  let best = from, bestScore = Infinity;
  for (let i = Math.round(from / hop); i + w <= Math.min(e.length, Math.round(to / hop)); i++) {
    let m = 0;
    for (let k = 0; k < w; k++) m += e[i + k];
    m /= w;
    if (m <= least) continue;
    let v = 0;
    for (let k = 0; k < w; k++) v += (e[i + k] - m) ** 2;
    const score = Math.sqrt(v / w) / m;
    if (score < bestScore) { bestScore = score; best = i * hop; }
  }
  return { at: best, evenness: bestScore };
}
/* Rough pitch from how often the wave crosses zero. Good enough to tell a low buzz from a high beep. */
export function pitch(x, sr) {
  let n = 0;
  for (let i = 1; i < x.length; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) n++;
  return (n / 2) / (x.length / sr);
}
export function highpass(x, sr, fc) {
  const y = new Float32Array(x.length), rc = 1 / (2 * Math.PI * fc), dt = 1 / sr, a = rc / (rc + dt);
  for (let i = 1; i < x.length; i++) y[i] = a * (y[i - 1] + x[i] - x[i - 1]);
  return y;
}
export function lowpass(x, sr, fc) {
  const y = new Float32Array(x.length), rc = 1 / (2 * Math.PI * fc), dt = 1 / sr, a = dt / (rc + dt);
  y[0] = x[0] * a;
  for (let i = 1; i < x.length; i++) y[i] = y[i - 1] + a * (x[i] - y[i - 1]);
  return y;
}
/* 16-bit mono WAV. */
export function wav(x, sr) {
  const data = Buffer.alloc(x.length * 2);
  for (let i = 0; i < x.length; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(sr, 24); head.writeUInt32LE(sr * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}
/* A strip of characters showing loudness over time, one per `step` seconds. */
export function strip(x, sr, step) {
  const ramp = ' .:-=+*#%@';
  return frames(x, sr, step).map((v) => ramp[Math.max(0, Math.min(9, Math.round((db(v) + 60) / 6)))]).join('');
}
