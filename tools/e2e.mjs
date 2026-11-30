// End-to-end check: the real app in headless Chrome, driven only by key presses, talking to the
// stand-in Spotify in mock-spotify.mjs. Run with `npm run e2e`. Screenshots land in tools/shots/.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep, root, here } from './chrome.mjs';
import { createMock } from './mock-spotify.mjs';
import { buildDemoPage } from './build-demo-page.mjs';

const shots = path.join(here, 'shots');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json',
};

/* Serves the project as it is, with two test-only changes: config.js comes from the scenario,
   and app.js gets one line added that lets the test read the terminal's state. */
function serveApp(getConfig) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://app');
    let p = decodeURIComponent(u.pathname);
    if (p === '/') p = '/index.html';
    const headers = { 'Cache-Control': 'no-store' };
    if (p === '/config.js') {
      res.writeHead(200, { ...headers, 'Content-Type': TYPES['.js'] });
      return res.end('window.MUSIC6000 = ' + JSON.stringify(getConfig()) + ';');
    }
    const file = path.join(root, p);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404, headers); return res.end('not found'); }
    let body = fs.readFileSync(file);
    if (p === '/js/app.js') body = Buffer.concat([body, Buffer.from('\nwindow.__dbg = { T, S, P, Sound, Music };\n')]);
    res.writeHead(200, { ...headers, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    return res.end(body);
  });
  return {
    listen: () => new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server.address().port))),
    close: () => new Promise((ok) => server.close(ok)),
  };
}

const results = [];
function check(ok, label, detail = '') {
  results.push({ ok: !!ok, label });
  console.log((ok ? '  ok   ' : '  FAIL ') + label + (ok || !detail ? '' : '\n         ' + String(detail).split('\n').join('\n         ')));
}

let config = {};
const app = serveApp(() => config);
const appPort = await app.listen();
const appUrl = `http://127.0.0.1:${appPort}/`;
const mock = createMock({ clientId: 'test-client-id', redirectUris: [appUrl] });
const mockPort = await mock.listen();
const page = await launch();

const transcript = () => page.js('__dbg.T.lines.map((l) => l.map((c) => c.c).join("").trimEnd()).join("\\n")');
const statusBar = () => page.js('__dbg.T.status.left + " | " + __dbg.T.status.right');
const lamp = (id) => page.js(`document.getElementById("lamp-${id}").dataset.state`);
async function waitFor(fn, what, timeout = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { if (await fn()) return; } catch { /* the page may be between documents */ }
    await sleep(80);
  }
  throw new Error('timed out waiting for ' + what);
}
const ready = () => waitFor(() => page.js('!!(window.__dbg && !__dbg.S.busy && __dbg.T.input)'), 'the prompt');
const dormant = () => waitFor(() => page.js('document.readyState === "complete" && !!window.__dbg && __dbg.S.mode === "standby"'), 'standby');
async function line(text) { await page.type(text); await page.key('Enter'); await ready(); }
async function says(needle, label) { const t = await transcript(); check(t.includes(needle), label || 'says "' + needle + '"', 'screen:\n' + t); }
async function wakeUp() { await dormant(); await page.key('x'); await ready(); }

