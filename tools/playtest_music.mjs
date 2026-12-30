// Phase 6.7a playtest: the title and menu music (src/music.js the scores and the renderer,
// src/audio.js the playing; docs/specs/phase6-7a-music.md). First the scores and the renderer
// under Node (the format's checks, lengths, levels, the seamless loop, determinism, the key),
// then the game in Chromium: serves the folder with `python3 -m http.server` on 8165.
//
//   node tools/playtest_music.mjs [outDir]       (default .playtest/music)
//
// It writes the two pieces as the game rendered them to <outDir>/title.wav and menus.wav (mono,
// 16-bit, one loop each: a player set to repeat plays them as the game does), and a title
// screenshot. The music's state is read through the ?debug hook __pf.music().

import { chromium } from 'playwright';
import { frameRecord, frameSummary } from './frame_check.mjs';
import { ROW, setTitleRow, toExtrasRow } from './menu_rows.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as M from '../src/music.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || resolve(ROOT, '.playtest/music'));
const PORT = 8165;
const URL = `http://127.0.0.1:${PORT}/index.html?debug=1`;
mkdirSync(OUT, { recursive: true });

const results = [];
let failed = 0;
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f1 = (x) => x.toFixed(1);
const f2 = (x) => x.toFixed(2);
const f3 = (x) => x.toFixed(3);
const dB = (x) => 20 * Math.log10(x);

// one loop's length from the tempo alone (bars x 16 steps, a step a 16th)
const expectLen = (p, rate) => Math.round(p.bars * 16 * (60 / p.bpm / 4) * rate);

// Level, peak, NaN and the loop seam of a rendered buffer (the seam: the jump from the last
// sample to the first, against the jumps between neighbouring samples inside the piece).
function analyse(d) {
  let peak = 0, sum = 0, nan = 0;
  const diffs = new Float32Array(d.length - 1);
  for (let i = 0; i < d.length; i++) {
    const x = d[i];
    if (x !== x) { nan++; continue; }
    const m = x < 0 ? -x : x;
    if (m > peak) peak = m;
    sum += x * x;
    if (i > 0) diffs[i - 1] = Math.abs(x - d[i - 1]);
  }
  diffs.sort();
  return { peak, rms: Math.sqrt(sum / d.length), nan, jump: Math.abs(d[d.length - 1] - d[0]), p999: diffs[Math.floor(diffs.length * 0.999)], p50: diffs[Math.floor(diffs.length * 0.5)] };
}

// 16-bit PCM, little-endian (the same rounding the page uses)
function toPcm(d) {
  const b = Buffer.alloc(d.length * 2);
  for (let i = 0; i < d.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, d[i])) * 32767), i * 2);
  return b;
}
function writeWav(path, pcm, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  writeFileSync(path, Buffer.concat([h, pcm]));
}

