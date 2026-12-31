// Look at the career's awards night (src/career/night_draw.js) without playing a career:
//
//   node tools/night_look.mjs [open|noms|roll|win|speech|said|all] [--mode player|manager|both]
//                             [--noms 1|2|3] [--season 1..5] [--club 0..7] [--look 0..7] [--out folder]
//
// Every part at a few moments, with a made-up night for each career: a pro who is up for the boot
// (his club-mate wins it), the young player (he wins it), and the season's best (he wins it), a
// manager who wins his own category. --noms: how many nominees stand in each category (default 3).
// It writes <out>/<mode>-<part>....png (default .playtest/night; 800x450, each view pixel doubled) and
// prints, for every frame, whether all its pixels are palette colours and how many sprites it took (the
// batch holds 4096). A run with a problem ends with exit code 1. It serves the folder on
// 127.0.0.1:8184 with a hidden Chromium (Playwright's), and stops both at the end.
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, extname, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), PORT = 8184;
const PARTS = ['open', 'noms', 'roll', 'win', 'speech', 'said'];
const argv = process.argv.slice(2), opt = {};
let name = 'all';
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) { opt[argv[i].slice(2)] = argv[i + 1]; i++; } else name = argv[i].toLowerCase();
}
const modes = !opt.mode || opt.mode === 'both' ? ['player', 'manager'] : [opt.mode];
const whole = (k, lo, hi, d) => (opt[k] === undefined ? d : /^\d+$/.test(opt[k]) && +opt[k] >= lo && +opt[k] <= hi ? +opt[k] : NaN);
const noms = whole('noms', 1, 3, 3), season = whole('season', 1, 5, 2), club = whole('club', 0, 7, 7), look = whole('look', 0, 7, 0);
if ((name !== 'all' && !PARTS.includes(name)) || !modes.every(m => m === 'player' || m === 'manager') || [noms, season, club, look].some(Number.isNaN)) {
  console.log('node tools/night_look.mjs [open|noms|roll|win|speech|said|all] [--mode player|manager|both] [--noms 1|2|3] [--season 1..5] [--club 0..7] [--look 0..7] [--out folder]');
  process.exit(2);
}
const OUT = opt.out || join(ROOT, '.playtest', 'night');      // .playtest/ is not in the repo

