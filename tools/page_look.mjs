// A look at the career story's front pages (src/career/pages.js, page_draw.js): serves the folder
// on 127.0.0.1:8183, draws each page on the 400x225 menu view in the headless test browser and
// saves it as a PNG (twice the size).
//   node tools/page_look.mjs [k ...] [--out dir] [--head n] [--club c] [--look l] [--t s]
//                             [--mode player|manager] [--rival c]
//     k        page kinds (default: all)
//     --out    where the PNGs go (default .playtest/pages): k<k>.png
//     --head   the nth of the made-up days the page fires on (default 0): other headlines
//     --club, --look   the club 0..7 and face 0..7 of the pictures (default: they go round)
//     --mode   for the pages of both careers (default player)
//     --rival  the rival's club 0..7 in a photo of the two (default 5, or 2 against 5); -1: no rival
//     --t      seconds since the page opened (default 2: it has arrived)
// Prints each page's words and whether every pixel is a palette colour, every text is inside the
// sheet and no two overlap. Exit code 1 if not. The names are the longest a career can hold.
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PAGES } from '../src/career/pages.js';
import { ROUND_LABELS } from '../src/career/data.js';
import { makeFacts } from './story_lint.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8183;
const opt = { out: resolve(ROOT, '.playtest/pages'), head: 0, club: -1, look: -1, t: 2, mode: 'player', rival: 9 }, ks = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) { const k = argv[i].slice(2); if (!(k in opt)) throw new Error('unknown option ' + argv[i]); opt[k] = k === 'out' ? resolve(argv[++i]) : k === 'mode' ? argv[++i] : Number(argv[++i]); } else ks.push(Number(argv[i]));
}
mkdirSync(opt.out, { recursive: true });

// ---- the pages, built in Node ----------------------------------------------------------------
const CLUB = ['BRACKWATER UTD', 'CASTLEMERE CITY', 'FENWICK ATHLETIC', 'HOLLOWMEAD TOWN', 'MARSHBY ROVERS', 'STARLING VALE', 'OAKHURST RANGERS', 'DUNMORE FC'];
const CODE = ['BRK', 'CAS', 'FEN', 'HOL', 'MAR', 'STV', 'OAK', 'DUN'];
const world = mode => ({
  mode, pro: mode === 'player' ? 'C. HAWTHORNE' : '', first: 'CALLUM', sur: 'HAWTHORNE',
  club: c => CLUB[c] || '', code: c => CODE[c] || '', pl: p => (p >= 0 ? 'W. ASHWORTHY' : ''), plFirst: p => (p >= 0 ? 'CONNOR' : ''),
  rival: 'M. WETHERBYS', rivalFirst: 'MARCUS', rivalSur: 'WETHERBYS', rivalLook: 3, rivalClubNow: 5,
  boss: c => (CLUB[c] ? 'B. TREMAYNES' : ''), bossSur: c => (CLUB[c] ? 'TREMAYNES' : ''),
});
let s = 7;
const R = () => { s = (s * 48271) % 2147483647; return s / 2147483647; };
function viewOf(e) {
  const mode = e.mode === 'both' ? opt.mode : e.mode, w = world(mode);
  for (let n = 0, hit = 0; n < 60000; n++) {
    const f = makeFacts(R, mode, e.on || 'round');
    if (!e.when(f) || hit++ < opt.head) continue;
    const a = e.args ? e.args(f).slice() : [];
    while (a.length < 4) a.push(-1);
    return { club: f.club, page: { k: e.k, photo: e.photo, season: f.season, round: f.round, label: ROUND_LABELS[f.round], head: e.head(a, w), deck: e.deck(a, w), body: e.body(a, w), a } };
  }
  throw new Error(`k${e.k} never fires`);
}
const list = PAGES.filter(e => !ks.length || ks.includes(e.k)).map((e, i) => {
  const v = viewOf(e);
  const club = opt.club >= 0 ? opt.club : v.club, look = opt.look >= 0 ? opt.look : i % 8;
  return { page: v.page, club, look, rival: opt.rival === 9 ? (club === 5 ? 2 : 5) : opt.rival, rivalLook: (look + 3) % 8 };
});