// ---- the scores and the renderer (Node) ---------------------------------------------------------
const TITLE = M.PIECES[M.TRACK.TITLE], MENU = M.PIECES[M.TRACK.MENU];
{
  const secs = (p) => p.bars * 16 * 60 / p.bpm / 4;
  const lens = [44100, 48000].map((r) => [M.pieceLength(TITLE, r), M.pieceLength(MENU, r), expectLen(TITLE, r), expectLen(MENU, r)]);
  check('two pieces: TITLE 150 bpm x 24 bars and MENUS 100 bpm x 16 bars, both 30-45 s; one loop is a whole number of bars at the tempo (44.1 and 48 kHz)',
    TITLE.bpm === 150 && TITLE.bars === 24 && MENU.bpm === 100 && MENU.bars === 16 && [TITLE, MENU].every((p) => secs(p) >= 30 && secs(p) <= 45) &&
    lens.every((l) => l[0] === l[2] && l[1] === l[3]) && M.TRACK.NONE === 0 && M.TRACK.TITLE === 1 && M.TRACK.MENU === 2,
    `TITLE ${f1(secs(TITLE))} s, MENUS ${f1(secs(MENU))} s; samples ${JSON.stringify(lens)}`);
  // the voices: two pulses (one at 25%), a triangle, noise
  const kinds = [TITLE, MENU].map((p) => [p.voices.lead.wave, p.voices.harm.wave, p.voices.bass.wave, p.voices.drums.wave].join(','));
  const duties = [TITLE.voices.lead.duty, TITLE.voices.harm.duty, MENU.voices.lead.duty, MENU.voices.harm.duty];
  check('chip voices only: two pulse leads (a 25% pulse in each piece), a triangle bass, noise drums (kick, snare, hats)',
    kinds.every((k) => k === 'pulse,pulse,tri,noise') && duties.includes(0.25) && MENU.voices.harm.duty === 0.25 && TITLE.voices.lead.duty === 0.25,
    `${kinds.join(' / ')}; duties ${duties.join(',')}`);
  // the same key family: every note of both pieces is in G major / E minor
  const scale = new Set([7, 9, 11, 0, 2, 4, 6]);
  const pcs = (p) => {
    const c = M.compile(p, 48000), out = new Set();
    for (const e of c.events) if (e.f) for (const f of e.f) out.add(((Math.round(12 * Math.log2(f / 440)) % 12) + 12 + 9) % 12);
    return out;
  };
  const pt = pcs(TITLE), pm = pcs(MENU);
  check('the same key family: every note of TITLE (G major) and MENUS (E minor) is on the G major scale, so the crossfade sits well',
    [...pt].every((x) => scale.has(x)) && [...pm].every((x) => scale.has(x)), `TITLE ${[...pt].sort((a, b) => a - b).join(',')} / MENUS ${[...pm].sort((a, b) => a - b).join(',')}`);

  // rendering: level, peak, NaN, seam, determinism, slices
  const out = [];
  for (const p of [TITLE, MENU]) {
    const job = M.createRender(p, 48000);
    let steps = 0;
    while (!M.renderStep(job, 3)) steps++;
    const a = analyse(job.out);
    const again = M.renderAll(p, 48000);
    let same = again.length === job.out.length;
    for (let i = 0; same && i < again.length; i++) if (again[i] !== job.out[i]) same = false;
    out.push({ p, job, a, same, steps });
  }
  check('rendered under Node (48 kHz): every piece at the target level (RMS 0.16), peak under 1, no NaN',
    out.every((o) => Math.abs(o.a.rms - M.TARGET_RMS) < 0.002 && o.a.peak < 1 && o.a.peak <= M.PEAK_MAX + 1e-6 && o.a.nan === 0 && o.job.nan === 0),
    out.map((o) => `${o.p.name}: rms ${f3(o.a.rms)} peak ${f3(o.a.peak)} (raw rms ${f3(o.job.rms)} x ${f3(o.job.scale)}), ${o.job.events.length} notes`).join('; '));
  check('the loop seam is an ordinary sample step: last -> first sample within what 1 in 1000 steps inside the piece exceed, and under 0.25 (the tails wrap round)',
    out.every((o) => o.a.jump <= o.a.p999 && o.a.jump < 0.25),
    out.map((o) => `${o.p.name}: seam ${f3(o.a.jump)}, inside p50 ${f3(o.a.p50)} p99.9 ${f3(o.a.p999)}`).join('; '));
  check('deterministic: the same piece and rate render the same samples (sliced 3 ms at a time or all at once)', out.every((o) => o.same));
  check('the work comes in slices: renderStep(job, 3 ms) stops after about 3 ms (several steps a piece, none much longer)',
    out.every((o) => o.job.frames > 3 && o.job.maxMs < 15), out.map((o) => `${o.p.name}: ${o.job.frames} steps, ${f1(o.job.ms)} ms in all, longest ${f2(o.job.maxMs)} ms`).join('; '));

  // the format refuses mistakes with a plain message
  const bad = (patch) => {
    const p = JSON.parse(JSON.stringify(TITLE));
    patch(p);
    try { M.compile(p, 48000); return ''; } catch (e) { return e.message; }
  };
  const msgs = [
    bad((p) => { p.patterns.lead.A1 = p.patterns.lead.A1.replace('G4:2 B4:2', 'G4:2 B4:3'); }),
    bad((p) => { p.patterns.lead.A1 = p.patterns.lead.A1.replace('G4:2', 'H4:2'); }),
    bad((p) => { p.order.lead = 'A1 A2 B1 B2 A1 A9'; }),
    bad((p) => { p.order.lead = 'A1 A2 B1 B2 A1'; }),
    bad((p) => { p.patterns.drums.A = 'k.h.s.h.k.h.s.x.'; }),
    bad((p) => { p.patterns.drums.A = 'k.h.s.h.k.h.s.'; }),
    bad((p) => { p.order.harm = p.order.harm.replace('hit/Em', 'hit/Ebm'); }),
    bad((p) => { p.patterns.bass.o2 = p.patterns.bass.o2.replace('*2:2', '*2'); }),
    bad((p) => { p.bpm = 0; }),
  ];
  check('a bad score throws a plain message (a bar of 17 steps, a wrong note, a missing pattern, too few bars, an unknown drum, a short drum bar, a missing chord, a note with no length, no tempo)',
    msgs.every((m) => m.length > 0) && msgs[0].includes('17 steps') && msgs[1].includes('not a note') && msgs[2].includes('no pattern A9') &&
    msgs[3].includes('20 bars') && msgs[4].includes('no drum x') && msgs[5].includes('14 steps') && msgs[6].includes('no chord $Ebm') && msgs[7].includes('length'),
    msgs.join(' / '));
}

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(URL); if (r.ok) return; } catch (e) { /* not yet */ }
    await sleep(100);
  }
  throw new Error('http.server did not start');
}

function stats(arr) {
  const a = Array.from(arr).filter((v) => v > 0).sort((x, y) => x - y);
  const n = a.length || 1;
  return { n: a.length, avg: a.reduce((s, v) => s + v, 0) / n, p95: a[Math.floor(n * 0.95)] || 0, max: a[a.length - 1] || 0 };
}

