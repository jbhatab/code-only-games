// Every sound is synthesized: layered noise and oscillators through filters and a generated hall,
// and a score that grows from a lonely harp on the stair to drums and brass against the Warden.

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

export class Audio {
  constructor() {
    this.ctx = null;
    this.on = false;
    this.music = { intensity: 0, target: 0, next: 0, beat: 0, bar: 0, mode: 'calm', victory: false };
    this.muted = false;
  }

  // Must be called from inside a user gesture.
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
    } catch (e) {
      this.ctx = null;
      return;
    }
    const c = this.ctx;
    if (c.state === 'suspended') c.resume().catch(() => {});
    this.master = c.createGain();
    this.master.gain.value = 0.8;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.005;
    comp.release.value = 0.25;
    this.master.connect(comp);
    comp.connect(c.destination);
    // a big stone hall in the sky
    this.verb = c.createConvolver();
    this.verb.buffer = this.makeIR(3.2, 2.2);
    this.verbIn = c.createGain();
    this.verbIn.gain.value = 0.5;
    this.verbIn.connect(this.verb);
    const vg = c.createGain();
    vg.gain.value = 0.55;
    this.verb.connect(vg);
    vg.connect(this.master);
    this.sfxBus = c.createGain();
    this.sfxBus.gain.value = 0.9;
    this.sfxBus.connect(this.master);
    this.musBus = c.createGain();
    this.musBus.gain.value = 0.42;
    this.musBus.connect(this.master);
    this.musBus.connect(this.verbIn);
    // noise
    const len = c.sampleRate * 2;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.brown = c.createBuffer(1, len, c.sampleRate);
    const b = this.brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; b[i] = last * 3.5; }
    // wind bed
    this.wind = this.loopNoise(this.brown, 'lowpass', 380, 0.06);
    this.music.next = c.currentTime + 0.1;
    this.on = true;
  }

  makeIR(sec, decay) {
    const c = this.ctx, n = Math.floor(c.sampleRate * sec);
    const buf = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        lp = lp * 0.6 + (Math.random() * 2 - 1) * 0.4;
        d[i] = lp * Math.pow(1 - t, decay) * (i < 200 ? i / 200 : 1);
      }
    }
    return buf;
  }

  loopNoise(buf, type, freq, gain) {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = c.createGain();
    g.gain.value = gain;
    s.connect(f).connect(g).connect(this.sfxBus);
    s.start();
    return { s, f, g };
  }

  // ---------------------------------------------------------------------------------------------
  // building blocks
  env(g, t, a, peak, dec, sus = 0, rel = 0) {
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    if (rel > 0) {
      g.gain.setTargetAtTime(sus, t + a, dec / 3);
      g.gain.setTargetAtTime(0.0001, t + a + rel, rel / 4);
    } else g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
  }

  tone(type, f0, f1, t, a, dur, vol, opts = {}) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur * (opts.glide ?? 0.8));
    if (opts.detune) o.detune.value = opts.detune;
    const g = c.createGain();
    this.env(g, t, a, vol, dur);
    let node = o.connect(g);
    if (opts.filter) {
      const f = c.createBiquadFilter();
      f.type = opts.filter;
      f.frequency.value = opts.ff ?? 1000;
      f.Q.value = opts.q ?? 1;
      g.connect(f);
      node = f;
    }
    node.connect(opts.bus || this.sfxBus);
    if (opts.verb) node.connect(this.verbIn);
    o.start(t);
    o.stop(t + a + dur + 0.1);
    return o;
  }

  burst(t, dur, vol, type, f0, f1, opts = {}) {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = opts.brown ? this.brown : this.noise;
    s.playbackRate.value = opts.rate ?? 1;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(f0, t);
    if (f1) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    f.Q.value = opts.q ?? 1;
    const g = c.createGain();
    this.env(g, t, opts.a ?? 0.004, vol, dur);
    s.connect(f).connect(g).connect(opts.bus || this.sfxBus);
    if (opts.verb) g.connect(this.verbIn);
    s.start(t, Math.random() * 1.5);
    s.stop(t + dur + 0.2);
  }

  // a vowel-like growl: saw through two formant filters
  growl(t, f0, f1, dur, vol, vowel = [500, 900]) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.linearRampToValueAtTime(f1, t + dur);
    const lfo = c.createOscillator();
    lfo.frequency.value = 7;
    const lg = c.createGain();
    lg.gain.value = f0 * 0.05;
    lfo.connect(lg).connect(o.frequency);
    const out = c.createGain();
    this.env(out, t, dur * 0.2, vol, dur * 0.8);
    for (const fr of vowel) {
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = fr;
      bp.Q.value = 5;
      o.connect(bp).connect(out);
    }
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 180;
    o.connect(lp).connect(out);
    out.connect(this.sfxBus);
    out.connect(this.verbIn);
    o.start(t); lfo.start(t);
    o.stop(t + dur + 0.2); lfo.stop(t + dur + 0.2);
  }

  // ---------------------------------------------------------------------------------------------
  play(name, k = 1) {
    if (!this.on || this.muted) return;
    const c = this.ctx, t = c.currentTime + 0.005;
    const r = Math.random;
    switch (name) {
      case 'step':
        this.burst(t, 0.08, 0.05 * k, 'bandpass', 900 + r() * 400, 300, { q: 0.8 });
        this.tone('sine', 120, 60, t, 0.002, 0.06, 0.05 * k);
        break;
      case 'swing':
        this.burst(t, 0.22, 0.18, 'bandpass', 600, 3200, { q: 2.5 });
        break;
      case 'heavyWind':
        this.burst(t, 0.5, 0.06, 'bandpass', 300, 900, { q: 3 });
        this.tone('sine', 180, 260, t, 0.3, 0.4, 0.04);
        break;
      case 'heavySwing':
        this.burst(t, 0.35, 0.28, 'bandpass', 300, 2200, { q: 2 });
        this.tone('sawtooth', 90, 50, t, 0.01, 0.25, 0.06, { filter: 'lowpass', ff: 400 });
        break;
      case 'hitStone':
        this.burst(t, 0.12, 0.35, 'highpass', 2500, 1200, {});
        this.tone('triangle', 1400 + r() * 300, 1300, t, 0.001, 0.35, 0.08, { verb: true });
        this.tone('sine', 140, 70, t, 0.002, 0.15, 0.25);
        break;
      case 'foeHit':
        this.burst(t, 0.16, 0.35, 'lowpass', 1800, 400, {});
        this.tone('sine', 220, 90, t, 0.002, 0.14, 0.3);
        this.tone('square', 600 + r() * 200, 900, t + 0.02, 0.005, 0.08, 0.03, { filter: 'lowpass', ff: 1500 });
        break;
      case 'foeDie':
        this.burst(t, 0.4, 0.25, 'bandpass', 800, 200, { q: 0.8 });
        for (let i = 0; i < 3; i++) this.tone('sine', midi(81 + [0, 4, 7][i]), 0, t + i * 0.06, 0.005, 0.6, 0.06, { verb: true });
        break;
      case 'foeChirp':
        this.tone('square', 500 + r() * 200, 900, t, 0.01, 0.12, 0.03, { filter: 'lowpass', ff: 1400 });
        this.tone('square', 700, 1100, t + 0.1, 0.01, 0.1, 0.025, { filter: 'lowpass', ff: 1400 });
        break;
      case 'foeWindup':
        this.tone('square', 300, 700, t, 0.05, 0.5, 0.035, { filter: 'lowpass', ff: 1200 });
        break;
      case 'block':
        for (const f of [880, 1320, 2093]) this.tone('triangle', f, f * 0.99, t, 0.001, 0.4, 0.07, { verb: true });
        this.burst(t, 0.06, 0.25, 'highpass', 3000, 3000, {});
        break;
      case 'dodge':
        this.burst(t, 0.3, 0.12, 'bandpass', 400, 1400, { q: 1.5 });
        break;
      case 'perfect':
        for (let i = 0; i < 4; i++) this.tone('sine', midi(86 + [0, 3, 7, 12][i]), 0, t + i * 0.04, 0.005, 1.0, 0.07, { verb: true });
        this.burst(t, 0.6, 0.08, 'highpass', 4000, 8000, { verb: true });
        break;
      case 'hookThrow':
        for (let i = 0; i < 6; i++) this.burst(t + i * 0.025, 0.03, 0.12, 'bandpass', 3000 + r() * 2000, 0, { q: 6 });
        this.tone('triangle', 900, 1800, t, 0.005, 0.2, 0.05);
        break;
      case 'hookPull':
        this.burst(t, 0.45, 0.14, 'bandpass', 700, 2400, { q: 1.2 });
        for (let i = 0; i < 8; i++) this.burst(t + i * 0.04, 0.025, 0.07, 'bandpass', 4000, 0, { q: 8 });
        break;
      case 'grab':
        this.tone('sine', 110, 55, t, 0.002, 0.18, 0.3);
        this.burst(t, 0.15, 0.2, 'lowpass', 900, 300, {});
        break;
      case 'land':
        this.tone('sine', 100, 45, t, 0.002, 0.18, 0.3 * k);
        this.burst(t, 0.18, 0.18 * k, 'lowpass', 1100, 300, {});
        break;
      case 'hurt':
        this.tone('sine', 160, 60, t, 0.002, 0.25, 0.4);
        this.burst(t, 0.2, 0.3, 'lowpass', 1500, 200, {});
        this.growl(t + 0.02, 160, 120, 0.25, 0.1, [600, 1000]);
        break;
      case 'death':
        this.tone('sawtooth', 220, 55, t, 0.05, 2.5, 0.12, { filter: 'lowpass', ff: 600, verb: true });
        break;
      case 'voidFall':
        this.burst(t, 1.0, 0.2, 'bandpass', 1500, 200, { q: 1 });
        break;
      case 'rise':
        this.burst(t, 8, 0.5, 'lowpass', 90, 260, { brown: true, a: 2.5 });
        for (let i = 0; i < 18; i++) this.burst(t + 1 + r() * 6, 0.25, 0.2, 'bandpass', 300 + r() * 500, 120, { q: 2 });
        this.tone('sine', 35, 48, t, 3, 6, 0.5);
        break;
      case 'roar':
        this.growl(t, 70, 52, 3.2, 0.5, [380, 720]);
        this.growl(t + 0.05, 105, 80, 3.0, 0.3, [600, 1100]);
        this.burst(t, 3.2, 0.25, 'lowpass', 400, 150, { brown: true, a: 0.4 });
        this.tone('sine', 40, 32, t, 0.5, 3, 0.4);
        break;
      case 'growl':
        this.growl(t, 58, 50, 1.4, 0.32 * k, [340, 650]);
        break;
      case 'groan':
        this.growl(t, 48, 38, 2.4, 0.3, [300, 560]);
        this.tone('sine', 36, 30, t, 0.6, 2, 0.25);
        break;
      case 'slamTell':
        this.burst(t, 1.6, 0.25, 'lowpass', 120, 420, { brown: true, a: 1.2 });
        this.burst(t + 0.3, 1.4, 0.06, 'bandpass', 600, 1400, { q: 2, a: 1 });
        break;
      case 'whoosh':
        this.burst(t, 0.6, 0.35 * k, 'bandpass', 150, 600, { q: 1.2, brown: true });
        break;
      case 'slam':
        this.tone('sine', 62, 28, t, 0.003, 1.6, 0.9 * k);
        this.tone('triangle', 120, 40, t, 0.003, 0.6, 0.4 * k);
        this.burst(t, 2.2, 0.7 * k, 'lowpass', 900, 80, { brown: true });
        this.burst(t, 0.35, 0.5 * k, 'lowpass', 3000, 400, {});
        for (let i = 0; i < 14; i++) this.burst(t + 0.1 + r() * 1.4, 0.08, 0.12 * k, 'bandpass', 1200 + r() * 2500, 0, { q: 3 });
        break;
      case 'shatter':
        this.play('slam', 1.2);
        for (let i = 0; i < 30; i++) this.burst(t + r() * 2.5, 0.1, 0.18, 'bandpass', 600 + r() * 3000, 0, { q: 2 });
        this.burst(t + 0.2, 4, 0.4, 'lowpass', 300, 60, { brown: true, a: 0.3 });
        break;
      case 'sweep':
        this.burst(t, 1.0, 0.55, 'bandpass', 120, 800, { q: 0.9, brown: true, a: 0.3 });
        this.growl(t, 52, 60, 1.0, 0.2, [320, 600]);
        break;
      case 'inhale':
        this.burst(t, 2.0, 0.3, 'bandpass', 300, 1600, { q: 1.5, a: 1.6 });
        break;
      case 'breath':
        this.burst(t, 2.4, 0.4, 'bandpass', 900, 500, { q: 0.7, a: 0.1 });
        this.growl(t, 62, 55, 2.4, 0.25, [420, 800]);
        for (let i = 0; i < 16; i++) this.tone('sine', 2000 + r() * 2000, 0, t + r() * 2.2, 0.005, 0.2, 0.015, { verb: true });
        break;
      case 'shake':
        this.burst(t, 1.7, 0.4, 'lowpass', 220, 140, { brown: true, a: 0.1 });
        for (let i = 0; i < 12; i++) this.burst(t + r() * 1.6, 0.06, 0.15, 'bandpass', 800 + r() * 2000, 0, { q: 3 });
        break;
      case 'sealHit':
        this.tone('triangle', midi(76 + Math.floor(r() * 3) * 2), 0, t, 0.001, 1.2, 0.12, { verb: true });
        this.tone('sine', midi(64), 0, t, 0.001, 0.8, 0.1, { verb: true });
        this.burst(t, 0.1, 0.4, 'highpass', 3500, 2000, {});
        this.tone('sine', 100, 50, t, 0.002, 0.2, 0.3);
        break;
      case 'sealBreak':
        for (let i = 0; i < 26; i++) this.tone('triangle', 2000 + r() * 4000, 0, t + r() * 0.5, 0.001, 0.4 + r() * 0.6, 0.03, { verb: true });
        this.burst(t, 0.8, 0.4, 'highpass', 2500, 6000, { verb: true });
        [62, 69, 74, 77, 81].forEach((n, i) => this.tone('sawtooth', midi(n), 0, t + 0.1 + i * 0.05, 0.4, 2.6, 0.035, { filter: 'lowpass', ff: 2200, verb: true }));
        this.tone('sine', 50, 30, t, 0.01, 2, 0.6);
        break;
      case 'wade':
        this.burst(t, 1.6, 0.18, 'lowpass', 300, 120, { brown: true, a: 0.4 });
        break;
      case 'thunder':
        this.burst(t, 3.5, 0.5, 'lowpass', 500, 60, { brown: true, a: 0.02 });
        break;
      case 'tilt':
        this.burst(t, 2.0, 0.3, 'lowpass', 200, 400, { brown: true, a: 0.6 });
        for (let i = 0; i < 10; i++) this.burst(t + r() * 2, 0.07, 0.12, 'bandpass', 900 + r() * 1500, 0, { q: 3 });
        break;
      case 'ui':
        this.tone('sine', midi(81), 0, t, 0.002, 0.25, 0.08, { verb: true });
        break;
      case 'victory':
        [50, 57, 62, 66, 69, 74].forEach((n, i) => this.tone('sawtooth', midi(n), 0, t + i * 0.15, 1.5, 6, 0.03, { filter: 'lowpass', ff: 1800, verb: true }));
        break;
    }
  }

  setWind(level) {
    if (!this.on) return;
    this.wind.g.gain.setTargetAtTime(0.04 + level * 0.1, this.ctx.currentTime, 0.5);
    this.wind.f.frequency.setTargetAtTime(300 + level * 500, this.ctx.currentTime, 0.5);
  }

  // ---------------------------------------------------------------------------------------------
  // The score. intensity: 0 title, 1 stair, 2 first phase, 3 second, 4 third, 5 victory, -1 defeat
  setMusic(intensity) {
    this.music.target = intensity;
  }

  updateMusic() {
    if (!this.on) return;
    const c = this.ctx, m = this.music;
    const now = c.currentTime;
    if (m.next < now - 1) m.next = now + 0.05;
    while (m.next < now + 0.2) {
      this.scheduleBeat(m.next);
      const bpm = m.target >= 2 && m.target <= 4 ? 84 : 66;
      m.next += 60 / bpm / 2;
      m.beat++;
    }
  }

  scheduleBeat(t) {
    const m = this.music;
    const lvl = m.target;
    const step = m.beat % 16; // eighth notes in a two bar phrase
    const phrase = Math.floor(m.beat / 16);
    const victory = lvl === 5, defeat = lvl === -1;
    // progressions: minor and modal, a major lift for the ending
    const progs = victory ? [[62, 66, 69], [59, 62, 66], [55, 59, 62], [57, 61, 64]]
      : [[62, 65, 69], [58, 62, 65], [53, 57, 60], [60, 64, 67]];
    const chord = progs[phrase % 4];
    const bus = this.musBus;
    if (step === 0) {
      // pad: two detuned saws per chord tone, slow swell
      const padVol = defeat ? 0.02 : 0.028 + Math.max(0, lvl) * 0.004;
      for (const n of chord) {
        for (const d of [-7, 7]) this.tone('sawtooth', midi(n - 12), 0, t, 1.6, 4.6, padVol, { detune: d, filter: 'lowpass', ff: 500 + Math.max(0, lvl) * 300, bus });
      }
      this.tone('sine', midi(chord[0] - 24), 0, t, 1.0, 4.8, 0.09, { bus });
      if (lvl >= 1 && !defeat) {
        // choir aah on the top voices
        for (const n of chord) this.voice(t + 0.05, midi(n + (lvl >= 3 ? 12 : 0)), 4.4, 0.018 + lvl * 0.003);
      }
    }
    // harp arpeggios on the stair and the title, sparse in the fight
    if ((lvl <= 1 || victory) && !defeat) {
      if (step % 2 === 0 || (lvl === 1 && step % 3 === 0)) {
        const n = chord[(step / 2 + phrase) % 3 | 0] + (step % 4 === 0 ? 12 : 24);
        this.pluck(t, midi(n), 0.05);
      }
    } else if (lvl >= 2 && lvl <= 4 && step % 4 === 2 && Math.random() < 0.5) {
      this.pluck(t, midi(chord[Math.floor(Math.random() * 3)] + 24), 0.035);
    }
    // war drums
    if (lvl >= 2 && lvl <= 4) {
      const pat = lvl === 2 ? [0, 8] : lvl === 3 ? [0, 6, 8, 14] : [0, 3, 6, 8, 11, 14, 15];
      if (pat.includes(step)) this.taiko(t, step === 0 ? 1 : 0.6);
      if (lvl >= 3 && step % 2 === 1) this.burst(t, 0.06, 0.03, 'highpass', 5000, 0, { bus });
    }
    // low brass ostinato for the crown
    if (lvl >= 3 && lvl <= 4 && [0, 3, 6, 10].includes(step)) {
      const n = chord[0] - 24 + (step === 6 ? 3 : step === 10 ? 7 : 0);
      this.tone('sawtooth', midi(n), 0, t, 0.04, 0.5, lvl === 4 ? 0.06 : 0.04, { filter: 'lowpass', ff: 700, bus });
    }
  }

  voice(t, f, dur, vol) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = f;
    const vib = c.createOscillator();
    vib.frequency.value = 5;
    const vg = c.createGain();
    vg.gain.value = f * 0.006;
    vib.connect(vg).connect(o.frequency);
    const g = c.createGain();
    this.env(g, t, 1.2, vol, 1, vol * 0.8, dur - 1.2);
    for (const [fr, q] of [[730, 8], [1090, 8], [2440, 10]]) {
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = fr;
      bp.Q.value = q;
      o.connect(bp).connect(g);
    }
    g.connect(this.musBus);
    o.start(t); vib.start(t);
    o.stop(t + dur + 1.5); vib.stop(t + dur + 1.5);
  }

  pluck(t, f, vol) {
    this.tone('triangle', f, 0, t, 0.002, 1.6, vol, { bus: this.musBus });
    this.tone('sine', f * 2, 0, t, 0.002, 0.6, vol * 0.35, { bus: this.musBus });
  }

  taiko(t, k) {
    this.tone('sine', 95, 45, t, 0.002, 0.5, 0.35 * k, { bus: this.musBus, glide: 0.4 });
    this.burst(t, 0.12, 0.12 * k, 'lowpass', 1200, 300, { bus: this.musBus });
  }
}
