// Draws the home-screen icons: the terminal's own note glyph, painted as scanlines on a dark tube.
// Run with `npm run icons`. Writes icons/icon-512.png, icons/icon-192.png, icons/apple-touch-icon.png.
import fs from 'node:fs';
import path from 'node:path';
import { launch, root } from './chrome.mjs';
import { FONT, NOTE } from '../js/glyphs.js';

const page = await launch();
try {
  await page.goto('about:blank', 200);
  const out = await page.js(`(() => {
    const rows = ${JSON.stringify(FONT[NOTE].split('|'))};
    const size = 512, dot = 44, strip = Math.round(dot * 0.62);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const bg = g.createRadialGradient(size / 2, size * 0.45, 0, size / 2, size / 2, size * 0.78);
    bg.addColorStop(0, '#0e3823');
    bg.addColorStop(1, '#020705');
    g.fillStyle = bg;
    g.fillRect(0, 0, size, size);
    g.fillStyle = '#14512f';
    g.globalAlpha = 0.6;
    for (let y = 0; y < size; y += dot) g.fillRect(0, y, size, strip);
    g.globalAlpha = 1;
    const x0 = Math.round((size - 5 * dot) / 2), y0 = Math.round((size - 7 * dot) / 2 / dot) * dot;
    const paint = (blur, alpha) => {
      g.save();
      g.shadowColor = '#3dff8a';
      g.shadowBlur = blur;
      g.globalAlpha = alpha;
      g.fillStyle = '#b6ffd0';
      rows.forEach((row, r) => [...row].forEach((ch, col) => { if (ch === '#') g.fillRect(x0 + col * dot, y0 + r * dot, dot, strip); }));
      g.restore();
    };
    paint(dot * 1.3, 0.85);
    paint(dot * 0.45, 1);
    paint(0, 1);
    const scaled = (n) => {
      const s = document.createElement('canvas');
      s.width = s.height = n;
      const sg = s.getContext('2d');
      sg.imageSmoothingQuality = 'high';
      sg.drawImage(c, 0, 0, n, n);
      return s.toDataURL('image/png');
    };
    return { 'icon-512.png': c.toDataURL('image/png'), 'icon-192.png': scaled(192), 'apple-touch-icon.png': scaled(180) };
  })()`);
  fs.mkdirSync(path.join(root, 'icons'), { recursive: true });
  for (const [name, dataUrl] of Object.entries(out)) {
    const file = path.join(root, 'icons', name);
    fs.writeFileSync(file, Buffer.from(dataUrl.split(',')[1], 'base64'));
    console.log('wrote icons/' + name + ' (' + fs.statSync(file).size + ' bytes)');
  }
} finally {
  await page.close();
}
