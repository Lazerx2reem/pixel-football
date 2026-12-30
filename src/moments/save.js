// Moments' best stars, kept in the browser (docs/specs/phase8-2-moments.md). Pure, no DOM; runs
// under Node (tools/moments_test.mjs). Moments are not matches: nothing here touches the records.
//
// Stored under MOMENTS_KEY as JSON: { "v": 1, "stars": { "<scene id>": 1..3, ... } }; a scene
// never won is left out. The decoder is strict and never throws: anything else (another version,
// an unknown scene, a star count that is not a whole 1..3, extra fields) is refused (null), and
// loadBest then starts from nothing. A scene the game no longer has (GONE) is no damage: its stars
// are dropped and the others load (the next save leaves it out).
//
// API:
//   MOMENTS_KEY = 'floodlight-fives.moments.v1'
//   decodeMoments(text) -> { v: 1, stars: { id: n } } | null
//   encodeMoments(best) -> the stored text (best: a number 0..3 for each scene, in MOMENTS order)
//   loadBest(storage) -> Uint8Array(MOMENTS.length) of best stars (zeros when absent, damaged or blocked)
//   saveBest(storage, best) -> true when written
//   totalStars(best) -> 0..33;  momentsSum(decoded) -> the SAVES screen's line ('N/33 STARS')

import { MOMENTS, MOMENT_IDS, STAR_MAX } from './logic.js';

export const MOMENTS_KEY = 'floodlight-fives.moments.v1';
const GONE = ['first-touch'];        // scenes taken out of the game that an older save may name

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

export function decodeMoments(text) {
  try {
    if (typeof text !== 'string' || text.length > 2000) return null;
    const o = JSON.parse(text);
    if (!isObj(o) || o.v !== 1 || !isObj(o.stars)) return null;
    const ks = Object.keys(o);
    if (ks.length !== 2) return null;
    const stars = {};
    for (const id of Object.keys(o.stars)) {
      const n = o.stars[id];
      if (GONE.indexOf(id) >= 0) continue;
      if (MOMENT_IDS.indexOf(id) < 0 || !Number.isInteger(n) || n < 1 || n > STAR_MAX) return null;
      stars[id] = n;
    }
    return { v: 1, stars };
  } catch (err) {
    return null;
  }
}

export function encodeMoments(best) {
  const stars = {};
  for (let i = 0; i < MOMENTS.length; i++) if (best[i] > 0) stars[MOMENTS[i].id] = Math.min(best[i], STAR_MAX);
  return JSON.stringify({ v: 1, stars });
}

export function loadBest(storage) {
  const best = new Uint8Array(MOMENTS.length);
  try {
    const t = storage ? storage.getItem(MOMENTS_KEY) : null;
    const d = typeof t === 'string' ? decodeMoments(t) : null;
    if (d) for (let i = 0; i < MOMENTS.length; i++) best[i] = d.stars[MOMENTS[i].id] || 0;
  } catch (err) { /* nothing stored, or storage blocked: none won yet */ }
  return best;
}

export function saveBest(storage, best) {
  try {
    if (!storage) return false;
    storage.setItem(MOMENTS_KEY, encodeMoments(best));
    return true;
  } catch (err) {
    return false;
  }
}

export function totalStars(best) {
  let n = 0;
  for (let i = 0; i < MOMENTS.length; i++) n += best[i];
  return n;
}

export function momentsSum(d) {
  let n = 0;
  for (const id of Object.keys(d.stars)) n += d.stars[id];
  return n + '/' + MOMENTS.length * STAR_MAX + ' STARS';
}
