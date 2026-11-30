// The title and menu music (docs/specs/phase6-7a-music.md): two original chiptune pieces as
// score data, and the renderer that turns a piece into samples. src/audio.js plays them; this
// file has no WebAudio in it (it runs under Node too: tools/playtest_music.mjs).
//
// The sound: four chip voices, as on an 8-bit console. No samples, no files.
//   lead   a pulse wave (TITLE 25% duty, MENUS 50%) with a delayed vibrato (MENUS: an echo too)
//   harm   a second pulse: chords as fast arpeggios (the notes joined with +), or broken chords
//   bass   a 4-bit stepped triangle
//   drums  noise: k kick (a falling thump under a noise click), s snare, h closed hat, o open hat
//
// The score format (a small tracker), one object per piece:
//   bpm, bars      4/4 time, 16 steps a bar (a step is a 16th note)
//   voices         each channel's sound: wave ('pulse' | 'tri' | 'noise'), duty, vol, the
//                  envelope (a attack s, d decay time s, s sustain level, r release s), gap (s
//                  of silence before the next note), vib [rate Hz, depth, delay s], echo
//                  [steps, level], arp (s a note of an arpeggio)
//   kit            the drums' levels: { k, s, h, o }
//   chords         named note sets for the arpeggios: $G in a note token
//   patterns       per channel, by name; a pattern is one or more bars, the bars split by |
//                    tones: NOTE:steps tokens (C4, F#5, Bb3; r a rest; A4+C5+E5 an arpeggio;
//                    $G a chord of `chords`); every bar adds up to 16 steps
//                    drums: one character a step (k s h o, or . for nothing), 16 a bar
//   order          per channel, the pattern names in play order; name/X fills the pattern's *
//                  with X (a rhythm on chord X, a bass figure on root X)
// compile() checks it all and throws a plain message naming the piece, channel and pattern.
//
// Rendering: direct synthesis into a Float32Array (deterministic: the same piece at the same
// rate gives the same samples, in a browser or under Node). Every note is an independent grain
// (its own phase and envelope, a few ms of attack and a short release) added into the buffer;
// a tail that runs past the end wraps round to the start, so the buffer loops with no seam.
// The finished buffer is scaled to TARGET_RMS (never past PEAK_MAX). The work comes in slices
// so it can be spread over frames: createRender(piece, rate, out), then renderStep(job, ms)
// once a frame until it returns true (it stops after about `ms` milliseconds).
//
//   TRACK                   NONE 0, TITLE 1, MENU 2 (what main.js asks src/audio.js for)
//   PIECES                  the scores by TRACK (PIECES[TRACK.TITLE] ...)
//   TRACK_LEVEL             each piece's playing level (MENU 3 dB under TITLE)
//   pieceLength(p, rate)    samples in one loop (bars x 16 steps at the tempo)
//   compile(p, rate)        -> { len, rate, events } (throws on a bad score)
//   createRender(p, rate, out?) -> a render job (out: a Float32Array of pieceLength, or made)
//   renderStep(job, ms)     some of the work; true when the buffer is finished
//   renderAll(p, rate)      the whole buffer at once (tests, tools)

export const TRACK = { NONE: 0, TITLE: 1, MENU: 2 };

export const STEPS = 16;               // steps a bar
export const TARGET_RMS = 0.16;        // every finished piece, before its track level
export const PEAK_MAX = 0.9;
const SLICE = 1024;                    // samples of one note rendered between two clock checks
const BLOCK = 32;                      // samples between control updates (arpeggio, vibrato)
const VIB_RAMP = 0.15;                 // s for the vibrato to come in
const DRUM_FADE = 0.003;               // s: every drum hit ends on a short fade
const TAU = Math.PI * 2;