// ---- the game ----------------------------------------------------------------------------------
async function runSuite(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; });
  const page = await ctx.newPage();
  const errors = [], badRequests = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('requestfailed', (r) => badRequests.push(r.url()));
  page.on('response', (r) => { if (r.status() >= 400) badRequests.push(`${r.status()} ${r.url()}`); });

  const R = { shot: 0, pals: [] };
  R.press = async (key, n = 1, ms = 60) => {
    for (let i = 0; i < n; i++) {
      const f0 = await page.evaluate(() => (window.__pf ? __pf.app.frames : -1)).catch(() => -1);
      await page.keyboard.press(key);
      if (f0 >= 0) await page.waitForFunction((f) => !window.__pf || __pf.app.frames >= f + 2, f0, { timeout: 5000 }).catch(() => {});
      await sleep(ms);
    }
  };
  R.frames = async (n) => {
    const f0 = await page.evaluate(() => __pf.app.frames);
    await page.waitForFunction((f) => __pf.app.frames >= f, f0 + n, { timeout: 10000 });
  };
  R.boot = () => page.waitForFunction(() => window.__pf && window.__pf.app.frames > 2, null, { timeout: 15000 });
  R.pal = async (label) => {
    const r = await frameRecord(page, label);
    R.pals.push(r);
    await page.screenshot({ path: resolve(OUT, `${String(R.shot++).padStart(2, '0')}-${label}.png`) });
    return r;
  };
  R.mus = () => page.evaluate(() => __pf.music());
  // wait for s seconds of the audio clock (and at least two frames)
  R.audio = async (s) => {
    const t = await page.evaluate(() => (__pf.sfx.ctx ? __pf.sfx.ctx.currentTime : 0));
    await page.waitForFunction((x) => __pf.sfx.ctx && __pf.sfx.ctx.currentTime >= x, t + s, { timeout: 15000 }).catch(() => {});
    await R.frames(2);
  };
  R.screen = () => page.evaluate(() => __pf.app.screen);
  R.toTitle = async () => { await page.evaluate(() => __pf.title()); await R.frames(2); };
  // title row (a ROW value, tools/menu_rows.mjs) -> ENTER
  R.titleRow = async (row) => { await setTitleRow(page, row); await R.frames(1); await R.press('Enter'); };
  // EXTRAS row (an EXTRAS_ROWS id) -> ENTER (from the EXTRAS menu)
  R.extrasRow = async (id) => {
    await toExtrasRow(page, R.press, id);
    await R.press('Enter');
  };
  const near = (a, b, e = 0.02) => a !== null && Math.abs(a - b) <= e;
  const LEVEL_MENU = M.TRACK_LEVEL[2];
  // the state in one line, for details
  const line = (s) => `want ${s.want} playing ${s.playing}; title src ${s.title.src} fading ${s.title.fading} gain ${s.title.gain === null ? '-' : f2(s.title.gain)} starts ${s.title.starts}; ` +
    `menu src ${s.menu.src} fading ${s.menu.fading} gain ${s.menu.gain === null ? '-' : f2(s.menu.gain)} starts ${s.menu.starts} pos ${f2(s.menu.pos)}`;

  await page.goto(URL);
  await R.boot();
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await R.boot();
  await sleep(1500);

  // ---- before the first key: nothing --------------------------------------------------------------
  {
    const s = await R.mus();
    check('before the first key: no sound context, nothing rendered, nothing playing; the title asks for the title piece',
      !s.ctx && !s.title.rendered && !s.menu.rendered && s.playing === 0 && s.want === 1 && s.idle && !s.failed, line(s));
  }

  // ---- the first key: both pieces render, a few ms a frame, the title still at 60 fps ------------
  {
    await page.evaluate(() => {
      const log = (window.__mlog = []);
      let last = performance.now();
      window.__mlogOn = true;
      const tick = (now) => {
        if (!window.__mlogOn) return;
        const sx = __pf.sfx;
        log.push([now - last, sx.ctx ? 1 : 0, sx.mJob ? sx.mJob.k : 0, sx.tracks[1].buf ? 1 : 0, sx.tracks[2].buf ? 1 : 0, __pf.app.screen]);
        last = now;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await sleep(300);
    await R.press('ArrowDown');                      // the first key (the title's cursor moves)
    await page.waitForFunction(() => __pf.sfx.tracks[1].buf && __pf.sfx.tracks[2].buf, null, { timeout: 30000 }).catch(() => {});
    await R.frames(3);
    const log = await page.evaluate(() => { window.__mlogOn = false; return window.__mlog; });
    // the frames from two after the sound started to the one where both buffers are done.
    // Making the AudioContext (Sfx.unlock, about 150 ms in headless Chromium, and as old as
    // the sound itself) can run inside the game's own frame callback, before this logger's:
    // the logger then sees the context in that frame, and the delay lands in the next frame's
    // gap (a rAF timestamp is the frame's start). Neither of those two frames is the music's.
    const i0 = log.findIndex((r) => r[1] === 1);
    const i1 = log.findIndex((r) => r[3] === 1 && r[4] === 1);
    const win = i0 >= 0 && i1 > i0 + 1 ? log.slice(i0 + 2, i1 + 1) : [];
    const order = [];
    for (const r of log) if (r[2] && order[order.length - 1] !== r[2]) order.push(r[2]);
    const fs = stats(win.map((r) => r[0]));
    const s = await R.mus();
    const rate = Math.min(await page.evaluate(() => __pf.sfx.ctx.sampleRate), 48000);
    console.log(`      render: ${win.length} frames, frame avg ${f2(fs.avg)} ms p95 ${f2(fs.p95)} max ${f2(fs.max)}; title ${JSON.stringify(s.title.render)} menu ${JSON.stringify(s.menu.render)}`);
    check('after the first key both pieces render (the title piece first: the one wanted), each a whole number of bars at the tempo at the context\'s rate',
      s.title.rendered && s.menu.rendered && order.join() === '1,2' && s.title.len === expectLen(TITLE, rate) && s.menu.len === expectLen(MENU, rate) &&
      s.title.rate === rate && s.menu.rate === rate && !s.failed, `order ${order.join(',')}; ${s.title.len} / ${s.menu.len} samples at ${rate} Hz`);
    check('rendering is spread over frames: a few ms each (the longest step under 12 ms), only while the title / menus show',
      s.title.render.frames > 1 && s.menu.render.frames > 1 && s.title.render.maxMs < 12 && s.menu.render.maxMs < 12 && win.every((r) => r[5] === 0),
      `title ${s.title.render.frames} frames (${f1(s.title.render.ms)} ms, longest ${f2(s.title.render.maxMs)}), menus ${s.menu.render.frames} frames (${f1(s.menu.render.ms)} ms, longest ${f2(s.menu.render.maxMs)})`);
    check('title: 60 fps while the music renders', fs.n > 0 && fs.avg < 17.2 && fs.p95 < 20, `${fs.n} frames: avg ${f2(fs.avg)} ms, p95 ${f2(fs.p95)} ms, max ${f2(fs.max)} ms`);
  }

  // ---- the buffers: level, peak, NaN, seam; the same as Node's render; the WAV files --------------
  {
    const b = await page.evaluate(() => {
      const res = {};
      for (const [name, k] of [['title', 1], ['menu', 2]]) {
        const buf = __pf.sfx.tracks[k].buf, d = buf.getChannelData(0);
        let peak = 0, sum = 0, nan = 0;
        const diffs = new Float32Array(d.length - 1);
        for (let i = 0; i < d.length; i++) {
          const x = d[i];
          if (x !== x) { nan++; continue; }
          const m = Math.abs(x);
          if (m > peak) peak = m;
          sum += x * x;
          if (i > 0) diffs[i - 1] = Math.abs(x - d[i - 1]);
        }
        diffs.sort();
        // 16-bit PCM as base64, for the WAV file
        const u8 = new Uint8Array(d.length * 2), dv = new DataView(u8.buffer);
        for (let i = 0; i < d.length; i++) dv.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, d[i])) * 32767), true);
        let str = '';
        for (let i = 0; i < u8.length; i += 0x8000) str += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
        res[name] = { len: d.length, rate: buf.sampleRate, peak, rms: Math.sqrt(sum / d.length), nan, jump: Math.abs(d[d.length - 1] - d[0]),
          p999: diffs[Math.floor(diffs.length * 0.999)], pcm: btoa(str) };
      }
      return res;
    });
    check('the rendered buffers are not silent and do not clip: RMS above 0.1, peak under 1, no NaN',
      ['title', 'menu'].every((k) => b[k].rms > 0.1 && b[k].peak < 1 && b[k].nan === 0),
      ['title', 'menu'].map((k) => `${k}: rms ${f3(b[k].rms)} peak ${f3(b[k].peak)} nan ${b[k].nan}`).join('; '));
    check('the loop point is smooth: the last and first samples are close (a step no bigger than 1 in 1000 inside the piece, under 0.25)',
      ['title', 'menu'].every((k) => b[k].jump <= b[k].p999 && b[k].jump < 0.25), ['title', 'menu'].map((k) => `${k}: ${f3(b[k].jump)} (p99.9 ${f3(b[k].p999)})`).join('; '));
    // the WAV files, and the page's samples against Node's render at the same rate
    const cmp = [];
    for (const [k, p, file] of [['title', TITLE, 'title.wav'], ['menu', MENU, 'menus.wav']]) {
      const pcm = Buffer.from(b[k].pcm, 'base64');
      writeWav(resolve(OUT, file), pcm, b[k].rate);
      const mine = toPcm(M.renderAll(p, b[k].rate));
      let worst = mine.length === pcm.length ? 0 : 1e9;
      for (let i = 0; worst < 1e9 && i < pcm.length; i += 2) worst = Math.max(worst, Math.abs(pcm.readInt16LE(i) - mine.readInt16LE(i)));
      cmp.push(`${file}: ${(pcm.length / 2 / b[k].rate).toFixed(1)} s at ${b[k].rate} Hz, largest difference from Node ${worst} LSB`);
      cmp.worst = Math.max(cmp.worst || 0, worst);
    }
    check(`the game's buffers equal the Node render at the same rate (within 1 LSB of 16 bits); written to ${OUT}/title.wav and menus.wav`, cmp.worst <= 1, cmp.join('; '));
  }

  // ---- the title: its piece plays; a screenshot -----------------------------------------------------
  {
    await R.audio(0.6);
    const s = await R.mus();
    const a = await page.evaluate(() => __pf.audio());
    check('the title piece plays on the title (faded in to its level, the menu piece silent), into the music bus at MUSIC 6',
      s.playing === 1 && s.title.src && !s.title.fading && near(s.title.gain, 1) && !s.menu.src && near(s.menu.gain, 0) && s.title.starts === 1 && near(a.music, 0.25, 0.01), line(s));
    await R.pal('title');
    // the levels: MENU 3 dB under TITLE; at MUSIC 6 both sit well under a menu blip
    const lv = await page.evaluate(async () => {
      const { AUDIO } = await import('./src/config.js');
      const s = __pf.music(), a = __pf.audio();
      return { t: s.title.render.rms * s.title.level, m: s.menu.render.rms * s.menu.level, bus: a.want.music, blip: 0.12 * a.want.sfx, master: AUDIO.master };
    });
    const tdb = dB(lv.t * lv.bus), mdb = dB(lv.m * lv.bus), bdb = dB(lv.blip);
    check('the menu piece is about 3 dB quieter than the title piece; at MUSIC 6 the music sits under the effects (a menu blip at least 6 dB over the title piece\'s RMS)',
      Math.abs(dB(lv.t / lv.m) - 3) < 0.3 && bdb - tdb >= 6 && bdb - mdb >= 9,
      `title ${f1(tdb)} dB, menus ${f1(mdb)} dB, a blip ${f1(bdb)} dB (before the master); menus ${f2(dB(lv.t / lv.m))} dB under the title`);
  }

  // ---- title -> menus: a crossfade; across menu screens the piece carries on ------------------------
  {
    await R.titleRow(ROW.EXTRAS);                            // EXTRAS
    await R.frames(3);
    const mid = await R.mus();
    await R.audio(1.3);
    const s = await R.mus();
    check('title -> EXTRAS: a crossfade of about 1 s (the menu piece starts from its beginning while the title piece fades out, then the title source is stopped)',
      (await R.screen()) === 4 && mid.want === 2 && mid.title.src && mid.title.fading && mid.menu.src && mid.menu.starts === 1 && mid.menu.pos < 0.5 &&
      s.playing === 2 && !s.title.src && s.title.stops === 1 && near(s.title.gain, 0) && near(s.menu.gain, LEVEL_MENU) && s.idle, `during: ${line(mid)} | after: ${line(s)}`);
    const t0 = s.menu.pos;
    await R.extrasRow('training');                           // TRAINING (its menu)
    await R.audio(0.3);
    const tr = await R.mus();
    const trScreen = await R.screen();
    await R.press('Escape');                                 // back to EXTRAS
    await R.extrasRow('challenges');                         // CHALLENGES (its list)
    await R.audio(0.3);
    const on = await R.mus();
    const onScreen = await R.screen();
    await R.press('Escape');                                 // back to EXTRAS
    await R.frames(2);
    const ex = await R.mus();
    check('EXTRAS -> TRAINING (its menu) -> EXTRAS -> CHALLENGES (its list) -> EXTRAS: the menu piece keeps playing, never restarted',
      trScreen === 6 && onScreen === 8 && (await R.screen()) === 4 && [tr, on, ex].every((x) => x.playing === 2 && x.menu.starts === 1 && x.menu.src && !x.title.src) &&
      tr.menu.pos > t0 && on.menu.pos > tr.menu.pos && ex.menu.pos > on.menu.pos, `screens ${trScreen}, ${onScreen}; pos ${f2(t0)} -> ${f2(tr.menu.pos)} -> ${f2(on.menu.pos)} -> ${f2(ex.menu.pos)}`);

    // a drill: silent; back to the TRAINING menu: the menu piece from its beginning
    await R.extrasRow('training');                           // TRAINING
    await R.press('ArrowDown');                              // SHOOTING GALLERY
    await R.press('Enter');
    await R.frames(3);
    const d0 = await R.mus();
    await R.audio(0.7);
    const d1 = await R.mus();
    const drill = await page.evaluate(() => ({ screen: __pf.app.screen, training: __pf.app.training }));
    check('a drill (SHOOTING GALLERY): silent (a 0.5 s fade-out, then the source stopped)',
      drill.screen === 1 && drill.training && d0.want === 0 && d0.menu.fading && d1.playing === 0 && !d1.menu.src && !d1.title.src && d1.menu.stops === 1 && d1.idle,
      `just after: ${line(d0)} | 0.7 s later: ${line(d1)}`);
    await page.evaluate(() => __pf.toTraining());
    await R.frames(3);
    const b0 = await R.mus();
    await R.audio(0.6);
    const b1 = await R.mus();
    check('back on the TRAINING menu after the drill: the menu piece starts again from its beginning, with a short fade-in',
      (await R.screen()) === 6 && b0.menu.src && b0.menu.starts === 2 && b0.menu.pos < 0.3 && b0.menu.gain < LEVEL_MENU && b1.playing === 2 && near(b1.menu.gain, LEVEL_MENU),
      `just after: ${line(b0)} | later: ${line(b1)}`);
    await R.press('Escape');                                 // EXTRAS
    await R.press('Escape');                                 // the title
    await R.frames(3);
    const x0 = await R.mus();
    await R.audio(1.3);
    const x1 = await R.mus();
    check('menus -> title: a crossfade back (the title piece starts again from its beginning, the menu source stopped after the fade)',
      (await R.screen()) === 0 && x0.title.src && x0.title.starts === 2 && x0.menu.fading && x1.playing === 1 && !x1.menu.src && near(x1.title.gain, 1),
      `during: ${line(x0)} | after: ${line(x1)}`);
  }

  // ---- CAREER, TEAMS (EXTRAS -> TEAMS), TOURNAMENT: the menu piece; back on the title: the title piece
  {
    const seen = [];
    const go = {
      CAREER: () => R.titleRow(ROW.CAREER),
      TEAMS: async () => { await R.titleRow(ROW.EXTRAS); await R.extrasRow('teams'); },
      TOURNAMENT: () => R.titleRow(ROW.CUP),
    };
    for (const [name, sc] of [['CAREER', 2], ['TEAMS', 3], ['TOURNAMENT', 5]]) {
      await go[name]();
      await R.audio(1.2);
      const a = await R.mus(), as = await R.screen();
      await R.toTitle();
      await R.audio(1.2);
      const b = await R.mus(), bs = await R.screen();
      seen.push({ name, ok: as === sc && a.playing === 2 && !a.title.src && bs === 0 && b.playing === 1 && !b.menu.src, d: `${name} ${as}: ${a.playing} / title ${bs}: ${b.playing}` });
    }
    check('CAREER, TEAMS and TOURNAMENT play the menu piece; back on the title the title piece each time',
      seen.every((x) => x.ok), seen.map((x) => x.d).join('; '));
  }

  // ---- a match: silent (pause and the result panel too); then the title piece -----------------------
  {
    await page.evaluate(() => __pf.start('1p', 'normal'));
    await R.frames(3);
    const m0 = await R.mus();
    await R.audio(0.7);
    const m1 = await R.mus();
    await R.press('Escape');                                 // pause
    await R.audio(0.2);
    const pz = await page.evaluate(() => ({ paused: __pf.app.paused, m: __pf.music() }));
    await R.press('Escape');                                 // resume
    // to full time, then the result panel
    await page.evaluate(() => { const m = __pf.match; let g = 0; while (m.state !== __pf.ST.FULLTIME && g++ < 40000) { m.skip = true; __pf.step(1); } });
    await page.waitForFunction(() => __pf.match.stateT > 2, null, { timeout: 10000 }).catch(() => {});
    await R.frames(3);
    const rs = await page.evaluate(() => ({ state: __pf.match.state, m: __pf.music() }));
    check('a 1P match: silent from kick-off (the title piece fades out in 0.5 s, then stops); the pause panel and the result panel stay silent',
      m0.want === 0 && m0.title.fading && m1.playing === 0 && !m1.title.src && !m1.menu.src && m1.idle &&
      pz.paused && pz.m.playing === 0 && !pz.m.title.src && rs.m.playing === 0 && !rs.m.title.src && !rs.m.menu.src && rs.m.want === 0,
      `kick-off: ${line(m0)} | 0.7 s: ${line(m1)} | paused ${pz.paused} | result (state ${rs.state}): ${line(rs.m)}`);
    await R.press('Escape');                                 // result -> title
    await R.frames(3);
    const t0 = await R.mus();
    await R.audio(0.6);
    const t1 = await R.mus();
    check('back on the title after the match: the title piece from its beginning, a short fade-in',
      (await R.screen()) === 0 && t0.title.src && t0.title.pos < 0.3 && t1.playing === 1 && near(t1.title.gain, 1), `${line(t0)} | ${line(t1)}`);
  }

  // ---- MUSIC 0 / back to 6 (SETTINGS); M mutes ----------------------------------------------------------
  {
    await R.titleRow(ROW.EXTRAS);                            // EXTRAS
    await R.extrasRow('settings');                           // SETTINGS
    const sel = await page.evaluate(() => __pf.extras.ui.setSel);
    await R.press('ArrowDown', (6 - sel + 12) % 12);         // MUSIC (12 SETTINGS rows)
    await R.audio(1.2);
    const before = await R.mus();
    await R.press('ArrowLeft', 6);                           // 6 -> OFF
    await R.audio(0.5);
    const off = await R.mus();
    const offA = await page.evaluate(() => ({ s: __pf.extras.ui.settings.music, a: __pf.audio() }));
    await R.audio(0.5);
    const off2 = await R.mus();
    check('MUSIC OFF (SETTINGS): no source playing (stopped, none started), the music bus at 0',
      before.playing === 2 && offA.s === 0 && off.playing === 0 && !off.menu.src && !off.title.src && near(offA.a.music, 0, 0.005) &&
      off2.playing === 0 && off2.menu.starts === off.menu.starts && off2.want === 2, `before ${line(before)} | off ${line(off)} | bus ${offA.a.music}`);
    await R.press('ArrowRight', 6);                          // OFF -> 6
    await R.audio(0.6);
    const on = await R.mus();
    const onA = await page.evaluate(() => ({ s: __pf.extras.ui.settings.music, a: __pf.audio() }));
    check('MUSIC back to 6: the menu piece plays again (from its beginning), the bus back at its level',
      onA.s === 6 && on.playing === 2 && on.menu.src && on.menu.starts === off.menu.starts + 1 && near(onA.a.music, 0.25, 0.01), `${line(on)} | bus ${onA.a.music}`);
    // M: everything through the master; the music carries on underneath
    await R.press('KeyM');
    await R.audio(0.3);
    const mu = await R.mus(), muA = await page.evaluate(() => __pf.audio());
    await R.press('KeyM');
    await R.audio(0.3);
    const un = await R.mus(), unA = await page.evaluate(() => __pf.audio());
    check('M mutes everything through the master gain; the music state stays right (the same source playing, the same track wanted), and back',
      muA.muted && near(muA.master, 0, 0.005) && mu.playing === 2 && mu.menu.starts === on.menu.starts && mu.menu.src && !unA.muted && near(unA.master, 0.55, 0.01) &&
      un.playing === 2 && un.menu.starts === on.menu.starts && un.menu.pos > mu.menu.pos, `muted: ${line(mu)} | back: ${line(un)}`);
    // the tab in the background (the page frozen for a while, then back): no pile-up, no restart
    let frozen = 'ok';
    const cdp = await ctx.newCDPSession(page);
    const fz0 = await R.mus();
    try {
      await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
      await sleep(1500);
      await cdp.send('Page.setWebLifecycleState', { state: 'active' });
    } catch (e) { frozen = 'CDP: ' + e.message; }
    await cdp.detach();
    await R.frames(5);
    const fz1 = await R.mus();
    const nsrc = (x) => (x.title.src ? 1 : 0) + (x.menu.src ? 1 : 0);
    check('the page in the background (frozen 1.5 s, then active again): the same menu piece carries on, one source, not restarted',
      frozen === 'ok' && fz1.playing === 2 && fz1.menu.starts === fz0.menu.starts && nsrc(fz1) === 1 && fz1.menu.pos >= fz0.menu.pos, `${frozen}; ${line(fz0)} -> ${line(fz1)}`);
    await R.press('Escape');                                 // EXTRAS
    await R.press('Escape');                                 // title
  }

  // ---- MUSIC stored at 0: nothing renders until the level goes up -------------------------------------
  {
    await page.evaluate(async () => {
      const S = await import('./src/settings.js');
      const s = S.loadSettings(localStorage);
      s.music = 0;
      S.storeSettings(localStorage, s);
    });
    await page.reload();
    await R.boot();
    await R.press('ArrowDown');                              // the first key
    await R.audio(1);
    const s0 = await R.mus();
    await R.titleRow(ROW.EXTRAS);
    await R.extrasRow('settings');
    const sel = await page.evaluate(() => __pf.extras.ui.setSel);
    await R.press('ArrowDown', (6 - sel + 12) % 12);
    await R.press('ArrowRight', 6);                          // OFF -> 6
    await page.waitForFunction(() => __pf.sfx.tracks[2].buf !== null, null, { timeout: 20000 }).catch(() => {});
    await R.audio(0.6);
    const s1 = await R.mus();
    check('MUSIC stored at OFF: after the first key nothing renders and nothing plays; turned up to 6 the menu piece renders and plays',
      s0.ctx && !s0.title.rendered && !s0.menu.rendered && s0.playing === 0 && !s0.title.src && s0.idle && s1.menu.rendered && s1.playing === 2,
      `off: ${line(s0)} (rendered ${s0.title.rendered}/${s0.menu.rendered}) | up: ${line(s1)}`);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await R.boot();
  }

  // ---- no per-frame allocation in a 1P match with the music on ------------------------------------------
  {
    await R.press('ArrowDown');                              // the first key: the music starts (MUSIC 6)
    await page.waitForFunction(() => __pf.sfx.tracks[1].buf && __pf.sfx.tracks[2].buf, null, { timeout: 30000 }).catch(() => {});
    // 1 PLAYER -> the pickers -> the match-up -> kick-off (the clubs the pickers start on)
    await R.titleRow(ROW.ONE);
    await R.press('Enter');
    await R.press('Enter');
    await R.press('Enter');
    await R.audio(0.8);
    const m0 = await page.evaluate(() => ({ screen: __pf.app.screen, mode: __pf.app.mode, teams: !!__pf.app.teams, m: __pf.music() }));
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    // the warm-up of tools/playtest.mjs: five matches of sim ticks with random keys, draws
    await page.evaluate(() => {
      const dn = __pf.input.down, la = __pf.input.latch;
      let seed = 12345;
      const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      const club = __pf.app.teams;
      for (let k = 0; k < 5; k++) {
        __pf.startTeams(club); let g = 0;
        while (__pf.match.state !== __pf.ST.FULLTIME && g++ < 30000) {
          if (g % 20 === 0) {
            dn[0] = dn[1] = dn[2] = dn[3] = 0;
            if (rnd() < 0.85) { dn[(rnd() * 4) | 0] = 1; if (rnd() < 0.4) dn[(rnd() * 4) | 0] = 1; }
            dn[9] = rnd() < 0.2 ? 1 : 0; if (dn[9]) la[9] = 1;
            dn[10] = rnd() < 0.3 ? 1 : 0; if (rnd() < 0.3) la[10] = 1;
            const sk = dn[28];
            dn[28] = rnd() < 0.25 ? 1 : 0; if (dn[28] && !sk) la[28] = 1;
            if (rnd() < 0.25) la[8] = 1;
          }
          __pf.match.skip = true; __pf.step(1);
          if ((g & 7) === 0) { __pf.scene.alpha = (g & 63) / 64; __pf.render(); }
        }
      }
      dn.fill(0); la.fill(0);
      __pf.startTeams(club);
    });
    const keys = ['KeyD', 'KeyS', 'KeyA', 'KeyW'];
    const play = async (n) => {
      for (let i = 0; i < n; i++) {
        const k = keys[i % 4];
        await page.keyboard.down(k);
        if (i % 6 === 0) { await page.keyboard.down('KeyL'); await page.keyboard.press('Space'); await page.keyboard.up('KeyL'); }
        else if (i % 3 === 0) await page.keyboard.press('Space');
        if (i % 4 === 1) {
          const chip = i % 8 === 1;
          if (chip) await page.keyboard.down('KeyL');
          await page.keyboard.down('KeyJ'); await sleep(250); await page.keyboard.up('KeyJ');
          if (chip) await page.keyboard.up('KeyL');
        }
        if (i % 4 === 2) await page.keyboard.press('KeyL');
        if (i % 4 === 3) await page.keyboard.press('KeyK');
        await sleep(i % 4 === 1 ? 250 : 500);
        await page.keyboard.up(k);
      }
    };
    await play(24);
    await page.evaluate(() => { __pf.startTeams(__pf.app.teams); __pf.app.profile = false; });
    await sleep(1500);
    const isEvent = (k) => k.startsWith('audio.js') || k.startsWith('input.js:(anon)');
    const isMusic = (k) => k.startsWith('music.js') || k.startsWith('audio.js:music:') || k.startsWith('audio.js:_music') || k.startsWith('audio.js:_render');
    const windows = [];
    for (let i = 0; i < 3; i++) {
      await cdp.send('HeapProfiler.collectGarbage');
      await cdp.send('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
      const fr0 = await page.evaluate(() => __pf.app.frames);
      await play(12);
      const prof = await cdp.send('HeapProfiler.stopSampling');
      const fr1 = await page.evaluate(() => __pf.app.frames);
      const mine = new Map();
      (function walk(n) {
        const cf = n.callFrame;
        if (cf.url.includes('/src/') && n.selfSize > 0) {
          const key = `${cf.url.split('/src/')[1]}:${cf.functionName || '(anon)'}:${cf.lineNumber + 1}`;
          mine.set(key, (mine.get(key) || 0) + n.selfSize);
        }
        for (const c of n.children || []) walk(c);
      })(prof.profile.head);
      const all = [...mine.entries()].sort((x, y) => y[1] - x[1]);
      const hot = all.filter(([k]) => !isEvent(k)).reduce((t, e) => t + e[1], 0);
      const mus = all.filter(([k]) => isMusic(k)).reduce((t, e) => t + e[1], 0);
      const frames = Math.max(1, fr1 - fr0);
      windows.push({ frames, hot, mus, perFrame: hot / frames, top: all.slice(0, 4) });
    }
    await cdp.detach();
    const m1 = await page.evaluate(() => ({ screen: __pf.app.screen, m: __pf.music() }));
    for (const [i, w] of windows.entries()) {
      console.log(`      window ${i + 1}: ${w.frames} frames, game loop ${w.hot} B (${f1(w.perFrame)} B/frame), music ${w.mus} B`);
      for (const [k, v] of w.top) console.log(`        ${String(v).padStart(7)} B  ${k}`);
    }
    const rates = windows.map((x) => x.perFrame).sort((x, y) => x - y);
    check('no per-frame allocations in a 1P match with the music on (the method and threshold of npm test: best 6 s window under 32 B/frame; the music allocates nothing)',
      rates[0] < 32 && windows.every((w) => w.mus === 0) && m0.screen === 1 && m0.mode === '1p' && m0.teams && m0.m.want === 0 && !m0.m.title.src && !m0.m.menu.src &&
      m1.m.idle && m1.m.playing === 0 && m1.m.menu.rendered && m1.m.title.rendered,
      `B/frame: best ${f1(rates[0])}, median ${f1(rates[1])}, worst ${f1(rates[2])}; music ${windows.map((w) => w.mus).join('/')} B; kick-off ${line(m0.m)}`);
  }

  const bad = R.pals.filter((p) => p.off > 0);
  check(`every screenshot palette-exact (${R.pals.length})`, bad.length === 0, bad.map((p) => `${p.label}: ${p.off}`).join(', '));
  frameSummary(R.pals, check);
  check('zero console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  check('zero failed requests', badRequests.length === 0, badRequests.slice(0, 5).join(' | '));
  await ctx.close();
}

// No sound support (no AudioContext): the game runs as before, the music does nothing and
// nothing throws.
async function runNoAudio(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addInitScript(() => {
    window.__pfReplaysOff = true; window.__pfWeatherOff = true;
    delete window.AudioContext; delete window.webkitAudioContext;
    window.AudioContext = undefined; window.webkitAudioContext = undefined;
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL);
  await page.waitForFunction(() => window.__pf && window.__pf.app.frames > 2, null, { timeout: 15000 });
  const press = async (k) => { const f0 = await page.evaluate(() => __pf.app.frames); await page.keyboard.press(k); await page.waitForFunction((f) => __pf.app.frames >= f + 2, f0); };
  await press('ArrowDown');
  await setTitleRow(page, ROW.EXTRAS);
  await press('Enter');                                      // EXTRAS
  const ex = await page.evaluate(() => ({ screen: __pf.app.screen, m: __pf.music() }));
  await press('Escape');                                     // title
  await page.evaluate(() => __pf.start('1p', 'normal'));
  await sleep(300);
  const mt = await page.evaluate(() => ({ screen: __pf.app.screen, m: __pf.music(), failed: __pf.sfx.failed, frames: __pf.app.frames }));
  await page.evaluate(() => __pf.title());
  await sleep(300);
  const tt = await page.evaluate(() => ({ screen: __pf.app.screen, m: __pf.music(), frames: __pf.app.frames }));
  check('no sound support (no AudioContext): the screens and a match run as before, the music does nothing (no context, nothing rendered or playing) and nothing throws',
    mt.failed && ex.screen === 4 && ex.m.want === 2 && !ex.m.ctx && mt.screen === 1 && mt.m.want === 0 && tt.screen === 0 && tt.m.want === 1 &&
    [ex, mt, tt].every((x) => !x.m.title.rendered && !x.m.menu.rendered && x.m.playing === 0 && x.m.idle) && tt.frames > mt.frames && errors.length === 0,
    `failed ${mt.failed}; ${errors.slice(0, 3).join(' | ')}`);
  await ctx.close();
}

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
let browser;
try {
  await waitForServer();
  browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--enable-precise-memory-info',
      '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
  });
  await runSuite(browser);
  await runNoAudio(browser);
} catch (e) {
  failed++;
  console.error('playtest_music crashed:', e);
} finally {
  if (browser) await browser.close();
  server.kill();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed; WAV files and screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
