// Career story, the screens' side (docs/specs/career-story.md, "The screens"): the update handlers
// of the phone, a message, a front page and a scene, and the flow that plays the waiting beats.
// ui.js makes one (createStoryUi) and calls it; the drawing is in story_screens.js.
//
//   createStoryUi(u, h) -> {
//     toPhone()          the hub's PHONE row
//     playBeats(next)    show every beat waiting (story nextBeat: scenes and front pages, each
//                        dropped and saved once shown), then call next(). With none: next() at once
//     preMatch(start)    the scene before the coming match, if any: plays it, marks it, then
//                        returns start() (what KICK OFF does). false when there is none
//     UPD                the handlers by screen name: phone, msg, page, scene
//   }
// h: ui.js's own helpers. u.S is the story API (story.js, or the one passed as opts.story): every
// call goes through it. What the screens draw is kept in u.ph (the phone), u.pg (the front page
// open) and u.sc (the scene playing), never in the career state.
//
// Keys. phone: LEFT / RIGHT the tab, UP / DOWN a row, OK opens it, BACK the hub. msg: UP / DOWN a
// reply and OK sends it while it can be answered, else UP / DOWN scroll and OK / BACK return. page:
// OK / BACK go on. scene: OK / BACK skip it from SKIP_AFTER; it ends by itself after sceneLen.

import { CLUBS, LOOKS } from './data.js';
import { SCENE } from './story_defs.js';
import { sceneLen, sceneCast, sceneCtx } from './scenes.js';
import { fxText, chatRoom, PHONE_TABS, PHONE_ROWS } from './story_screens.js';

export const SKIP_AFTER = 0.5;       // seconds before a scene (or a front page just out) can be left
const SCROLL = 18;                   // px a press scrolls a long chat

