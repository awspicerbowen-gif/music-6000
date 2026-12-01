// Packs the demo unit into one self-contained page: styles and scripts inline, no Client ID, and a
// KEYS button so it can be tried without a keyboard. Useful for showing the design to someone as a
// single file. Run with `npm run demo-page [output file]`; the default output is dist/music-6000-demo.html.
//
// The page is written without <html>, <head> or <body> tags, because the host it is published to
// adds those itself.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

/* Modules in dependency order. Imports and exports are stripped and everything shares one scope,
   so top-level names must stay unique across these files. */
const MODULES = ['util', 'glyphs', 'pack', 'sound', 'tube', 'saver', 'commands', 'music-demo', 'spotify', 'player', 'app'];

export function buildDemoPage({ debug = false } = {}) {
  const html = read('index.html');
  const main = html.match(/<main class="console">[\s\S]*?<\/main>/);
  if (!main) throw new Error('could not find the console markup in index.html');

  const css = read('style.css');
  /* The host asks for a text gutter of 16px or the device's safe area, whichever is larger. The stage does that. */
  for (const side of ['left', 'right']) {
    if (!css.includes('padding-' + side + ': max(16px, env(safe-area-inset-' + side + ', 0px))')) throw new Error('style.css no longer keeps the ' + side + ' text gutter');
  }

  const seen = new Map();
  let js = '';
  for (const name of MODULES) {
    const src = read('js/' + name + '.js');
    if (/^import\s[^;]*\n/m.test(src.replace(/^import .*;$/gm, ''))) throw new Error(name + '.js has an import that spans lines');
    for (const m of src.matchAll(/^(?:export\s+)?(?:async\s+)?(?:const|let|function|class)\s+([A-Za-z_$][\w$]*)/gm)) {
      if (seen.has(m[1])) throw new Error('"' + m[1] + '" is declared in both ' + seen.get(m[1]) + '.js and ' + name + '.js');
      seen.set(m[1], name);
    }
    js += '\n/* ── ' + name + '.js ── */\n' + src.replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  }
  if (/^\s*(import|export)\s/m.test(js)) throw new Error('an import or export survived packing');

  /* The recordings are not packed into the page: publish the sounds/ folder beside it. */
  const settings = { keysToggle: true, sleepAfterMinutes: 0, keepAwake: false, soundPack: 'sounds/pack.json' };
  return [
    '<title>MU/SIC 6000</title>',
    '<meta name="claude:viewport-fit-sides" content="cover">',
    '<style>\n' + css + '</style>',
    '',
    main[0],
    '',
    '<script>',
    'window.MUSIC6000 = ' + JSON.stringify(settings) + ';',
    '(() => {',
    "'use strict';",
    js,
    debug ? 'window.__dbg = { T, S, P, Sound, Music, Saver, glitch, interferenceNow };' : '',
    '})();',
    '</script>',
    '',
  ].join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = path.resolve(process.argv[2] || path.join(root, 'dist', 'music-6000-demo.html'));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const page = buildDemoPage();
  fs.writeFileSync(out, page);
  console.log('wrote ' + out + ' (' + page.length + ' characters)');
}
