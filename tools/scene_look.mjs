// Look at the career's milestone scenes (src/career/scenes.js) without playing a career:
//
//   node tools/scene_look.mjs <scene|all> [--mode player|manager] [--times 0.5,3,6] [--club 0..7]
//                             [--look 0..7] [--a 1,-1,-1,-1] [--season 1..5] [--rival n] [--goals 7,9]
//                             [--out folder]
//
//   scene: signing office bus goal hat tunnel trophy farewell rival   (all: every one)
//   --times   seconds into the scene (default: five moments spread over its length)
//   --mode    whose career (default player; office: manager)
//   --club    the user's club (default 7; also a[0] of signing and office unless --a is given)
//   --look    the pro's face; --season: the season the career says it is in
//   --a       the beat's ints (trophy: 0 the cup, 1 the league; rival: the opponent's club id)
//   --rival   the career's rival: a pro's, his player id; a manager's, his club id; -1: none (default:
//             a pro's, the first outfield man of his position in the club of --a; a manager's, that club)
//   --goals   the season's goals of the pro and of his rival (default 7,9)
//
// It writes <out>/<scene>-<t>.png (default .playtest/scenes; 800x450, each view pixel doubled) and
// prints, for every frame,
// whether all its pixels are palette colours and how many sprites it took (the batch holds 4096).
// A run with a problem ends with exit code 1. It serves the folder on 127.0.0.1:8182 with a hidden
// Chromium (Playwright's), and stops both at the end. Two runs at once: the second waits its turn.
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, extname, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENE, SCENE_NAME } from '../src/career/story_defs.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), PORT = 8182;
const USAGE = 'node tools/scene_look.mjs <signing|office|bus|goal|hat|tunnel|trophy|farewell|rival|all> [--mode player|manager] [--times 0.5,3,6] [--club 0..7] [--look 0..7] [--a 1,-1,-1,-1] [--season 1..5] [--rival n] [--goals 7,9] [--out folder]';
const argv = process.argv.slice(2), opt = {};
let name = '';
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) { opt[argv[i].slice(2)] = argv[i + 1]; i++; } else name = argv[i].toLowerCase();
}
const ids = name === 'all' ? Object.values(SCENE) : SCENE_NAME.indexOf(name) > 0 ? [SCENE_NAME.indexOf(name)] : [];
if (!ids.length) { console.log(USAGE); process.exit(2); }
const ints = s => s.split(',').map(Number);
const OUT = opt.out || join(ROOT, '.playtest', 'scenes');     // .playtest/ is not in the repo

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

