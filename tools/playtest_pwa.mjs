// Installable app (PWA) playtest: serves the folder with `python3 -m http.server`, then in
// headless Chromium checks the manifest and its icons, that sw.js registers (?debug=1&sw=1)
// and precaches, that the game boots to the title offline, that the precache list in sw.js
// is exactly the game's files (assets/social.png, the link preview picture, is not one of them),
// that index.html has the link preview tags, that ?debug without sw=1 registers nothing, and that a published
// update is what the next load runs (a second server on 127.0.0.1:8146 that can change files).
//
//   node tools/playtest_pwa.mjs [outDir]       (default .playtest/pwa)

import { chromium } from 'playwright';
import { frameRecord, MATCH_VIEW } from './frame_check.mjs';
import { ROW, setTitleRow } from './menu_rows.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve, relative, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || resolve(ROOT, '.playtest/pwa'));
const PORT = 8147;
const BASE = `http://127.0.0.1:${PORT}/`;
mkdirSync(OUT, { recursive: true });

const results = [];
let failed = 0;
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(BASE + 'index.html'); if (r.ok) return; } catch (e) { /* not yet */ }
    await sleep(100);
  }
  throw new Error('http.server did not start');
}

// Every file the game needs, from the disk: index.html, the manifest, the icons, the atlas
// and every src/**/*.js.
function gameFiles() {
  const out = ['index.html', 'manifest.webmanifest', 'assets/atlas.json', 'assets/atlas.png'];
  for (const f of readdirSync(resolve(ROOT, 'icons'))) if (f.endsWith('.png')) out.push('icons/' + f);
  (function walk(d) {
    for (const f of readdirSync(d)) {
      const p = resolve(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.js')) out.push(relative(ROOT, p).split(sep).join('/'));
    }
  })(resolve(ROOT, 'src'));
  return out.sort();
}
function swFiles() {
  const s = readFileSync(resolve(ROOT, 'sw.js'), 'utf8');
  const m = s.match(/const FILES = \[([\s\S]*?)\];/);
  if (!m) return null;
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
}
function pngSize(buf) {
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
let browser;
try {
  await waitForServer();

  // ---- the precache list is the game's files -----------------------------------------------
  {
    const want = gameFiles(), have = swFiles();
    const missing = have ? want.filter((f) => !have.includes(f)) : want;
    const extra = have ? have.filter((f) => !want.includes(f)) : [];
    check('sw.js precache list = the game\'s files (index.html, manifest, icons, atlas, src/**/*.js)',
      have !== null && missing.length === 0 && extra.length === 0 && new Set(have).size === have.length,
      `${have ? have.length : 0} listed, ${want.length} on disk${missing.length ? '; missing ' + missing.join(', ') : ''}${extra.length ? '; not on disk ' + extra.join(', ') : ''}`);
  }

  // ---- manifest and icons ----------------------------------------------------------------------
  {
    const res = await fetch(BASE + 'manifest.webmanifest');
    let man = null;
    try { man = JSON.parse(await res.text()); } catch (e) { man = null; }
    const ok = !!man && man.name === 'Floodlight Fives' && man.short_name === 'Fives' && man.display === 'fullscreen' &&
      Array.isArray(man.display_override) && man.display_override.includes('standalone') && man.orientation === 'landscape' &&
      /^#[0-9a-f]{6}$/i.test(man.background_color || '') && /^#[0-9a-f]{6}$/i.test(man.theme_color || '') && Array.isArray(man.icons);
    check('manifest.webmanifest parses (name, short_name, fullscreen with standalone fallback, landscape, colours)', res.ok && ok,
      man ? `${man.name} / ${man.short_name}, ${man.display}, ${man.orientation}` : 'does not parse');
    const { PAL_U8 } = await import('../src/palette.js');
    const pal = new Set();
    for (let i = 0; i < 32; i++) pal.add('#' + [0, 1, 2].map((k) => PAL_U8[i * 3 + k].toString(16).padStart(2, '0')).join(''));
    check('manifest colours are palette colours', !!man && pal.has(man.background_color.toLowerCase()) && pal.has(man.theme_color.toLowerCase()),
      man ? `${man.background_color}, ${man.theme_color}` : '');
    const sizes = [];
    let iconsOk = !!man && man.icons.length >= 2;
    for (const ic of (man && man.icons) || []) {
      const r = await fetch(new URL(ic.src, BASE + 'manifest.webmanifest'));
      const sz = r.ok ? pngSize(Buffer.from(await r.arrayBuffer())) : null;
      const [w, h] = (ic.sizes || '0x0').split('x').map(Number);
      sizes.push(`${ic.src} ${sz ? sz.join('x') : 'MISSING'}`);
      if (!sz || sz[0] !== w || sz[1] !== h || ic.type !== 'image/png') iconsOk = false;
    }
    const has = (s) => man && man.icons.some((i) => i.sizes === s);
    check('manifest icons 192 and 512 load as PNGs of their stated size', iconsOk && has('192x192') && has('512x512'), sizes.join(', '));
    const html = await (await fetch(BASE + 'index.html')).text();
    const fav = html.match(/<link rel="icon"[^>]*href="([^"]+)"/);
    const fr = fav ? await fetch(BASE + fav[1]) : null;
    check('index.html links the manifest and a favicon that loads', /<link rel="manifest" href="manifest.webmanifest">/.test(html) && !!fr && fr.ok,
      fav ? fav[1] : 'no favicon link');
  }

  // ---- the link preview (8.4): Open Graph and Twitter card tags, assets/social.png --------------
  {
    const html = await (await fetch(BASE + 'index.html')).text();
    const { GAME_URL } = await import('../src/share.js');
    const meta = (attr, name) => {
      const m = html.match(new RegExp(`<meta ${attr}="${name.replace(/[:.]/g, '\\$&')}" content="([^"]*)">`));
      return m ? m[1] : null;
    };
    const og = {
      title: meta('property', 'og:title'), desc: meta('property', 'og:description'), url: meta('property', 'og:url'), image: meta('property', 'og:image'),
      w: meta('property', 'og:image:width'), h: meta('property', 'og:image:height'), card: meta('name', 'twitter:card'),
      ttitle: meta('name', 'twitter:title'), tdesc: meta('name', 'twitter:description'), timage: meta('name', 'twitter:image'),
    };
    const img = GAME_URL + 'assets/social.png';
    check('index.html has the link preview tags: og:title / description / url / image (1200x630) and a summary_large_image Twitter card, absolute addresses on the public site',
      !!og.title && !!og.desc && og.url === GAME_URL && og.image === img && og.w === '1200' && og.h === '630' && og.card === 'summary_large_image' &&
      !!og.ttitle && !!og.tdesc && og.timage === img && !/[?#]/.test(og.url + og.image),
      JSON.stringify(og).slice(0, 220));
    const r = await fetch(BASE + 'assets/social.png');
    const sz = r.ok ? pngSize(Buffer.from(await r.arrayBuffer())) : null;
    const sw = swFiles() || [];
    check('assets/social.png is a 1200x630 PNG, and not in the offline cache (sw.js FILES)', !!sz && sz[0] === 1200 && sz[1] === 630 && !sw.includes('assets/social.png'),
      sz ? sz.join('x') : 'missing');
  }

  browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
  });

  // ---- ?debug=1 alone registers nothing ------------------------------------------------------------
  {
    const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
    await ctx.addInitScript(() => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; });   // no goal replays (phase 2.3) in this suite
    const page = await ctx.newPage();
    await page.goto(BASE + 'index.html?debug=1');
    await page.waitForFunction(() => window.__pf && __pf.app.frames > 2, null, { timeout: 15000 });
    await sleep(500);
    const n = await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
    check('?debug=1 (the other playtests) registers no service worker', n === 0, `${n} registrations`);
    await ctx.close();
  }

  // ---- register, precache, offline ---------------------------------------------------------------
  {
    const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
    await ctx.addInitScript(() => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; });   // no goal replays (phase 2.3) in this suite
    const page = await ctx.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('requestfailed', (r) => errors.push('request failed: ' + r.url() + ' ' + (r.failure() ? r.failure().errorText : '')));
    const URL = BASE + 'index.html?debug=1&sw=1';
    await page.goto(URL);
    await page.waitForFunction(() => window.__pf && __pf.app.frames > 2, null, { timeout: 15000 });
    const reg = await page.evaluate(async () => {
      const r = await Promise.race([navigator.serviceWorker.ready, new Promise((res) => setTimeout(() => res(null), 15000))]);
      if (!r) return { ok: false };
      for (let i = 0; i < 100 && !navigator.serviceWorker.controller; i++) await new Promise((res) => setTimeout(res, 100));
      const keys = await caches.keys();
      const c = keys.length ? await caches.open(keys[0]) : null;
      const cached = c ? (await c.keys()).map((q) => new URL(q.url).pathname.slice(1)) : [];
      return { ok: true, scope: r.scope, active: !!r.active, controlled: !!navigator.serviceWorker.controller, keys, cached };
    });
    const want = gameFiles();
    const missing = reg.ok ? want.filter((f) => !reg.cached.includes(f)) : want;
    check('?debug=1&sw=1: sw.js registers, activates and controls the page', reg.ok && reg.active && reg.controlled,
      reg.ok ? `scope ${reg.scope}, caches ${reg.keys.join(',')}` : 'never became ready');
    check('the cache holds every game file after install', reg.ok && missing.length === 0 && reg.keys.length === 1 && /^floodlight-fives-/.test(reg.keys[0] || ''),
      `${reg.ok ? reg.cached.length : 0} cached${missing.length ? '; missing ' + missing.slice(0, 5).join(', ') : ''}`);

    await ctx.setOffline(true);
    await page.reload();
    let booted = false;
    try { await page.waitForFunction(() => window.__pf && __pf.app.frames > 30, null, { timeout: 20000 }); booted = true; } catch (e) { booted = false; }
    let st = null;
    if (booted) {
      const f = await frameRecord(page, 'offline-title');     // the presented frame (tools/frame_check.mjs)
      st = await page.evaluate(() => ({ screen: __pf.app.screen, mode: __pf.match.mode, art: __pf.app.externalArt, online: navigator.onLine }));
      st.off = f.off; st.size = f.w + 'x' + f.h;
    }
    await page.screenshot({ path: resolve(OUT, 'offline-title.png') });
    check('offline: reload boots to the title from the cache (generated art too), palette-exact',
      booted && st.screen === 0 && st.mode === 'demo' && st.art === true && st.off === 0 && st.online === false && st.size === MATCH_VIEW.w + 'x' + MATCH_VIEW.h,
      st ? `screen ${st.screen}, external art ${st.art}, ${st.size}, off-palette ${st.off}, navigator.onLine ${st.online}` : 'did not boot');
    // a menu screen offline: the 400x225 menu view, palette-exact, nothing overlapping
    let menu = null;
    if (booted) {
      await setTitleRow(page, ROW.EXTRAS);
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => __pf.app.screen === 4, null, { timeout: 5000 }).catch(() => {});
      menu = await frameRecord(page, 'offline-extras');
      await page.screenshot({ path: resolve(OUT, 'offline-extras.png') });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => __pf.app.screen === 0, null, { timeout: 5000 }).catch(() => {});
    }
    check('offline: a menu screen (EXTRAS) shows in the 400x225 menu view, palette-exact, no overlapping text',
      !!menu && menu.menu && menu.sizeOk && menu.off === 0 && menu.issues.length === 0 && menu.texts > 0,
      menu ? `${menu.w}x${menu.h}, off-palette ${menu.off}, ${menu.texts} text boxes${menu.issues.length ? '; ' + menu.issues.slice(0, 2).join('; ') : ''}` : 'did not boot');
    // and a match starts offline
    let matchOk = false;
    if (booted) {
      matchOk = await page.evaluate(() => { __pf.start('1p', 'normal', { seed: 5 }); __pf.step(120); return __pf.app.screen === 1 && __pf.match.tick === 120; });
    }
    check('offline: a match runs', matchOk);
    await ctx.setOffline(false);
    check('zero console errors (online and offline)', errors.length === 0, errors.slice(0, 5).join(' | '));
    await ctx.close();
  }

  // ---- a published update is what the next load runs -----------------------------------------------
  // Until v23 sw.js was cache-first: a returning player ran the cached copy until a SECOND load,
  // so a friend's old copy could not reach the online relay. Now network-first: one ordinary
  // reload after an update runs it. The server here sends GitHub Pages' max-age=600, which the
  // worker must see past.
  {
    const PORT2 = 8146, BASE2 = `http://127.0.0.1:${PORT2}/`;
    const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
      '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
    let updated = false;
    const srv = createServer((req, res) => {
      let p = '/';
      try { p = decodeURIComponent(new URL(req.url, BASE2).pathname); } catch (e) { p = ''; }
      if (p === '/') p = '/index.html';
      const f = resolve(ROOT, '.' + p);
      let body = null;
      if (f.startsWith(ROOT + sep)) { try { body = readFileSync(f); } catch (e) { body = null; } }
      if (body === null) { res.writeHead(404); res.end(); return; }
      if (updated && p === '/src/main.js') body = Buffer.concat([body, Buffer.from('\nwindow.__pfUpdated = 1;\n')]);
      if (updated && p === '/index.html') body = Buffer.from(body.toString().replace('</head>', '<meta name="pf-updated" content="1"></head>'));
      res.writeHead(200, { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream', 'Cache-Control': 'max-age=600' });
      res.end(body);
    });
    await new Promise((r) => srv.listen(PORT2, '127.0.0.1', r));
    const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
    await ctx.addInitScript(() => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    await page.goto(BASE2 + 'index.html?debug=1&sw=1');
    await page.waitForFunction(() => window.__pf && __pf.app.frames > 2, null, { timeout: 15000 });
    const ctl = await page.evaluate(async () => {
      await Promise.race([navigator.serviceWorker.ready, new Promise((res) => setTimeout(res, 15000))]);
      for (let i = 0; i < 100 && !navigator.serviceWorker.controller; i++) await new Promise((res) => setTimeout(res, 100));
      return !!navigator.serviceWorker.controller;
    });
    updated = true;                                   // publish an update
    await page.reload();                              // one ordinary reload
    await page.waitForFunction(() => window.__pf && __pf.app.frames > 2, null, { timeout: 15000 }).catch(() => {});
    const got = await page.evaluate(() => ({ js: window.__pfUpdated === 1, html: !!document.querySelector('meta[name="pf-updated"]'), ctl: !!navigator.serviceWorker.controller }));
    check('an update is what the next load runs: installed and controlled, the server changes index.html and src/main.js, ONE reload runs both (network-first past max-age=600)',
      ctl && got.ctl && got.js && got.html && errors.length === 0, `${JSON.stringify(got)}${errors.length ? '; ' + errors[0] : ''}`);
    await ctx.close();
    srv.close();
  }
} catch (e) {
  failed++;
  console.error('playtest_pwa crashed:', e);
} finally {
  if (browser) await browser.close();
  server.kill();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed; screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
