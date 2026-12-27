// All sound is synthesized: glass struck and broken, lead and stone, a quiet organ that follows the fight.
// The context starts on the first tap or click; until then every call is a no-op.

const SCALE = [587.33, 659.25, 739.99, 880.0, 987.77, 1174.66, 1318.51, 1479.98]; // D major pentatonic, two octaves
const COLOR_NOTE = { R: 0, C: 2, A: 4, V: 1, X: 3, S: 0 };
const PARTIALS = { R: [1, 2.32, 4.25, 6.63], C: [1, 2.0, 3.01, 5.4], A: [1, 2.76, 5.4, 8.93], V: [1, 1.5, 2.9, 4.1], X: [1, 2.4, 4.6, 7.2], S: [1, 1.3, 2.1, 2.6] };
const MOODS = {
  title: { chords: [[50, 57, 62, 66], [47, 54, 59, 62], [43, 50, 55, 59], [45, 52, 57, 61]], cut: 900, pulse: 0 },
  map: { chords: [[50, 57, 62, 66], [45, 52, 57, 64], [47, 54, 59, 62], [43, 50, 57, 59]], cut: 800, pulse: 0 },
  combat: { chords: [[50, 57, 62, 65], [46, 53, 58, 62], [48, 55, 60, 64], [45, 52, 57, 61]], cut: 1100, pulse: 1 },
  boss: { chords: [[50, 57, 62, 65], [49, 56, 61, 64], [46, 53, 58, 61], [45, 52, 57, 60]], cut: 1300, pulse: 2 },
  over: { chords: [[50, 57, 62, 66], [55, 59, 62, 66]], cut: 700, pulse: 0 },
};
const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);

