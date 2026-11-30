// A small driver for headless Chrome over the DevTools protocol. No dependencies: Node's own
// fetch and WebSocket are enough. Used by e2e.mjs and make-icons.mjs.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.dirname(here);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 },
  Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
};

export async function launch() {
  if (!fs.existsSync(CHROME)) throw new Error('Chrome was not found at ' + CHROME + '. Set CHROME_PATH to a Chrome or Chromium binary.');
  const profile = fs.mkdtempSync(path.join(here, '.chrome-'));      // a fresh profile, so no run sees another's storage
  const port = 9400 + Math.floor(Math.random() * 500);
  const proc = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio',
    '--autoplay-policy=no-user-gesture-required', 'about:blank',
  ], { stdio: 'ignore' });

  let wsUrl = null;
  for (let i = 0; i < 260 && !wsUrl; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((x) => x.type === 'page');
      if (page) wsUrl = page.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    if (!wsUrl) await sleep(150);
  }
  if (!wsUrl) { proc.kill(); throw new Error('Chrome did not start'); }

  const ws = new WebSocket(wsUrl);
  await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', no, { once: true }); });
  let seq = 0;
  const pending = new Map();
  const errors = [];
  const requests = [];                 // every address the page asked for, in order
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { ok, no } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) no(new Error(m.error.message)); else ok(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      errors.push('EXCEPTION ' + ((d.exception && d.exception.description) || d.text));
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push('CONSOLE ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
    } else if (m.method === 'Network.requestWillBeSent') {
      requests.push(m.params.request.url);
    } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      errors.push('LOG ' + m.params.entry.text + ' ' + (m.params.entry.url || ''));
    }
  });
  const send = (method, params = {}) => new Promise((ok, no) => {
    const id = ++seq;
    pending.set(id, { ok, no });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Network.enable');

  /* Evaluate in the page. Throws if the page throws. */
  async function js(expression, awaitPromise = false) {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
    if (r.exceptionDetails) throw new Error('page: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
    return r.result.value;
  }
  async function view(width, height, dpr = 2, scheme = 'light', touch = false) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: 5 });
  }
  async function goto(url, settle = 900) {
    await send('Page.navigate', { url });
    await sleep(settle);
  }
  async function shot(file, { scale = 0.5, clip = null } = {}) {
    const [w, h] = await js('[innerWidth, innerHeight]');
    const r = await send('Page.captureScreenshot', { format: 'png', clip: { ...(clip || { x: 0, y: 0, width: w, height: h }), scale } });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  }
  async function key(k) {
    const spec = KEYS[k] || { key: k, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) };
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...spec });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...spec });
    await sleep(25);
  }
  async function type(text) { for (const ch of text) await key(ch); }
  async function tap(selector) {
    const [x, y] = await js(`(() => { const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await sleep(45);
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(45);
  }
  async function close() {
    try { ws.close(); } catch { /* already closed */ }
    proc.kill();
    await sleep(400);
    fs.rmSync(profile, { recursive: true, force: true });
  }
  return { send, js, view, goto, shot, key, type, tap, close, errors, requests };
}
