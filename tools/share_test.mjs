// Sharing checks (src/share.js, docs/specs/phase8-4-share.md), under Node with fakes for
// navigator.share and the clipboard: nothing is shared or sent anywhere. The lines and the text
// (the result and the public address only), and every outcome of share(): the share sheet on a
// touch device (shared, closed by the user = cancelled, refused = the clipboard), the clipboard
// elsewhere (copied, refused = failed), nothing at all (failed), that the call starts before
// share() returns (the user's own event), and that it never throws or rejects.
//   node tools/share_test.mjs
// One PASS/FAIL line per check; exits non-zero on any failure.

import * as S from '../src/share.js';

let failed = 0, passed = 0;
function check(id, okv, msg) {
  if (okv) passed++; else failed++;
  console.log(`${okv ? 'PASS' : 'FAIL'}  (${id}) ${msg}`);
}

// ---- the address and the lines ---------------------------------------------------------------
{
  const u = new URL(S.GAME_URL);
  check('url', u.protocol === 'https:' && u.search === '' && u.hash === '' && S.GAME_URL.endsWith('/') && u.hostname.endsWith('.github.io'),
    `GAME_URL ${S.GAME_URL}: https, no query or fragment (no tracking parameters)`);
}
{
  const a = S.dailyLine('2026-12-17', 2);
  const b = S.dailyLine('2026-01-04', 3), c = S.dailyLine('2026-02-30', 1), d = S.dailyLine('nope', 9), e = S.dailyLine('2026-12-17', -1);
  check('daily', a === 'FLOODLIGHT FIVES DAILY 17 DEC - 2/3 STARS' && b === 'FLOODLIGHT FIVES DAILY 4 JAN - 3/3 STARS' &&
    c === 'FLOODLIGHT FIVES DAILY - 1/3 STARS' && d === 'FLOODLIGHT FIVES DAILY - 3/3 STARS' && e === 'FLOODLIGHT FIVES DAILY 17 DEC - 0/3 STARS',
    `${a} | ${b} | a bad date: ${c} | ${d} | ${e}`);
}
{
  const a = S.challengeLine('LATE SHOW', 3), b = S.challengeLine('chip shop', 1.7), c = S.challengeLine(null, NaN);
  const m = S.momentLine('THE FINAL', 2), n = S.momentLine('', 4);
  check('lines', a === 'FLOODLIGHT FIVES CHALLENGE LATE SHOW - 3/3 STARS' && b === 'FLOODLIGHT FIVES CHALLENGE CHIP SHOP - 1/3 STARS' &&
    c === 'FLOODLIGHT FIVES CHALLENGE - 0/3 STARS' && m === 'FLOODLIGHT FIVES MOMENTS THE FINAL - 2/3 STARS' && n === 'FLOODLIGHT FIVES MOMENTS - 3/3 STARS',
    `${a} | ${b} | ${c} | ${m} | ${n}`);
}
{
  const a = S.dailyMomentLine('2026-12-31', 2, 5), b = S.dailyMomentLine('2027-01-01', 3, 1), c = S.dailyMomentLine('2027-01-01', 1), d = S.dailyMomentLine('nope', 9, -3);
  check('the day\'s Moment: the date, the stars, the streak from 2 days up',
    a === 'FLOODLIGHT FIVES DAILY MOMENT 31 DEC - 2/3 STARS - 5 DAYS IN A ROW' && b === 'FLOODLIGHT FIVES DAILY MOMENT 1 JAN - 3/3 STARS' &&
    c === 'FLOODLIGHT FIVES DAILY MOMENT 1 JAN - 1/3 STARS' && d === 'FLOODLIGHT FIVES DAILY MOMENT - 3/3 STARS',
    `${a} | ${b} | ${c} | ${d}`);
}
{
  const t = S.shareText('FLOODLIGHT FIVES DAILY 17 DEC - 2/3 STARS');
  check('text', t === 'FLOODLIGHT FIVES DAILY 17 DEC - 2/3 STARS\n' + S.GAME_URL && S.shareText(undefined) === '\n' + S.GAME_URL,
    JSON.stringify(t));
}