const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = createServer(async (q, a) => {
  try {
    let p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = normalize(join(ROOT, p));
    if (!f.startsWith(normalize(ROOT + sep))) throw new Error('outside');
    const d = await readFile(f);
    a.writeHead(200, { 'content-type': TYPE[extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    a.end(d);
  } catch (e) { a.writeHead(404); a.end(); }
});

let browser = null, bad = 0, frames = 0, most = 0;
try {
  for (let n = 0; ; n++) {                              // another look is running: wait for its turn
    try { await new Promise((ok, no) => { server.once('error', no); server.listen(PORT, '127.0.0.1', () => { server.off('error', no); ok(); }); }); break; }
    catch (e) { if (e.code !== 'EADDRINUSE' || n >= 90) throw e; if (n === 0) console.log(`port ${PORT} is busy, waiting`); await new Promise(ok => setTimeout(ok, 1000)); }
  }
  await mkdir(OUT, { recursive: true });
  browser = await chromium.launch({
    headless: true,
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
  });
  const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${PORT}/index.html?debug=1`);
  await page.waitForFunction(() => !!window.__pf, null, { timeout: 15000 });
  for (const mode of modes) {
    const list = await page.evaluate(async (q) => {
      const F = await import('./src/career/flow.js'), S = await import('./src/career/scenes.js');
      const D = await import('./src/career/night_draw.js'), A = await import('./src/career/awards.js');
      const { AWARD } = await import('./src/career/story_defs.js');
      const { paintKits } = await import('./src/procgen.js'), { PAL_U8 } = await import('./src/palette.js');
      const pro = q.mode === 'player', o = { seed: 20261231, mode: q.mode, difficulty: 1, club: q.club };
      if (pro) { o.club = 7; o.pro = { first: 'JAMIE', name: 'BOSWORTH', pos: 2, look: q.look }; }
      const st = F.newCareer(o);
      st.userClub = q.club; st.season = q.season;
      const ctx = S.sceneCtx(st, []);
      // the night (NightView): `u` is the user's own place, `m` a club-mate's
      const you = line => ({ pid: pro ? 1 : -1, club: q.club, name: pro ? 'J. BOSWORTH' : 'YOU', line, look: q.look, me: true, ours: true });
      const he = (nm, away, line, k, mine) => ({ pid: 5, club: mine ? q.club : (q.club + away) % 8, name: nm, line, look: k, me: false, ours: !!mine });
      const cat = (k, all, win) => {
        const n = all.slice(0, q.noms), w = Math.min(win, n.length - 1);
        return { k, title: A.CAT_TITLE[k], noms: n, win: w, me: n[w].me, ours: n[w].ours };
      };
      const cats = [
        cat(AWARD.BOOT, [he('D. OKAFOR', 0, '19 GOALS IN 14', 3, true), pro ? you('17 GOALS IN 15') : he('J. ROWE', 3, '17 GOALS IN 15', 1), he('M. WHITTAKER', 1, '16 GOALS IN 14', 6)], 0),
        cat(AWARD.YOUNG, [he('T. PENHALE', 2, 'AVERAGE 7.1 IN 12', 4), pro ? you('AVERAGE 7.8 IN 15') : he('J. ROWE', 4, 'AVERAGE 7.8 IN 15', 1), he('L. FAIRBAIRN', 5, 'AVERAGE 10.0 IN 14 XX', 2)], 1),
        cat(AWARD.MOTS, [he('L. HARGREAVE', 1, 'FINISHED 2ND', 5), pro ? he('T. OAKES', 4, 'FINISHED 3RD', 1) : you('FINISHED 1ST'), he('E. BELLANTI', 5, 'FINISHED 5TH', 6)], 1),
        cat(AWARD.BEST, [he('C. ASHDOWN', 3, 'AVERAGE 7.6 IN 14', 7), he('W. WWWWWWWWW', 6, 'AVERAGE 7.9 IN 15', 0), pro ? you('AVERAGE 8.1 IN 15') : he('J. ROWE', 2, 'AVERAGE 7.5 IN 16', 1)], pro ? 2 : 1),
      ];
      const sk = pro ? AWARD.BEST : AWARD.MOTS;
      const talk = (k, pick) => ({
        k, pick, say: pick < 0 ? '' : A.SPEECH[k][pick].say, fx: pick < 0 ? [] : A.SPEECH[k][pick].fx || [],
        options: A.SPEECH[k].map(s => ({ t: s.t, fx: s.fx || [], ok: true, why: '' })),
      });
      const view = { season: q.season, cats, speech: talk(sk, -1) };
      const shots = [];
      const shot = (part, cat, t, pick, v) => { if (q.part === 'all' || q.part === part) shots.push({ part, cat, t, pick, v: v || view }); };
      for (const t of [0.5, 1.4, 2.5]) shot('open', -1, t, -1);
      for (let c = 0; c < 4; c++) shot('noms', c, 3, -1);
      shot('noms', 0, 0.7, -1);
      for (const t of [0.2, 0.6, 1.1, 1.7]) shot('roll', 3, t, -1);
      for (let c = 0; c < 4; c++) shot('win', c, 2.4, -1);
      for (const t of [0.05, 0.5, 9]) shot('win', 3, t, -1);
      shot('speech', -1, 1.2, 0);
      for (const k of pro ? [AWARD.BOOT, AWARD.BEST] : [AWARD.MOTS]) for (const p of [0, 1, 2]) shot('said', -1, 3, p, Object.assign({}, view, { speech: talk(k, p) }));
      const r = __pf.renderer, pal = new Set();
      for (let i = 0; i < 32; i++) pal.add((PAL_U8[i * 3] << 16) | (PAL_U8[i * 3 + 1] << 8) | PAL_U8[i * 3 + 2]);
      const out = [];
      let tex = null, painted = null;
      for (const s of shots) {
        const cast = D.nightCast(s.v, s.cat, ctx);
        if (!tex || painted !== s.cat) {
          if (tex) r.gl.deleteTexture(tex.tex);
          paintKits(__pf.atlasCanvas, cast); tex = r.makeTexture(__pf.atlasCanvas); painted = s.cat;
        }
        r.beginMenu();
        const add = r.add; let n = 0, soft = 0;
        r.add = function (...v) { n++; if (v[9] !== 1) soft++; return add.apply(this, v); };
        try { D.drawNight(r, s.v, { part: s.part, cat: s.cat, t: s.t, pick: s.pick }, 5 + s.t, ctx); } finally { delete r.add; }
        r.flush(tex); r.present();
        const f = r.readFrame();
        let off = 0;
        const c = document.createElement('canvas'); c.width = f.w * 2; c.height = f.h * 2;
        const g = c.getContext('2d'), im = g.createImageData(c.width, c.height);
        for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
          const i = ((f.h - 1 - y) * f.w + x) * 4;
          if (!pal.has((f.data[i] << 16) | (f.data[i + 1] << 8) | f.data[i + 2])) off++;
          for (let k = 0; k < 4; k++) {
            const j = ((y * 2 + (k >> 1)) * c.width + x * 2 + (k & 1)) * 4;
            im.data[j] = f.data[i]; im.data[j + 1] = f.data[i + 1]; im.data[j + 2] = f.data[i + 2]; im.data[j + 3] = 255;
          }
        }
        g.putImageData(im, 0, 0);
        const tag = `${s.part}${s.cat >= 0 ? s.cat : ''}${s.part === 'said' ? `-k${s.v.speech.k}-${s.pick}` : ''}-${s.t}`;
        out.push({ tag, off, n, soft, cast: cast.length, w: f.w, h: f.h, png: c.toDataURL('image/png').split(',')[1] });
      }
      if (tex) r.gl.deleteTexture(tex.tex);
      return out;
    }, { mode, part: name, noms, season, club, look });
    console.log(`${mode} (${noms} nominee${noms > 1 ? 's' : ''})`);
    for (const f of list) {
      const file = join(OUT, `${mode}-${f.tag}${noms < 3 ? '-n' + noms : ''}.png`);
      await writeFile(file, Buffer.from(f.png, 'base64'));
      const no = [];
      if (f.off) no.push(`${f.off} PIXELS OFF THE PALETTE`);
      if (f.soft) no.push(`${f.soft} sprites with an alpha other than 1`);
      if (f.n >= 4096) no.push('TOO MANY SPRITES: the batch drops the rest');
      if (f.cast > 10) no.push(`a cast of ${f.cast} (10 sheets at most)`);
      if (f.w !== 400 || f.h !== 225) no.push(`the frame is ${f.w}x${f.h}`);
      frames++; if (no.length) bad++; if (f.n > most) most = f.n;
      console.log(`  ${f.tag.padEnd(14)} ${no.length ? 'BAD ' + no.join(', ') : 'palette-exact'}  ${f.n} sprites  ${file}`);
    }
  }
  if (errors.length) { bad++; console.log('page errors: ' + errors.slice(0, 5).join(' | ')); }
} catch (e) {
  bad++; console.log('night_look failed: ' + String(e && e.stack || e));
} finally {
  if (browser) await browser.close();
  server.closeAllConnections(); server.close();
}
console.log(`${frames - Math.min(bad, frames)}/${frames} frames good, at most ${most} sprites`);
process.exit(bad ? 1 : 0);