// ---- the pieces -------------------------------------------------------------------------------
// TITLE: G major, 150 bpm, 24 bars (38.4 s): A (the theme), B (a syncopated 3+3+2 bridge on
// the relative minor), A again with a new ending and a turnaround back to the top.
const TITLE = {
  name: 'TITLE', bpm: 150, bars: 24,
  voices: {
    lead: { wave: 'pulse', duty: 0.25, vol: 0.30, a: 0.003, d: 0.12, s: 0.7, r: 0.035, gap: 0.015, vib: [5.5, 0.0045, 0.2] },
    harm: { wave: 'pulse', duty: 0.5, vol: 0.11, a: 0.003, d: 0.08, s: 0.55, r: 0.03, gap: 0.02, arp: 1 / 60 },
    bass: { wave: 'tri', vol: 0.46, a: 0.003, d: 1, s: 1, r: 0.02, gap: 0.025 },
    drums: { wave: 'noise' },
  },
  kit: { k: 0.8, s: 0.42, h: 0.13, o: 0.12 },
  chords: {
    G: 'G4+B4+D5', Bm: 'F#4+B4+D5', C: 'G4+C5+E5', D: 'F#4+A4+D5',
    Em: 'G4+B4+E5', Am: 'A4+C5+E5', D7: 'F#4+A4+C5',
  },
  patterns: {
    lead: {
      A1: 'G4:2 B4:2 D5:3 G5:1 r:2 F#5:2 G5:2 A5:2 | B5:4 A5:2 F#5:2 D5:6 r:2 |' +
          'E5:2 G5:2 E5:2 C5:2 D5:2 E5:2 G5:4 | F#5:4 E5:2 D5:2 A4:6 r:2',
      A2: 'G4:2 B4:2 D5:3 G5:1 r:2 F#5:2 G5:2 A5:2 | B5:4 A5:2 B5:2 D6:6 r:2 |' +
          'C6:2 B5:2 A5:2 G5:2 F#5:2 G5:2 A5:2 F#5:2 | G5:6 r:2 B4:2 D5:2 E5:2 F#5:2',
      B1: 'G5:3 F#5:3 E5:2 r:2 E5:2 F#5:2 G5:2 | E5:3 D5:3 C5:2 r:2 C5:2 D5:2 E5:2 |' +
          'D5:3 E5:3 G5:2 r:2 B5:2 A5:2 G5:2 | A5:6 F#5:2 D5:4 E5:2 F#5:2',
      B2: 'G5:3 F#5:3 E5:2 r:2 E5:2 G5:2 B5:2 | C6:3 B5:3 G5:2 r:2 E5:2 G5:2 C6:2 |' +
          'B5:3 A5:3 E5:2 r:2 C5:2 E5:2 A5:2 | F#5:4 E5:2 D5:2 C5:2 B4:2 A4:2 F#4:2',
      A3: 'G4:2 B4:2 D5:3 G5:1 r:2 F#5:2 G5:2 A5:2 | B5:4 A5:2 B5:2 D6:6 r:2 |' +
          'C6:2 B5:2 A5:2 G5:2 F#5:2 G5:2 A5:2 F#5:2 | G5:4 r:2 D5:2 B4:2 G4:2 A4:2 F#4:2',
    },
    harm: {
      off: 'r:2 $*:2 r:2 $*:2 r:2 $*:2 r:2 $*:2',              // off-beat stabs
      hit: '$*:3 $*:3 $*:2 r:2 $*:2 $*:2 $*:2',                // with the bridge's hits
      offCD: 'r:2 $C:2 r:2 $C:2 r:2 $D:2 r:2 $D:2',
      offGD: 'r:2 $G:2 r:2 $G:2 r:2 $D:2 r:2 $D:2',
    },
    bass: {
      o2: '*2:2 *3:2 *2:2 *3:2 *2:2 *3:2 *2:2 *3:2',          // octaves on the root
      o3: '*3:2 *4:2 *3:2 *4:2 *3:2 *4:2 *3:2 *4:2',
      walkD: 'D3:2 D4:2 D3:2 D4:2 D3:2 C3:2 B2:2 A2:2',
      CD: 'C3:2 C4:2 C3:2 C4:2 D3:2 D4:2 D3:2 D4:2',
      GD: 'G2:2 G3:2 G2:2 G3:2 D3:2 C3:2 B2:2 A2:2',
      hit2: '*2:3 *2:3 *3:2 r:2 *2:2 *3:2 *2:2',
      hit3: '*3:3 *3:3 *4:2 r:2 *3:2 *4:2 *3:2',
      hitD7: 'D3:3 D3:3 D4:2 r:2 C3:2 B2:2 A2:2',
    },
    drums: {
      A: 'k.h.s.h.k.h.s.h.',
      A2: 'k.h.s.h.k.hks.ho',
      B: 'k.hks.kh.hkhs.hh',
      F: 'k.h.s.h.k.s.ssss',
      BF: 'k.hks.kh.hk.ssss',
    },
  },
  order: {
    lead: 'A1 A2 B1 B2 A1 A3',
    harm: 'off/G off/Bm off/C off/D off/G off/Bm offCD off/G ' +
          'hit/Em hit/C hit/G hit/D hit/Em hit/C hit/Am hit/D7 ' +
          'off/G off/Bm off/C off/D off/G off/Bm offCD offGD',
    bass: 'o2/G o2/B o3/C walkD o2/G o2/B CD o2/G ' +
          'hit2/E hit3/C hit2/G hit3/D hit2/E hit3/C hit2/A hitD7 ' +
          'o2/G o2/B o3/C walkD o2/G o2/B CD GD',
    drums: 'A A A A2 A A A F B B B B B B B BF A A A A2 A A A F',
  },
};

