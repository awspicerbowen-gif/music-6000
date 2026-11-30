/* The tube: a character grid painted as raster scanlines on a canvas, plus the machine's way of
   writing on it. Three layers sit in the stage: an idle raster, the crisp text, and a blurred copy
   of the text that gives the phosphor its glow. The tube fills whatever space it is given, which
   on the device is the whole screen. */

import { MASK, norm, BLOCK } from './glyphs.js';
import { Sound } from './sound.js';
import { sleep } from './util.js';

/* Text attributes. INV is a flag and can be combined with a colour. */
export const N = 0, DIM = 1, ALERT = 2, INV = 4;
export const cells = (s, a = N) => [...norm(s)].map((c) => ({ c, a }));

export const T = {
  lines: [],                       // logical lines, each an array of { c, a }
  input: null,                     // { prompt, text } while the operator may type
  head: false,                     // print head showing: the machine is writing
  status: { left: '', right: '', brief: '', q: -1 },
  base: 0,                         // display rows already scrolled out of memory
  cols: 40,
  rows: 8,
};

const reduced = typeof window !== 'undefined' && !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
export const isReduced = () => reduced;

let el = null, g = null, gb = null, gr = null, columns = () => 40;
let W = 0, H = 0, dot = 4, scanH = 2, invH = 3, cellW = 24, rowH = 36, headH = 56, ox = 0, oy = 0;
let ink = ['#9bffbd', '#3f9c62', '#ffb54a', '#9bffbd'], rasterInk = '#14512f';
let needs = true, fadeUntil = 0, lastT = 0, lastFirst = 0, settling = false, hardClear = true, blinkOn = true;

/* Ask for a repaint, and keep repainting for a moment so anything erased can fade. */
export function touch(ms = 300) { needs = true; fadeUntil = Math.max(fadeUntil, performance.now() + ms); }
export function resetBlink() { blinkOn = true; touch(); }

function readTokens() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
  ink = [v('--phosphor', ink[0]), v('--phosphor-dim', ink[1]), v('--alert', ink[2]), v('--phosphor', ink[0])];
  rasterInk = v('--raster', rasterInk);
}

/* Work out the grid for the space available. The dot size is a whole number of device pixels,
   so every scanline lands exactly on the screen's own pixels. */
export function fit() {
  if (!el) return;
  const width = el.stage.clientWidth, height = el.stage.clientHeight;
  if (width < 40 || height < 40) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  W = Math.round(width * dpr);
  H = Math.round(height * dpr);
  el.core.width = el.rast.width = W;
  el.core.height = el.rast.height = H;
  el.bloom.width = Math.max(1, Math.round(W / 3));
  el.bloom.height = Math.max(1, Math.round(H / 3));
  /* Text margins: a share of the screen, or the gutter the stylesheet asks for where that is larger,
     which is how notches and system bars are kept clear. The picture itself runs edge to edge. */
  const cs = getComputedStyle(el.stage);
  const edge = (side, least) => Math.round(Math.max(least, parseFloat(cs['padding' + side]) || 0) * dpr);
  const padL = edge('Left', width * 0.026), padR = edge('Right', width * 0.026);
  const padT = edge('Top', height * 0.04), padB = edge('Bottom', height * 0.04);
  const aw = W - padL - padR, ah = H - padT - padB;
  dot = Math.max(1, Math.round(aw / (columns(width) * 6)));
  /* A cramped frame gets smaller dots rather than fewer than seven lines of text. */
  const smallest = Math.ceil(2.2 * dpr);
  while (dot > smallest && Math.floor((ah - dot * 14) / (dot * 9)) < 7) dot--;
  T.cols = Math.max(20, Math.floor(aw / (dot * 6)));
  scanH = Math.max(1, Math.round(dot * 0.62));
  invH = Math.max(scanH, dot - Math.max(1, Math.round(dot * 0.18)));
  cellW = dot * 6;
  rowH = dot * 9;
  headH = rowH + dot * 5;
  T.rows = Math.max(3, Math.floor((ah - headH) / rowH));
  ox = padL + Math.floor((aw - T.cols * cellW) / 2);
  oy = padT + Math.max(0, Math.floor((ah - headH - T.rows * rowH) / 2));
  el.stage.style.setProperty('--bloom', Math.max(1.5, dot / dpr * 1.5).toFixed(2) + 'px');
  readTokens();
  /* The idle raster: every scanline glows faintly, lit or not. */
  gr.clearRect(0, 0, W, H);
  gr.fillStyle = rasterInk;
  gr.globalAlpha = 0.5;
  for (let y = oy % dot; y < H; y += dot) gr.fillRect(0, y, W, scanH);
  gr.globalAlpha = 1;
  hardClear = true;
  touch();
}

export function wrapLine(line, cols) {
  if (line.length <= cols) return [line];
  const out = [];
  let start = 0;
  while (line.length - start > cols) {
    let cut = -1;
    for (let i = start + cols; i > start + Math.floor(cols * 0.5); i--) {
      if (line[i] && line[i].c === ' ') { cut = i; break; }
    }
    if (cut < 0) { out.push(line.slice(start, start + cols)); start += cols; }
    else { out.push(line.slice(start, cut)); start = cut + 1; }
  }
  out.push(line.slice(start));
  return out;
}

/* The one way to add a line. It also remembers how far the page has scrolled. */
export function addLine(line) {
  T.lines.push(line);
  if (T.lines.length > 80) for (const gone of T.lines.splice(0, T.lines.length - 80)) T.base += wrapLine(gone, T.cols).length;
  return line;
}

