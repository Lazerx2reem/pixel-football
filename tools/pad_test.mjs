// The gamepad's buttons (src/input.js pollPads / _mergeGamepad), in Node: a fake standard pad
// drives the real Input into a real match. `npm run test:pad`.
//   attacking   A pass (never a switch), B shoot, X the chip (hold, let go), Y the through-ball
//   defending   X slide tackle, Y RUSH KEEPER (held)
//   both        LB switch player (never a pass), RT sprint (never a tackle), RB SKILL (the one-two)
//   menus       B is BACK; the key hints read A and B (src/ui.js padWords)
//   the sticks pressed in   R3 RETRY (always), L3 MUTE (in a menu only); LT nothing
import { createMatch, stepMatch, takeBall, padContext, PADCTX } from '../src/sim/match.js';
import { ST, EV, PS } from '../src/sim/defs.js';
import { FIELD, PLAYER } from '../src/config.js';

const GP = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, L3: 10, R3: 11 };
const pad = { index: 0, id: 'fake', connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [pad] }, configurable: true, writable: true });
const { Input } = await import('../src/input.js');

let fails = 0, n = 0;
function check(text, ok, detail) {
  n++;
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}${ok || detail === undefined ? '' : '  [' + detail + ']'}`);
}

const input = new Input({ addEventListener() {} });
input.pads = 1;
let M = null;
const asked = [];
input.padCtx = (k) => { asked.push(k); return M === null ? 0 : padContext(M, input.slots[k]); };

const press = (b, on) => { pad.buttons[b].pressed = on; };
const stick = (x, y) => { pad.axes[0] = x; pad.axes[1] = y; };
function release() { for (const b of pad.buttons) b.pressed = false; stick(0, 0); }
// One frame: the pad is read, the slots are built, the match steps. Returns the slot.
function frame() { input.pollPads(); input.tick(); if (M !== null) stepMatch(M); return input.slots[0]; }
function frames(k) { for (let i = 0; i < k; i++) frame(); }
const switched = (m) => { for (let k = 0; k < m.ev.n; k++) if (m.ev.type[k] === EV.SWITCH && m.ev.a[k] === 0) return true; return false; };

// A 1-player match in open play, no auto-switch: our selected player `p` has the ball at C, a
// team-mate `mate` stands 60 px ahead of him, everyone else is parked.
const C = { x: FIELD.cx - 40, y: FIELD.cy };
function scene(seed) {
  release(); frames(2);
  input.twoPlayer = false;
  const m = createMatch({ mode: '1p', difficulty: 'normal', seed, ctrl0: input.slots[0], autoSwitch: [false, false], feel: true });   // (feel: as every match you play)
  M = null;
  let g = 0;
  while (m.state !== ST.PLAY && g++ < 600) stepMatch(m);
  stepMatch(m);
  const team = m.teams[0], opp = m.teams[1];
  const p = team.players[team.selected];
  const mate = team.players[team.selected === 4 ? 3 : 4];
  for (const q of m.players) {
    const x = q === p ? C.x : q === mate ? C.x + 60 : q.team.idx ? FIELD.x1 - 30 : FIELD.x0 + 30 + q.idx * 10;
    const y = q === p || q === mate ? C.y : q.team.idx ? FIELD.y0 + 20 + q.idx * 30 : FIELD.y1 - 20;
    q.x = q.px = x; q.y = q.py = y; q.vx = 0; q.vy = 0; q.kickCd = 0;
  }
  takeBall(m, p);
  M = m;
  return { m, team, opp, p, mate };
}

// ---- the context -------------------------------------------------------------------------------
{
  const { m, team, opp } = scene(11);
  check('padContext: our player has the ball -> OWN', padContext(m, input.slots[0]) === PADCTX.OWN);
  takeBall(m, opp.players[3]);
  check('padContext: the other side has it -> DEFEND and SWITCH', padContext(m, input.slots[0]) === (PADCTX.SWITCH | PADCTX.DEFEND));
  m.ball.owner = null;
  check('padContext: loose off the other side -> still DEFEND', padContext(m, input.slots[0]) === (PADCTX.SWITCH | PADCTX.DEFEND), 'ctx ' + padContext(m, input.slots[0]));
  m.ball.lastTouch = team.players[team.selected];
  check('padContext: loose off our side -> attacking (SWITCH only)', padContext(m, input.slots[0]) === PADCTX.SWITCH, 'ctx ' + padContext(m, input.slots[0]));
  const sel = team.selected;
  takeBall(m, team.players[sel === 2 ? 1 : 2]); team.selected = sel;     // (takeBall hands him control: back)
  check('padContext: a team-mate has it -> 0', padContext(m, input.slots[0]) === 0);
  team.lock = team.selected; takeBall(m, opp.players[3]);
  check('padContext: locked to one player (career Pro) -> DEFEND, never SWITCH', padContext(m, input.slots[0]) === PADCTX.DEFEND);
  team.lock = -1; m.state = ST.GOAL;
  check('padContext: a stoppage -> 0', padContext(m, input.slots[0]) === 0, 'state ' + m.state);
  check('padContext: a slot no human holds -> 0', padContext(m, input.slots[1]) === 0 && padContext(m, null) === 0);
}

// ---- A: pass, never a switch -------------------------------------------------------------------
{
  const { m, p, mate } = scene(12);
  stick(1, 0); frames(2);
  press(GP.A, true); frame(); press(GP.A, false); frame();
  check('A with the ball: a pass to the team-mate ahead', m.ball.owner !== p && m.ball.lastTouch === p && m.passTarget === mate,
    `owner ${m.ball.owner && m.ball.owner.gi}, target ${m.passTarget && m.passTarget.gi}`);
  const team = m.teams[0];
  check('...and control moves to the receiver by itself, in the tick of the pass (no LB needed)', team.players[team.selected] === mate, `selected ${team.selected}, receiver ${mate.idx}`);
  stick(0, 0);
  let stays = true, got = false;
  for (let i = 0; i < 90 && !got; i++) { frame(); stays = stays && team.players[team.selected] === mate; got = m.ball.owner === mate; }
  check('...and stays on him until he has the ball', stays && got, `stays ${stays}, got it ${got}`);
}
{
  const { m, team, opp } = scene(13);
  takeBall(m, opp.players[3]);
  for (const q of m.players) q.kickCd = 30;
  const sel = team.selected;
  let sw = false;
  press(GP.A, true); frame(); sw = sw || switched(m); press(GP.A, false); frame(); sw = sw || switched(m);
  press(GP.A, true); frame(); sw = sw || switched(m); press(GP.A, false); frame(); sw = sw || switched(m);
  check('A off the ball (the other side has it): no switch', !sw && team.selected === sel, `selected ${sel} -> ${team.selected}`);
  press(GP.LB, true); frame(); sw = switched(m); press(GP.LB, false); frame();
  check('LB off the ball: switches player', sw && team.selected !== sel, `selected ${sel} -> ${team.selected}`);
}

// ---- LB with the ball: nothing ------------------------------------------------------------------
{
  const { m, p } = scene(14);
  stick(1, 0); frames(2);
  press(GP.LB, true); frames(3); press(GP.LB, false); frames(3);
  check('LB with the ball: no pass, no sprint', m.ball.owner === p && !input.slots[0].sprint);
}

// ---- B: a shot; X: the chip ---------------------------------------------------------------------
function shot(btn, seed) {
  const { m, p } = scene(seed);
  stick(1, 0); frames(2);
  press(btn, true);
  let skillHeld = 0;
  for (let i = 0; i < 14; i++) { if (frame().skill) skillHeld++; }
  const charging = p.charging, armed = p.chip;
  press(btn, false);
  let left = false, chip = false, vz = 0;
  for (let i = 0; i < 4 && !left; i++) { frame(); if (m.ball.owner !== p) { left = true; chip = p.cmd.chip; vz = m.ball.vz; } }
  const gg = m.teams[0].giveGo.on;
  frames(6);
  return { charging, armed, left, chip, vz, skillHeld, gg: gg || m.teams[0].giveGo.on, shots: m.shots[0] };
}
{
  const b = shot(GP.B, 15);
  check('B held then let go: a charged shot, not a chip', b.charging && b.left && !b.armed && !b.chip && b.skillHeld === 0, JSON.stringify(b));
  const x = shot(GP.X, 15);
  check('X held then let go: the chip (SKILL + SHOOT), and no one-two after it', x.charging && x.armed && x.left && x.chip && x.vz > b.vz && !x.gg, JSON.stringify(x));
}

// ---- Y: the through-ball -----------------------------------------------------------------------
{
  const { m, team, p, mate } = scene(16);
  stick(1, 0); frames(2);
  press(GP.Y, true); frame();
  const through = p.cmd.through === true, left = m.ball.owner !== p, target = m.passTarget === mate;
  const selY = team.players[team.selected] === mate;
  let skill = 0, gg = false;
  for (let i = 0; i < 8; i++) { if (frame().skill) skill++; gg = gg || team.giveGo.on; }
  press(GP.Y, false);
  for (let i = 0; i < 40; i++) { if (frame().skill) skill++; gg = gg || team.giveGo.on; }
  check('Y with the ball: a through-ball to the man ahead, at once', through && left && target, `through ${through}, left ${left}, target ${target}`);
  check('...and control moves to the receiver by itself', selY);
  check('Y held on and let go later: SKILL is never held (no RUSH KEEPER) and no one-two follows', skill === 0 && !gg, `skill ticks ${skill}, one-two ${gg}`);
}
// ---- defending: X the slide tackle, Y RUSH KEEPER, RT only a sprint -----------------------------
// The other side's player `car` has the ball `gap` px ahead of ours.
function defend(seed, gap) {
  const sc = scene(seed), { m, opp, p } = sc;
  const car = opp.players[3];
  car.x = car.px = p.x + gap; car.y = car.py = p.y;
  takeBall(m, car);
  const b = m.ball;
  b.x = b.px = car.x; b.y = b.py = car.y; b.vx = 0; b.vy = 0;     // (at his feet now, not on its way)
  for (const q of m.players) q.kickCd = 30;
  sc.car = car;
  return sc;
}
const NEAR = PLAYER.tackleTrigger - 8, FAR = PLAYER.tackleTrigger + 40;
{
  const { m, team, p } = defend(17, NEAR);
  const sel = team.selected;
  press(GP.RT, true);
  let slid = false, pressed = false, sprint = false;
  for (let i = 0; i < 4; i++) { const s = frame(); pressed = pressed || s.sprintPressed; sprint = sprint || s.sprint; slid = slid || p.state === PS.SLIDE; }
  press(GP.RT, false); frame();
  check('RT next to their man on the ball: a sprint, never a slide', sprint && !pressed && !slid && team.selected === sel && m.teams[0].players[sel] === p);
}
{
  const { p } = defend(18, NEAR);
  press(GP.X, true);
  let slid = false, shoot = false, skill = false;
  for (let i = 0; i < 4; i++) { const s = frame(); shoot = shoot || s.shoot || s.shootPressed; skill = skill || s.skill || s.skillPressed; slid = slid || p.state === PS.SLIDE; }
  press(GP.X, false); frames(2);
  check('X defending, next to the ball: a slide tackle (no SHOOT, no SKILL)', slid && !shoot && !skill, `slid ${slid}, shoot ${shoot}, skill ${skill}`);
}
{
  const { p } = defend(19, FAR);
  press(GP.X, true);
  let slid = false;
  for (let i = 0; i < 4; i++) { frame(); slid = slid || p.state === PS.SLIDE; }
  press(GP.X, false); frames(2);
  check('X defending, far from the ball: no slide', !slid);
}
{
  // X goes down defending and stays down while his player wins the ball: not a chip, not a shot
  const { m, p } = defend(20, FAR);
  press(GP.X, true); frames(2);
  takeBall(m, p);
  let any = false;
  for (let i = 0; i < 10; i++) { const s = frame(); any = any || s.shoot || s.skill || s.shootPressed || s.skillPressed || p.charging; }
  press(GP.X, false); frames(3);
  const kept = m.ball.owner === p;
  press(GP.X, true); frames(6);
  const again = p.charging && p.chip;
  press(GP.X, false); frames(2);
  check('X held from a tackle through winning the ball: nothing; pressed again it is the chip', !any && kept && again, `any ${any}, kept ${kept}, again ${again}`);
}
{
  // the ball runs loose off our own side (attacking): X is SHOOT held, not a slide
  const { m, p } = scene(21);
  m.ball.owner = null; m.ball.lastTouch = p; m.passTarget = null;
  m.ball.x = m.ball.px = p.x + NEAR; m.ball.vx = 0; m.ball.vy = 0;
  for (const q of m.players) q.kickCd = 30;
  press(GP.X, true);
  const s = frame(), sh = s.shoot, sp = s.sprintPressed, slid = p.state === PS.SLIDE;
  press(GP.X, false); frames(2);
  check('X attacking, the ball loose off our side: SHOOT held (it charges once he has it), no slide', sh && !sp && !slid);
}
{
  const { m, team } = defend(22, FAR);
  const sel = team.selected;
  let held = 0, bad = false, sw = false;
  press(GP.Y, true);
  for (let i = 0; i < 6; i++) { const s = frame(); if (s.skill) held++; bad = bad || s.passPressed || s.pass || s.shoot; sw = sw || switched(m); }
  press(GP.Y, false);
  const after = frame().skill;
  check('Y defending: SKILL held while it is down (RUSH KEEPER), no switch, no pass', held === 6 && !after && !bad && !sw && team.selected === sel, `held ${held}/6, after ${after}`);
  press(GP.RB, true);
  let rb = false;
  for (let i = 0; i < 6; i++) rb = frame().skill || rb;
  press(GP.RB, false); frames(2);
  check('RB defending: SKILL held (RUSH KEEPER) too', rb);
}
{
  // Y's through-ball, still held as the other side takes the ball: the keeper is not called out
  const { m, opp } = scene(23);
  stick(1, 0); frames(2);
  press(GP.Y, true); frame();
  takeBall(m, opp.players[3]);
  let skill = 0;
  for (let i = 0; i < 8; i++) if (frame().skill) skill++;
  press(GP.Y, false); frames(2);
  check('Y held on from a through-ball that is cut out: no RUSH KEEPER', skill === 0, `skill ticks ${skill}`);
}

// ---- RB: SKILL (a tap with the ball is the one-two) --------------------------------------------
{
  const { m, team, p } = scene(24);
  stick(1, 0); frames(2);
  press(GP.RB, true); frames(3); press(GP.RB, false);
  let gg = false;
  for (let i = 0; i < 4; i++) { frame(); gg = gg || team.giveGo.on; }
  check('RB tapped with the ball: the one-two', gg && m.ball.lastTouch === p && team.players[team.selected] === p, `one-two ${gg}`);
}

// ---- RT: sprint; the bumpers do not ------------------------------------------------------------
{
  scene(25);
  press(GP.RT, true); const rt = frame().sprint; press(GP.RT, false); frame();
  press(GP.RB, true); const rb = frame().sprint; press(GP.RB, false); frame();
  press(GP.LB, true); const lb = frame().sprint; press(GP.LB, false); frame();
  press(GP.LT, true); const lt = frame().sprint; press(GP.LT, false); frame();
  check('RT sprints; RB, LB and LT do not', rt && !rb && !lb && !lt, `RT ${rt}, RB ${rb}, LB ${lb}, LT ${lt}`);
}

// ---- no match in open play: A is the plain PASS press (a shoot-out dive), LB nothing -------------
{
  const { m } = scene(26);
  m.state = ST.GOAL; M = null;
  input.padCtx = (k) => { asked.push(k); return padContext(m, input.slots[k]); };
  press(GP.A, true); input.pollPads(); input.tick(); const a = input.slots[0].passPressed;
  press(GP.A, false); input.pollPads(); input.tick();
  press(GP.LB, true); input.pollPads(); input.tick(); const lb = input.slots[0].passPressed;
  press(GP.LB, false); input.pollPads(); input.tick();
  check('a stoppage: A is the PASS press as on the keyboard, LB is nothing', a && !lb);
  input.padCtx = null;
  press(GP.A, true); input.pollPads(); input.tick(); const a2 = input.slots[0].passPressed;
  press(GP.A, false); input.pollPads(); input.tick();
  check('no padCtx set: A is the PASS press', a2);
}

// ---- a menu: B is BACK (and closes the pause menu, as ESC); held on, it is not a shot ----------------
{
  const { UI } = await import('../src/input.js');
  const { p } = scene(27);
  input.padCtx = (k) => padContext(M, input.slots[k]);
  input.endFrame();
  press(GP.B, true); input.pollPads();
  const play = input.take(UI.BACK) || input.take(UI.PAUSE);
  input.tick(); const shoots = input.slots[0].shoot;
  press(GP.B, false); frames(3);
  check('B in play: SHOOT, never BACK', !play && shoots);
  input.padMenu = true; input.endFrame();
  press(GP.B, true); input.pollPads();
  const back = input.take(UI.BACK), pause = input.take(UI.PAUSE);
  input.endFrame(); input.pollPads();
  const again = input.take(UI.BACK);
  input.padMenu = false;                    // the menu closes; B is still down
  let shot = false;
  for (let i = 0; i < 12; i++) { const s = frame(); shot = shot || s.shoot || s.shootPressed || p.charging; }
  press(GP.B, false); frames(2);
  const kept = M.ball.owner === p;
  press(GP.B, true); frames(4); const fresh = p.charging; press(GP.B, false); frames(2);
  check('B in a menu: BACK and PAUSE once per press (as ESC)', back && pause && !again);
  check('B held on as the menu closes: no shot; pressed again it shoots', !shot && kept && fresh, `shot ${shot}, kept ${kept}, fresh ${fresh}`);
  input.padCtx = null;
}

// ---- the sticks pressed in: R3 is RETRY (as R), L3 is MUTE (as M) in a menu only ---------------------
{
  const { UI } = await import('../src/input.js');
  release(); input.pollPads(); input.tick(); input.endFrame();
  const edge = (b, menu) => {
    input.padMenu = menu;
    press(b, true); input.pollPads();
    const first = { retry: input.take(UI.RETRY), mute: input.take(UI.MUTE), back: input.take(UI.BACK), ok: input.take(UI.OK), pause: input.take(UI.PAUSE) };
    input.tick();
    const s = input.slots[0], play = s.pass || s.shoot || s.sprint || s.skill || s.passPressed || s.shootPressed || s.sprintPressed || s.skillPressed;
    input.endFrame(); input.pollPads();                     // still held: no second edge
    const again = input.take(UI.RETRY) || input.take(UI.MUTE);
    press(b, false); input.pollPads(); input.tick(); input.endFrame();
    input.padMenu = false;
    return { ...first, play, again };
  };
  const quiet = (e) => !e.back && !e.ok && !e.pause && !e.play && !e.again;
  const rPlay = edge(GP.R3, false), rMenu = edge(GP.R3, true);
  check('R3 (the right stick pressed in): RETRY once per press, in play and in a menu; nothing else', rPlay.retry && rMenu.retry && !rPlay.mute && !rMenu.mute && quiet(rPlay) && quiet(rMenu), JSON.stringify([rPlay, rMenu]));
  const lPlay = edge(GP.L3, false), lMenu = edge(GP.L3, true);
  check('L3 (the left stick pressed in): MUTE once per press in a menu, nothing in play; never RETRY', lMenu.mute && !lPlay.mute && !lPlay.retry && !lMenu.retry && quiet(lPlay) && quiet(lMenu), JSON.stringify([lPlay, lMenu]));
  const before = input.lastPad; input.lastPad = false;
  const t = edge(GP.LT, true);
  check('LT: nothing (no RETRY, no MUTE), though it counts as a pad press', !t.retry && !t.mute && quiet(t) && input.lastPad === true);
  input.lastPad = before;
  // a pad with only 10 buttons has no sticks to press: no error
  const full = pad.buttons; pad.buttons = full.slice(0, 10);
  let threw = false;
  try { input.pollPads(); input.tick(); input.endFrame(); } catch (e) { threw = true; }
  pad.buttons = full; input.pollPads(); input.tick(); input.endFrame();
  check('a pad with 10 buttons (no stick buttons): polled without an error', !threw);
}

// ---- two players, one pad: it is player 2's, and the context asked is slot 1's -------------------
{
  release(); input.pollPads(); input.tick();
  input.twoPlayer = true; asked.length = 0;
  input.padCtx = (k) => { asked.push(k); return 0; };
  press(GP.B, true); input.pollPads(); input.tick();
  const s0 = input.slots[0].shoot, s1 = input.slots[1].shoot;
  press(GP.B, false); input.pollPads(); input.tick();
  check('2 players, one pad: it drives player 2, and asks for player 2\'s context', !s0 && s1 && asked.length > 0 && asked.every((k) => k === 1), `asked ${asked}`);
  input.twoPlayer = false;
}

// ---- the menus' key hints with a controller in use (src/ui.js padWords) -----------------------------
{
  const U = await import('../src/ui.js');
  const say = (x) => U.padWords(x);
  const off = ['ENTER - NEXT   ESC - BACK', 'ENTER/ESC - BACK'].map(say).join('|');
  U.setPadUi(true);
  const on = [
    ['ENTER - SEE IT   UP/DOWN - CHOOSE', 'A - SEE IT   UP/DOWN - CHOOSE'], ['ESC - BACK', 'B - BACK'], ['ENTER/ESC - BACK', 'A/B - BACK'],
    ['UP/DOWN - CHOOSE   ENTER - NEXT   ESC - BACK', 'UP/DOWN - CHOOSE   A - NEXT   B - BACK'], ['ESC - RESUME', 'B - RESUME'],
    ['ENTER - SELECT   ESC - SAVE, CAREER MENU', 'A - SELECT   B - SAVE, CAREER MENU'], ['DOWN OR ENTER - INTO THE LIST', 'DOWN OR A - INTO THE LIST'],
  ];
  // never changed: words about the keyboard itself, the player's own keys, SHARE (a pad's A cannot share)
  const kept = ['PRESS ENTER OR TAP TO SHARE', 'PRESS ENTER OR TAP IMPORT TO CHOOSE A FILE', 'ENTER CONFIRMS IN MENUS', 'ESC PAUSES AND GOES BACK',
    'TAP ENTER - SHOOT', 'HOLD ENTER - SKIP', 'HOLD SPACE OR ENTER - SKIP', 'ENTER - SHOOT (HOLD TO CHARGE)', 'SHIFT - SPRINT   ENTER - SHOOT',
    'ENTER - SHARE', ': PRESS A KEY - ESC CANCELS', 'ENTER SAVES - BACKSPACE DELETES', 'WASD SPACE ENTER SHIFT L', 'FENWICK DESC - X', 'THE CENTER - X', ''];
  const badOn = on.filter(([a, b]) => say(a) !== b).map(([a]) => a + ' -> ' + say(a)), badKept = kept.filter((x) => say(x) !== x);
  const same = say('ESC - BACK') === say('ESC - BACK');
  U.setPadUi(false);
  check('menu hints: with a controller ENTER reads A and ESC reads B, only where a key is followed by " - " (never the keyboard\'s own words, the player\'s keys or SHARE); with the keyboard nothing changes',
    off === 'ENTER - NEXT   ESC - BACK|ENTER/ESC - BACK' && badOn.length === 0 && badKept.length === 0 && same && say('ESC - BACK') === 'ESC - BACK' && !U.padUi(),
    badOn.concat(badKept).join(' ; ') || 'ok');
}

console.log(`\n${n - fails}/${n} pad checks passed`);
process.exit(fails ? 1 : 0);
