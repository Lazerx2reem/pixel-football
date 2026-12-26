// Moments' best stars and the daily moment's stars and streak, kept in the browser
// (docs/specs/phase8-2-moments.md). Pure, no DOM; runs under Node (tools/moments_test.mjs).
// Moments are not matches: nothing here touches the records.
//
// Stored under MOMENTS_KEY as JSON: { "v": 1, "stars": { "<scene id>": 1..3, ... } }; a scene
// never won is left out. The decoder is strict and never throws: anything else (another version,
// an unknown scene, a star count that is not a whole 1..3, extra fields) is refused (null), and
// loadBest then starts from nothing. A scene the game no longer has (GONE) is no damage: its stars
// are dropped and the others load (the next save leaves it out).
//
// The daily moment (logic.js dailyMoment) adds one key, absent until a day is won:
//   "daily": { "last": "YYYY-MM-DD", "stars": 1..3, "streak": n, "best": n }
// the last day won, its best stars, the days in a row up to it and the longest run ever (whole
// numbers from 1, best >= streak). It is as strict: a bad daily part refuses the whole text.
//
// API:
//   MOMENTS_KEY = 'floodlight-fives.moments.v1'
//   decodeMoments(text) -> { v: 1, stars: { id: n }, daily } | null (daily: the stored part; null when
//     there is none, and then not enumerable: such a text decodes to the same two keys as ever)
//   encodeMoments(best, daily) -> the stored text (best: a number 0..3 for each scene, in MOMENTS
//     order; daily: newDaily()'s shape; left out, null or never won, no daily key is written)
//   loadBest(storage) -> Uint8Array(MOMENTS.length) of best stars (zeros when absent, damaged or blocked)
//   saveBest(storage, best, daily) -> true when written (both parts: a save without `daily` drops it)
//   totalStars(best) -> 0..33;  momentsSum(decoded) -> the SAVES screen's line ('N/33 STARS')
//   newDaily() -> { last: '', stars: 0, streak: 0, best: 0 }
//   loadDaily(storage) -> the daily part (newDaily() when absent, damaged or blocked)
//   recordDaily(d, date, stars) -> true when d changed: the day after `last` adds one to the streak,
//     a later day starts it again at 1, the same day keeps its better stars, an earlier day (a clock
//     put back) or no star changes nothing
//   dailyStars(d, date) -> the stars won on that date (0 when it is not the last day won)
//   dailyStreak(d, date) -> the streak still running on that date (won that day or the day before)

import { MOMENTS, MOMENT_IDS, STAR_MAX, validDate, dayBefore } from './logic.js';

export const MOMENTS_KEY = 'floodlight-fives.moments.v1';
const GONE = ['first-touch'];        // scenes taken out of the game that an older save may name
const STREAK_MAX = 100000;
const DAILY_KEYS = ['last', 'stars', 'streak', 'best'];

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

const whole = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;

function dailyOk(d) {
  if (!isObj(d) || Object.keys(d).length !== DAILY_KEYS.length) return false;
  for (const k of DAILY_KEYS) if (!Object.prototype.hasOwnProperty.call(d, k)) return false;
  return typeof d.last === 'string' && validDate(d.last) && whole(d.stars, 1, STAR_MAX) &&
    whole(d.streak, 1, STREAK_MAX) && whole(d.best, d.streak, STREAK_MAX);
}

export function decodeMoments(text) {
  try {
    if (typeof text !== 'string' || text.length > 2000) return null;
    const o = JSON.parse(text);
    if (!isObj(o) || o.v !== 1 || !isObj(o.stars)) return null;
    const ks = Object.keys(o);
    const has = Object.prototype.hasOwnProperty.call(o, 'daily');
    if (ks.length !== (has ? 3 : 2) || (has && !dailyOk(o.daily))) return null;
    const stars = {};
    for (const id of Object.keys(o.stars)) {
      const n = o.stars[id];
      if (GONE.indexOf(id) >= 0) continue;
      if (MOMENT_IDS.indexOf(id) < 0 || !Number.isInteger(n) || n < 1 || n > STAR_MAX) return null;
      stars[id] = n;
    }
    const out = { v: 1, stars };
    if (has) out.daily = { last: o.daily.last, stars: o.daily.stars, streak: o.daily.streak, best: o.daily.best };
    else Object.defineProperty(out, 'daily', { value: null });
    return out;
  } catch (err) {
    return null;
  }
}

export function encodeMoments(best, daily) {
  const stars = {};
  for (let i = 0; i < MOMENTS.length; i++) if (best[i] > 0) stars[MOMENTS[i].id] = Math.min(best[i], STAR_MAX);
  if (!daily || daily.last === '') return JSON.stringify({ v: 1, stars });
  return JSON.stringify({ v: 1, stars, daily: { last: daily.last, stars: daily.stars, streak: daily.streak, best: daily.best } });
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

export function saveBest(storage, best, daily) {
  try {
    if (!storage) return false;
    storage.setItem(MOMENTS_KEY, encodeMoments(best, daily));
    return true;
  } catch (err) {
    return false;
  }
}

// ---- the daily moment ---------------------------------------------------------------------------
export function newDaily() { return { last: '', stars: 0, streak: 0, best: 0 }; }

export function loadDaily(storage) {
  try {
    const t = storage ? storage.getItem(MOMENTS_KEY) : null;
    const d = typeof t === 'string' ? decodeMoments(t) : null;
    if (d && d.daily) return d.daily;
  } catch (err) { /* nothing stored, or storage blocked: no day won yet */ }
  return newDaily();
}

export function recordDaily(d, date, stars) {
  if (!validDate(date) || !(stars > 0)) return false;
  const n = Math.min(stars, STAR_MAX);
  if (date === d.last) {
    if (n <= d.stars) return false;
    d.stars = n;
    return true;
  }
  if (date < d.last) return false;             // (dates compare as text; '' is before them all)
  d.streak = d.last !== '' && d.last === dayBefore(date) ? Math.min(d.streak + 1, STREAK_MAX) : 1;
  d.last = date; d.stars = n;
  if (d.streak > d.best) d.best = d.streak;
  return true;
}

export function dailyStars(d, date) { return d.last !== '' && d.last === date ? d.stars : 0; }
export function dailyStreak(d, date) {
  return d.last !== '' && (d.last === date || d.last === dayBefore(date)) ? d.streak : 0;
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
