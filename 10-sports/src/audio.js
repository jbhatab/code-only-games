// Every sound is synthesized with Web Audio: the ball on concrete, rim clangs, the net,
// sneaker squeaks, the crowd, the city, and a boom bap score that grows with the game and
// flips to its own HEATED track. Nothing starts until a tap or key allows audio.

const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);
// i VI III VII in A minor, then the HEATED key up a whole step
const PROG = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
const BASS = [45, 41, 48, 43];

export class Audio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.music = false;
    this.step = 0;
    this.nextT = 0;
    this.intensity = 0;
    this.heat = 0;
    this.hornT = 0;
    this.lastSqueak = 0;
  }

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
    } catch (e) { this.ctx = null; return; }
    const c = this.ctx;
    if (c.state === 'suspended') c.resume().catch(() => {});
    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master.connect(comp); comp.connect(c.destination);
    this.sfx = c.createGain(); this.sfx.gain.value = 0.9; this.sfx.connect(this.master);
    this.mus = c.createGain(); this.mus.gain.value = 0.42; this.mus.connect(this.master);
    this.crowdBus = c.createGain(); this.crowdBus.gain.value = 0.0; this.crowdBus.connect(this.master);
    // noise
    const len = c.sampleRate * 2;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    this.pink = c.createBuffer(1, len, c.sampleRate);
    const pd = this.pink.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      d[i] = w;
      b0 = 0.997 * b0 + w * 0.029591; b1 = 0.985 * b1 + w * 0.032534; b2 = 0.95 * b2 + w * 0.048056;
      pd[i] = (b0 + b1 + b2 + w * 0.05) * 1.4;
    }
    // the crowd bed: pink noise through two formant bands, plus a city rumble
    const src = c.createBufferSource(); src.buffer = this.pink; src.loop = true;
    const f1 = c.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 650; f1.Q.value = 0.9;
    const f2 = c.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 1700; f2.Q.value = 1.4;
    const g2 = c.createGain(); g2.gain.value = 0.5;
    src.connect(f1); src.connect(f2); f2.connect(g2);
    f1.connect(this.crowdBus); g2.connect(this.crowdBus);
    src.start();
    this.crowdF = f1;
    const rum = c.createBufferSource(); rum.buffer = this.pink; rum.loop = true; rum.playbackRate.value = 0.5;
    const rl = c.createBiquadFilter(); rl.type = 'lowpass'; rl.frequency.value = 160;
    const rg = c.createGain(); rg.gain.value = 0.18;
    rum.connect(rl); rl.connect(rg); rg.connect(this.master);
    rum.start();
    this.nextT = c.currentTime + 0.1;
  }

  toggle() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime, 0.05);
  }

  startMusic() { this.music = true; }

  // ------------------------------------------------------------------ building blocks
  env(g, t, a, peak, dec) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
  }
  osc(type, f, t, dur, peak, out, f2, a = 0.004) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur * 0.8);
    const g = c.createGain();
    this.env(g, t, a, peak, dur);
    o.connect(g); g.connect(out || this.sfx);
    o.start(t); o.stop(t + a + dur + 0.05);
    return o;
  }
  noiseHit(t, dur, peak, type, f, q, out, f2, rate = 1) {
    const c = this.ctx;
    const s = c.createBufferSource(); s.buffer = this.noise; s.playbackRate.value = rate;
    const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(f, t); fl.Q.value = q;
    if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + dur);
    const g = c.createGain();
    this.env(g, t, 0.003, peak, dur);
    s.connect(fl); fl.connect(g); g.connect(out || this.sfx);
    s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
  }
  pan(x) {
    const c = this.ctx;
    if (!c.createStereoPanner) return this.sfx;
    const p = c.createStereoPanner();
    p.pan.value = Math.max(-0.8, Math.min(0.8, x / 8));
    p.connect(this.sfx);
    return p;
  }
  get ok() { return this.ctx && this.ctx.state === 'running' && !this.muted; }

  // ------------------------------------------------------------------ sounds
  bounce(amt, x) {
    if (!this.ok) return;
    const t = this.ctx.currentTime, out = this.pan(x);
    const v = Math.min(1, amt / 5);
    this.osc('sine', 150, t, 0.11, 0.55 * v + 0.12, out, 52);
    this.noiseHit(t, 0.035, 0.25 * v + 0.05, 'bandpass', 1100, 1.2, out);
    this.noiseHit(t, 0.015, 0.12 * v, 'highpass', 3500, 0.7, out);
  }
  rim(amt, x) {
    if (!this.ok) return;
    const t = this.ctx.currentTime, out = this.pan(x);
    const v = Math.min(1, amt / 4);
    const parts = [431, 1093, 1727, 2611, 3477];
    parts.forEach((f, i) => this.osc('sine', f * (1 + (Math.random() - 0.5) * 0.01), t, (0.9 - i * 0.12) * (0.5 + v), (0.16 - i * 0.022) * (0.4 + v), out));
    this.noiseHit(t, 0.05, 0.3 * v, 'bandpass', 2200, 2, out);
  }
  board(amt, x) {
    if (!this.ok) return;
    const t = this.ctx.currentTime, out = this.pan(x);
    const v = Math.min(1, amt / 5);
    this.noiseHit(t, 0.12, 0.45 * v, 'bandpass', 380, 1.6, out);
    this.osc('triangle', 210, t, 0.16, 0.3 * v, out, 160);
    this.noiseHit(t + 0.01, 0.2, 0.08 * v, 'bandpass', 2800, 6, out);
  }
  swish(clean) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    this.noiseHit(t, 0.32, clean ? 0.42 : 0.28, 'bandpass', 5200, 1.4, this.sfx, 2600);
    this.noiseHit(t + 0.04, 0.2, 0.15, 'highpass', 6000, 0.5);
  }
  squeak(x) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    if (t - this.lastSqueak < 0.18) return;
    this.lastSqueak = t;
    const c = this.ctx, out = this.pan(x);
    const o = c.createOscillator(); o.type = 'sawtooth';
    const f0 = 1900 + Math.random() * 700;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.linearRampToValueAtTime(f0 * 1.35, t + 0.04);
    o.frequency.linearRampToValueAtTime(f0 * 1.1, t + 0.09);
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2800; bp.Q.value = 6;
    const g = c.createGain(); this.env(g, t, 0.005, 0.09, 0.09);
    o.connect(bp); bp.connect(g); g.connect(out);
    o.start(t); o.stop(t + 0.15);
  }
  whoosh(x, up = 1) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    this.noiseHit(t, 0.2, 0.22, 'bandpass', up > 0 ? 500 : 2400, 2.5, this.pan(x), up > 0 ? 2600 : 600);
  }
  slam() {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    this.osc('sine', 90, t, 0.7, 0.9, this.sfx, 38);
    this.noiseHit(t, 0.45, 0.6, 'lowpass', 900, 0.7, this.sfx, 120);
    this.rim(5, 0);
    this.noiseHit(t + 0.03, 0.4, 0.3, 'bandpass', 4000, 1.2, this.sfx, 2000);
    this.cheer(1);
  }
  thud() {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    this.osc('sine', 120, t, 0.18, 0.35, this.sfx, 45);
    this.noiseHit(t, 0.06, 0.18, 'lowpass', 600, 0.7);
  }
  ui() {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    this.osc('square', 660, t, 0.06, 0.08, this.sfx, 990);
  }
  cheer(level) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const g = this.crowdBus.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0.2 + level * 0.55, t + 0.15);
    g.setTargetAtTime(this.bed || 0.08, t + 0.9 + level, 0.8);
    this.crowdF.frequency.setTargetAtTime(700 + level * 300, t, 0.1);
    this.crowdF.frequency.setTargetAtTime(650, t + 1, 0.5);
  }
  ooh() {
    if (!this.ok) return;
    const c = this.ctx, t = c.currentTime;
    // a crowd vowel: detuned saws through an "oo" then "ah" formant
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 3;
    f.frequency.setValueAtTime(380, t); f.frequency.linearRampToValueAtTime(720, t + 0.6);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.32, t + 0.2); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
    f.connect(g); g.connect(this.sfx);
    for (let i = 0; i < 7; i++) {
      const o = c.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(140 + i * 23 + Math.random() * 10, t);
      o.frequency.linearRampToValueAtTime(170 + i * 25, t + 0.5);
      o.connect(f); o.start(t); o.stop(t + 1.4);
    }
    this.cheer(0.7);
  }
  riser() {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    this.noiseHit(t, 0.7, 0.3, 'bandpass', 300, 3, this.sfx, 5000);
    this.osc('sawtooth', 110, t, 0.7, 0.12, this.sfx, 440, 0.4);
    this.osc('sine', 70, t + 0.6, 0.6, 0.7, this.sfx, 35);
  }
  horn() {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    for (const f of [233, 294]) this.osc('sawtooth', f, t, 1.1, 0.12, this.sfx, null, 0.02);
  }

  // ------------------------------------------------------------------ events
  onEvent(type, d, game) {
    if (!this.ctx) return;
    const b = game.ball;
    switch (type) {
      case 'anim':
        if (d.e === 'dribble') this.bounce(3.2, d.a.pos.x);
        else if (d.e === 'land') this.bounce(2.5, d.a.pos.x);
        else if (d.e === 'stepHard' && Math.random() < 0.12) this.squeak(d.a.pos.x);
        break;
      case 'ball':
        if (d.type === 'bounce') this.bounce(d.amt, b.pos.x);
        else if (d.type === 'rim') this.rim(d.amt, b.pos.x);
        else if (d.type === 'board') this.board(d.amt, b.pos.x);
        else if (d.type === 'net') this.swish(false);
        else if (d.type === 'fence') this.noiseHit(this.ctx.currentTime, 0.25, 0.15 * Math.min(1, d.amt / 4), 'bandpass', 1500, 4);
        else if (d.type === 'pole') this.osc('sine', 180, this.ctx.currentTime, 0.4, 0.2, this.sfx, 150);
        break;
      case 'move':
        this.whoosh(d.a.pos.x, d.kind === 'stepback' ? -1 : 1);
        if (d.kind === 'cross' || d.kind === 'stepback') this.squeak(d.a.pos.x);
        break;
      case 'takeoff': this.squeak(d.a.pos.x); break;
      case 'gather': this.squeak(d.a.pos.x); break;
      case 'shot':
        if (d.rating === 'pure') { const t = this.ctx.currentTime; this.osc('sine', 1318, t, 0.25, 0.12); this.osc('sine', 1975, t + 0.04, 0.3, 0.08); }
        break;
      case 'score':
        if (d.clean && d.shot.kind !== 'dunk') this.swish(true);
        this.cheer(d.pts === 2 ? 0.85 : 0.6);
        if (d.gamePoint) this.horn();
        break;
      case 'slam': this.slam(); break;
      case 'block': this.ooh(); this.board(4, 0); break;
      case 'ankles': this.ooh(); break;
      case 'steal': this.cheer(0.5); this.whoosh(d.a.pos.x); break;
      case 'heated': this.riser(); this.cheer(1); break;
      case 'checkpass': this.bounce(2, d.a.pos.x); break;
      case 'over': this.horn(); this.cheer(1); break;
      case 'turnover': this.osc('square', 330, this.ctx.currentTime, 0.4, 0.07, this.sfx, 220); break;
      default: break;
    }
  }

  // ------------------------------------------------------------------ music
  tick(dt, game) {
    if (!this.ok) return;
    const c = this.ctx;
    // crowd bed follows the game
    const hype = game.heatLook * 0.4 + game.sunset * 0.15;
    this.bed = 0.06 + hype * 0.25 + (game.attract ? -0.02 : 0);
    if (Math.random() < dt * 0.5) this.crowdBus.gain.setTargetAtTime(this.bed, c.currentTime, 1.2);
    // musical state
    let target = game.attract ? 0.25 : (game.phase === 'over' ? 0.35 : 0.75);
    if (game.score[0] >= 9 || game.score[1] >= 9) target = 1;
    this.intensity += (target - this.intensity) * Math.min(1, dt * 0.8);
    const heated = game.athletes[0].heated > 0 || game.athletes[1].heated > 0;
    this.heat += ((heated ? 1 : 0) - this.heat) * Math.min(1, dt * 2);
    const bpm = this.heat > 0.5 ? 100 : 92;
    const stepDur = 60 / bpm / 4;
    if (this.nextT < c.currentTime - 0.2) this.nextT = c.currentTime + 0.05;
    while (this.nextT < c.currentTime + 0.12) {
      this.playStep(this.step, this.nextT, stepDur);
      // swing the off sixteenths
      this.nextT += stepDur * (this.step % 2 === 0 ? 1.16 : 0.84);
      this.step = (this.step + 1) % 64;
    }
  }

  playStep(s, t, sd) {
    const I = this.intensity, H = this.heat > 0.5;
    const bar = Math.floor(s / 16) % 4, st = s % 16;
    const out = this.mus;
    const shift = H ? 2 : 0;
    // drums
    const kick = H ? [0, 3, 6, 8, 10, 14] : [0, 7, 8, 10];
    if (kick.includes(st) && (I > 0.3 || st === 0)) {
      this.osc('sine', H ? 130 : 110, t, H ? 0.32 : 0.22, H ? 0.9 : 0.75, out, 40);
    }
    if ((st === 4 || st === 12) && I > 0.2) {
      this.noiseHit(t, 0.16, H ? 0.5 : 0.38, 'bandpass', 1800, 0.8, out);
      this.osc('triangle', 190, t, 0.08, 0.25, out, 140);
    }
    const hatEvery = H ? 1 : 2;
    if (st % hatEvery === 0 && I > 0.15) {
      const open = st === 14 && !H;
      this.noiseHit(t, open ? 0.14 : 0.03, (st % 4 === 2 ? 0.14 : 0.09) * (H ? 0.9 : 1), 'highpass', 7500, 0.7, out);
      if (H && st === 15 && bar === 3) for (let k = 1; k < 4; k++) this.noiseHit(t + k * sd / 4, 0.02, 0.07, 'highpass', 8000, 0.7, out);
    }
    // bass
    const root = BASS[bar] + shift;
    if (I > 0.35 && (st === 0 || st === 10 || (H && (st === 6 || st === 13)))) {
      const n = st === 10 ? root + 12 : root;
      this.osc(H ? 'sawtooth' : 'triangle', NOTE(n), t, H ? sd * 3 : sd * 2.6, H ? 0.32 : 0.42, out, H ? NOTE(n) * 0.98 : null, 0.008);
      if (H) this.osc('sine', NOTE(n - 12), t, sd * 3, 0.5, out);
    }
    // chord stabs on the off beats
    if ((st === 6 || st === 14 || (H && st === 3)) && I > 0.1) {
      const ch = PROG[bar];
      for (const n of ch) {
        const f = NOTE(n + shift + (H ? 12 : 0));
        const c = this.ctx;
        const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = (Math.random() - 0.5) * 14;
        const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900 + I * 1400 + (H ? 1500 : 0); lp.Q.value = 2;
        const g = c.createGain(); this.env(g, t, 0.005, 0.055, sd * 1.6);
        o.connect(lp); lp.connect(g); g.connect(out);
        o.start(t); o.stop(t + sd * 2);
      }
    }
    // a lead hook late in the game and when HEATED
    if ((I > 0.9 || H) && st % 4 === 2 && (s * 7) % 5 < 3) {
      const scale = [0, 3, 5, 7, 10, 12];
      const n = 69 + shift + scale[(s * 3 + bar) % scale.length];
      this.osc(H ? 'square' : 'triangle', NOTE(n), t, sd * 1.4, H ? 0.06 : 0.08, out, H ? NOTE(n) * 1.03 : null);
    }
  }
}