// ---- share() with fakes ----------------------------------------------------------------------
// A fake navigator: touch points, share (resolve / reject with an error name / throw / none),
// canShare, and a clipboard (resolve / reject / throw / none). Every call is recorded.
function fake(o) {
  const calls = [];
  const nav = { maxTouchPoints: o.touch ? 5 : 0 };
  if (o.share) {
    nav.share = (data) => {
      calls.push(['share', data]);
      if (o.share === 'throw') throw new TypeError('no');
      if (o.share === 'ok') return Promise.resolve();
      const e = new Error(o.share); e.name = o.share;
      return Promise.reject(e);
    };
  }
  if (o.canShare !== undefined) nav.canShare = (data) => { calls.push(['canShare', data]); return o.canShare; };
  if (o.clip) {
    nav.clipboard = {
      writeText(text) {
        calls.push(['clip', text]);
        if (o.clip === 'throw') throw new Error('blocked');
        return o.clip === 'ok' ? Promise.resolve() : Promise.reject(new Error('NotAllowedError'));
      },
    };
  }
  return { nav, calls };
}
const LINE = S.challengeLine('LATE SHOW', 3), TEXT = S.shareText(LINE);
async function run(name, o, want, wantCalls) {
  const f = fake(o);
  let p, threw = false;
  try { p = S.share(LINE, f.nav); } catch (e) { threw = true; }
  const syncCalls = f.calls.map((c) => c[0]).filter((k) => k !== 'canShare').slice(0, 1).join();
  let res, rejected = false;
  try { res = await p; } catch (e) { rejected = true; }
  const kinds = f.calls.map((c) => c[0]).filter((k) => k !== 'canShare').join(',');
  const texts = f.calls.filter((c) => c[0] !== 'canShare').map((c) => (c[0] === 'share' ? c[1].text : c[1]));
  const dataOk = f.calls.filter((c) => c[0] === 'share').every((c) => Object.keys(c[1]).join() === 'text');
  const started = wantCalls === '' || syncCalls === wantCalls.split(',')[0];
  check(name, !threw && !rejected && res === want && kinds === wantCalls && texts.every((t) => t === TEXT) && dataOk && started,
    `-> ${res}; calls [${kinds}]${started ? '' : ' (not started before share() returned)'}${threw ? ' THREW' : ''}${rejected ? ' REJECTED' : ''}`);
}
await run('touch-shared', { touch: true, share: 'ok', clip: 'ok' }, 'shared', 'share');
await run('touch-cancelled', { touch: true, share: 'AbortError', clip: 'ok' }, 'cancelled', 'share');
await run('touch-refused', { touch: true, share: 'NotAllowedError', clip: 'ok' }, 'copied', 'share,clip');
await run('touch-refused-noclip', { touch: true, share: 'NotAllowedError' }, 'failed', 'share');
await run('touch-share-throws', { touch: true, share: 'throw', clip: 'ok' }, 'copied', 'share,clip');
await run('touch-cannot-share', { touch: true, share: 'ok', canShare: false, clip: 'ok' }, 'copied', 'clip');
await run('touch-can-share', { touch: true, share: 'ok', canShare: true, clip: 'ok' }, 'shared', 'share');
await run('touch-no-share', { touch: true, clip: 'ok' }, 'copied', 'clip');
await run('desktop-copied', { touch: false, share: 'ok', clip: 'ok' }, 'copied', 'clip');
await run('desktop-clip-refused', { touch: false, clip: 'no' }, 'failed', 'clip');
await run('desktop-clip-throws', { touch: false, clip: 'throw' }, 'failed', 'clip');
await run('nothing', { touch: false }, 'failed', '');
{
  // no navigator at all, a navigator that is not an object, odd lines: 'failed' or a result, never a throw
  const outs = [];
  let bad = false;
  for (const [line, nav] of [[LINE, null], [LINE, 42], [undefined, fake({ clip: 'ok' }).nav], [{}, fake({ touch: true, share: 'ok' }).nav]]) {
    try { outs.push(await S.share(line, nav)); } catch (e) { bad = true; }
  }
  // Node's own navigator (Node 21+) has no clipboard or share: 'failed'
  try { outs.push(await S.share(LINE)); } catch (e) { bad = true; }
  check('odd', !bad && outs.join() === 'failed,failed,copied,shared,failed', outs.join());
}
{
  // a getter that throws inside navigator: still a result
  const nav = { get maxTouchPoints() { throw new Error('x'); } };
  let r, bad = false;
  try { r = await S.share(LINE, nav); } catch (e) { bad = true; }
  check('throwing-navigator', !bad && r === 'failed', String(r));
}
{
  // the text holds the line and the address only
  const t = S.shareText(S.dailyLine('2026-12-17', 2));
  const lines = t.split('\n');
  check('privacy', lines.length === 2 && lines[1] === S.GAME_URL && /^[A-Z0-9 /-]+$/.test(lines[0]) && !/[?#&=]/.test(t.replace(S.GAME_URL, '')),
    'the line (capitals, digits, spaces, - and /) and the address, nothing else');
}

console.log(`\n${failed === 0 ? 'OK' : 'FAILED'}: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