export class Audio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.last = new Map();
    this.mood = 'title';
    this.intensity = 0;
    this.chordAt = 0;
    this.chordIdx = 0;
    this.voices = [];
  }

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = (this.ctx = new AC());
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.9;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
      this.master.connect(comp);
      comp.connect(ctx.destination);
      this.sfx = ctx.createGain(); this.sfx.gain.value = 0.62; this.sfx.connect(this.master);
      this.music = ctx.createGain(); this.music.gain.value = 0.0; this.music.connect(this.master);
      this.verb = ctx.createConvolver();
      this.verb.buffer = this.impulse(2.8);
      this.verbIn = ctx.createGain(); this.verbIn.gain.value = 0.5;
      this.verbIn.connect(this.verb);
      this.verb.connect(this.master);
      this.noise = this.noiseBuffer();
      this.musicFilter = ctx.createBiquadFilter();
      this.musicFilter.type = 'lowpass';
      this.musicFilter.frequency.value = 800;
      this.musicFilter.Q.value = 0.7;
      this.musicFilter.connect(this.music);
      const mv = ctx.createGain(); mv.gain.value = 0.35; this.musicFilter.connect(mv); mv.connect(this.verbIn);
      this.music.gain.setTargetAtTime(0.16, ctx.currentTime, 1.5);
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch (e) {
      this.ctx = null;
    }
  }

  setMuted(m) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.05);
  }

  setMood(screen) {
    const m = screen === 'combat' || screen === 'fight' || screen === 'elite' ? 'combat' : MOODS[screen] ? screen : screen === 'title' ? 'title' : 'map';
    if (m === this.mood) return;
    this.mood = m;
    this.chordAt = 0;
  }
  setIntensity(x) { this.intensity = x; }

  impulse(sec) {
    const ctx = this.ctx;
    const n = Math.floor(ctx.sampleRate * sec);
    const b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < n; i++) {
        const t = i / n;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 3.2) * (i < 200 ? i / 200 : 1);
      }
    }
    return b;
  }
  noiseBuffer() {
    const ctx = this.ctx;
    const n = ctx.sampleRate;
    const b = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  // ---------------------------------------------------------------- building blocks
  out(gain, wet = 0.3, pan = 0) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.value = gain;
    let node = g;
    if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; g.connect(p); node = p; }
    node.connect(this.sfx);
    if (wet > 0) { const w = ctx.createGain(); w.gain.value = wet; node.connect(w); w.connect(this.verbIn); }
    return g;
  }
  // a struck piece of glass: inharmonic sine partials with quick decays
  strike(freq, t, opts = {}) {
    const ctx = this.ctx;
    const parts = opts.partials || PARTIALS.R;
    const dur = opts.dur || 1.2;
    const vol = opts.vol || 0.3;
    const o = this.out(1, opts.wet === undefined ? 0.45 : opts.wet, opts.pan || 0);
    for (let i = 0; i < parts.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq * parts[i] * (1 + (Math.random() - 0.5) * 0.004);
      const g = ctx.createGain();
      const a = vol / (1 + i * 0.9);
      const d = dur / (1 + i * 0.8);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(a, t + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      osc.connect(g); g.connect(o);
      osc.start(t); osc.stop(t + d + 0.05);
    }
  }
  burst(t, dur, f0, f1, vol, type = 'bandpass', q = 1, wet = 0.2) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(0.01, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.out(1, wet));
    src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.05);
  }
  tone(freq, t, dur, vol, type = 'sine', f1 = null, wet = 0.25) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (f1) osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(this.out(1, wet));
    osc.start(t); osc.stop(t + dur + 0.05);
  }
  swell(freqs, t, dur, vol, cutoff = 2400) {
    const ctx = this.ctx;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = cutoff; f.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + dur * 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    f.connect(g); g.connect(this.out(1, 0.7));
    for (const fr of freqs) for (const det of [-6, 5]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = fr;
      o.detune.value = det;
      const vg = ctx.createGain(); vg.gain.value = 1 / (freqs.length * 2);
      o.connect(vg); vg.connect(f);
      o.start(t); o.stop(t + dur + 0.05);
    }
  }

  // ---------------------------------------------------------------- the sounds
  play(name, o = {}) {
    const ctx = this.ctx;
    if (!ctx || this.muted || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const prev = this.last.get(name) || 0;
    if (now - prev < 0.035) return;
    this.last.set(name, now);
    const t = now + 0.005;
    const R = Math.random;
    switch (name) {
      case 'set': {
        const col = o.color || 'R';
        const f = SCALE[Math.min(SCALE.length - 1, COLOR_NOTE[col] + (o.slot || 0))];
        this.strike(f, t, { partials: PARTIALS[col], vol: 0.26, dur: 1.4, pan: ((o.slot || 0) - 2) * 0.2 });
        this.burst(t, 0.05, 5000, 2000, 0.08, 'highpass', 0.7, 0.1);
        this.tone(140, t, 0.12, 0.12, 'sine', 70, 0.05);
        break;
      }
      case 'fling': this.burst(t, 0.18, 900, 3500, 0.06, 'bandpass', 1.5, 0.1); break;
      case 'blend': {
        const base = { ember: 4, violet: 2, briar: 1, halo: 5, tide: 3, bloom: 6 }[o.blend] || 3;
        this.strike(SCALE[base] * 0.5, t, { partials: [1, 2.0, 3.0, 4.2], vol: 0.2, dur: 1.6 });
        this.strike(SCALE[Math.min(7, base + 2)], t + 0.07, { partials: [1, 2.76, 5.4], vol: 0.18, dur: 1.8 });
        this.burst(t, 0.4, 3000, 9000, 0.05, 'highpass', 0.5, 0.6);
        break;
      }
      case 'deepen':
        this.strike(SCALE[0] * 0.5, t, { partials: [1, 2.0, 2.99], vol: 0.28, dur: 1.8 });
        this.tone(SCALE[0] * 0.25, t, 0.8, 0.08, 'triangle', null, 0.6);
        break;
      case 'radiance': {
        const n = (o.colors || 4);
        this.swell([midi(50), midi(57), midi(62), midi(66), midi(69)], t, 3.2, 0.22, 2800);
        for (let i = 0; i < 4 + n; i++) this.strike(SCALE[(i * 2) % SCALE.length] * (i > 4 ? 2 : 1), t + 0.06 * i, { partials: PARTIALS.A, vol: 0.14, dur: 2.0, pan: (i % 3 - 1) * 0.4 });
        this.tone(73.4, t, 1.6, 0.25, 'sine', 55, 0.5);
        break;
      }
      case 'chime': this.strike(SCALE[5], t, { partials: PARTIALS.A, vol: 0.1, dur: 1.4 }); break;
      case 'hit': {
        const a = Math.min(1, (o.amount || 5) / 16);
        this.tone(110 + R() * 20, t, 0.18 + a * 0.15, 0.25 + a * 0.2, 'sine', 45, 0.1);
        this.burst(t, 0.09 + a * 0.1, 2500, 700, 0.18 + a * 0.15, 'bandpass', 0.9, 0.15);
        this.strike(1800 + R() * 900, t, { partials: PARTIALS.S, vol: 0.07, dur: 0.25, wet: 0.2 });
        break;
      }
      case 'ivyTick': this.burst(t, 0.12, 1200, 500, 0.12, 'bandpass', 2, 0.2); break;
      case 'block': this.tone(220, t, 0.12, 0.16, 'square', 160, 0.1); this.burst(t, 0.06, 3000, 1500, 0.1, 'bandpass', 3, 0.1); break;
      case 'hurt':
        this.tone(90, t, 0.45, 0.4, 'sine', 38, 0.2);
        this.burst(t, 0.3, 1400, 200, 0.28, 'lowpass', 0.7, 0.3);
        this.strike(1400, t + 0.02, { partials: PARTIALS.S, vol: 0.08, dur: 0.3 });
        break;
      case 'shatter': {
        this.burst(t, 0.6, 9000, 3000, 0.3, 'highpass', 0.6, 0.5);
        this.tone(70, t, 0.5, 0.3, 'sine', 35, 0.2);
        for (let i = 0; i < 11; i++) this.strike(1500 + R() * 4000, t + R() * 0.35, { partials: PARTIALS.R, vol: 0.06, dur: 0.35 + R() * 0.4, pan: (R() - 0.5) * 1.2, wet: 0.5 });
        break;
      }
      case 'ward': this.strike(392, t, { partials: [1, 2.0, 3.0], vol: 0.14, dur: 0.6, wet: 0.35 }); this.burst(t, 0.2, 400, 1600, 0.06, 'bandpass', 2, 0.3); break;
      case 'heal': for (let i = 0; i < 3; i++) this.strike(SCALE[2 + i], t + i * 0.07, { partials: PARTIALS.V, vol: 0.11, dur: 0.9 }); break;
      case 'ivy': this.burst(t, 0.3, 300, 1200, 0.1, 'bandpass', 3, 0.3); break;
      case 'crack': this.burst(t, 0.12, 6000, 2500, 0.16, 'highpass', 0.5, 0.3); this.strike(2600, t, { partials: PARTIALS.S, vol: 0.06, dur: 0.2 }); break;
      case 'buff': this.tone(196, t, 0.5, 0.1, 'triangle', 392, 0.4); break;
      case 'debuff': this.tone(330, t, 0.45, 0.1, 'triangle', 165, 0.4); break;
      case 'soot': this.burst(t, 0.6, 500, 150, 0.16, 'lowpass', 0.6, 0.4); break;
      case 'enemyAttack': this.burst(t, 0.28, 400, 2400, 0.16, 'bandpass', 1.2, 0.2); this.tone(80, t + 0.05, 0.2, 0.12, 'sawtooth', 50, 0.1); break;
      case 'enemyBuff': this.tone(110, t, 0.7, 0.12, 'triangle', 165, 0.5); break;
      case 'summon': this.swell([midi(45), midi(52)], t, 1.2, 0.1, 900); break;
      case 'iris': this.strike(SCALE[1], t, { partials: PARTIALS.C, vol: 0.12, dur: 1.2 }); this.tone(55, t, 0.9, 0.18, 'sine', 50, 0.5); break;
      case 'assemble': for (let i = 0; i < 4; i++) this.strike(1200 + R() * 1600, t + i * 0.05, { partials: PARTIALS.R, vol: 0.04, dur: 0.3, wet: 0.5 }); break;
      case 'light': this.strike(SCALE[4], t, { partials: PARTIALS.A, vol: 0.1, dur: 0.8 }); break;
      case 'deny': this.tone(140, t, 0.09, 0.14, 'square', 120, 0.05); this.tone(120, t + 0.11, 0.12, 0.14, 'square', 100, 0.05); break;
      case 'draw': this.burst(t, 0.06, 3500, 2500, 0.045, 'bandpass', 1.4, 0.05); break;
      case 'shuffle': for (let i = 0; i < 5; i++) this.burst(t + i * 0.04, 0.05, 3000, 2000, 0.05, 'bandpass', 1.2, 0.05); break;
      case 'pick': case 'lift': this.strike(2200 + R() * 200, t, { partials: PARTIALS.X, vol: 0.05, dur: 0.18, wet: 0.1 }); break;
      case 'drop': this.strike(1300, t, { partials: PARTIALS.X, vol: 0.05, dur: 0.15, wet: 0.1 }); break;
      case 'click': this.tone(1800, t, 0.04, 0.05, 'triangle', 1400, 0.05); break;
      case 'turn': this.strike(SCALE[0], t, { partials: PARTIALS.A, vol: 0.12, dur: 1.6 }); this.strike(SCALE[3], t + 0.09, { partials: PARTIALS.A, vol: 0.09, dur: 1.6 }); break;
      case 'whoosh': this.burst(t, 0.5, 300, 2200, 0.06, 'bandpass', 0.9, 0.4); break;
      case 'fightIntro': this.tone(73.4, t, 1.4, 0.22, 'sine', 70, 0.6); this.strike(SCALE[0] * 0.5, t, { partials: PARTIALS.C, vol: 0.14, dur: 2 }); break;
      case 'bossIntro': this.swell([midi(38), midi(45), midi(50), midi(53)], t, 3.5, 0.24, 1200); this.tone(55, t, 2.5, 0.3, 'sine', 41, 0.6); break;
      case 'win': for (let i = 0; i < 5; i++) this.strike(SCALE[i * 1 + 2], t + i * 0.08, { partials: PARTIALS.A, vol: 0.12, dur: 1.5 }); break;
      case 'lose': this.swell([midi(50), midi(53), midi(57)], t, 2.5, 0.18, 700); break;
      case 'victory': this.swell([midi(50), midi(57), midi(62), midi(66), midi(69)], t, 4.5, 0.2, 3000); for (let i = 0; i < 8; i++) this.strike(SCALE[i], t + i * 0.1, { partials: PARTIALS.A, vol: 0.1, dur: 2 }); break;
      case 'defeat': this.swell([midi(38), midi(45), midi(48), midi(53)], t, 4, 0.2, 600); this.tone(55, t, 3, 0.25, 'sine', 36, 0.5); break;
      case 'node': this.strike(SCALE[3], t, { partials: PARTIALS.C, vol: 0.12, dur: 1.0 }); break;
      case 'take': this.strike(SCALE[4], t, { partials: PARTIALS.A, vol: 0.14, dur: 1.0 }); this.strike(SCALE[6], t + 0.08, { partials: PARTIALS.A, vol: 0.1, dur: 1.0 }); break;
      case 'buy': this.strike(2400, t, { partials: [1, 2.7, 5.2], vol: 0.1, dur: 0.5 }); this.strike(3100, t + 0.06, { partials: [1, 2.7, 5.2], vol: 0.08, dur: 0.5 }); break;
      case 'anneal': this.burst(t, 0.8, 200, 1200, 0.16, 'lowpass', 0.7, 0.4); this.strike(SCALE[5], t + 0.3, { partials: PARTIALS.A, vol: 0.12, dur: 1.4 }); break;
      case 'treasure': for (let i = 0; i < 4; i++) this.strike(SCALE[3 + i], t + i * 0.06, { partials: PARTIALS.A, vol: 0.11, dur: 1.3 }); break;
      case 'power': this.swell([midi(62), midi(69)], t, 1.4, 0.12, 2000); break;
      case 'bell': this.strike(220, t, { partials: [1, 2.0, 2.4, 3.0, 4.2], vol: 0.25, dur: 3.0 }); break;
    }
  }

  // ---------------------------------------------------------------- music: a slow organ that follows the screen
  update(dt) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const M = MOODS[this.mood] || MOODS.map;
    this.musicFilter.frequency.setTargetAtTime(M.cut + this.intensity * 1400, now, 0.4);
    if (now < this.chordAt) return;
    const len = M.pulse ? 6.4 : 8;
    this.chordAt = now + len;
    const chord = M.chords[this.chordIdx++ % M.chords.length];
    const t = now + 0.05;
    for (let i = 0; i < chord.length; i++) {
      const o = ctx.createOscillator();
      o.type = i === 0 ? 'triangle' : 'sine';
      o.frequency.value = midi(chord[i]);
      const o2 = ctx.createOscillator();
      o2.type = 'sine';
      o2.frequency.value = midi(chord[i]) * 2;
      o2.detune.value = 4;
      const g = ctx.createGain();
      const v = i === 0 ? 0.32 : 0.16;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(v, t + 2.0);
      g.gain.setValueAtTime(v, t + len - 1.5);
      g.gain.linearRampToValueAtTime(0, t + len + 1.5);
      const g2 = ctx.createGain(); g2.gain.value = 0.25;
      o.connect(g); o2.connect(g2); g2.connect(g); g.connect(this.musicFilter);
      o.start(t); o2.start(t); o.stop(t + len + 1.6); o2.stop(t + len + 1.6);
    }
    if (M.pulse) {
      // a low heartbeat under fights
      const beats = Math.round(len / (M.pulse === 2 ? 0.8 : 1.6));
      for (let b = 0; b < beats; b++) {
        const bt = t + b * (len / beats);
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.setValueAtTime(midi(chord[0] - 12), bt);
        o.frequency.exponentialRampToValueAtTime(midi(chord[0] - 12) * 0.7, bt + 0.4);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, bt);
        g.gain.linearRampToValueAtTime(0.5, bt + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, bt + 0.5);
        o.connect(g); g.connect(this.music);
        o.start(bt); o.stop(bt + 0.55);
      }
    }
  }
}