// ---- the server and the browser ------------------------------------------------------------------
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/json', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer(async (q, res) => {
  try {
    const f = resolve(ROOT, '.' + decodeURIComponent(new URL(q.url, 'http://x').pathname));
    if (!f.startsWith(ROOT + sep)) throw new Error('outside');
    const body = await readFile(f);
    res.writeHead(200, { 'content-type': TYPE[extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch (e) { res.writeHead(404); res.end(); }
});
await new Promise((ok, no) => { server.once('error', no); server.listen(PORT, '127.0.0.1', ok); });
let browser = null, bad = 0;
try {
  browser = await chromium.launch({ headless: true, args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'] });
  const tab = await browser.newPage({ viewport: { width: 800, height: 450 } });
  tab.on('pageerror', e => { bad++; console.log('PAGE ERROR ' + e.message); });
  await tab.goto(`http://127.0.0.1:${PORT}/index.html?debug=1`);
  await tab.waitForFunction(() => window.__pf && window.__pf.renderer, null, { timeout: 20000 });
  for (const it of list) {
    const out = await tab.evaluate(async ({ it, t }) => {
      const { drawPage } = await import('./src/career/page_draw.js');
      const { CLUBS, LOOKS } = await import('./src/career/data.js');
      const { PAL_U8 } = await import('./src/palette.js');
      const { setTextLog } = await import('./src/ui.js');
      const r = __pf.renderer, log = [];
      // our own copy of the atlas: the game's texture object is private to main.js
      const tex = window.__pageTex || (window.__pageTex = r.makeTexture(__pf.atlasCanvas));
      r.beginMenu();
      setTextLog(log);
      let n = 0;
      try { drawPage(r, it.page, t, { kit: CLUBS[it.club].kit, look: LOOKS[it.look], club: it.club, rival: it.rival < 0 ? null : { look: LOOKS[it.rivalLook], kit: CLUBS[it.rival].kit, club: it.rival } }); n = r.n; } finally { setTextLog(null); }
      r.flush(tex);
      r.present();
      const f = r.readFrame(), pal = new Set();
      for (let i = 0; i < 32; i++) pal.add((PAL_U8[i * 3] << 16) | (PAL_U8[i * 3 + 1] << 8) | PAL_U8[i * 3 + 2]);
      const c = document.createElement('canvas'), k = 2;
      c.width = f.w * k; c.height = f.h * k;
      const g = c.getContext('2d'), im = g.createImageData(c.width, c.height);
      let off = 0, foot = 0;
      for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
        const o = ((f.h - 1 - y) * f.w + x) * 4, v = (f.data[o] << 16) | (f.data[o + 1] << 8) | f.data[o + 2];
        if (!pal.has(v)) off++;
        if (y >= 206 && v !== ((PAL_U8[0] << 16) | (PAL_U8[1] << 8) | PAL_U8[2])) foot++;
        for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) {
          const d = ((y * k + j) * c.width + x * k + i) * 4;
          im.data[d] = f.data[o]; im.data[d + 1] = f.data[o + 1]; im.data[d + 2] = f.data[o + 2]; im.data[d + 3] = 255;
        }
      }
      g.putImageData(im, 0, 0);
      return { w: f.w, h: f.h, off, foot, n, max: r.max, log, png: c.toDataURL('image/png').split(',')[1] };
    }, { it, t: opt.t });
    const T = out.log.filter(q => q.s === 'print'), issues = [];
    if (out.w !== 400 || out.h !== 225) issues.push(`the frame is ${out.w}x${out.h}`);
    if (out.off) issues.push(`${out.off} pixels off the palette`);
    if (out.foot) issues.push(`${out.foot} pixels drawn below y = 206`);
    if (out.n >= out.max) issues.push('the sprite batch is full');
    if (opt.t >= 1) T.forEach((a, i) => {
      if (a.x < 40 || a.x + a.w > 361 || a.y < 6 || a.y + a.h > 200) issues.push(`text off the sheet at ${a.x},${a.y}`);
      for (const b of T.slice(i + 1)) if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) issues.push(`text over text at ${a.x},${a.y}`);
    });
    if (issues.length) bad++;
    const file = resolve(opt.out, `k${it.page.k}.png`);
    writeFileSync(file, Buffer.from(out.png, 'base64'));
    console.log(`${issues.length ? 'FAIL' : 'ok  '} k${it.page.k} ${it.page.head} | ${out.n} sprites, ${issues.length ? issues.join('; ') : 'palette-exact'} | ${file}`);
  }
} finally {
  if (browser) await browser.close();
  server.closeAllConnections();
  await new Promise(ok => server.close(ok));
}
console.log(bad ? `FAILED: ${bad}` : `OK: ${list.length} pages, every pixel a palette colour`);
process.exit(bad ? 1 : 0);