// MENUS: E minor (the title's relative minor: the same notes, so a crossfade sits well),
// 100 bpm, 16 bars (38.4 s). A soft square lead with a dotted-8th echo over broken chords,
// the drums only ticking for the first four bars.
const MENU = {
  name: 'MENUS', bpm: 100, bars: 16,
  voices: {
    lead: { wave: 'pulse', duty: 0.5, vol: 0.24, a: 0.006, d: 0.3, s: 0.6, r: 0.08, gap: 0.03, vib: [5, 0.005, 0.25], echo: [3, 0.35] },
    harm: { wave: 'pulse', duty: 0.25, vol: 0.085, a: 0.004, d: 0.15, s: 0.5, r: 0.05, gap: 0.02 },
    bass: { wave: 'tri', vol: 0.44, a: 0.004, d: 1, s: 1, r: 0.03, gap: 0.03 },
    drums: { wave: 'noise' },
  },
  kit: { k: 0.6, s: 0.26, h: 0.08, o: 0.08 },
  chords: {},
  patterns: {
    lead: {
      A1: 'r:4 B4:4 E5:6 D5:2 | E5:6 D5:2 C5:4 B4:4 | r:2 B4:2 D5:4 G5:8 | F#5:6 E5:2 D5:4 A4:4',
      A2: 'r:4 B4:4 E5:6 F#5:2 | G5:6 F#5:2 E5:4 C5:4 | E5:4 D5:2 C5:2 A4:8 | r:4 F#4:2 A4:2 D5:6 r:2',
      B1: 'G5:6 E5:2 C5:4 E5:4 | D5:6 B4:2 G4:4 B4:4 | C5:6 E5:2 A5:4 G5:4 | G5:6 F#5:2 E5:8',
      B2: 'G5:6 E5:2 C5:4 E5:4 | D5:6 G5:2 B5:4 A5:4 | G5:4 E5:4 F#5:4 A5:4 | E5:12 r:4',
    },
    harm: {                                                     // broken chords in 8ths
      Em: 'E4:2 B4:2 G4:2 B4:2 E4:2 B4:2 G4:2 B4:2',
      C: 'C4:2 G4:2 E4:2 G4:2 C4:2 G4:2 E4:2 B4:2',
      G: 'D4:2 B4:2 G4:2 B4:2 D4:2 B4:2 G4:2 B4:2',
      D: 'D4:2 A4:2 F#4:2 A4:2 D4:2 A4:2 F#4:2 A4:2',
      Am: 'C4:2 A4:2 E4:2 A4:2 C4:2 A4:2 E4:2 A4:2',
      AmD: 'C4:2 A4:2 E4:2 A4:2 D4:2 A4:2 F#4:2 A4:2',
    },
    bass: {
      Em: 'E2:6 E2:2 B2:4 E3:4',
      C: 'C3:6 C3:2 G2:4 C3:4',
      G: 'G2:6 G2:2 D3:4 B2:4',
      D: 'D3:6 D3:2 A2:4 F#2:4',
      Dup: 'D3:6 D3:2 A2:4 B2:4',
      Am: 'A2:6 A2:2 E2:4 G2:4',
      AmD: 'A2:6 A2:2 D3:4 F#2:4',
      EmEnd: 'E2:6 E2:2 B2:4 D3:4',
    },
    drums: {
      Q: 'k...h...k...h...',
      G: 'k.h.s.h.k.hks.h.',
      F: 'k.h.s.h.k.h.s.ss',
    },
  },
  order: {
    lead: 'A1 A2 B1 B2',
    harm: 'Em C G D Em C Am D C G Am Em C G AmD Em',
    bass: 'Em C G D Em C Am Dup C G Am Em C G AmD EmEnd',
    drums: 'Q Q Q Q G G G F G G G G G G G F',
  },
};

