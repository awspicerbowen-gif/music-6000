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
/* A scene is a moving picture that takes over the tube in place of text (the screen saver). It draws
   into `fb`, one number per dot of the grid: 0 unlit, 1 dim, 2 full, 3 amber. */
let scene = null, sceneEvery = 1000 / 24, lastScene = 0;
let fb = { w: 0, h: 0, px: new Uint8Array(0), z: new Float32Array(0) };

/* Hand the tube to a scene, or pass null to give it back to the text. render(fb, seconds). */
export function setScene(render, fps = 24) {
  scene = render || null;
  sceneEvery = 1000 / fps;
  hardClear = true;
  touch();
}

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
  const fw = T.cols * 6, fh = Math.floor((headH + T.rows * rowH) / dot);
  if (fb.w !== fw || fb.h !== fh) fb = { w: fw, h: fh, px: new Uint8Array(fw * fh), z: new Float32Array(fw * fh) };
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

/* The scene fills the grid; each run of like dots along a scanline is painted as one strip. */
function paintScene(t) {
  fb.px.fill(0);
  scene(fb, t / 1000);
  for (let y = 0; y < fb.h; y++) {
    const row = y * fb.w, yy = oy + y * dot;
    let x = 0;
    while (x < fb.w) {
      const v = fb.px[row + x];
      if (!v) { x++; continue; }
      let end = x + 1;
      while (end < fb.w && fb.px[row + end] === v) end++;
      g.fillStyle = v === 1 ? ink[1] : v === 3 ? ink[2] : ink[0];
      g.fillRect(ox + x * dot, yy, (end - x) * dot, scanH);
      x = end;
    }
  }
}

function paintText(rows) {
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
}

/* ── Interference ──
   For a moment the picture loses its horizontal hold: bands of scanlines slide sideways, lean
   over and stretch, and a bar of noise rolls down the tube bending the picture as it passes.
   Then it settles. Used when the tube changes what it is showing. It moves the picture about
   rather than flashing it, and is skipped for anyone who has asked for less motion. */
let glitchFrom = -1e9, glitchFor = 0, glitchLead = -1, glitchSeen = -1e9;
let tearAt = -1e9, tearPlan = [], tearSide = 1, scratch = null;
let tearDx = new Int32Array(0), tearGrow = new Float32Array(0), tearGain = new Float32Array(0);
const BAR_EVERY = 850;                     // milliseconds for the rolling bar to travel the height of the tube

/* Start the interference: `ms` long, beginning `from` of the way through it (0 is the hard start).
   It is timed from the first frame that shows it, not from this call, so that a busy moment in
   between (the browser starting its sound, say) does not eat the beginning. */
export function glitch(ms = 900, from = 0) {
  if (reduced) return;
  glitchFor = ms;
  glitchLead = Math.min(1, Math.max(0, from)) * ms;
  tearAt = -1e9;
  tearSide = Math.random() < 0.5 ? -1 : 1;
  needs = true;
}

/* Milliseconds since the interference last began to show. 0 while it is still waiting for its first frame. */
export const glitchShownFor = () => (glitchLead >= 0 ? 0 : performance.now() - glitchSeen);

/* How strong the interference is, from 1 down to 0, at `p` of the way through (0 to 1):
   a hard start, a dying fall, and one late kick before it settles. */
export function interferenceAt(p) {
  if (!(p >= 0 && p < 1)) return 0;
  return Math.min(1, Math.pow(1 - p, 1.6) + 0.38 * Math.exp(-Math.pow((p - 0.58) / 0.07, 2)) * (1 - p));
}

/* How strong it is at this moment. 0 means the picture is steady. */
export const interferenceNow = () => interferenceAt((glitchLead >= 0 ? glitchLead : performance.now() - glitchFrom) / glitchFor);

/* Where the rolling bar is, as a share of the tube's height, `ms` after the interference began:
   it comes in over the top edge (below 0), travels down, leaves at the bottom (1) and comes round again. */
export function barAt(ms, share = 0.12) {
  const turn = ms / BAR_EVERY;
  return (turn - Math.floor(turn)) * (1 + share) - share;
}

