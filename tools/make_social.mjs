// Renders the link preview picture (docs/specs/phase8-4-share.md): assets/social.png, 1200x630,
// from the game itself. Opens the game headless (Playwright, the GPU flags the suites use), plays
// the title's attract match on, stages its players on the open grass around the words with the
// ball at a BLUES forward's feet (it fails if a player or the ball would sit under any text, or
// the ball under the panel), then draws one 320x180 frame with the game's own renderer:
// the night pitch under the floodlights (dimmed as the title does), the emblem, FLOODLIGHT FIVES
// in the game's font and two plain lines. That frame is read back (palette-exact: the renderer
// snaps every pixel to the 32 colours; checked here), scaled 4x with nearest-neighbour to
// 1280x720 and cropped to the middle 1200x630. No paid art: only the game's own.
//
//   node tools/make_social.mjs        writes assets/social.png
//
// Dev-only. Serves the folder itself on 127.0.0.1, on a port the system picks. assets/social.png
// is not in the offline cache (sw.js): only link previews fetch it.

import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve, normalize, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'assets/social.png');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

// A minimal static server for the folder (GET only, inside the folder only).
const server = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = normalize(resolve(ROOT, '.' + (path.endsWith('/') ? path + 'index.html' : path)));
    if (!file.startsWith(ROOT + sep)) { res.writeHead(403); res.end(); return; }
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch (e) {
    res.writeHead(404); res.end();
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${server.address().port}/`;

let browser;
let code = 0;
try {
  browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; });
  const page = await ctx.newPage();
  await page.goto(BASE + 'index.html?debug=1&nosw');
  await page.waitForFunction(() => window.__pf && window.__pf.app.frames > 2, null, { timeout: 20000 });
  const out = await page.evaluate(async () => {
    const { labelC, panel } = await import('./src/ui.js');
    const { C, PAL_U8 } = await import('./src/palette.js');
    const { SPR } = await import('./src/procgen.js');
    const r = __pf.renderer, scene = __pf.scene, m = __pf.match;
    // The attract match on into open play; then the picture is staged on it (positions only: this
    // throwaway attract match is never played on). The words take the middle, so the players
    // stand on the open grass around them, view (x, y) of their feet: a BLUES forward on the right
    // with the ball at his feet and a RED defender coming in, the others spread around the edges,
    // the keepers out of the picture. Checked: no player under the words (view rects, 4 px to
    // spare) and the ball (with its shadow) clear of every word and the panel.
    const ZONES = [[144, 12, 32, 32], [66, 41, 188, 57], [87, 95, 146, 16]];
    const PANEL = [50, 115, 220, 39];
    const hit = (a, z) => a[0] < z[0] + z[2] && a[0] + a[2] > z[0] && a[1] < z[1] + z[3] && a[1] + a[3] > z[1];
    // [team, player, view x, view y]
    const STAGE = [[0, 3, 280, 104], [1, 3, 300, 84], [0, 2, 288, 150], [1, 2, 34, 74], [0, 1, 46, 140],
      [1, 1, 102, 33], [0, 4, 216, 33], [1, 4, 290, 40]];
    let k = 0;
    while (m.state !== __pf.ST.PLAY && k++ < 2000) __pf.step(1);
    __pf.step(60 * 10);
    __pf.render();
    const cx0 = scene.camX, cy0 = scene.camY;
    for (const t of m.teams) for (const p of t.players) { p.y = p.py = cy0 + 260; }     // off the picture
    for (const [ti, pi, x, y] of STAGE) {
      const p = m.teams[ti].players[pi];
      p.x = p.px = cx0 + x; p.y = p.py = cy0 + y;
      for (const z of ZONES) if (hit([x - 8 - 4, y - 22 - 4, 24, 34], z)) throw new Error(`player ${ti}/${pi} would stand under the words`);
    }
    const hero = m.teams[0].players[3], b = m.ball;
    b.owner = null;
    b.x = b.px = hero.x - 7; b.y = b.py = hero.y + 1; b.z = b.pz = 0;
    b.vx = 0; b.vy = 0; b.vz = 0;
    {
      const bx = b.x - cx0, by = b.y - cy0, box = [bx - 5, by - 9, 10, 12];
      if (bx < 14 || bx > 306 || by < 18 || by > 164) throw new Error('the ball is out of the picture');
      for (const z of ZONES.concat([PANEL])) if (hit(box, z)) throw new Error(`the ball (view ${bx}, ${by}) would sit under the words or the panel`);
    }
    __pf.render();
    if (scene.camX !== cx0 || scene.camY !== cy0) throw new Error('the camera moved while the picture was staged');
    // One frame, laid out for the crop (view x 10..310, y 11..169 stay in the picture).
    const cx = 160, E = SPR.EMBLEM;
    scene.clock = __pf.app.time;
    scene.draw(m, 0.6);
    r.add(E[0], E[1], 24, 24, cx - 12, 16, 24, 24, -1, 1);
    labelC(r, 'FLOODLIGHT', cx, 45, C.CREAM, 3);
    labelC(r, 'FIVES', cx, 70, C.WHITE, 3);
    labelC(r, '5-A-SIDE PIXEL FOOTBALL', cx, 99, C.PALE, 1);
    panel(r, 54, 119, 212, 31);
    labelC(r, 'PLAY FREE IN YOUR BROWSER', cx, 124, C.WHITE, 1);
    labelC(r, 'A NEW DAILY CHALLENGE EVERY DAY', cx, 137, C.YELLOW, 1);
    r.flush(scene.atlas);
    r.present();
    const f = r.readFrame();
    // the 320x180 frame, rows top-down, and the palette check
    const pal = new Set();
    for (let i = 0; i < 32; i++) pal.add((PAL_U8[i * 3] << 16) | (PAL_U8[i * 3 + 1] << 8) | PAL_U8[i * 3 + 2]);
    const c = document.createElement('canvas');
    c.width = f.w; c.height = f.h;
    const g = c.getContext('2d');
    const img = g.createImageData(f.w, f.h);
    let off = 0;
    for (let y = 0; y < f.h; y++) {
      for (let x = 0; x < f.w; x++) {
        const s = ((f.h - 1 - y) * f.w + x) * 4, d = (y * f.w + x) * 4;
        const rgb = (f.data[s] << 16) | (f.data[s + 1] << 8) | f.data[s + 2];
        if (!pal.has(rgb)) off++;
        img.data[d] = f.data[s]; img.data[d + 1] = f.data[s + 1]; img.data[d + 2] = f.data[s + 2]; img.data[d + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    // 4x nearest-neighbour (1280x720), the middle 1200x630
    const o = document.createElement('canvas');
    o.width = 1200; o.height = 630;
    const og = o.getContext('2d');
    og.imageSmoothingEnabled = false;
    og.drawImage(c, 0, 0, f.w, f.h, -40, -45, f.w * 4, f.h * 4);
    return { w: f.w, h: f.h, off, url: o.toDataURL('image/png') };
  });
  if (out.w !== 320 || out.h !== 180) throw new Error(`the frame read back is ${out.w}x${out.h}, not 320x180`);
  if (out.off > 0) throw new Error(`${out.off} pixels off the palette`);
  await writeFile(OUT, Buffer.from(out.url.split(',')[1], 'base64'));
  console.log('wrote assets/social.png (1200x630, from a 320x180 frame, palette-exact)');
} catch (e) {
  code = 1;
  console.error('make_social failed:', e);
} finally {
  if (browser) await browser.close();
  server.close();
}
process.exit(code);
