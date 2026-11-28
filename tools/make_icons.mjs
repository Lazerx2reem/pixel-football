// Renders the app icons from the game's own code-drawn art: opens the game headless with
// ?procedural (Playwright), composes a 32x32 pixel-art picture from the sprite atlas (a
// player striking the ball on a striped pitch under two floodlights), and scales it up with
// nearest-neighbour. Every pixel is a palette colour.
//
//   node tools/make_icons.mjs        writes icons/icon-192.png, icons/icon-512.png and
//                                    icons/favicon.png (32x32)
//
// Dev-only (Playwright is a devDependency). Serves the folder on its own port while it runs.

import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'icons');
const PORT = 8148;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/index.html`); if (r.ok) return; } catch (e) { /* not yet */ }
    await sleep(100);
  }
  throw new Error('http.server did not start');
}

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
let browser;
let code = 0;
try {
  await waitForServer();
  browser = await chromium.launch();
  const page = await (await browser.newContext()).newPage();
  await page.goto(`http://127.0.0.1:${PORT}/index.html?debug=1&procedural&nosw`);
  await page.waitForFunction(() => window.__pf && window.__pf.app.frames > 2, null, { timeout: 15000 });
  const out = await page.evaluate(async (sizes) => {
    const { PAL_U8, C } = await import('./src/palette.js');
    const { SPR, KIT, FR } = await import('./src/procgen.js');
    const atlas = __pf.atlasCanvas;
    const rgb = (i) => `rgb(${PAL_U8[i * 3]},${PAL_U8[i * 3 + 1]},${PAL_U8[i * 3 + 2]})`;
    const N = 32;
    const c = document.createElement('canvas');
    c.width = N; c.height = N;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    // night sky band, floodlight, pitch stripes, touchline
    g.fillStyle = rgb(C.NIGHT); g.fillRect(0, 0, N, N);
    for (let x = 0; x < N; x++) { g.fillStyle = rgb((x >> 2) & 1 ? C.G3 : C.G2); g.fillRect(x, 9, 1, N - 9); }
    g.fillStyle = rgb(C.CHALK); g.fillRect(0, 9, N, 1);
    g.fillStyle = rgb(C.SLATE); g.fillRect(3, 2, 1, 7);
    g.fillStyle = rgb(C.WHITE); g.fillRect(1, 1, 5, 2);
    g.fillStyle = rgb(C.CREAM); g.fillRect(2, 1, 1, 1); g.fillRect(4, 1, 1, 1);
    g.fillStyle = rgb(C.SLATE); g.fillRect(28, 2, 1, 7);
    g.fillStyle = rgb(C.WHITE); g.fillRect(26, 1, 5, 2);
    g.fillStyle = rgb(C.CREAM); g.fillRect(27, 1, 1, 1); g.fillRect(29, 1, 1, 1);
    // a player (home kit, facing right, kick frame) striking the big ball, 1:1
    const sheet = 0, cell = KIT.cell[sheet];
    const sx = KIT.x[sheet] + FR.KICK * cell, sy = KIT.y[sheet] + 2 * cell;
    g.fillStyle = rgb(C.G1); g.fillRect(7, 27, 11, 2); g.fillRect(19, 27, 8, 1);
    g.drawImage(atlas, sx, sy, cell, cell, 4, 12, cell, cell);
    g.drawImage(atlas, SPR.BALL_BIG[0], SPR.BALL_BIG[1], 8, 8, 19, 19, 8, 8);
    // snap to the palette (nearest 2x scaling keeps it exact; this is only a guard)
    const d = g.getImageData(0, 0, N, N);
    for (let i = 0; i < d.data.length; i += 4) {
      if (d.data[i + 3] < 255) d.data[i + 3] = 255;
      let best = 0, bd = 1e9;
      for (let k = 0; k < 32; k++) {
        const dr = d.data[i] - PAL_U8[k * 3], dg = d.data[i + 1] - PAL_U8[k * 3 + 1], db = d.data[i + 2] - PAL_U8[k * 3 + 2];
        const e = dr * dr + dg * dg + db * db;
        if (e < bd) { bd = e; best = k; }
      }
      d.data[i] = PAL_U8[best * 3]; d.data[i + 1] = PAL_U8[best * 3 + 1]; d.data[i + 2] = PAL_U8[best * 3 + 2];
    }
    g.putImageData(d, 0, 0);
    const res = {};
    for (const s of sizes) {
      const o = document.createElement('canvas');
      o.width = s; o.height = s;
      const og = o.getContext('2d');
      og.imageSmoothingEnabled = false;
      og.drawImage(c, 0, 0, N, N, 0, 0, s, s);
      res[s] = o.toDataURL('image/png');
    }
    return res;
  }, [32, 192, 512]);
  const write = (name, url) => writeFileSync(resolve(OUT, name), Buffer.from(url.split(',')[1], 'base64'));
  write('favicon.png', out[32]);
  write('icon-192.png', out[192]);
  write('icon-512.png', out[512]);
  console.log('wrote icons/favicon.png (32), icons/icon-192.png, icons/icon-512.png');
} catch (e) {
  code = 1;
  console.error('make_icons failed:', e);
} finally {
  if (browser) await browser.close();
  server.kill();
}
process.exit(code);
