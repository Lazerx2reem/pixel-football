// All sound is synthesized with WebAudio - no samples. The context is created
// lazily on the first key / click / pad press (autoplay policy) and resumed there.

import { AUDIO } from './config.js';

export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.sfx = null;
    this.crowdGain = null;
    this.crowdFilter = null;
    this.noise = null;
    this.muted = false;
    this.excite = 0.5;        // 0..1 crowd excitement currently applied (0.5 first: see D in sim/match.js)
    this.want = 0.5;          // ...and the level asked for; set the field, then call updateCrowd()
    this.excite = 0; this.want = 0;
    this.failed = false;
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
      this.sfx.gain.value = AUDIO.sfx;
      this.sfx.connect(this.master);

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
      src.connect(bp); bp.connect(g); g.connect(this.master);
      src.start(); lfo.start();
      if (ctx.state === 'suspended') ctx.resume();
    } catch (e) {
      this.failed = true; this.ctx = null;
    }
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
    const ctx = this.ctx;
    let t = ctx.currentTime;
    for (let i = 0; i < blasts; i++) {
      const dur = long && i === blasts - 1 ? 0.7 : 0.22;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.2, t + 0.015);
      g.gain.setValueAtTime(0.2, t + dur - 0.04);
      g.gain.linearRampToValueAtTime(0.0001, t + dur);
      const am = ctx.createGain();
      am.gain.value = 0.7;
      const lfo = ctx.createOscillator();
      lfo.type = 'square'; lfo.frequency.value = 34;
      const lg = ctx.createGain(); lg.gain.value = 0.3;
      lfo.connect(lg); lg.connect(am.gain);
      for (const f of [2150, 2420]) {
        const o = ctx.createOscillator();
        o.type = 'sine'; o.frequency.value = f;
        o.connect(am); o.start(t); o.stop(t + dur + 0.02);
      }
      am.connect(g); g.connect(this.sfx);
      lfo.start(t); lfo.stop(t + dur + 0.02);
      t += dur + 0.12;
    }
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
