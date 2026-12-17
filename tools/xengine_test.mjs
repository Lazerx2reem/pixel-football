// Cross-engine determinism (docs/specs/phase7-3-deterministic-math.md): the same fingerprint in
// Node and in a browser page.
//   node tools/xengine_test.mjs            (npm run test:xengine)
//
// tools/xengine_fingerprint.mjs (plain ES module) hashes src/sim/dmath.js's outputs on fixed grids
// and the full saved state of 34 whole seeded matches (every rollback-test mode, and the online
// versus shape in every weather and time of day, the wind included). This test computes both in
// Node, then in a Chromium page (Playwright) served from 127.0.0.1 on a port the system picks,
// and fails on any difference. The dmath hash must also equal DMATH_GOLDEN: dmath gives these
// bits in every engine, so a change to it is a deliberate one (update the constant).
//
// Only Chromium is installed for Playwright here, and Node and Chromium are both V8, so this
// shows the page path builds and plays the same matches; the guarantee for JavaScriptCore and
// SpiderMonkey is that dmath uses only correctly-rounded IEEE operations (+ - * /) and exact
// ones (Math.round, bit and integer operations), which every engine must implement the same.
// The page reports its own fingerprint, so a run in Safari or Firefox can be compared by hand:
// open http://127.0.0.1:<port>/__xengine.html while this test is paused, or load
// tools/xengine_fingerprint.mjs from any page of the game served locally.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, resolve, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { dmathHash, mathHash, matchesHash } from './xengine_fingerprint.mjs';

const DMATH_GOLDEN = '4789e196 54044c11 b56390ff df9f2372 b8aa93f7 23a58235';   // all, sin, cos, exp, log, pow
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let failed = 0, passed = 0;
function check(name, ok, detail) {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

const PAGE = `<!DOCTYPE html><meta charset="utf-8"><title>xengine</title>
<pre id="out">running...</pre>
<script type="module">
import { dmathHash, mathHash, matchesHash } from '/tools/xengine_fingerprint.mjs';
const r = { dmath: dmathHash(), math: mathHash(), matches: matchesHash(), ua: navigator.userAgent };
window.__xe = r;
document.getElementById('out').textContent = 'dmath ' + r.dmath + '\\nmatches ' + r.matches.hash + '\\nMath.* ' + r.math + '\\n' + r.ua;
</script>`;
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };

// A static server for src/ and tools/ only (GET, 127.0.0.1, inside the repo).
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__xengine.html') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
  const file = resolve(ROOT, '.' + decodeURIComponent(url.pathname));
  const okPath = (file.startsWith(ROOT + sep + 'src' + sep) || file.startsWith(ROOT + sep + 'tools' + sep)) && TYPES[extname(file)];
  if (req.method !== 'GET' || !okPath) { res.writeHead(404); res.end(); return; }
  try { const b = await readFile(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(b); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const port = server.address().port;

let browser;
try {
  const t0 = Date.now();
  const node = { dmath: dmathHash(), math: mathHash(), matches: matchesHash() };
  console.log(`node ${process.version}: dmath ${node.dmath}, matches ${node.matches.hash} (${node.matches.cases.length} matches), Math.* ${node.math}  (${Date.now() - t0} ms)`);
  check('dmath gives its recorded bits in Node', node.dmath === DMATH_GOLDEN, `${node.dmath} vs ${DMATH_GOLDEN}`);

  // The GPU (Metal), as the other browser suites, instead of drawing in software on the CPU.
  browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--disable-background-timer-throttling'],
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/__xengine.html`);
  await page.waitForFunction(() => window.__xe !== undefined, null, { timeout: 120000 });
  const web = await page.evaluate(() => window.__xe);
  console.log(`page (${web.ua.match(/(HeadlessChrome|Chrome)\/[\d.]+/)?.[0] || web.ua}): dmath ${web.dmath}, matches ${web.matches.hash}, Math.* ${web.math}`);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  check('dmath: the same bits in Node and the Chromium page', web.dmath === node.dmath, `${web.dmath} / ${node.dmath}`);
  const diff = node.matches.cases.filter((c, i) => {
    const w = web.matches.cases[i];
    return !w || w.id !== c.id || w.hash !== c.hash || w.score !== c.score || w.ticks !== c.ticks;
  });
  check(`${node.matches.cases.length} whole matches: the same full state in Node and the page`,
    web.matches.hash === node.matches.hash && diff.length === 0 && web.matches.cases.length === node.matches.cases.length,
    `${web.matches.hash} / ${node.matches.hash}${diff.length ? '; differ: ' + diff.map((c) => c.id).join(', ') : ''}`);
  const windy = node.matches.cases.filter((c) => c.id.startsWith('online/windy')).map((c) => `${c.id} ${c.score}`);
  check('the windy cases played (the wind from dmath)', windy.length === 3, windy.join(', '));
  // For comparison only (not a check): the same grids through Math.*, which engines may round
  // differently. Node's V8 and this Chromium's V8 are different versions.
  const NAMES = ['all', 'sin', 'cos', 'exp', 'log', 'pow'], a = node.math.split(' '), b = web.math.split(' ');
  const differ = NAMES.filter((n, i) => i > 0 && a[i] !== b[i]);
  console.log(`(Math.* on the same grids: Node ${a[0]}, page ${b[0]}; ${differ.length ? 'Math.' + differ.join(', Math.') + ' differ between the two' : 'the same in both'})`);
} catch (e) {
  check('ran', false, e && e.stack ? e.stack : String(e));
} finally {
  if (browser) await browser.close();
  server.close();
}
console.log(`${failed ? 'FAILED' : 'ALL PASSED'}: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
