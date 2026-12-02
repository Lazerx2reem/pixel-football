// All sound is synthesized with WebAudio - no samples. The context is created
// lazily on the first key / click / pad press (autoplay policy) and resumed there.
//
// The graph: three buses into `master` (M mutes it):
//   music  the MUSIC setting: the title and menu music (two track gains feed it, below)
//   sfx    every effect (kicks, whistles, saves, the goal tune), the EFFECTS setting
//   crowd  the crowd bed (its own swell gain and filter feed it), the CROWD setting
// setVolumes(music, effects, crowd) takes the settings' 0..10 levels; volumeGain maps a level
// to a gain (0 silent, 8 the mix as it always was: AUDIO.sfx for the effects, AUDIO.crowd for
// the crowd). A change ramps the bus gains at once; nothing is rebuilt.
//
// The music (docs/specs/phase6-7a-music.md; the scores and the renderer are src/music.js):
//   setMusic(track) once a frame from main.js: TRACK.TITLE, TRACK.MENU or TRACK.NONE (a match, a
//                  drill). It returns at once unless the wanted track changed or something is
//                  under way (a render, a fade to finish): a compare, no allocation.
//   Each piece is rendered once into an AudioBuffer after the sound unlocks, a few ms a frame
//   while music is wanted (the wanted piece first, then the other; not at MUSIC OFF). It plays
//   as a looping AudioBufferSourceNode into its track gain (TITLE at 1, MENU 3 dB under), into
//   the music bus. Title <-> menus: a crossfade of FADE_X; into a match: a fade-out of FADE_OUT,
//   then the source is stopped; a piece starting from silence (the first time, after a match,
//   MUSIC back on) starts at its beginning with a fade-in of FADE_IN. A piece already playing
//   keeps playing across menu screens. MUSIC OFF stops the sources and starts none. M mutes
//   through `master` and leaves the music alone. No sound (no AudioContext): nothing happens.

import { AUDIO } from './config.js';
import { TRACK, PIECES, TRACK_LEVEL, pieceLength, createRender, renderStep } from './music.js';

export { TRACK };

const RENDER_MS = 3;        // music rendering: ms of work a frame at most (plus one slice)
const RATE_MAX = 48000;     // the music's sample rate: the context's, at most this
const FADE_X = 1;           // s: title <-> menus crossfade
const FADE_OUT = 0.5;       // s: into a match or a drill
const FADE_IN = 0.4;        // s: a piece starting from silence

// A 0..10 volume level -> a gain factor: 0 silent, then 3 dB a step, 1 at level 8 (2 at 10).
export const VOL_REF = 8;
export function volumeGain(v) {
  if (!(v > 0)) return 0;
  const l = v > 10 ? 10 : v;
  return Math.pow(10, (3 * (l - VOL_REF)) / 20);
}
const MUSIC_BASE = 0.5;     // the music bus at level 8 (the default 6 is half of it)