let browser = null, bad = 0, frames = 0;
try {
  for (let n = 0; ; n++) {                              // another look is running: wait for its turn
    try { await new Promise((ok, no) => { server.once('error', no); server.listen(PORT, '127.0.0.1', () => { server.off('error', no); ok(); }); }); break; }
    catch (e) { if (e.code !== 'EADDRINUSE' || n >= 90) throw e; if (n === 0) console.log(`port ${PORT} is busy, waiting`); await new Promise(ok => setTimeout(ok, 1000)); }
  }
  await mkdir(OUT, { recursive: true });
  browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
  });
  const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${PORT}/index.html?debug=1`);
  await page.waitForFunction(() => !!window.__pf, null, { timeout: 15000 });
  for (const id of ids) {
    const nm = SCENE_NAME[id], mode = opt.mode || (id === SCENE.OFFICE ? 'manager' : 'player');
    const club = opt.club !== undefined ? +opt.club : 7;
    const a = opt.a ? ints(opt.a) : id === SCENE.SIGNING || id === SCENE.OFFICE ? [club, -1, -1, -1] : id === SCENE.RIVAL ? [club === 2 ? 1 : 2, -1, -1, -1] : [0, -1, -1, -1];
    const list = await page.evaluate(async (q) => {
      const F = await import('./src/career/flow.js'), S = await import('./src/career/scenes.js');
      const { paintKits } = await import('./src/procgen.js'), { PAL_U8 } = await import('./src/palette.js');
      const o = { seed: 20261231, mode: q.mode, difficulty: 1, club: q.club };
      if (q.mode === 'player') { o.club = 7; o.pro = { first: 'JAMIE', name: 'BOSWORTH', pos: 2, look: q.look }; }
      const st = F.newCareer(o);
      st.userClub = q.club; st.season = q.season;       // (a pro starts small: the club is put on him here)
      if (q.rival !== null || q.id === q.RIVAL) {       // the engine's field, put in by hand
        const pro = st.players[st.proId], c = q.a[0];
        let v = q.rival;
        if (v === null) v = q.mode !== 'player' ? c : st.clubs[c] ? st.clubs[c].squad.find(i => st.players[i].pos === pro.pos) : -1;
        st.story = Object.assign({}, st.story, { rival: v });
        if (q.mode === 'player') {
          pro.s.goals = q.goals[0]; pro.c.goals = q.goals[0] + 4;
          const p = st.players[v]; if (p) { p.s.goals = q.goals[1]; p.c.goals = q.goals[1] + 31; }
        }
      }
      const ctx = S.sceneCtx(st, q.a), len = S.sceneLen(q.id);
      const r = __pf.renderer;
      paintKits(__pf.atlasCanvas, S.sceneCast(q.id, ctx));
      const tex = r.makeTexture(__pf.atlasCanvas);
      const pal = new Set();
      for (let i = 0; i < 32; i++) pal.add((PAL_U8[i * 3] << 16) | (PAL_U8[i * 3 + 1] << 8) | PAL_U8[i * 3 + 2]);
      const out = [];
      for (const t of q.times || [0.08, 0.3, 0.52, 0.74, 0.96].map(k => Math.round(k * len * 10) / 10)) {
        r.beginMenu();
        const add = r.add; let n = 0, soft = 0;
        r.add = function (...v) { n++; if (v[9] !== 1) soft++; return add.apply(this, v); };
        try { S.drawScene(r, q.id, t, ctx); } finally { delete r.add; }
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
        out.push({ t, off, n, soft, w: f.w, h: f.h, png: c.toDataURL('image/png').split(',')[1] });
      }
      r.gl.deleteTexture(tex.tex);
      return { len, out };
    }, { id, mode, club, a, look: opt.look ? +opt.look : 0, season: opt.season ? +opt.season : 1, times: opt.times ? ints(opt.times) : null,
      RIVAL: SCENE.RIVAL, rival: opt.rival !== undefined ? +opt.rival : null, goals: opt.goals ? ints(opt.goals) : [7, 9] });
    console.log(`${nm} (${mode}, ${list.len} s)`);
    for (const f of list.out) {
      const file = join(OUT, `${nm}-${f.t}.png`);
      await writeFile(file, Buffer.from(f.png, 'base64'));
      const no = [];
      if (f.off) no.push(`${f.off} PIXELS OFF THE PALETTE`);
      if (f.soft) no.push(`${f.soft} sprites with an alpha other than 1`);
      if (f.n >= 4096) no.push('TOO MANY SPRITES: the batch drops the rest');
      if (f.w !== 400 || f.h !== 225) no.push(`the frame is ${f.w}x${f.h}`);
      frames++; if (no.length) bad++;
      console.log(`  ${String(f.t).padStart(5)} s  ${no.length ? 'BAD ' + no.join(', ') : 'palette-exact'}  ${f.n} sprites  ${file}`);
    }
  }
  if (errors.length) { bad++; console.log('page errors: ' + errors.slice(0, 5).join(' | ')); }
} catch (e) {
  bad++; console.log('scene_look failed: ' + String(e && e.stack || e));
} finally {
  if (browser) await browser.close();
  server.closeAllConnections(); server.close();
}
console.log(`${frames - Math.min(bad, frames)}/${frames} frames good`);
process.exit(bad ? 1 : 0);