export function createStoryUi(u, h) {
  u.ph = { tab: 0, sel: [0, 0], top: [0, 0], list: [], book: [], i: -1, pick: 0, scroll: 0 };
  u.pg = null; u.sc = null;
  const ph = u.ph;

  // ---- the phone ----------------------------------------------------------------------------
  function refresh() {
    ph.list = u.S.inbox(u.state);
    ph.book = u.S.book(u.state);
    u.unread = u.S.unread(u.state);
    for (let t = 0; t < 2; t++) clampRow(t);
  }
  function clampRow(t) {
    const n = (t ? ph.book : ph.list).length;
    if (ph.sel[t] >= n) ph.sel[t] = Math.max(0, n - 1);
    if (ph.sel[t] < ph.top[t]) ph.top[t] = ph.sel[t];
    if (ph.sel[t] >= ph.top[t] + PHONE_ROWS) ph.top[t] = ph.sel[t] - PHONE_ROWS + 1;
    ph.top[t] = Math.max(0, Math.min(ph.top[t], n - PHONE_ROWS));
  }
  function toPhone() {
    ph.tab = 0; ph.sel = [0, 0]; ph.top = [0, 0];
    refresh();
    h.go('phone');
  }
  function updPhone(k) {
    if (k.back) { h.blip(false); h.toHub(false); return null; }
    if (k.left || k.right) { ph.tab = (ph.tab + 1) % PHONE_TABS.length; h.blip(false); return null; }
    const t = ph.tab, list = t ? ph.book : ph.list;
    ph.sel[t] = h.step(ph.sel[t], list.length, k);
    clampRow(t);
    if (!k.ok || !list.length) return null;
    h.blip(true);
    if (t) openPage(list[ph.sel[t]], () => { h.go('phone'); }, false);
    else openMsg(list[ph.sel[t]].i);
    return null;
  }

  // ---- a message ----------------------------------------------------------------------------
  function current() { return ph.list.find((v) => v.i === ph.i) || null; }
  function openMsg(i) {
    ph.i = i; ph.pick = 0; ph.scroll = 0;
    const v = current();
    if (v && v.unread && u.S.read(u.state, i).ok) { h.save(); refresh(); }
    h.guard();                           // the OK that opened it never sends a reply
    h.go('msg');
  }
  function updMsg(k) {
    const v = current();
    if (!v || k.back) { h.blip(false); h.go('phone'); return null; }
    if (!v.open || !v.replies.length) {
      const room = chatRoom(v);
      if (k.up && ph.scroll < room) { ph.scroll = Math.min(room, ph.scroll + SCROLL); h.blip(false); }
      if (k.down && ph.scroll > 0) { ph.scroll = Math.max(0, ph.scroll - SCROLL); h.blip(false); }
      if (k.ok) { h.blip(false); h.go('phone'); }
      return null;
    }
    ph.pick = h.step(ph.pick, v.replies.length, k);
    if (!k.ok) return null;
    const chk = u.S.canReply(u.state, v.i, ph.pick);
    if (!chk.ok) { h.bad(chk.why); return null; }
    const r = u.S.reply(u.state, v.i, ph.pick);
    if (!r.ok) { h.bad(r.why); return null; }
    const saved = h.save();
    refresh();
    ph.scroll = 0;
    h.guard();                           // a second OK does not close the answer unread
    h.go('msg');
    const got = fxText(r.fx);
    if (saved) h.good('SENT' + (got ? '   ' + got : ''));
    h.blip(true);
    return null;
  }

  // ---- a front page -------------------------------------------------------------------------
  // hold: it has just come out (not opened from the scrapbook): neither key leaves it at once.
  function openPage(page, done, hold) {
    const s = u.state, pid = s.proId >= 0 ? s.proId : s.clubs[s.userClub].squad[0];
    const p = s.players[pid];
    const ctx = { kit: CLUBS[s.userClub].kit, look: LOOKS[p ? p.look : 0] || LOOKS[0], club: s.userClub };
    if (hold) h.guard();
    h.go('page');
    u.pg = { page, ctx, done, hold, t0: h.now() };
  }
  function updPage(k) {
    const g = u.pg;
    if (!g) { h.toHub(false); return null; }
    if (!(k.ok || k.back) || (g.hold && u.now - g.t0 < SKIP_AFTER)) return null;
    h.blip(false);
    u.pg = null;
    return g.done() || null;
  }

  // ---- a scene ------------------------------------------------------------------------------
  function openScene(beat, done) {
    const ctx = sceneCtx(u.state, beat.a), cast = sceneCast(beat.id, ctx);
    if (h.paint && cast && cast.length) h.paint(cast);
    h.go('scene');
    u.sc = { id: beat.id, ctx, len: sceneLen(beat.id), done, t0: h.now() };      // (after the painting)
  }
  function updScene(k) {
    const c = u.sc;
    if (!c) { h.toHub(false); return null; }
    const t = u.now - c.t0, skip = (k.ok || k.back) && t >= SKIP_AFTER;
    if (!skip && t < c.len) return null;
    if (skip) h.blip(false);
    u.sc = null;
    return c.done() || null;
  }
  const isScene = (b) => b.kind === 'scene' && b.id >= SCENE.SIGNING && b.id <= SCENE.FAREWELL;

  // ---- the flow -----------------------------------------------------------------------------
  function playBeats(next, shown) {
    const b = u.S.nextBeat(u.state);
    if (!b) {
      if (shown) h.guard();              // the key that left the last one does nothing after it
      return next();
    }
    // (a story that cannot drop its beat must not hold the player here)
    const done = () => {
      const ok = u.S.shiftBeat(u.state).ok;
      h.save();
      if (ok) return playBeats(next, true);
      h.guard();
      return next();
    };
    if (isScene(b)) openScene(b, done);
    else if (b.kind === 'page' && b.page) openPage(b.page, done, true);
    else return done();
    return null;
  }
  // (marked before the match is made, so its live save has it)
  function preMatch(start) {
    const b = u.S.preMatch(u.state);
    if (!b || !isScene(b)) return false;
    openScene(b, () => { u.S.markPre(u.state); h.save(); return start(); });
    return true;
  }

  return { toPhone, playBeats, preMatch, UPD: { phone: updPhone, msg: updMsg, page: updPage, scene: updScene } };
}