export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.sfx = null;
    this.music = null;          // the music bus
    this.crowd = null;          // the crowd bus (crowdGain -> crowd -> master)
    // the volume levels (settings, 0..10) and the bus gains they give
    this.vol = { music: 6, effects: 8, crowd: 8 };
    this.gains = { music: 0.5, sfx: 0.5, crowd: 0.5 };
    this.crowdGain = null;
    this.crowdFilter = null;
    this.noise = null;
    this.muted = false;
    this.excite = 0.5;        // 0..1 crowd excitement currently applied (0.5 first: see D in sim/match.js)
    this.want = 0.5;          // ...and the level asked for; set the field, then call updateCrowd()
    this.excite = 0; this.want = 0;
    this.failed = false;
    // the music: the wanted track, nothing to do until it changes (setMusic()'s compare), the
    // render under way, and per track (1 TITLE, 2 MENU) its buffer, gain, the source playing,
    // when a fading source is stopped (ctx time; 0 not fading), when it started, and counts
    this.mWant = TRACK.NONE;
    this.mIdle = true;
    this.mJob = null;
    this.mFailed = false;
    this.tracks = [null, newTrack(), newTrack()];
    this._gains();
  }

  // The bus gains for the levels in this.vol.
  _gains() {
    const v = this.vol, g = this.gains;
    g.music = MUSIC_BASE * volumeGain(v.music);
    g.sfx = AUDIO.sfx * volumeGain(v.effects);
    g.crowd = volumeGain(v.crowd);
  }

  // MUSIC / EFFECTS / CROWD levels (0..10) from the settings: applied at once (a short ramp)
  // when the sound is running, else when it starts.
  setVolumes(music, effects, crowd) {
    const v = this.vol;
    v.music = music; v.effects = effects; v.crowd = crowd;
    this._gains();
    this.mIdle = false;           // MUSIC OFF stops the music, back on starts it (next frame)
    if (!this.ctx) return;
    const t = this.ctx.currentTime, g = this.gains;
    this.music.gain.setTargetAtTime(g.music, t, 0.02);
    this.sfx.gain.setTargetAtTime(g.sfx, t, 0.02);
    this.crowd.gain.setTargetAtTime(g.crowd, t, 0.02);
  }

  // Call from a user gesture.
  unlock() {
    if (this.failed) return;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { this.failed = true; return; }
    try {
      const ctx = this.ctx = new AC();
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : AUDIO.master;
      this.master.connect(ctx.destination);
      this.sfx = ctx.createGain();
      this.sfx.gain.value = this.gains.sfx;
      this.sfx.connect(this.master);
      this.music = ctx.createGain();
      this.music.gain.value = this.gains.music;
      this.music.connect(this.master);
      this.crowd = ctx.createGain();
      this.crowd.gain.value = this.gains.crowd;
      this.crowd.connect(this.master);

      // 2 s of noise, shared by the crowd bed and every percussive sound.
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        // cheap pink-ish filter
        b0 = 0.99765 * b0 + w * 0.0990460; b1 = 0.96300 * b1 + w * 0.2965164; b2 = 0.57000 * b2 + w * 1.0526913;
        d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.22;
      }
      this.noise = buf;

      // Crowd loop: noise -> band-pass -> slow wobble.
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      const bp = this.crowdFilter = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = 520; bp.Q.value = 0.6;
      const g = this.crowdGain = ctx.createGain();
      g.gain.value = AUDIO.crowd;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.23;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = AUDIO.crowd * 0.35;
      lfo.connect(lfoGain); lfoGain.connect(g.gain);
      src.connect(bp); bp.connect(g); g.connect(this.crowd);
      src.start(); lfo.start();

      // the music's two track gains (silent until a piece plays)
      for (let k = 1; k <= 2; k++) {
        const tg = ctx.createGain();
        tg.gain.value = 0;
        tg.connect(this.music);
        this.tracks[k].gain = tg;
      }
      this.mIdle = false;
      if (ctx.state === 'suspended') ctx.resume();
    } catch (e) {
      this.failed = true; this.ctx = null;
    }
  }

  // ---- music ---------------------------------------------------------------------------------
  // Once a frame: the track the screen wants (TRACK.*). Only acts when it changes or while
  // something is under way.
  setMusic(want) {
    if (want === this.mWant && this.mIdle) return;
    this.mWant = want;
    this.mIdle = this._musicStep(want);
  }

  // The work for `want` now; true when nothing is left to do until the next change.
  _musicStep(want) {
    const ctx = this.ctx;
    if (ctx === null || this.mFailed) return true;
    const on = this.vol.music > 0, live = ctx.state === 'running', t = ctx.currentTime;
    let busy = false;
    // the pieces not wanted fade out, then stop (at once when nothing can be heard anyway)
    for (let k = 1; k <= 2; k++) {
      const tr = this.tracks[k];
      if (tr.src === null) continue;
      if (!on) { this._stop(tr, t + 0.1); continue; }     // the bus is ramping to 0 already
      if (k === want) {
        // wanted again while it was fading out: it carries on
        if (tr.stopAt !== 0) { ramp(tr.gain.gain, TRACK_LEVEL[k], t, FADE_X); tr.stopAt = 0; }
        continue;
      }
      if (tr.stopAt === 0) {
        if (!live) { this._stop(tr, t); continue; }
        const f = want === TRACK.NONE ? FADE_OUT : FADE_X;
        ramp(tr.gain.gain, 0, t, f);
        tr.stopAt = t + f;
        busy = true;
      } else if (t >= tr.stopAt || !live) this._stop(tr, t);
      else busy = true;
    }
    if (want === TRACK.NONE || !on) return !busy;
    // the wanted piece: started from its beginning (a crossfade while the other fades out)
    const tr = this.tracks[want];
    if (tr.src === null) {
      if (tr.buf !== null) this._start(want, t, this.tracks[3 - want].src !== null ? FADE_X : FADE_IN);
      else busy = true;
    }
    // rendering, only while music is wanted: the wanted piece first, then the other
    if (this.tracks[1].buf === null || this.tracks[2].buf === null) {
      this._render(want);
      busy = true;
    }
    return !busy;
  }

  _start(k, t, fade) {
    const tr = this.tracks[k];
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = tr.buf;
      src.loop = true;
      src.connect(tr.gain);
      const g = tr.gain.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(0, t);
      g.linearRampToValueAtTime(TRACK_LEVEL[k], t + fade);
      src.start(t);
      tr.src = src; tr.stopAt = 0; tr.t0 = t; tr.starts++;
    } catch (e) { this.mFailed = true; }
  }

  _stop(tr, when) {
    try { tr.src.stop(when); } catch (e) { /* already stopped */ }
    tr.src = null; tr.stopAt = 0; tr.stops++;
  }

  // Some of the rendering (about RENDER_MS); the finished buffer goes to its track.
  _render(want) {
    try {
      if (this.mJob === null) {
        const k = this.tracks[want].buf === null ? want : 3 - want;
        const rate = Math.min(this.ctx.sampleRate, RATE_MAX);
        const buf = this.ctx.createBuffer(1, pieceLength(PIECES[k], rate), rate);
        this.mJob = { k, buf, job: createRender(PIECES[k], rate, buf.getChannelData(0)) };
      }
      const j = this.mJob;
      if (renderStep(j.job, RENDER_MS)) {
        const tr = this.tracks[j.k];
        tr.buf = j.buf;
        tr.render = { frames: j.job.frames, ms: j.job.ms, maxMs: j.job.maxMs, rms: j.job.rms * j.job.scale, scale: j.job.scale, nan: j.job.nan };
        this.mJob = null;
      }
    } catch (e) {
      this.mFailed = true; this.mJob = null;
    }
  }

  // The music's state, for the tests (?debug: __pf.music()). Allocates; never per frame.
  musicState() {
    const ctx = this.ctx, T = this.tracks;
    let playing = TRACK.NONE;
    for (let k = 1; k <= 2; k++) if (T[k].src !== null && T[k].stopAt === 0) playing = k;
    const one = (k) => {
      const tr = T[k];
      return {
        rendered: tr.buf !== null, len: tr.buf ? tr.buf.length : 0, rate: tr.buf ? tr.buf.sampleRate : 0,
        gain: tr.gain ? tr.gain.gain.value : null, level: TRACK_LEVEL[k], src: tr.src !== null, fading: tr.stopAt !== 0,
        starts: tr.starts, stops: tr.stops, pos: tr.src !== null && ctx ? ctx.currentTime - tr.t0 : -1,
        render: tr.render ? Object.assign({}, tr.render) : null,
      };
    };
    return {
      want: this.mWant, playing, idle: this.mIdle, failed: this.mFailed, ctx: !!ctx, state: ctx ? ctx.state : '',
      time: ctx ? ctx.currentTime : 0, rendering: this.mJob ? this.mJob.k : 0, title: one(1), menu: one(2),
    };
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : AUDIO.master, this.ctx.currentTime, 0.02);
    return this.muted;
  }

  // Crowd swells with excitement (0 calm .. 1 goal).
  updateCrowd() {
    const v = this.want;
    if (!this.ctx || Math.abs(v - this.excite) < 0.04) return;
    this.excite = v;
    const t = this.ctx.currentTime;
    this.crowdGain.gain.setTargetAtTime(AUDIO.crowd * (1 + v * 2.6), t, 0.25);
    this.crowdFilter.frequency.setTargetAtTime(520 + v * 900, t, 0.3);
  }

  _tone(type, f0, f1, dur, vol, delay) {
    const ctx = this.ctx, t = ctx.currentTime + (delay || 0);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.sfx);
    o.start(t); o.stop(t + dur + 0.02);
  }

  _noise(freq, q, dur, vol, delay, type) {
    const ctx = this.ctx, t = ctx.currentTime + (delay || 0);
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type || 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.sfx);
    s.start(t, Math.random() * 1.5, dur + 0.05);
  }

  kick(power) {           // power: ball speed px/s
    if (!this.ctx) return;
    const p = Math.min(1, power / 320);
    this._tone('sine', 150 + p * 60, 48, 0.11, 0.5 + p * 0.4);
    this._noise(1700, 0.8, 0.045, 0.25 + p * 0.3);
  }

  bounce(v) {
    if (!this.ctx) return;
    this._tone('sine', 120, 60, 0.07, Math.min(0.4, v / 400));
  }

  post() {
    if (!this.ctx) return;
    this._tone('triangle', 880, 860, 0.3, 0.3);
    this._tone('sine', 1320, 1300, 0.22, 0.15);
  }

  tackle() {
    if (!this.ctx) return;
    this._noise(900, 0.5, 0.22, 0.3, 0, 'highpass');
  }

  steal() {
    if (!this.ctx) return;
    this._noise(2400, 1.2, 0.05, 0.3);
    this._tone('square', 220, 160, 0.05, 0.08);
  }

  save() {
    if (!this.ctx) return;
    this._tone('sine', 100, 50, 0.14, 0.6);
    this._noise(600, 0.7, 0.1, 0.3);
  }

  blip(hi) {
    if (!this.ctx) return;
    this._tone('square', hi ? 880 : 660, hi ? 1320 : 660, 0.06, 0.12);
  }

  // Referee's pea whistle: two close tones with a fast warble.
  whistle(blasts, long) {
    if (!this.ctx) return;
    let t = this.ctx.currentTime;
    for (let i = 0; i < blasts; i++) {
      const dur = long && i === blasts - 1 ? 0.7 : 0.22;
      this._blast(t, dur, 2150, 2420, 0.2, 0.015, 34);
      t += dur + 0.12;
    }
  }

  // A foul (EV.FOUL): one sharp blast, higher, louder and harder at the start, warbling faster.
  foul() {
    if (!this.ctx) return;
    this._blast(this.ctx.currentTime, 0.34, 2480, 2790, 0.26, 0.004, 46);
  }

  _blast(t, dur, f0, f1, peak, attack, warble) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, t + dur - 0.04);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    const am = ctx.createGain();
    am.gain.value = 0.7;
    const lfo = ctx.createOscillator();
    lfo.type = 'square'; lfo.frequency.value = warble;
    const lg = ctx.createGain(); lg.gain.value = 0.3;
    lfo.connect(lg); lg.connect(am.gain);
    for (let k = 0; k < 2; k++) {
      const o = ctx.createOscillator();
      o.type = 'sine'; o.frequency.value = k === 0 ? f0 : f1;
      o.connect(am); o.start(t); o.stop(t + dur + 0.02);
    }
    am.connect(g); g.connect(this.sfx);
    lfo.start(t); lfo.stop(t + dur + 0.02);
  }

  goal() {
    if (!this.ctx) return;
    // Rising arpeggio with a held top note.
    const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5, 1318.5];
    for (let i = 0; i < notes.length; i++) {
      const last = i === notes.length - 1;
      this._tone('square', notes[i], notes[i], last ? 0.55 : 0.12, 0.13, 0.25 + i * 0.1);
      this._tone('triangle', notes[i] / 2, notes[i] / 2, last ? 0.55 : 0.12, 0.16, 0.25 + i * 0.1);
    }
    this._noise(800, 0.4, 1.6, 0.5, 0, 'bandpass');     // roar
  }
}

// A music track's playing state (one per piece, made once).
function newTrack() {
  const tr = { buf: null, gain: null, src: null, stopAt: 0.5, t0: 0.5, starts: 0, stops: 0, render: null };
  tr.stopAt = 0; tr.t0 = 0;          // born fractional (doubles), as in sim/match.js
  return tr;
}

// A gain from where it is now to v, in a straight line over f seconds.
function ramp(p, v, t, f) {
  p.cancelScheduledValues(t);
  p.setValueAtTime(p.value, t);
  p.linearRampToValueAtTime(v, t + f);
}
