// Shared by the browser playtests. The game presents two view sizes: 320x180 for the title,
// matches and the in-match panels, 400x225 for the menu screens (career, teams, extras, the
// SUMMER CUP, training, online, challenges, moments). These helpers read the frame presented now at whatever size
// it has, check it against the 32-colour palette, and on menu screens check the layout log (src/ui.js
// setTextLog, read through the ?debug hook __pf.layout()) for text boxes that overlap each
// other, overlap a small graphic (stars, kit icons, heads, bars) or leave the frame.

export const MATCH_VIEW = { w: 320, h: 180 };
export const MENU_VIEW = { w: 400, h: 225 };
const EDGE = 2;              // text must stay this far inside the frame (the panel border)

// One render with the layout log on, then the presented frame read back (same task, so it is
// exactly what was drawn). Returns sizes, palette counts and the layout log.
export function grabFrame(page) {
  return page.evaluate(async () => {
    const { PAL_U8 } = await import('./src/palette.js');
    const set = new Set();
    for (let i = 0; i < 32; i++) set.add((PAL_U8[i * 3] << 16) | (PAL_U8[i * 3 + 1] << 8) | PAL_U8[i * 3 + 2]);
    __pf.scene.alpha = 1;
    const L = __pf.layout();
    const f = __pf.renderer.readFrame();
    let off = 0;
    const used = new Set();
    for (let i = 0, n = f.w * f.h * 4; i < n; i += 4) {
      const c = (f.data[i] << 16) | (f.data[i + 1] << 8) | f.data[i + 2];
      if (!set.has(c)) off++; else used.add(c);
    }
    const sc = __pf.app.screen;
    const menu = sc === 2 || sc === 3 || sc === 4 || sc === 5 || sc === 6 || sc === 7 || sc === 8 || sc === 9;
    return { w: f.w, h: f.h, scale: f.scale, off, used: used.size, app: sc, menu, items: menu ? L.items : [], ticker: __pf.app.ticker };
  });
}

// Layout problems in a layout log (drawing order). A dialog cover hides what was drawn before
// it underneath; what is drawn after it is the dialog's own content.
export function layoutIssues(items, w, h) {
  const live = [];
  const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const it of items) {
    if (it.k === 'c') { for (let i = live.length - 1; i >= 0; i--) if (hit(live[i], it)) live.splice(i, 1); } else live.push(it);
  }
  const T = live.filter((a) => a.k === 't'), G = live.filter((a) => a.k === 'g');
  const out = [];
  const nm = (a) => `${JSON.stringify(a.s)}@${a.x},${a.y}`;
  for (let i = 0; i < T.length; i++) {
    const a = T[i];
    if (a.x < EDGE || a.y < EDGE || a.x + a.w > w - EDGE || a.y + a.h > h - EDGE) out.push(`outside the frame: ${nm(a)} w${a.w}`);
    for (let j = i + 1; j < T.length; j++) if (hit(a, T[j])) out.push(`text over text: ${nm(a)} / ${nm(T[j])}`);
    for (const g of G) if (hit(a, g)) out.push(`text over ${g.s}: ${nm(a)}`);
  }
  return out;
}

// grabFrame + the checks, as one record for a suite's summary.
export async function frameRecord(page, label) {
  const g = await grabFrame(page);
  const want = g.menu ? MENU_VIEW : MATCH_VIEW;
  const issues = g.menu ? layoutIssues(g.items, g.w, g.h) : [];
  const texts = g.items.filter((x) => x.k === 't').length;
  return { label, off: g.off, used: g.used, w: g.w, h: g.h, menu: g.menu, app: g.app, ticker: g.ticker,
    sizeOk: g.w === want.w && g.h === want.h, issues, texts };
}

// The two summary checks every UI suite adds: view sizes, and the menu layout.
export function frameSummary(pals, check) {
  const menus = pals.filter((p) => p.menu), others = pals.filter((p) => !p.menu);
  const wrong = pals.filter((p) => !p.sizeOk);
  check(`menu screens at 400x225, title / match frames at 320x180 (${menus.length} + ${others.length} screens)`,
    wrong.length === 0, wrong.map((p) => `${p.label}: ${p.w}x${p.h}`).join(', '));
  const bad = menus.filter((p) => p.issues.length);
  const texts = menus.reduce((s, p) => s + p.texts, 0);
  check(`no overlapping or out-of-frame text on a menu screen (${menus.length} screens, ${texts} text boxes)`,
    bad.length === 0 && menus.every((p) => p.texts > 0),
    bad.map((p) => `${p.label}: ${p.issues.slice(0, 3).join('; ')}`).join(' | '));
}