function displayRows() {
  const out = [];
  for (const line of T.lines) for (const row of wrapLine(line, T.cols)) out.push(row);
  if (T.input) {
    const row = cells(T.input.prompt, DIM);
    for (const c of T.input.text) row.push({ c, a: N });
    for (const r of wrapLine(row, T.cols)) out.push(r);
  }
  return out;
}

function statusRow() {
  const n = T.cols;
  let L = ' ' + T.status.left, R = T.status.right + ' ';
  if (L.length + R.length + 1 > n) R = T.status.brief + ' ';
  if (L.length + R.length + 1 > n) L = L.slice(0, Math.max(0, n - R.length - 3)).trimEnd() + '..';
  const s = (L + ' '.repeat(Math.max(1, n - L.length - R.length)) + R).slice(0, n);
  return [...s].map((c) => ({ c, a: INV | DIM }));
}

function drawCell(x, y, ch, a) {
  const m = MASK[ch] || MASK['?'], inv = a & INV, h = inv ? invH : scanH;
  g.fillStyle = ink[a & 3];
  for (let r = 0; r < 9; r++) {
    const bits = inv ? ~m[r] & 63 : m[r];
    if (!bits) continue;
    const yy = y + r * dot;
    let c = 0;
    while (c < 6) {
      if (bits & (32 >> c)) {
        const s = c;
        while (c < 6 && (bits & (32 >> c))) c++;
        g.fillRect(x + s * dot, yy, (c - s) * dot, h);
      } else c++;
    }
  }
}

function drawRow(row, y) {
  let x = ox;
  for (let i = 0; i < row.length && i < T.cols; i++) {
    const cell = row[i];
    if (cell.c !== ' ' || (cell.a & INV)) drawCell(x, y, cell.c, cell.a);
    x += cellW;
  }
}

function draw(t) {
  const dt = Math.min(400, Math.max(1, t - lastT));
  lastT = t;
  const rows = displayRows(), first = T.base + Math.max(0, rows.length - T.rows);
  /* Persistence is for things that change in place. A scroll repaints cleanly. */
  if (first > lastFirst) hardClear = true;
  lastFirst = first;
  if (hardClear) { g.clearRect(0, 0, W, H); hardClear = false; }
  else {
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = 'rgba(0,0,0,' + (1 - Math.exp(-dt / 48)).toFixed(3) + ')';
    g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
  }
  drawRow(statusRow(), oy);
  const ruleY = oy + rowH + dot * 2, gridW = T.cols * cellW;
  g.fillStyle = ink[1];
  g.fillRect(ox, ruleY, gridW, scanH);
  if (T.status.q > 0) { g.fillStyle = ink[0]; g.fillRect(ox, ruleY, Math.min(gridW, T.status.q * dot), scanH); }

  const top = oy + headH;
  const vis = rows.slice(-T.rows);
  for (let i = 0; i < vis.length; i++) drawRow(vis[i], top + i * rowH);
  if (vis.length && (T.head || (T.input && blinkOn))) {
    const last = vis[vis.length - 1];
    drawCell(ox + Math.min(last.length, T.cols - 1) * cellW, top + (vis.length - 1) * rowH, BLOCK, N);
  }
  gb.clearRect(0, 0, el.bloom.width, el.bloom.height);
  gb.drawImage(el.core, 0, 0, el.bloom.width, el.bloom.height);
}

function frame(t) {
  if (W && H) {
    if (needs || t < fadeUntil) { needs = false; settling = true; draw(t); }
    else if (settling) { settling = false; hardClear = true; draw(t); }
  }
  requestAnimationFrame(frame);
}

/* els: { stage, core, bloom, rast, log }.  wantColumns(width) says how many characters across to aim for. */
export function initTube(els, wantColumns) {
  el = els;
  columns = wantColumns || columns;
  g = el.core.getContext('2d');
  gb = el.bloom.getContext('2d');
  gr = el.rast.getContext('2d');
  fit();
  if (window.ResizeObserver) new ResizeObserver(fit).observe(el.stage);
  window.addEventListener('resize', fit);
  setInterval(() => { blinkOn = !blinkOn; if (T.input) touch(140); }, 520);
  requestAnimationFrame(frame);
}

/* A copy of everything printed, for screen readers. */
export function logLine(text) {
  if (!el || !el.log || !text) return;
  const d = document.createElement('div');
  d.textContent = text;
  el.log.appendChild(d);
  while (el.log.childNodes.length > 24) el.log.removeChild(el.log.firstChild);
}

/* The machine's voice: upper case, short statements, full stops, no exclamation marks.
   It speaks only when spoken to; anything that changes on its own shows in the status bar.
   `what` is a string, or a list of [text, attribute] parts. Returns the line it wrote. */
export async function say(what, o = {}) {
  const parts = typeof what === 'string' ? [[what, o.a || N]] : what;
  const cps = o.cps || 78;
  const flat = [];
  for (const [txt, a] of parts) for (const c of norm(txt)) flat.push({ c, a: a || N });
  const line = addLine([]);
  logLine(flat.map((x) => x.c).join(''));
  if (!flat.length) touch();
  else if (reduced) { for (const cell of flat) line.push(cell); Sound.chatter(0); touch(); }
  else {
    await new Promise((done) => {
      const t0 = performance.now();
      let i = 0;
      const step = (now) => {
        const upto = Math.min(flat.length, Math.floor((now - t0) / 1000 * cps) + 1);
        let k = 0;
        while (i < upto) {
          const cell = flat[i++];
          line.push(cell);
          if (cell.c !== ' ' && k < 4) Sound.chatter(k / cps);
          k++;
        }
        touch();
        if (i < flat.length) requestAnimationFrame(step); else done();
      };
      requestAnimationFrame(step);
    });
  }
  Sound.feed();
  await sleep(o.gap == null ? 60 : o.gap);
  return line;
}
