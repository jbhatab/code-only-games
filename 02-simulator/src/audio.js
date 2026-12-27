// Every sound is synthesized here with Web Audio: rain, boiling, knife, pours, slurps, coins, the
// regulars' babble and a small night market band that speeds up with the rush.

import { REGULARS, WAVES } from './data.js';

const PENTA = [0, 2, 4, 7, 9];
const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

export class Audio {
  constructor(sim) {
    this.sim = sim;
    this.muted = false;
    try { const v = localStorage.getItem('lanternbroth.mute'); this.muted = v === '1'; } catch (e) { /* storage may be blocked */ }
    this.ctx = null;
    this.ready = false;
    this.nextBeat = 0; this.beat = 0; this.bar = 0;
    this.pourOn = 0;
    this.boilT = 0;
    this.lastVoice = 0;
    this.chopN = 0;
  }

  // must be called inside a user gesture
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    let ctx;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
    } catch (e) { return; }
    this.ctx = ctx;
    try { this.build(); this.ready = true; } catch (e) { this.ready = false; }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  build() {
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master.connect(comp); comp.connect(c.destination);
    this.sfx = c.createGain(); this.sfx.gain.value = 0.8; this.sfx.connect(this.master);
    this.music = c.createGain(); this.music.gain.value = 0.32; this.music.connect(this.master);
    this.amb = c.createGain(); this.amb.gain.value = 0.5; this.amb.connect(this.master);
    // a small room: short feedback delay as a cheap reverb for the music and voices
    this.verb = c.createGain(); this.verb.gain.value = 0.25;
    const d1 = c.createDelay(0.5), d2 = c.createDelay(0.5), fb = c.createGain(), lp = c.createBiquadFilter();
    d1.delayTime.value = 0.137; d2.delayTime.value = 0.211; fb.gain.value = 0.38; lp.type = 'lowpass'; lp.frequency.value = 2400;
    this.verb.connect(d1); d1.connect(lp); lp.connect(d2); d2.connect(fb); fb.connect(d1); d2.connect(this.master);
    // shared noise buffer
    const len = c.sampleRate * 2;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const ch = this.noise.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0526;
      ch[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    }
    // rain: two looping noise beds, one hissing, one pattering on the roof
    this.rainHiss = this.loopNoise(3200, 'highpass', 0.0);
    this.rainLow = this.loopNoise(500, 'lowpass', 0.0);
    this.boilBed = this.loopNoise(900, 'bandpass', 0.0, 2.5);
    this.pour = this.loopNoise(1400, 'bandpass', 0.0, 3);
    this.nextBeat = c.currentTime + 0.1;
  }

  loopNoise(freq, type, gain, q = 0.7) {
    const c = this.ctx;
    const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.value = gain;
    src.connect(f); f.connect(g); g.connect(this.amb);
    src.start();
    return { src, f, g };
  }

  toggle() {
    this.muted = !this.muted;
    try { localStorage.setItem('lanternbroth.mute', this.muted ? '1' : '0'); } catch (e) { /* ignore */ }
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.9, this.ctx.currentTime, 0.05);
    return this.muted;
  }

  ok() { return this.ready && !this.muted && this.ctx.state === 'running'; }

  // ---------- small instruments ----------
  tone(f, t, dur, { type = 'sine', vol = 0.2, attack = 0.004, slide = 0, out = null, detune = 0 } = {}) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); o.detune.value = detune;
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, f * slide), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(out || this.sfx);
    o.start(t); o.stop(t + dur + 0.02);
    return g;
  }
  burst(t, dur, freq, { type = 'bandpass', q = 1, vol = 0.3, sweep = 0, out = null, attack = 0.002 } = {}) {
    const c = this.ctx;
    const s = c.createBufferSource(); s.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * sweep), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(out || this.sfx);
    s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.02);
  }
  bubble(t, f, vol = 0.08) { this.tone(f, t, 0.07, { vol, slide: 1.9, attack: 0.002 }); }
  clink(t, f, vol = 0.12) {
    this.tone(f, t, 0.35, { vol, attack: 0.001 });
    this.tone(f * 2.76, t, 0.18, { vol: vol * 0.5, attack: 0.001 });
    this.tone(f * 5.4, t, 0.08, { vol: vol * 0.25, attack: 0.001 });
  }
  coin(t, k = 0) {
    const f = 2200 + k * 180 + Math.random() * 120;
    this.tone(f, t, 0.16, { vol: 0.07, attack: 0.001, type: 'triangle' });
    this.tone(f * 1.5, t + 0.03, 0.14, { vol: 0.045, attack: 0.001 });
  }
  chime(t, notes, step = 0.07, vol = 0.09) {
    notes.forEach((n, i) => {
      const f = midi(n);
      this.tone(f, t + i * step, 0.7, { vol, type: 'sine', attack: 0.003, out: this.sfx });
      this.tone(f * 2, t + i * step, 0.35, { vol: vol * 0.3, attack: 0.003 });
      const g = this.tone(f, t + i * step, 0.9, { vol: vol * 0.4, attack: 0.003, out: this.verb });
      void g;
    });
  }
  // a regular's babble: a few syllables through two formant filters
  voice(t, pitch, n = 3, mood = 0) {
    const c = this.ctx;
    for (let i = 0; i < n; i++) {
      const tt = t + i * (0.085 + Math.random() * 0.04);
      const base = 180 * pitch * (1 + (Math.random() - 0.5) * 0.25) * (mood < 0 ? 0.85 : 1);
      const o = c.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(base, tt);
      o.frequency.exponentialRampToValueAtTime(base * (mood > 0 ? 1.25 : mood < 0 ? 0.8 : 1.05), tt + 0.08);
      const f1 = c.createBiquadFilter(); f1.type = 'bandpass'; f1.Q.value = 6;
      const f2 = c.createBiquadFilter(); f2.type = 'bandpass'; f2.Q.value = 8;
      const vow = [[700, 1200], [400, 2000], [300, 900], [600, 1700], [500, 1000]][Math.floor(Math.random() * 5)];
      f1.frequency.value = vow[0] * (0.8 + pitch * 0.2); f2.frequency.value = vow[1] * (0.8 + pitch * 0.2);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, tt); g.gain.exponentialRampToValueAtTime(0.16, tt + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.075);
      o.connect(f1); o.connect(f2); f1.connect(g); f2.connect(g); g.connect(this.sfx); g.connect(this.verb);
      o.start(tt); o.stop(tt + 0.09);
    }
  }
  voiceOf(i) { const d = REGULARS[i]; return d ? d.voice || 1 : 1; }

  // ---------- events ----------
  onEvent(e) {
    if (!this.ok()) return;
    const t = this.ctx.currentTime + 0.005;
    const r = Math.random;
    switch (e.type) {
      case 'grab': {
        const k = e.s;
        if (k === 'basket' || k === 'ladle') this.tone(260 + r() * 30, t, 0.06, { vol: 0.08, type: 'triangle' });
        else if (k === 'knife') this.tone(1900, t, 0.08, { vol: 0.04, type: 'triangle' });
        else if (k === 'bowl') this.clink(t, 1180 + r() * 60, 0.06);
        else this.burst(t, 0.05, 1800, { vol: 0.12, q: 1.5 });
        break;
      }
      case 'drop': if (e.a === 0) this.tone(220, t, 0.08, { vol: 0.05, type: 'triangle' }); break;
      case 'plop': this.burst(t, 0.18, 900, { vol: 0.3, sweep: 0.4, q: 2 }); this.bubble(t + 0.03, 300); this.bubble(t + 0.09, 420); break;
      case 'liftBasket': for (let i = 0; i < 6; i++) this.burst(t + i * 0.035 + r() * 0.02, 0.05, 2000 + r() * 1500, { vol: 0.1, q: 3 }); break;
      case 'shake': this.burst(t, 0.08, 1500 + r() * 600, { vol: 0.14, q: 2 }); break;
      case 'drain': this.chime(t + 0.02, [84], 0, 0.04); break;
      case 'noodlesIn': this.burst(t, 0.16, 700, { vol: 0.3, sweep: 0.5, q: 1.5 }); this.bubble(t + 0.05, 500, 0.05); break;
      case 'scoop': this.burst(t, 0.22, 500, { vol: 0.2, sweep: 3, q: 2 }); break;
      case 'chop': {
        this.chopN++;
        const p = 1 + (this.chopN % 3) * 0.06;
        this.burst(t, 0.045, 2600 * p, { vol: 0.35, q: 1.2 });
        this.tone(140 * p, t, 0.06, { vol: 0.22, slide: 0.6, attack: 0.001 });
        break;
      }
      case 'topping': {
        const k = e.s;
        if (k === 'chili') this.burst(t, 0.2, 1200, { vol: 0.12, q: 4, sweep: 0.6 });
        else if (k === 'scallion') for (let i = 0; i < 4; i++) this.burst(t + i * 0.03, 0.03, 3500, { vol: 0.08, q: 2 });
        else { this.burst(t, 0.05, 900, { vol: 0.18, q: 1.2 }); this.tone(660 + r() * 60, t + 0.02, 0.12, { vol: 0.05 }); }
        break;
      }
      case 'serve': {
        this.clink(t, 990, 0.1);
        const v = e.ref ? this.voiceOf(e.ref.idx) : 1;
        if (e.s === 'perfect') { this.chime(t + 0.08, [72, 76, 79, 84], 0.07, 0.08); this.voice(t + 0.25, v, 3, 1); }
        else if (e.s === 'good') { this.chime(t + 0.08, [72, 76, 79], 0.08, 0.06); this.voice(t + 0.25, v, 2, 1); }
        else this.voice(t + 0.15, v, 2, 0);
        break;
      }
      case 'coins': { const n = Math.min(8, 2 + Math.round(e.b / 2)); for (let i = 0; i < n; i++) this.coin(t + 0.35 + i * 0.05, i); break; }
      case 'slurp': {
        const c = this.ctx;
        const s = c.createBufferSource(); s.buffer = this.noise;
        const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 5;
        f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(2200, t + 0.28);
        const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
        s.connect(f); f.connect(g); g.connect(this.sfx); s.start(t, r()); s.stop(t + 0.32);
        break;
      }
      case 'talk': case 'arrive': {
        if (t - this.lastVoice < 0.25) break;
        this.lastVoice = t;
        const v = this.voiceOf(e.a);
        if (e.type === 'arrive') this.tone(1400, t, 0.25, { vol: 0.02, type: 'sine' });
        else this.voice(t, v, 2 + Math.floor(r() * 3), e.s === 'angry' ? -1 : e.s === 'happy' ? 1 : 0);
        break;
      }
      case 'storm': {
        const v = this.voiceOf(e.a);
        this.voice(t, v, 4, -1);
        this.tone(110, t + 0.3, 0.6, { vol: 0.18, slide: 0.5, type: 'triangle' });
        break;
      }
      case 'lanternOut': this.burst(t + 0.4, 0.5, 600, { vol: 0.25, sweep: 0.2, q: 0.8 }); this.tone(330, t + 0.45, 0.8, { vol: 0.06, slide: 0.7 }); break;
      case 'relight': this.burst(t, 0.3, 300, { vol: 0.15, sweep: 6, q: 1 }); this.chime(t + 0.15, [67, 71, 74, 79], 0.06, 0.07); break;
      case 'refuse': case 'invalid': case 'cancel': this.tone(150, t, 0.14, { vol: 0.12, type: 'square', slide: 0.8 }); this.tone(110, t + 0.08, 0.14, { vol: 0.08, type: 'square' }); break;
      case 'ready': this.chime(t, [88], 0, 0.05); break;
      case 'overcook': this.tone(300, t, 0.25, { vol: 0.08, type: 'sawtooth', slide: 0.7 }); break;
      case 'bell': this.clink(t, 1760, 0.08); this.clink(t + 0.12, 1760, 0.05); break;
      case 'dump': this.burst(t, 0.3, 400, { vol: 0.25, sweep: 0.4, q: 1 }); break;
      case 'tea': this.burst(t, 0.4, 1100, { vol: 0.12, q: 4 }); this.voice(t + 0.3, this.voiceOf(e.a), 2, 1); break;
      case 'bowlPop': this.tone(520, t, 0.08, { vol: 0.05, slide: 1.4 }); break;
      case 'queueLeave': this.voice(t, 0.9, 2, -1); break;
      case 'thunder': this.burst(t, 2.2, 160, { type: 'lowpass', vol: 0.5, sweep: 0.4, q: 0.5, attack: 0.05 }); this.burst(t + 0.05, 0.4, 1200, { vol: 0.15, sweep: 0.3 }); break;
      case 'waveStart': this.clink(t, 523, 0.1); this.clink(t + 0.2, 659, 0.08); this.clink(t + 0.4, 784, 0.08); break;
      case 'waveEnd': this.chime(t, [72, 79, 84, 88], 0.1, 0.07); break;
      case 'closing': if (e.s === 'win') this.chime(t, [60, 64, 67, 72, 76, 79, 84], 0.09, 0.07); else this.chime(t, [67, 63, 60, 55], 0.18, 0.07); break;
      default: break;
    }
  }

  coinTick() { if (this.ok()) this.coin(this.ctx.currentTime, 3); }
  buy() { if (!this.ok()) return; const t = this.ctx.currentTime; this.coin(t); this.coin(t + 0.05, 2); this.chime(t + 0.08, [76, 83], 0.06, 0.07); }
  nope() { if (!this.ok()) return; const t = this.ctx.currentTime; this.tone(160, t, 0.12, { vol: 0.1, type: 'square' }); }

  // ---------- continuous beds and the band ----------
  tick(dt) {
    if (!this.ready || !this.ctx || this.ctx.state !== 'running') return;
    const c = this.ctx, sim = this.sim, t = c.currentTime;
    const rain = sim.rain;
    this.rainHiss.g.gain.setTargetAtTime(0.05 + rain * 0.14, t, 0.3);
    this.rainLow.g.gain.setTargetAtTime(0.06 + rain * 0.2, t, 0.3);
    // boiling: a bed plus random bubbles
    const playing = sim.phase === 'play';
    this.boilBed.g.gain.setTargetAtTime(playing ? 0.05 : 0.02, t, 0.4);
    this.boilT -= dt;
    if (this.boilT <= 0 && !this.muted) { this.boilT = 0.05 + Math.random() * 0.18; this.bubble(t, 180 + Math.random() * 260, 0.025); }
    // the pour stream
    const pour = sim.pourSound || 0;
    this.pour.g.gain.setTargetAtTime(pour ? 0.22 : 0, t, 0.04);
    this.pour.f.frequency.setTargetAtTime(pour === 2 ? 2200 : 1100 + Math.sin(t * 9) * 200, t, 0.05);
    // the band
    this.musicTick(t);
  }

  musicTick(now) {
    const sim = this.sim;
    const playing = sim.phase === 'play';
    const w = WAVES[Math.min(sim.wave, WAVES.length - 1)] || WAVES[0];
    // intensity: calm at the title and on breaks, faster in the rushes
    let inten = 0.2;
    if (playing && sim.sub === 'wave') inten = [0.45, 0.75, 1.0, 0.6][Math.min(3, sim.wave)];
    if (playing && sim.sub === 'break') inten = 0.25;
    if (sim.phase === 'over') inten = 0.15;
    const danger = playing && sim.lanterns <= 2 ? 1 : 0;
    const bpm = 76 + inten * 22;
    const spb = 60 / bpm / 2; // eighth notes
    if (this.nextBeat < now - 0.5) this.nextBeat = now + 0.05;
    while (this.nextBeat < now + 0.12) {
      this.playStep(this.nextBeat, this.beat, inten, danger, spb);
      this.nextBeat += spb * (this.beat % 2 === 0 ? 1.08 : 0.92); // a lazy swing
      this.beat++;
    }
    void w;
  }

  playStep(t, b, inten, danger, spb) {
    const step = b % 16, bar = Math.floor(b / 16);
    const prog = danger ? [[57, 60, 64], [53, 57, 60], [55, 59, 62], [52, 55, 59]] : [[57, 60, 64, 67], [53, 57, 60, 64], [50, 53, 57, 60], [55, 59, 62, 65]];
    const chord = prog[bar % 4];
    const M = this.music;
    // soft electric piano on the downbeats
    if (step === 0 || (step === 10 && inten > 0.5)) {
      for (const n of chord) {
        this.tone(midi(n), t, spb * 7, { vol: 0.05, type: 'sine', attack: 0.02, out: M });
        this.tone(midi(n) * 2, t, spb * 3, { vol: 0.012, type: 'triangle', attack: 0.01, out: M });
      }
    }
    // bass
    if (inten > 0.4 && (step === 0 || step === 6 || step === 8 || (step === 14 && inten > 0.7))) {
      this.tone(midi(chord[0] - 24), t, spb * 1.6, { vol: 0.14, type: 'triangle', attack: 0.01, out: M });
    }
    // koto-like plucked melody from the pentatonic scale
    const dens = 0.18 + inten * 0.45;
    const h = Math.sin(b * 12.9898 + bar * 78.233) * 43758.5453;
    const rnd = h - Math.floor(h);
    if ((step % 2 === 0 || inten > 0.7) && rnd < dens) {
      const deg = Math.floor(((Math.sin(b * 3.7 + bar) + 1) / 2) * 7);
      const n = 69 + PENTA[deg % 5] + 12 * Math.floor(deg / 5) - (danger ? 1 : 0);
      this.tone(midi(n), t, 0.45, { vol: 0.05, type: 'triangle', attack: 0.002, slide: 0.995, out: M });
      this.tone(midi(n) * 3, t, 0.08, { vol: 0.01, attack: 0.001, out: M });
    }
    // brushes and a soft kick in the rushes
    if (inten > 0.4) {
      if (step % 8 === 0) this.tone(90, t, 0.18, { vol: 0.22, slide: 0.45, attack: 0.002, out: M });
      if (step % 8 === 4) this.burst(t, 0.12, 2500, { vol: 0.08, q: 0.7, out: M });
      if (inten > 0.65 && step % 2 === 1) this.burst(t, 0.03, 7000, { type: 'highpass', vol: 0.03, out: M });
    }
  }
}