const scenarios = {
  /* The whole journey with a Spotify link: log in, find a song, choose a speaker, play, and so on. */
  async spotify() {
    config = { clientId: 'test-client-id', authBase: `http://127.0.0.1:${mockPort}`, apiBase: `http://127.0.0.1:${mockPort}/v1`, sleepAfterMinutes: 0 };
    await page.view(1180, 820, 2, 'light');
    await page.goto(appUrl);
    await dormant();
    check(await page.js('document.getElementById("deck").hidden'), 'no on-screen keyboard by default');
    await page.shot(path.join(shots, 'spotify-0-standby.png'));
    await page.key('Tab');
    check(await page.js('__dbg.S.mode') !== 'standby', 'any key wakes it, Tab included');
    await ready();
    await says('ARCHIVE ....... NOT LINKED');
    await says('TYPE LINK TO CONNECT SPOTIFY.');
    check((await statusBar()).includes('NOT LINKED'), 'status bar shows it is not linked');
    check(await lamp('link') === 'warn', 'LINK lamp is amber before login');
    await line('play yellow');
    await says('ARCHIVE NOT LINKED.', 'PLAY is refused politely before login');

    await page.type('link');
    await page.key('Enter');
    await waitFor(() => page.js('location.search === "" && document.readyState === "complete" && !!window.__dbg && __dbg.S.mode === "standby" && __dbg.Music.linked()'), 'the return from the login');
    const auth = mock.sent('GET', '/authorize')[0];
    check(auth && auth.query.client_id === 'test-client-id' && auth.query.code_challenge_method === 'S256' && auth.query.redirect_uri === appUrl, 'login request carries the client id, PKCE and the exact redirect address');
    check(auth && /user-modify-playback-state/.test(auth.query.scope) && /user-read-playback-state/.test(auth.query.scope), 'login asks for playback scopes');
    const swap = mock.sent('POST', '/api/token')[0];
    check(swap && swap.body.grant_type === 'authorization_code' && swap.body.code_verifier === '(sent)' && !('client_secret' in swap.body), 'code is swapped for tokens with a verifier and no secret');
    check(await page.js('location.href') === appUrl, 'the code is cleaned out of the address bar');

    await page.key('x');
    await ready();
    await says('ARCHIVE ....... LINKED');
    await says('SPOTIFY LINK COMPLETE.');
    check(await lamp('link') === 'go', 'LINK lamp is green after login');

    await line('play yellow');
    let t = await transcript();
    check(/ 1 +YELLOW +COLDPLAY/.test(t) && / 2 +YELLOW SUBMARINE +THE BEATLES/.test(t), 'results are listed with numbers', t);
    check(!/LATE NIGHT/.test(t), 'the explicit song is left out', t);
    check(await page.js('__dbg.S.pick.items.length') === 2, 'the repeat of the same song is left out');
    const search = mock.sent('GET', '/v1/search')[0];
    check(search && search.query.type === 'track' && search.query.limit === '10', 'search asks for tracks, ten at most');
    await page.shot(path.join(shots, 'spotify-1-results.png'));
    await line('1');
    await says('MORE THAN ONE SPEAKER FOUND.', 'with two idle speakers it asks which, and plays nothing');
    check(mock.sent('PUT', '/v1/me/player/play').length === 0, 'nothing was sent to play yet');

    await line('speaker');
    await says('KITCHEN ECHO');
    await page.key('ArrowDown');
    await page.key('ArrowDown');
    check(await page.js('__dbg.S.pick.sel') === 1, 'arrow keys move through the list');
    await sleep(350);
    await page.shot(path.join(shots, 'spotify-2-speaker-highlight.png'));
    await page.key('Enter');
    await ready();
    await says('MUSIC WILL PLAY ON PLAYROOM', 'ENTER on a highlighted row chooses it');
    const move = mock.sent('PUT', '/v1/me/player')[0];
    check(move && JSON.stringify(move.body) === '{"device_ids":["playroom"],"play":false}', 'the speaker choice is sent as a transfer');

    await line('play yellow');
    await line('1');
    await says('PLAYBACK STARTED.');
    const play = mock.sent('PUT', '/v1/me/player/play')[0];
    check(play && play.query.device_id === 'playroom' && JSON.stringify(play.body) === '{"uris":["spotify:track:yellow1"]}', 'the song is sent to the chosen speaker', JSON.stringify(play));
    await sleep(1300);
    check((await statusBar()).includes('YELLOW - COLDPLAY'), 'status bar shows the song', await statusBar());
    check(await lamp('play') === 'go', 'PLAY lamp is lit');
    await page.shot(path.join(shots, 'spotify-3-playing.png'));

    await line('volume 7');
    const vol = mock.sent('PUT', '/v1/me/player/volume')[0];
    check(vol && vol.query.volume_percent === '78', 'VOLUME 7 is sent as 78 per cent');
    await line('queue yellow submarine');
    await says('LINED UP: YELLOW SUBMARINE');
    const q = mock.sent('POST', '/v1/me/player/queue')[0];
    check(q && q.query.uri === 'spotify:track:sub', 'QUEUE sends the song to the queue');
    await line('skip');
    await says('NOW PLAYING: YELLOW SUBMARINE', 'SKIP moves on and names the new song');
    await line('pause');
    await says('MUSIC ON HOLD.', 'PAUSE works even when the answer is not JSON');
    check(await lamp('play') === 'off', 'PLAY lamp goes out on pause');
    await line('resume');
    await says('PLAYBACK RESUMED.');

    mock.expireTokens();
    await line('clear');
    await line('status');
    await says('NOW PLAYING: YELLOW SUBMARINE', 'an expired token is renewed without anyone noticing');
    await says('ON PLAYROOM');
    check(mock.sent('POST', '/api/token').some((r) => r.body.grant_type === 'refresh_token' && r.body.client_id === 'test-client-id'), 'a refresh was sent with the client id');

    await line('play grown');
    await says('THAT ONE IS FOR GROWN-UPS ONLY.');
    await page.key('ArrowUp');
    check(await page.js('__dbg.T.input.text') === 'PLAY GROWN', 'up arrow brings back the last command');
    await page.key('Escape');
    check(await page.js('__dbg.T.input.text') === '', 'Escape clears the line');
    await line('plya');
    await says('DID YOU MEAN PLAY?');

    await page.goto(appUrl);
    await wakeUp();
    await says('ARCHIVE ....... LINKED', 'the link survives a reload');
    t = await transcript();
    check(!t.includes('SPOTIFY LINK COMPLETE.'), 'and is not announced a second time');
    check((await statusBar()).includes('YELLOW SUBMARINE'), 'what is playing is picked up on waking', await statusBar());
    await line('unlink');
    await says('TYPE YES TO REMOVE IT.');
    await line('yes');
    await says('LINK REMOVED.');
    check(await lamp('link') === 'warn', 'LINK lamp is amber again');
    await line('status');
    await says('ARCHIVE NOT LINKED.');
  },

  /* The demo unit, dark housing: no Spotify at all. */
  async demo() {
    config = { sleepAfterMinutes: 0 };
    await page.view(1180, 820, 2, 'dark');
    await page.goto(appUrl);
    await wakeUp();
    await says('ARCHIVE ....... DEMO UNIT');
    const grid = await page.js('[__dbg.T.cols, __dbg.T.rows]');
    check(grid[0] >= 38 && grid[0] <= 42 && grid[1] >= 13, 'full-screen tube gives about 40 columns and plenty of rows', grid.join(' x '));
    await line('help');
    await says(' PLAY     FIND AND PLAY A SONG');
    await page.shot(path.join(shots, 'demo-1-help-dark.png'));
    await line('play queen');
    await page.key('ArrowDown');
    await page.key('ArrowDown');
    await page.key('ArrowDown');
    await sleep(350);
    await page.shot(path.join(shots, 'demo-2-list-highlight-dark.png'));
    await page.key('Enter');
    await ready();
    await says('NUMBER> 3', 'the arrow choice is echoed as its number');
    await says('LOADING BOHEMIAN RHAPSODY');
    await says('DEMO UNIT. NO MUSIC IS SENT.');
    await line('queue rocket man');
    await says('NUMBER 1 IN LINE.');
    await line('status');
    await says('NEXT IN LINE: ROCKET MAN');
    await line('sound off');
    check(await lamp('snd') === 'off', 'SOUND OFF puts the SND lamp out');
    await line('sound on');
    check(await lamp('snd') === 'go', 'SOUND ON lights it again');
    await line('help 2');
    await says('MORE COMMANDS');
    await line('link');
    await says('THIS IS A DEMO UNIT.');
    await line('volume 3');
    await page.type('good night');
    await page.key('Enter');
    await waitFor(() => page.js('__dbg.S.mode === "standby"'), 'GOOD NIGHT to take effect');
    check(await page.js('__dbg.S.mode') === 'standby', 'GOOD NIGHT puts it to sleep');
    check(await page.js('__dbg.P.playing') === false, 'and holds the music');
  },

  /* The on-screen keyboard, when asked for, by touch. */
  async screenKeys() {
    config = { screenKeys: true, sleepAfterMinutes: 0 };
    await page.view(1180, 820, 2, 'light', true);
    await page.goto(appUrl);
    await dormant();
    check(!(await page.js('document.getElementById("deck").hidden')), 'screenKeys shows the keyboard deck');
    await page.tap('.key[data-key="P"]');
    await ready();
    for (const k of ['H', 'E', 'L', 'P', 'ENTER']) await page.tap(`.key[data-key="${k}"]`);
    await ready();
    await says('COMMANDS', 'the deck types by touch');
    await page.shot(path.join(shots, 'keys-1-deck.png'));
  },

  /* The single-file demo page, wrapped the way its host wraps it. */
  async demoPage() {
    const skeleton = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>:root{color-scheme:light;padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui,sans-serif}img{max-width:100%}[hidden]{display:none!important}</style></head><body>';
    fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(root, 'dist', 'preview.html'), skeleton + buildDemoPage({ debug: true }) + '</body></html>');
    await page.view(1024, 700, 2, 'light');
    await page.goto(appUrl + 'dist/preview.html');
    await wakeUp();
    await says('ARCHIVE ....... DEMO UNIT', 'the packed page boots as a demo unit');
    await line('play starman');
    await says('PLAYBACK STARTED.');
    check(!(await page.js('document.getElementById("keys").hidden')), 'the packed page offers a KEYS button');
    check(await page.js('document.getElementById("deck").hidden'), 'with the keyboard hidden to begin with');
    await page.js('document.getElementById("keys").click()');
    await sleep(400);
    check(!(await page.js('document.getElementById("deck").hidden')) && await page.js('document.querySelectorAll(".key").length') === 40, 'KEYS brings up the on-screen keyboard');
    const size = await page.js('[document.documentElement.scrollWidth, innerWidth, document.documentElement.scrollHeight, innerHeight]');
    check(size[0] <= size[1] && size[2] <= size[3], 'and it still fits the frame', size.join(' '));
    await page.shot(path.join(shots, 'page-1-with-keys.png'));
    await page.js('document.getElementById("keys").click()');
    await sleep(400);
    await page.shot(path.join(shots, 'page-2-keyboard-only.png'));
    await page.view(390, 700, 3, 'dark');
    await page.goto(appUrl + 'dist/preview.html');
    await wakeUp();
    const small = await page.js('[document.documentElement.scrollWidth, innerWidth]');
    check(small[0] <= small[1], 'the packed page fits a phone width', small.join(' '));
  },

  /* Small screens: nothing may spill sideways. */
  async small() {
    config = { sleepAfterMinutes: 0 };
    await page.view(390, 760, 3, 'light');
    await page.goto(appUrl);
    await wakeUp();
    await line('play queen');
    const size = await page.js('[document.documentElement.scrollWidth, innerWidth, document.documentElement.scrollHeight, innerHeight]');
    check(size[0] <= size[1] && size[2] <= size[3], 'nothing spills past a phone-sized screen', size.join(' '));
    await page.shot(path.join(shots, 'small-1-phone.png'), { scale: 2 / 3 });
  },
};

const wanted = process.argv.slice(2);
let crashed = null;
try {
  for (const name of (wanted.length ? wanted : Object.keys(scenarios))) {
    if (!scenarios[name]) throw new Error('unknown scenario: ' + name);
    console.log('\n' + name);
    await scenarios[name]();
  }
} catch (err) {
  crashed = err;
  console.log('\n  CRASH ' + err.message);
  try { console.log('  screen:\n' + (await transcript())); await page.shot(path.join(shots, 'zz-crash.png')); } catch { /* no page to look at */ }
}
/* The browser logs every 401 as an error, including the one the expired-token check provokes on purpose. */
const pageErrors = [...new Set(page.errors)].filter((e) => !/status of 401/.test(e) && !/favicon\.ico/.test(e));
await page.close();
await app.close();
await mock.close();

const failed = results.filter((r) => !r.ok);
console.log('\n' + (results.length - failed.length) + ' of ' + results.length + ' checks passed'
  + (pageErrors.length ? '\npage errors:\n  ' + pageErrors.join('\n  ') : '\nno page errors'));
process.exit(crashed || failed.length || pageErrors.length ? 1 : 0);