function tear(t, k) {
  const lines = Math.ceil(H / dot), first = oy % dot;
  if (tearDx.length !== lines) {
    /* The tube has changed size: start again with an arrangement made for it. */
    tearDx = new Int32Array(lines); tearGrow = new Float32Array(lines); tearGain = new Float32Array(lines);
    tearAt = -1e9;
  }
  if (t - tearAt > 70) {
    /* A new arrangement of bands several times a second: each held just long enough to be seen. */
    tearAt = t;
    tearPlan = [];
    let y = 0;
    while (y < lines) {
      const h = 1 + Math.floor(Math.random() * Math.max(2, lines * (0.02 + 0.2 * Math.random())));
      const calm = Math.random() > 0.25 + 0.75 * k;
      tearPlan.push({
        y, h,
        shift: calm ? 0 : Math.round((Math.random() * 2 - 1) * k * W * 0.16 / dot) * dot,
        lean: calm || Math.random() < 0.55 ? 0 : (Math.random() * 2 - 1) * k * dot * 1.1,
        stretch: !calm && Math.random() < 0.2 * k ? 1 + Math.random() * 0.6 * k : 1,
        gain: 1 - 0.3 * k * Math.random(),
      });
      y += h;
    }
  }
  /* How far each scanline is pushed, how much it is stretched and how bright it is. */
  for (const band of tearPlan) {
    for (let i = 0; i < band.h && band.y + i < lines; i++) {
      tearDx[band.y + i] = Math.round(band.shift + band.lean * i);
      tearGrow[band.y + i] = band.stretch;
      tearGain[band.y + i] = band.gain;
    }
  }
  /* The rolling bar bows the picture sideways where it passes: nothing at its edges, most in the middle. */
  const barH = Math.max(4, Math.round(lines * 0.12));
  const barTop = Math.round(barAt(t - glitchFrom) * lines);
  for (let i = 0; i < barH; i++) {
    const n = barTop + i;
    if (n >= 0 && n < lines) tearDx[n] += Math.round(tearSide * k * W * 0.07 * Math.sin(Math.PI * (i + 0.5) / barH));
  }

  if (!scratch) scratch = document.createElement('canvas');
  if (scratch.width !== W || scratch.height !== H) { scratch.width = W; scratch.height = H; }
  const sg = scratch.getContext('2d');
  sg.clearRect(0, 0, W, H);
  sg.drawImage(el.core, 0, 0);
  g.clearRect(0, 0, W, H);
  /* Scanlines that move together are put back in one piece. */
  let n = 0;
  while (n < lines) {
    let end = n + 1;
    while (end < lines && tearDx[end] === tearDx[n] && tearGrow[end] === tearGrow[n] && tearGain[end] === tearGain[n]) end++;
    const sy = first + n * dot, sh = Math.min(H - sy, (end - n) * dot);
    if (sh > 0) {
      g.globalAlpha = tearGain[n];
      g.drawImage(scratch, 0, sy, W, sh, tearDx[n], sy, Math.round(W * tearGrow[n]), sh);
    }
    n = end;
  }
  /* Noise: a few stray streaks of signal anywhere, and a thicker scatter of them inside the bar. */
  g.fillStyle = ink[1];
  g.globalAlpha = 1;
  for (let m = Math.round(5 * k * Math.random()); m > 0; m--) {
    g.fillRect(Math.random() * W, first + Math.floor(Math.random() * lines) * dot, W * (0.04 + 0.25 * Math.random()), scanH);
  }
  for (let m = Math.round(barH * (0.25 + 0.6 * k)); m > 0; m--) {
    const line = barTop + Math.floor(Math.random() * barH);
    if (line < 0 || line >= lines) continue;
    g.globalAlpha = (0.25 + 0.55 * Math.random()) * Math.min(1, 0.35 + k);
    g.fillRect(Math.random() * W * 1.1 - W * 0.1, first + line * dot, W * (0.03 + 0.3 * Math.random() * Math.random()), scanH);
  }
  g.globalAlpha = 1;
}

function draw(t) {
  const dt = Math.min(400, Math.max(1, t - lastT));
  lastT = t;
  const k = interferenceAt((t - glitchFrom) / glitchFor);
  const rows = scene ? null : displayRows();
  if (rows) {
    /* Persistence is for things that change in place. A scroll repaints cleanly. */
    const first = T.base + Math.max(0, rows.length - T.rows);
    if (first > lastFirst) hardClear = true;
    lastFirst = first;
  }
  if (k > 0) hardClear = true;             // interference shows the bare signal, with no afterglow
  if (hardClear) { g.clearRect(0, 0, W, H); hardClear = false; }
  else {
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = 'rgba(0,0,0,' + (1 - Math.exp(-dt / 48)).toFixed(3) + ')';
    g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
  }
  if (scene) paintScene(t); else paintText(rows);
  if (k > 0) tear(t, k);
  gb.clearRect(0, 0, el.bloom.width, el.bloom.height);
  gb.drawImage(el.core, 0, 0, el.bloom.width, el.bloom.height);
}

function frame() {
  /* The time now, not the time this frame was due: after a busy moment the two can be far apart,
     and everything here is timed against the clock that `touch` and `glitch` read. */
  const t = performance.now();
  if (W && H) {
    if (glitchLead >= 0) {
      /* An interference has been asked for: its clock starts here. Repaint until it is over and a
         moment beyond, then let the picture settle. This replaces any longer wait an earlier one
         asked for, so that an interference cut short really does end. */
      glitchFrom = t - glitchLead;
      glitchSeen = t;
      glitchLead = -1;
      fadeUntil = glitchFrom + glitchFor + 200;
    }
    if (t < glitchFrom + glitchFor) {
      /* While the picture is tearing, every frame counts. */
      lastScene = t; needs = false; settling = true; draw(t);
    } else if (scene) {
      /* A scene repaints at its own steady rate, which is gentler on the battery than every frame. */
      if (t - lastScene >= sceneEvery - 2) { lastScene = t; needs = false; settling = true; draw(t); }
    } else if (needs || t < fadeUntil) { needs = false; settling = true; draw(t); }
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