export const PIECES = [null, TITLE, MENU];
export const TRACK_LEVEL = [0, 1, Math.pow(10, -3 / 20)];

// ---- the score -> events ----------------------------------------------------------------------
const CHANNELS = ['lead', 'harm', 'bass', 'drums'];
const PULSE = 0, TRI = 1, DRUM = 2;
const SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NOTE_RE = /^([A-G])(#|b)?([0-8])$/;

// A note name (C4, F#5, Bb3) -> Hz (A4 = 440); 0 when it is not one.
export function noteFreq(name) {
  const m = NOTE_RE.exec(name);
  if (!m) return 0;
  const midi = 12 * (Number(m[3]) + 1) + SEMI[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// Samples a step, and in one loop.
function stepSamples(piece, rate) { return rate * 60 / piece.bpm / 4; }
export function pieceLength(piece, rate) { return Math.round(piece.bars * STEPS * stepSamples(piece, rate)); }

// The drum kit (the levels are the piece's): times in s, frequencies in Hz.
const KIT = {
  k: { kind: 0, len: 0.2, decay: 0.07, f0: 160, f1: 48, sweep: 0.03, click: 0.3, clickDecay: 0.004 },
  s: { kind: 1, len: 0.18, decay: 0.055, hp: 1200, tone: 190, toneEnd: 140, toneDecay: 0.025, toneLevel: 0.5 },
  h: { kind: 2, len: 0.05, decay: 0.012, hp: 7000 },
  o: { kind: 2, len: 0.25, decay: 0.07, hp: 6000 },
};

// A voice's settings in samples and per-sample factors.
function voiceAt(name, v, rate) {
  const num = (x, lo, hi) => typeof x === 'number' && x >= lo && x <= hi;
  if (!v || (v.wave !== 'pulse' && v.wave !== 'tri') || !num(v.vol, 0, 1) || !num(v.a, 0, 1) || !num(v.d, 0.001, 100) ||
    !num(v.s, 0, 1) || !num(v.r, 0.001, 2) || !num(v.gap, 0, 1) || (v.wave === 'pulse' && !num(v.duty, 0.05, 0.95))) {
    throw new Error(`${name}: a voice needs wave, vol, a, d, s, r and gap (and duty for a pulse)`);
  }
  const vib = Array.isArray(v.vib) ? v.vib : null, echo = Array.isArray(v.echo) ? v.echo : null;
  return {
    type: v.wave === 'tri' ? TRI : PULSE, duty: v.wave === 'tri' ? 0.5 : v.duty, vol: v.vol,
    aN: Math.max(1, Math.round(v.a * rate)), dMul: Math.exp(-1 / (v.d * rate)), sus: v.s,
    relN: Math.max(1, Math.round(v.r * rate)), gapN: Math.round(v.gap * rate),
    vibRate: vib ? vib[0] : 0, vibDepth: vib ? vib[1] : 0, vibDelayN: vib ? Math.round(vib[2] * rate) : 0,
    echoSteps: echo ? echo[0] : 0, echoLevel: echo ? echo[1] : 0,
    arpN: Math.max(BLOCK, Math.round((v.arp || 1 / 60) * rate)),
  };
}

// The piece's events at `rate`: one per note (and per echo) and per drum hit, each starting
// inside the loop; a tail longer than what is left of the loop wraps round.
export function compile(piece, rate) {
  if (!piece || !(piece.bpm >= 40 && piece.bpm <= 300) || !Number.isInteger(piece.bars) || piece.bars < 1) {
    throw new Error('a piece needs a bpm (40-300) and a whole number of bars');
  }
  const P = piece.name || 'piece';
  const stepN = stepSamples(piece, rate), total = piece.bars * STEPS;
  const len = Math.round(total * stepN);
  const at = (s) => Math.round(s * stepN);
  const events = [];
  for (const ch of CHANNELS) {
    const v = piece.voices && piece.voices[ch], seq = piece.order && piece.order[ch];
    if (!v) continue;
    if (typeof seq !== 'string') throw new Error(`${P} ${ch}: no order`);
    const drums = v.wave === 'noise';
    const vp = drums ? null : voiceAt(`${P} ${ch}`, v, rate);
    let step = 0;
    for (const item of seq.trim().split(/\s+/)) {
      const slash = item.indexOf('/');
      const pname = slash < 0 ? item : item.slice(0, slash);
      let text = piece.patterns && piece.patterns[ch] ? piece.patterns[ch][pname] : undefined;
      if (typeof text !== 'string') throw new Error(`${P} ${ch}: no pattern ${pname}`);
      if (slash >= 0) text = text.split('*').join(item.slice(slash + 1));
      for (const bar of text.split('|')) {
        let n = 0;
        if (drums) {
          const cells = bar.replace(/\s+/g, '');
          if (cells.length !== STEPS) throw new Error(`${P} ${ch} ${item}: a bar of ${cells.length} steps, not ${STEPS}`);
          for (let i = 0; i < STEPS; i++) {
            const c = cells[i];
            if (c === '.') continue;
            const kd = KIT[c];
            if (!kd || !(piece.kit && piece.kit[c] >= 0)) throw new Error(`${P} ${ch} ${item}: no drum ${c}`);
            events.push({ type: DRUM, kd, start: at(step + i) % len, total: Math.round(kd.len * rate), vol: piece.kit[c] });
          }
          n = STEPS;
        } else {
          for (const tok of bar.trim().split(/\s+/)) {
            const colon = tok.indexOf(':');
            const what = colon < 0 ? tok : tok.slice(0, colon), dur = colon < 0 ? NaN : Number(tok.slice(colon + 1));
            if (!(Number.isInteger(dur) && dur >= 1)) throw new Error(`${P} ${ch} ${item}: ${tok} needs a length in steps (NOTE:n)`);
            if (what !== 'r') {
              let names = what;
              if (what[0] === '$') {
                names = piece.chords ? piece.chords[what.slice(1)] : undefined;
                if (typeof names !== 'string') throw new Error(`${P} ${ch} ${item}: no chord ${what}`);
              }
              const f = names.split('+').map(noteFreq);
              if (!f.every((x) => x > 0)) throw new Error(`${P} ${ch} ${item}: ${tok} is not a note`);
              const s0 = at(step + n), s1 = at(step + n + dur);
              const gate = Math.max(1, s1 - s0 - vp.gapN);
              const fs = Float64Array.from(f);
              events.push({ type: vp.type, v: vp, start: s0 % len, gate, total: gate + vp.relN, vol: vp.vol, f: fs });
              if (vp.echoSteps > 0) {
                events.push({ type: vp.type, v: vp, start: at(step + n + vp.echoSteps) % len, gate, total: gate + vp.relN, vol: vp.vol * vp.echoLevel, f: fs });
              }
            }
            n += dur;
          }
        }
        if (n !== STEPS) throw new Error(`${P} ${ch} ${item}: a bar of ${n} steps, not ${STEPS}`);
        step += n;
      }
    }
    if (step !== total) throw new Error(`${P} ${ch}: ${step / STEPS} bars, not ${piece.bars}`);
  }
  for (const e of events) if (e.total >= len) throw new Error(`${P}: a note longer than the piece`);
  return { len, rate, events };
}

// ---- synthesis ---------------------------------------------------------------------------------
// The 4-bit stepped triangle: 15 .. 0, 0 .. 15, zero mean.
const TRI_TABLE = new Float64Array(32);
for (let j = 0; j < 32; j++) TRI_TABLE[j] = (j < 16 ? 15 - j : j - 16) / 7.5 - 1;

// polyBLEP: the correction that band-limits a step of +2 at phase 0 (dt: phase per sample).
function blep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}

// A note's state between slices lives in job.s: [0] phase, [1] envelope level, [2] the level
// the release started from; drums: [0] envelope, [1] thump / tone phase, [2] sweep, [3] high-pass
// out, [4] high-pass in, [5] click / tone envelope.
function tone(job, e, k0, k1) {
  const v = e.v, out = job.out, len = job.len, s = job.s, rate = job.rate;
  const pulse = e.type === PULSE, duty = v.duty, dc = 2 * duty - 1, vol = e.vol, gate = e.gate;
  const aN = v.aN, sus = v.sus, dMul = v.dMul, relN = v.relN, fs = e.f, nf = fs.length, arpN = v.arpN;
  let ph = s[0], lvl = s[1], rl = s[2];
  let i = e.start + k0;
  if (i >= len) i -= len;
  let k = k0;
  while (k < k1) {
    const kEnd = Math.min(k1, k + BLOCK);
    // this block's frequency: the arpeggio's note, the vibrato
    let f = nf > 1 ? fs[Math.floor(k / arpN) % nf] : fs[0];
    if (v.vibDepth > 0 && k > v.vibDelayN) {
      const tv = (k - v.vibDelayN) / rate;
      f *= 1 + v.vibDepth * Math.sin(TAU * v.vibRate * tv) * Math.min(1, tv / VIB_RAMP);
    }
    const dt = f / rate;
    for (; k < kEnd; k++) {
      if (k < gate) lvl = k < aN ? k / aN : sus + (lvl - sus) * dMul;
      else {
        if (k === gate) rl = lvl;
        lvl = rl * (1 - (k - gate) / relN);
      }
      let y;
      if (pulse) {
        y = (ph < duty ? 1 : -1) + blep(ph, dt);
        let p2 = ph - duty;
        if (p2 < 0) p2 += 1;
        y -= blep(p2, dt) + dc;
      } else y = TRI_TABLE[(ph * 32) | 0];
      out[i] += y * lvl * vol;
      if (++i === len) i = 0;
      ph += dt;
      if (ph >= 1) ph -= 1;
    }
  }
  s[0] = ph; s[1] = lvl; s[2] = rl;
}

function drum(job, e, k0, k1) {
  const kd = e.kd, out = job.out, len = job.len, s = job.s, rate = job.rate, vol = e.vol, total = e.total;
  const dMul = Math.exp(-1 / (kd.decay * rate)), fadeN = Math.max(1, Math.round(DRUM_FADE * rate));
  let env = s[0], ph = s[1], sw = s[2], hy = s[3], hx = s[4], e2 = s[5];
  let r = job.lfsr;
  let i = e.start + k0;
  if (i >= len) i -= len;
  if (kd.kind === 0) {
    // kick: a sine falling from f0 to f1, and a click of noise
    const swMul = Math.exp(-1 / (kd.sweep * rate)), cMul = Math.exp(-1 / (kd.clickDecay * rate));
    for (let k = k0; k < k1; k++) {
      r = (r >> 1) | (((r ^ (r >> 1)) & 1) << 14);
      let y = Math.sin(TAU * ph) * env + ((r & 1) * 2 - 1) * e2;
      ph += (kd.f1 + sw) / rate;
      if (ph >= 1) ph -= 1;
      sw *= swMul; env *= dMul; e2 *= cMul;
      if (k > total - fadeN) y *= (total - k) / fadeN;
      out[i] += y * vol;
      if (++i === len) i = 0;
    }
  } else {
    // snare (with a short falling tone) and hats: noise through a one-pole high-pass
    const a = 1 / (1 + TAU * kd.hp / rate);
    const snare = kd.kind === 1;
    const tMul = snare ? Math.exp(-1 / (kd.toneDecay * rate)) : 0;
    const fMul = snare ? Math.pow(kd.toneEnd / kd.tone, 1 / total) : 1;
    for (let k = k0; k < k1; k++) {
      r = (r >> 1) | (((r ^ (r >> 1)) & 1) << 14);
      const x = (r & 1) * 2 - 1;
      hy = a * (hy + x - hx); hx = x;
      let y = hy * env;
      env *= dMul;
      if (snare) {
        y += (Math.abs(4 * ph - 2) - 1) * e2 * kd.toneLevel;
        ph += sw / rate;
        if (ph >= 1) ph -= 1;
        sw *= fMul; e2 *= tMul;
      }
      if (k > total - fadeN) y *= (total - k) / fadeN;
      out[i] += y * vol;
      if (++i === len) i = 0;
    }
  }
  job.lfsr = r;
  s[0] = env; s[1] = ph; s[2] = sw; s[3] = hy; s[4] = hx; s[5] = e2;
}

// A note's state at its first sample.
function begin(job, e) {
  const s = job.s;
  s.fill(0);
  if (e.type === TRI) s[0] = 0.25;                    // the triangle starts near zero
  if (e.type === DRUM) {
    s[0] = 1;
    if (e.kd.kind === 0) { s[2] = e.kd.f0 - e.kd.f1; s[5] = e.kd.click; }
    else if (e.kd.kind === 1) { s[1] = 0.25; s[2] = e.kd.tone; s[5] = 1; }
  }
}

// ---- the render job ------------------------------------------------------------------------------
const clock = typeof performance !== 'undefined' && performance.now ? () => performance.now() : () => Date.now();

export function createRender(piece, rate, out) {
  const c = compile(piece, rate);
  if (out === undefined) out = new Float32Array(c.len);
  if (!(out instanceof Float32Array) || out.length !== c.len) throw new Error(`${piece.name}: the buffer must hold ${c.len} samples`);
  return {
    name: piece.name, rate, len: c.len, out, events: c.events,
    stage: c.events.length ? 0 : 1,   // 0 the notes, 1 measuring, 2 scaling, 3 done
    ei: 0, k: 0, pos: 0, s: new Float64Array(8), lfsr: 1,
    peak: 0, sum: 0, nan: 0, rms: 0, scale: 1,
    done: false, frames: 0, ms: 0, maxMs: 0,
  };
}

// One slice of work: SLICE samples of a note, or 64K samples of a measuring / scaling pass.
function slice(job) {
  if (job.stage === 0) {
    const e = job.events[job.ei], k0 = job.k, k1 = Math.min(e.total, k0 + SLICE);
    if (k0 === 0) begin(job, e);
    if (e.type === DRUM) drum(job, e, k0, k1); else tone(job, e, k0, k1);
    job.k = k1;
    if (k1 >= e.total) {
      job.k = 0;
      if (++job.ei === job.events.length) job.stage = 1;
    }
    return;
  }
  const out = job.out, a = job.pos, b = Math.min(job.len, a + 65536);
  if (job.stage === 1) {
    let peak = job.peak, sum = job.sum, nan = job.nan;
    for (let i = a; i < b; i++) {
      const x = out[i];
      if (x !== x) { nan++; out[i] = 0; continue; }
      const m = x < 0 ? -x : x;
      if (m > peak) peak = m;
      sum += x * x;
    }
    job.peak = peak; job.sum = sum; job.nan = nan;
    job.pos = b;
    if (b === job.len) {
      job.rms = Math.sqrt(job.sum / job.len);
      job.scale = job.rms > 0 ? Math.min(TARGET_RMS / job.rms, PEAK_MAX / job.peak) : 1;
      job.stage = 2; job.pos = 0;
    }
    return;
  }
  const sc = job.scale;
  for (let i = a; i < b; i++) out[i] *= sc;
  job.pos = b;
  if (b === job.len) { job.stage = 3; job.done = true; }
}

// Work for about `ms` milliseconds (at least one slice). True when the buffer is finished.
export function renderStep(job, ms) {
  if (job.done) return true;
  const t0 = clock();
  do slice(job); while (!job.done && clock() - t0 < ms);
  const dt = clock() - t0;
  job.frames++; job.ms += dt;
  if (dt > job.maxMs) job.maxMs = dt;
  return job.done;
}

export function renderAll(piece, rate) {
  const job = createRender(piece, rate);
  while (!renderStep(job, 1e9));
  return job.out;
}
