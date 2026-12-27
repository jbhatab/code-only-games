// Every sound is synthesized: brush swishes, wet ink hits, wooden blocks, a bell for the parry,
// taiko, a plucked string made with Karplus-Strong, a breathy flute and a gong. The music is
// generated on a five note scale and grows more intense with the fight.

const SCALE = [0, 1, 5, 7, 8]; // in-scale pentatonic steps
const ROOT = 146.83; // D3

function midiRatio(semi) { return Math.pow(2, semi / 12); }

export class Audio {
  constructor() {
    this.ctx = null;
    this.quiet = false;
    this.muted = false;
    this.mode = 'title';
    this.intensity = 0;
    this.nextBeat = 0;
    this.beat = 0;
    this.timer = null;
    this.lastStep = 0;
  }

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
    } catch (e) { this.ctx = null; return; }
    const c = this.ctx;
    this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.8;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master.connect(comp); comp.connect(c.destination);
    this.sfxBus = c.createGain(); this.sfxBus.gain.value = 0.9; this.sfxBus.connect(this.master);
    this.musBus = c.createGain(); this.musBus.gain.value = 0.42; this.musBus.connect(this.master);
    // a generated room
    this.verb = c.createConvolver();
    this.verb.buffer = this.makeIR(2.6);
    this.verbIn = c.createGain(); this.verbIn.gain.value = 0.35;
    this.verbIn.connect(this.verb); this.verb.connect(this.master);
    this.noise = this.makeNoise(2);
    this.plucks = this.makePlucks();
    this.nextBeat = c.currentTime + 0.1;
    this.timer = setInterval(() => this.schedule(), 60);
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.05);
  }

  makeNoise(sec) {
    const c = this.ctx, n = Math.floor(c.sampleRate * sec);
    const b = c.createBuffer(1, n, c.sampleRate);
    const d = b.getChannelData(0);
    let s = 12345;
    for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[i] = (s / 0x7fffffff) * 2 - 1; }
    return b;
  }

  makeIR(sec) {
    const c = this.ctx, n = Math.floor(c.sampleRate * sec);
    const b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let s = 777 + ch * 31;
      for (let i = 0; i < n; i++) {
        s = (s * 1103515245 + 12345) & 0x7fffffff;
        const t = i / n;
        d[i] = ((s / 0x7fffffff) * 2 - 1) * Math.pow(1 - t, 3.2) * (i < 200 ? i / 200 : 1);
      }
    }
    return b;
  }

  // Karplus-Strong plucked strings for each note of the scale over two octaves
  makePlucks() {
    const c = this.ctx, sr = c.sampleRate;
    const out = [];
    for (let oct = 0; oct < 3; oct++) {
      for (const st of SCALE) {
        const f = ROOT * midiRatio(st + oct * 12 - 12);
        const n = Math.floor(sr * 1.6);
        const buf = c.createBuffer(1, n, sr);
        const d = buf.getChannelData(0);
        const p = Math.max(2, Math.round(sr / f));
        const ring = new Float32Array(p);
        let s = 99 + st * 7 + oct;
        for (let i = 0; i < p; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; ring[i] = (s / 0x7fffffff) * 2 - 1; }
        let idx = 0;
        for (let i = 0; i < n; i++) {
          const a = ring[idx], b = ring[(idx + 1) % p];
          const v = (a + b) * 0.5 * 0.996;
          ring[idx] = v;
          d[i] = a * (i < 30 ? i / 30 : 1);
          idx = (idx + 1) % p;
        }
        out.push(buf);
      }
    }
    return out;
  }

  get on() { return this.ctx && !this.quiet && this.ctx.state === 'running'; }

  env(g, t, a, peak, d) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  noiseHit(t, { f0 = 1000, f1 = 1000, q = 1, type = 'bandpass', a = 0.004, d = 0.15, gain = 0.5, verb = 0.2, off = 0 }) {
    const c = this.ctx;
    const src = c.createBufferSource(); src.buffer = this.noise;
    const fl = c.createBiquadFilter(); fl.type = type; fl.Q.value = q;
    fl.frequency.setValueAtTime(f0, t); fl.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + a + d);
    const g = c.createGain(); this.env(g, t, a, gain, d);
    src.connect(fl); fl.connect(g); g.connect(this.sfxBus);
    if (verb) { const v = c.createGain(); v.gain.value = verb; g.connect(v); v.connect(this.verbIn); }
    src.start(t, off || Math.random() * 1.5); src.stop(t + a + d + 0.05);
  }

  tone(t, { f0, f1 = f0, type = 'sine', a = 0.003, d = 0.2, gain = 0.4, verb = 0.1, bus }) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + a + d);
    const g = c.createGain(); this.env(g, t, a, gain, d);
    o.connect(g); g.connect(bus || this.sfxBus);
    if (verb) { const v = c.createGain(); v.gain.value = verb; g.connect(v); v.connect(this.verbIn); }
    o.start(t); o.stop(t + a + d + 0.05);
  }

  bell(t, f, gain = 0.25, d = 1.4, bus) {
    const c = this.ctx;
    const car = c.createOscillator(); car.frequency.value = f;
    const mod = c.createOscillator(); mod.frequency.value = f * 2.76;
    const mg = c.createGain(); mg.gain.setValueAtTime(f * 3, t); mg.gain.exponentialRampToValueAtTime(f * 0.05, t + d);
    mod.connect(mg); mg.connect(car.frequency);
    const g = c.createGain(); this.env(g, t, 0.002, gain, d);
    car.connect(g); g.connect(bus || this.sfxBus);
    const v = c.createGain(); v.gain.value = 0.6; g.connect(v); v.connect(this.verbIn);
    car.start(t); mod.start(t); car.stop(t + d + 0.1); mod.stop(t + d + 0.1);
  }

  pluck(t, idx, gain = 0.3, bus) {
    const c = this.ctx;
    const b = this.plucks[Math.max(0, Math.min(this.plucks.length - 1, idx))];
    const s = c.createBufferSource(); s.buffer = b;
    const g = c.createGain(); g.gain.value = gain;
    const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = 3200;
    s.connect(fl); fl.connect(g); g.connect(bus || this.musBus);
    const v = c.createGain(); v.gain.value = 0.3; g.connect(v); v.connect(this.verbIn);
    s.start(t);
  }

  taiko(t, gain = 0.5, low = true) {
    this.tone(t, { f0: low ? 120 : 210, f1: low ? 48 : 110, d: low ? 0.5 : 0.22, gain, verb: 0.25, bus: this.musBus });
    this.noiseHit(t, { f0: 400, f1: 120, type: 'lowpass', d: 0.08, gain: gain * 0.4, verb: 0.1 });
  }

  gong(t, gain = 0.35) {
    const c = this.ctx;
    const base = 82;
    for (const [r, a, d] of [[1, 1, 4], [1.47, 0.6, 3], [2.09, 0.45, 2.4], [2.56, 0.3, 2], [3.21, 0.22, 1.6], [4.3, 0.12, 1.2]]) {
      const o = c.createOscillator(); o.frequency.value = base * r * (1 + (Math.random() - 0.5) * 0.004);
      const g = c.createGain(); this.env(g, t, 0.01, gain * a * 0.4, d);
      o.connect(g); g.connect(this.sfxBus);
      const v = c.createGain(); v.gain.value = 0.7; g.connect(v); v.connect(this.verbIn);
      o.start(t); o.stop(t + d + 0.1);
    }
    this.noiseHit(t, { f0: 300, f1: 80, type: 'lowpass', d: 0.4, gain: gain * 0.5, verb: 0.5 });
  }

  flute(t, f, dur, gain = 0.12) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f;
    const o2 = c.createOscillator(); o2.type = 'sine'; o2.frequency.value = f * 2;
    const vib = c.createOscillator(); vib.frequency.value = 5.2;
    const vg = c.createGain(); vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(f * 0.012, t + dur * 0.6);
    vib.connect(vg); vg.connect(o.frequency); vg.connect(o2.frequency);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + Math.min(0.25, dur * 0.3));
    g.gain.setValueAtTime(gain * 0.85, t + dur * 0.75);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const g2 = c.createGain(); g2.gain.value = 0.18;
    o.connect(g); o2.connect(g2); g2.connect(g);
    // breath
    const n = c.createBufferSource(); n.buffer = this.noise;
    const nf = c.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = f * 2; nf.Q.value = 2.5;
    const ng = c.createGain(); ng.gain.value = 0.35;
    n.connect(nf); nf.connect(ng); ng.connect(g);
    g.connect(this.musBus);
    const v = c.createGain(); v.gain.value = 0.8; g.connect(v); v.connect(this.verbIn);
    o.start(t); o2.start(t); vib.start(t); n.start(t, Math.random());
    const end = t + dur + 0.05;
    o.stop(end); o2.stop(end); vib.stop(end); n.stop(end);
  }

  // ---------------------------------------------------------------- game sounds
  sfx(name, k = 1) {
    if (!this.on) return;
    const t = this.ctx.currentTime + 0.005;
    switch (name) {
      case 'swish': this.noiseHit(t, { f0: 700, f1: 3200, q: 1.2, a: 0.03, d: 0.12 * k + 0.05, gain: 0.16 * k, verb: 0.05 }); break;
      case 'swishBig': this.noiseHit(t, { f0: 380, f1: 2400, q: 0.9, a: 0.05, d: 0.28, gain: 0.3, verb: 0.1 }); this.tone(t, { f0: 90, f1: 60, d: 0.25, gain: 0.12 }); break;
      case 'hit':
        this.tone(t, { f0: 150, f1: 46, d: 0.2 + 0.1 * k, gain: 0.5 * k + 0.2, verb: 0.15 });
        this.noiseHit(t, { f0: 2400, f1: 700, type: 'bandpass', q: 0.7, d: 0.06, gain: 0.4 * k + 0.15, verb: 0.1 });
        this.noiseHit(t + 0.012, { f0: 3500, f1: 300, type: 'lowpass', q: 0.5, a: 0.01, d: 0.25 + 0.15 * k, gain: 0.22 * k + 0.08, verb: 0.3 });
        break;
      case 'counter':
        this.bell(t, 523, 0.22, 1.2);
        this.tone(t, { f0: 70, f1: 38, d: 0.6, gain: 0.5, verb: 0.3 });
        break;
      case 'block':
        this.tone(t, { f0: 1150, f1: 900, type: 'triangle', d: 0.06, gain: 0.22, verb: 0.15 });
        this.tone(t + 0.004, { f0: 1720, f1: 1500, type: 'triangle', d: 0.05, gain: 0.14 });
        this.noiseHit(t, { f0: 4000, f1: 2000, d: 0.03, gain: 0.25 });
        break;
      case 'parry':
        this.bell(t, 784, 0.3, 1.8);
        this.bell(t + 0.01, 1175, 0.12, 1.2);
        this.noiseHit(t, { f0: 6000, f1: 2500, q: 2, d: 0.35, gain: 0.25, verb: 0.6 });
        break;
      case 'clash':
        this.bell(t, 620, 0.22, 0.9); this.bell(t, 890, 0.16, 0.7);
        this.noiseHit(t, { f0: 5000, f1: 1500, d: 0.2, gain: 0.3, verb: 0.4 });
        break;
      case 'step': this.noiseHit(t, { f0: 500, f1: 200, type: 'lowpass', d: 0.05, gain: 0.05 * k, verb: 0 }); break;
      case 'dash': this.noiseHit(t, { f0: 400, f1: 1600, q: 0.8, a: 0.02, d: 0.18, gain: 0.14, verb: 0.05 }); break;
      case 'thud':
        this.tone(t, { f0: 95, f1: 38, d: 0.35, gain: 0.55, verb: 0.2 });
        this.noiseHit(t, { f0: 900, f1: 150, type: 'lowpass', d: 0.25, gain: 0.35, verb: 0.2 });
        break;
      case 'grab': this.noiseHit(t, { f0: 1500, f1: 600, d: 0.12, gain: 0.2 }); break;
      case 'gong': this.gong(t, 0.35 * k); break;
      case 'wave':
        this.noiseHit(t, { f0: 300, f1: 90, type: 'lowpass', a: 0.02, d: 0.7, gain: 0.45, verb: 0.3 });
        this.tone(t, { f0: 60, f1: 35, d: 0.6, gain: 0.4 });
        break;
      case 'lash': this.noiseHit(t, { f0: 2500, f1: 7000, q: 0.8, a: 0.01, d: 0.1, gain: 0.35, verb: 0.2 }); this.noiseHit(t + 0.08, { f0: 5000, f1: 900, d: 0.12, gain: 0.25 }); break;
      case 'whiff': this.noiseHit(t, { f0: 1200, f1: 500, q: 1, d: 0.1, gain: 0.06 }); break;
      case 'transform':
        this.noiseHit(t, { f0: 150, f1: 2400, q: 0.6, a: 0.9, d: 0.3, gain: 0.3, verb: 0.6 });
        this.gong(t + 1.1, 0.5);
        break;
      case 'finish':
        this.taiko(t, 0.8);
        this.noiseHit(t + 0.32, { f0: 500, f1: 3800, q: 0.7, a: 0.08, d: 0.5, gain: 0.35, verb: 0.5 });
        this.gong(t + 0.4, 0.6);
        break;
      case 'seal': this.tone(t, { f0: 180, f1: 70, d: 0.18, gain: 0.5, verb: 0.2 }); this.noiseHit(t, { f0: 1200, f1: 300, type: 'lowpass', d: 0.1, gain: 0.3 }); break;
      case 'read': this.bell(t, 330, 0.12, 1.4); break;
      default: break;
    }
  }

  ui(kind) {
    if (!this.on) return;
    const t = this.ctx.currentTime + 0.005;
    if (kind === 'select') { this.pluck(t, 7, 0.35, this.sfxBus); this.pluck(t + 0.07, 9, 0.25, this.sfxBus); }
    else if (kind === 'start') { this.pluck(t, 5, 0.35, this.sfxBus); this.pluck(t + 0.08, 8, 0.3, this.sfxBus); this.pluck(t + 0.16, 10, 0.3, this.sfxBus); this.taiko(t + 0.1, 0.4); }
    else this.pluck(t, 6, 0.25, this.sfxBus);
  }

  onEvent(e, m, game) {
    if (!this.on) return;
    switch (e.type) {
      case 'start': {
        const k = e.move.kind;
        if (k === 'light') this.sfx('swish', 0.8);
        else if (k === 'heavy' || k === 'special') this.sfx('swishBig');
        break;
      }
      case 'hit':
        this.sfx('hit', e.big ? 1 : 0.5);
        if (e.counter) this.sfx('counter');
        if (e.big) this.accent = 1;
        break;
      case 'block': this.sfx('block'); break;
      case 'parry': this.sfx('parry'); break;
      case 'clash': this.sfx('clash'); break;
      case 'armor': this.sfx('block'); this.sfx('hit', 0.4); break;
      case 'step': if (this.ctx.currentTime - this.lastStep > 0.08) { this.lastStep = this.ctx.currentTime; this.sfx('step', e.who.side === 0 ? 1 : 0.7); } break;
      case 'dash': this.sfx('dash'); break;
      case 'land': this.sfx('thud'); break;
      case 'throwLand': this.sfx('thud'); this.sfx('hit', 0.8); break;
      case 'grab': this.sfx('grab'); break;
      case 'tech': this.sfx('block'); this.sfx('clash'); break;
      case 'wave': this.sfx('wave'); break;
      case 'lash': this.sfx('lash'); break;
      case 'whiff': if (e.move.kind !== 'light') this.sfx('whiff'); break;
      case 'transform': this.sfx('transform'); break;
      case 'finish': this.sfx('finish'); break;
      case 'read': this.sfx('read'); break;
      case 'roundIntro': this.sfx('gong', 0.5); break;
      case 'begin': this.taiko(this.ctx.currentTime + 0.01, 0.6); break;
      case 'ko': if (!e.decisive) this.sfx('gong', 0.7); break;
      default: break;
    }
    if (game && game.match) {
      const m2 = game.match;
      const lowHp = Math.min(m2.f[0].hp / m2.f[0].maxHp, m2.f[1].hp / m2.f[1].maxHp);
      this.intensity = Math.min(1, (game.fight / 2) * 0.4 + (lowHp < 0.35 ? 0.35 : 0) + (m2.f[1].form === 2 ? 0.35 : 0) + (m2.rounds[0] + m2.rounds[1] >= 2 ? 0.2 : 0));
    }
  }

  music(mode) {
    this.mode = mode;
    if (!this.ctx) return;
    if (mode === 'win' || mode === 'lose') {
      const t = this.ctx.currentTime + 0.05;
      const seq = mode === 'win' ? [5, 7, 8, 10, 12] : [7, 5, 3, 1, 0];
      seq.forEach((n, i) => this.pluck(t + i * 0.22, n, 0.35));
      this.flute(t + 1.2, ROOT * midiRatio(mode === 'win' ? 12 : 1), 2.4, 0.1);
    }
  }

  // generative score, scheduled slightly ahead of time
  schedule() {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const mode = this.mode;
    const play = mode === 'play';
    const bpm = play ? 84 + this.intensity * 40 : 62;
    const step = 60 / bpm / 2;
    while (this.nextBeat < c.currentTime + 0.25) {
      const t = this.nextBeat;
      const b = this.beat++;
      const bar = b % 16;
      const I = this.intensity;
      if (mode === 'title' || mode === 'win' || mode === 'lose') {
        if (bar === 0) this.drone(t, step * 16);
        if (b % 4 === 0 && Math.random() < 0.7) this.pluck(t, 3 + ((b * 7) % 7), 0.2);
        if (bar === 8 && Math.random() < 0.6) this.flute(t, ROOT * midiRatio(12 + SCALE[(b >> 4) % 5]), step * 6, 0.08);
      } else if (play) {
        if (bar === 0) this.drone(t, step * 16);
        // taiko: heartbeat that thickens with intensity
        if (bar === 0 || bar === 8) this.taiko(t, 0.42 + I * 0.2);
        if (I > 0.3 && (bar === 6 || bar === 14)) this.taiko(t, 0.3, false);
        if (I > 0.55 && bar % 4 === 2) this.taiko(t, 0.22, false);
        if (I > 0.75 && bar % 2 === 1) this.noiseHit(t, { f0: 5000, f1: 3000, d: 0.04, gain: 0.05, verb: 0 });
        if (this.accent) { this.taiko(t, 0.5); this.accent = 0; }
        // string ostinato
        const pat = [0, -1, 2, -1, 1, -1, 4, 3, 0, -1, 2, -1, 5, 4, 2, 1];
        const n = pat[bar];
        if (n >= 0 && Math.random() < 0.55 + I * 0.4) this.pluck(t, 5 + n, 0.16 + I * 0.08);
        if (bar === 4 && Math.random() < 0.35 * (1 - I * 0.5)) this.flute(t, ROOT * midiRatio(12 + SCALE[(b >> 4) % 5]), step * 7, 0.07);
      }
      this.nextBeat += step;
    }
  }

  drone(t, dur) {
    const c = this.ctx;
    for (const [f, g0] of [[ROOT / 2, 0.06], [ROOT / 2 * 1.498, 0.035]]) {
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f * (1 + (Math.random() - 0.5) * 0.003);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(g0, t + dur * 0.3); g.gain.linearRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.musBus);
      o.start(t); o.stop(t + dur + 0.05);
    }
  }
}
