// Every sound is synthesized here with Web Audio: layered guns, metal hits, machines, the hall's drone and a
// generative score that follows the fight. If the browser refuses audio the game simply plays silent.

const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);

export class Audio {
  constructor(game) {
    this.game = game;
    this.ctx = null; this.ok = false;
    this.voices = 0;
    this.lastT = {};
    this.music = { step: 0, next: 0, bpm: 132, intensity: 0, target: 0 };
    this.charge = null;
  }

  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC({ latencyHint: 'interactive' });
        this.build();
      }
      if (this.ctx.state !== 'running') { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => {}); }
      this.ok = true;
    } catch (e) { this.ok = false; this.ctx = null; }
  }

  build() {
    const c = this.ctx;
    this.master = c.createGain(); this.master.gain.value = 0.85;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 5; comp.attack.value = 0.003; comp.release.value = 0.18;
    this.master.connect(comp); comp.connect(c.destination);
    this.sfx = c.createGain(); this.sfx.gain.value = 0.9; this.sfx.connect(this.master);
    this.mus = c.createGain(); this.mus.gain.value = 0.32; this.mus.connect(this.master);
    // a metal hall: generated impulse response
    const len = Math.floor(c.sampleRate * 2.4);
    const ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / c.sampleRate;
        const ring = 0.6 + 0.4 * Math.sin(t * 2 * Math.PI * (ch ? 173 : 181)) * Math.exp(-t * 3);
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2) * Math.exp(-t * 1.2) * ring;
      }
    }
    this.verb = c.createConvolver(); this.verb.buffer = ir;
    this.verbIn = c.createGain(); this.verbIn.gain.value = 0.32;
    this.verbIn.connect(this.verb); this.verb.connect(this.master);
    this.mus.connect(this.verbIn);
    // noise
    const nb = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    this.noiseBuf = nb;
    // a waveshaper for grit
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 3.2); }
    this.curve = curve;
    this.buildAmbience();
  }

  buildAmbience() {
    const c = this.ctx;
    // deep hall rumble and the turbine
    const n = c.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 110;
    const g = c.createGain(); g.gain.value = 0.32;
    n.connect(lp); lp.connect(g); g.connect(this.master);
    n.start();
    const n2 = c.createBufferSource(); n2.buffer = this.noiseBuf; n2.loop = true; n2.playbackRate.value = 0.7;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 420; bp.Q.value = 1.5;
    const g2 = c.createGain(); g2.gain.value = 0.05;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.9 * 7 / (2 * Math.PI);
    const lg = c.createGain(); lg.gain.value = 0.03;
    lfo.connect(lg); lg.connect(g2.gain);
    n2.connect(bp); bp.connect(g2); g2.connect(this.master); n2.start(); lfo.start();
    // a hum
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 49;
    const ol = c.createBiquadFilter(); ol.type = 'lowpass'; ol.frequency.value = 160;
    const og = c.createGain(); og.gain.value = 0.035;
    o.connect(ol); ol.connect(og); og.connect(this.master); o.start();
    this.ambG = g;
  }

  // ---------- building blocks ----------
  t0() { return this.ctx.currentTime + 0.005; }

  out(pan, gain, wet) {
    const c = this.ctx;
    const g = c.createGain(); g.gain.value = gain;
    let node = g;
    if (pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p); node = p; }
    node.connect(this.sfx);
    if (wet > 0) { const w = c.createGain(); w.gain.value = wet; node.connect(w); w.connect(this.verbIn); }
    return g;
  }

  noise(dest, t, dur, type, f0, f1, q, a, attack = 0.002, rate = 1) {
    const c = this.ctx;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.playbackRate.value = rate;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(a, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(dest);
    s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
  }

  tone(dest, t, dur, type, f0, f1, a, attack = 0.002, shape = false) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(a, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    if (shape) { const ws = c.createWaveShaper(); ws.curve = this.curve; o.connect(ws); ws.connect(g); } else o.connect(g);
    g.connect(dest);
    o.start(t); o.stop(t + dur + 0.05);
  }

  metal(dest, t, f, dur, a) {
    // inharmonic partials of struck steel
    const ratios = [1, 2.76, 5.4, 8.93];
    for (let i = 0; i < ratios.length; i++) this.tone(dest, t, dur * (1 - i * 0.18), 'sine', f * ratios[i], f * ratios[i] * 0.995, a / (1 + i * 0.9), 0.001);
  }

  // where a sound is, relative to the listener
  place(x, z) {
    const p = this.game.player;
    const dx = x - p.x, dz = z - p.z;
    const d = Math.hypot(dx, dz);
    const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
    const pan = d > 0.5 ? (dx * rx + dz * rz) / d : 0;
    const gain = 1 / (1 + d / 9);
    return [pan * 0.8, gain];
  }

  limit(key, gap) {
    const t = this.ctx.currentTime;
    if (this.lastT[key] !== undefined && t - this.lastT[key] < gap) return false;
    this.lastT[key] = t;
    return true;
  }

  // ---------- events ----------
  tick(dt, game) {
    if (!this.ok || !this.ctx || this.ctx.state !== 'running') return;
    for (let i = 0; i < game.nev; i++) this.onEvent(game.events[i], game);
    this.updateCharge(game);
    this.updateMusic(game);
  }

  onEvent(e, game) {
    const t = this.t0();
    const r = Math.random;
    switch (e.type) {
      case 'fire': {
        if (e.x === 0) {
          const o = this.out((r() - 0.5) * 0.1, 0.55, 0.15);
          const heat = e.y;
          this.noise(o, t, 0.07, 'bandpass', 2600 + heat * 1500, 900, 1.2, 0.9);
          this.tone(o, t, 0.06, 'square', 210 + r() * 20, 55, 0.35, 0.001, true);
          this.noise(o, t, 0.02, 'highpass', 6000, 6000, 0.7, 0.6);
          this.tone(o, t + 0.03, 0.04, 'triangle', 1900, 1500, 0.08);
          if (heat > 0.6) this.noise(o, t, 0.15, 'highpass', 5000, 7000, 0.5, 0.12 * heat);
        } else if (e.x === 1) {
          const o = this.out(0, 0.9, 0.35);
          this.tone(o, t, 0.4, 'sine', 120, 32, 1.0, 0.002, true);
          this.noise(o, t, 0.45, 'lowpass', 2400, 300, 0.8, 1.0);
          this.noise(o, t, 0.12, 'bandpass', 1200, 600, 1.0, 0.7);
          this.tone(o, t, 0.08, 'sawtooth', 80, 40, 0.5, 0.001, true);
          // the pump
          this.noise(o, t + 0.3, 0.05, 'bandpass', 2600, 2000, 3, 0.35);
          this.noise(o, t + 0.45, 0.06, 'bandpass', 1500, 1100, 3, 0.45);
          this.metal(o, t + 0.46, 520, 0.1, 0.08);
        } else {
          const c = e.z;
          const o = this.out(0, 0.75, 0.4);
          this.tone(o, t, 0.35 + c * 0.3, 'sawtooth', 1800 + c * 800, 120, 0.4 + c * 0.3, 0.001, true);
          this.noise(o, t, 0.25 + c * 0.2, 'highpass', 3000, 1200, 0.7, 0.7);
          this.tone(o, t, 0.3, 'sine', 90, 30, 0.6 + c * 0.4);
          for (let k = 0; k < 4; k++) this.noise(o, t + k * 0.03 + r() * 0.02, 0.03, 'bandpass', 4000 + r() * 3000, 3000, 4, 0.35);
        }
        break;
      }
      case 'reload': { const o = this.out(0.2, 0.5, 0.05); this.noise(o, t, 0.05, 'bandpass', 1800, 1400, 3, 0.5); this.metal(o, t, 640, 0.06, 0.08); this.noise(o, t + 0.2, 0.08, 'bandpass', 900, 700, 2, 0.3); break; }
      case 'magin': { const o = this.out(0.15, 0.6, 0.05); this.noise(o, t, 0.06, 'bandpass', 1200, 900, 2, 0.7); this.metal(o, t, 420, 0.08, 0.12); this.noise(o, t + 0.28, 0.04, 'bandpass', 3200, 2600, 3, 0.5); this.noise(o, t + 0.34, 0.05, 'bandpass', 2000, 1500, 3, 0.5); break; }
      case 'shellin': { const o = this.out(0.1, 0.55, 0.05); this.noise(o, t, 0.05, 'bandpass', 1500, 1000, 2.5, 0.6); this.tone(o, t, 0.06, 'sine', 300, 180, 0.3); break; }
      case 'pump': { const o = this.out(0, 0.6, 0.08); this.noise(o, t, 0.05, 'bandpass', 2600, 2000, 3, 0.5); this.noise(o, t + 0.13, 0.06, 'bandpass', 1500, 1100, 3, 0.6); break; }
      case 'dry': { const o = this.out(0, 0.4, 0); this.noise(o, t, 0.03, 'bandpass', 3000, 3000, 5, 0.5); break; }
      case 'overheat': { const o = this.out(0, 0.5, 0.15); this.noise(o, t, 0.9, 'bandpass', 5000, 2500, 0.8, 0.5, 0.01); this.tone(o, t, 0.25, 'square', 900, 300, 0.12); break; }
      case 'vent': { const o = this.out(0, 0.5, 0.15); this.noise(o, t, 0.8, 'bandpass', 4500, 2200, 0.7, 0.55, 0.02); this.noise(o, t, 0.06, 'bandpass', 1500, 1500, 3, 0.4); break; }
      case 'vented': { const o = this.out(0, 0.4, 0.05); this.metal(o, t, 880, 0.12, 0.12); this.tone(o, t, 0.12, 'sine', 600, 1200, 0.1); break; }
      case 'swap': { const o = this.out(0, 0.4, 0.05); this.noise(o, t, 0.12, 'bandpass', 700, 1600, 1.5, 0.3, 0.02); this.metal(o, t + 0.2, 560, 0.07, 0.1); break; }
      case 'charge0': break;
      case 'impact': {
        if (!this.limit('imp', 0.03)) break;
        const [pan, g] = this.place(e.x, e.z);
        const o = this.out(pan, 0.35 * g, 0.25);
        const steel = e.ref && (e.ref.surface === 'steel' || e.ref.kind === 'piston');
        if (steel) this.metal(o, t, 900 + r() * 700, 0.09, 0.25); else this.noise(o, t, 0.08, 'bandpass', 1400 + r() * 600, 700, 1.2, 0.6);
        if (r() < 0.25) this.tone(o, t, 0.18, 'sine', 3200 + r() * 1500, 1400, 0.04); // ricochet
        break;
      }
      case 'hit': {
        if (!this.limit('hit', 0.025)) break;
        const o = this.out(0, 0.42, 0.1);
        this.metal(o, t, 1150 + r() * 200, 0.12, 0.32);
        this.noise(o, t, 0.03, 'highpass', 5000, 5000, 0.7, 0.4);
        break;
      }
      case 'crit': { const o = this.out(0, 0.4, 0.15); this.metal(o, t, 1850, 0.2, 0.3); break; }
      case 'ping': { if (!this.limit('ping', 0.07)) break; const o = this.out(0, 0.35, 0.3); this.metal(o, t, 2400, 0.25, 0.22); break; }
      case 'killhit': { const o = this.out(0, 0.5, 0.2); this.tone(o, t, 0.16, 'triangle', 1400, 2200, 0.25); this.tone(o, t + 0.05, 0.2, 'triangle', 2100, 2800, 0.16); break; }
      case 'detach': {
        if (!this.limit('det', 0.04)) break;
        const [pan, g] = this.place(e.x, e.z);
        const o = this.out(pan, 0.6 * g, 0.3);
        this.metal(o, t, 380 + r() * 200, 0.3, 0.3);
        this.noise(o, t, 0.2, 'bandpass', 2000, 800, 1, 0.5);
        break;
      }
      case 'clank': { if (!this.limit('clank', 0.05)) break; const [pan, g] = this.place(e.x, e.z); const o = this.out(pan, 0.3 * g * (0.4 + e.a), 0.2); this.metal(o, t, 300 + r() * 500, 0.15, 0.25); break; }
      case 'tink': { if (!this.limit('tink', 0.04)) break; const [pan, g] = this.place(e.x, e.z); const o = this.out(pan, 0.12 * g, 0.05); this.metal(o, t, 3200 + r() * 800, 0.08, 0.25); break; }
      case 'break': { const [pan, g] = this.place(e.x, e.z); const o = this.out(pan, 0.7 * g, 0.4); this.noise(o, t, 0.35, 'lowpass', 3000, 300, 0.7, 0.8); this.metal(o, t, 260, 0.4, 0.3); break; }
      case 'kill': {
        const [pan, g] = this.place(e.x, e.z);
        const big = e.ref && (e.ref.typeName === 'smelter' || e.ref.typeName === 'lancer');
        const o = this.out(pan, (big ? 1 : 0.75) * Math.max(0.4, g), 0.45);
        this.tone(o, t, big ? 0.7 : 0.45, 'sine', big ? 90 : 130, 28, 1, 0.002, true);
        this.noise(o, t, big ? 0.9 : 0.55, 'lowpass', 4000, 200, 0.6, 1);
        this.noise(o, t + 0.05, 0.4, 'bandpass', 2500, 700, 1, 0.4);
        for (let k = 0; k < 4; k++) this.metal(o, t + 0.1 + k * 0.07 + r() * 0.05, 300 + r() * 900, 0.15, 0.1);
        // combo sting rises with the chain
        if (e.b > 1) { const s = this.out(0, 0.25, 0.2); this.tone(s, t + 0.05, 0.25, 'triangle', NOTE(72 + e.b * 2), NOTE(72 + e.b * 2), 0.35); }
        break;
      }
      case 'hurt': {
        const o = this.out(0, 0.7, 0.1);
        this.tone(o, t, 0.25, 'sine', 70, 40, 0.9);
        this.noise(o, t, 0.4, 'bandpass', 3000, 6000, 0.8, 0.45, 0.005);
        this.noise(o, t, 0.1, 'lowpass', 600, 200, 0.7, 0.6);
        break;
      }
      case 'dodge': { const o = this.out(0, 0.35, 0.1); this.tone(o, t, 0.15, 'sine', 1500, 2500, 0.2); break; }
      case 'jump': { const o = this.out(0, 0.3, 0.05); this.noise(o, t, 0.1, 'bandpass', 600, 300, 1, 0.5); this.tone(o, t, 0.12, 'square', 180, 260, 0.05); break; }
      case 'djump': { const o = this.out(0, 0.4, 0.15); this.noise(o, t, 0.3, 'bandpass', 500, 2400, 1.4, 0.6, 0.01); this.tone(o, t, 0.2, 'sine', 120, 70, 0.4); break; }
      case 'dash': { const o = this.out(0, 0.5, 0.15); this.noise(o, t, 0.28, 'bandpass', 400, 2800, 1.1, 0.8, 0.01); this.tone(o, t, 0.12, 'sine', 90, 50, 0.6); break; }
      case 'slide': { const o = this.out(0, 0.35, 0.1); this.noise(o, t, 0.7, 'bandpass', 1800, 900, 1.6, 0.5, 0.02); this.noise(o, t, 0.6, 'highpass', 5000, 3000, 0.7, 0.2, 0.02); break; }
      case 'land': {
        if (e.ref) { if (!this.limit('eland', 0.08)) break; const [pan, g] = this.place(e.x, e.z); const o = this.out(pan, 0.5 * g, 0.25); this.tone(o, t, 0.3, 'sine', 70, 35, 0.9); this.metal(o, t, 180, 0.2, 0.2); break; }
        if (e.a < 0.15) break;
        const o = this.out(0, 0.25 + e.a * 0.5, 0.1); this.tone(o, t, 0.2, 'sine', 90, 40, 0.8); this.noise(o, t, 0.12, 'lowpass', 900, 200, 0.7, 0.6); this.metal(o, t, 240, 0.12, 0.08 * e.a);
        break;
      }
      case 'pstep': { const o = this.out((r() - 0.5) * 0.3, 0.16, 0.05); const steel = e.ref && (e.ref.surface === 'steel' || e.ref.kind !== 'floor'); this.noise(o, t, 0.06, 'bandpass', steel ? 1600 : 700, steel ? 900 : 400, 1.5, 0.6); if (steel) this.metal(o, t, 520 + r() * 60, 0.05, 0.05); break; }
      case 'step': { if (!this.limit('estep', 0.06)) break; const [pan, g] = this.place(e.x, e.z); const o = this.out(pan, 0.45 * g * e.a, 0.2); this.tone(o, t, 0.18, 'sine', 60, 35, 0.8); this.noise(o, t, 0.08, 'bandpass', 600, 300, 1, 0.3); this.noise(o, t + 0.02, 0.1, 'bandpass', 3500, 2000, 2, 0.15); break; }
      case 'pad': { const o = this.out(0, 0.6, 0.3); this.noise(o, t, 0.45, 'bandpass', 300, 3000, 1, 0.8, 0.01); this.tone(o, t, 0.3, 'sine', 80, 220, 0.5); break; }
      case 'slagbounce': { const o = this.out(0, 0.7, 0.2); this.noise(o, t, 0.6, 'highpass', 2000, 5000, 0.6, 0.7); this.tone(o, t, 0.2, 'sine', 100, 60, 0.6); break; }
      case 'spawn': {
        const [pan, g] = this.place(e.x, e.z);
        const o = this.out(pan, 0.45 * g, 0.35);
        this.noise(o, t, 0.5, 'bandpass', 3500, 1500, 0.8, 0.5, 0.05);
        this.metal(o, t + 0.1, 210 + r() * 40, 0.35, 0.2);
        break;
      }
      case 'windup': { const [pan, g] = this.place(e.x, e.z); const o = this.out(pan, 0.5 * Math.max(0.5, g), 0.2); this.tone(o, t, 0.5, 'sawtooth', 220, 880, 0.2, 0.05); this.tone(o, t, 0.5, 'square', 223, 890, 0.08, 0.05); break; }
      case 'torch': { const [pan, g] = this.place(e.x, e.z); const o = this.out(pan, 0.8 * g, 0.2); this.noise(o, t, 0.5, 'lowpass', 1500, 500, 0.7, 0.9, 0.02, 0.6); this.noise(o, t, 0.45, 'bandpass', 3000, 2000, 1, 0.3, 0.02); break; }
      case 'shot': {
        if (!this.limit('shot', 0.04)) break;
        const [pan, g] = this.place(e.x, e.z); const o = this.out(pan, 0.45 * Math.max(0.35, g), 0.2);
        if (e.ref && e.ref.kind === 'glob') { this.tone(o, t, 0.25, 'sine', 120, 300, 0.6); this.noise(o, t, 0.25, 'lowpass', 800, 300, 1, 0.5); }
        else { this.tone(o, t, 0.12, 'sawtooth', 1600, 400, 0.25); this.noise(o, t, 0.06, 'bandpass', 2500, 1200, 1, 0.3); }
        break;
      }
      case 'volley': { const [pan, g] = this.place(e.x, e.z); const o = this.out(pan, 0.6, 0.3); this.tone(o, t, 0.25, 'sawtooth', 900, 200, 0.3); this.noise(o, t, 0.2, 'bandpass', 1800, 900, 1, 0.4); break; }
      case 'splash': case 'spill': { if (!this.limit('spl', 0.06)) break; const [pan, g] = this.place(e.x, e.z); const o = this.out(pan, 0.6 * g, 0.3); this.noise(o, t, 0.8, 'highpass', 1500, 4500, 0.6, 0.6, 0.01); this.tone(o, t, 0.2, 'sine', 140, 60, 0.6); break; }
      case 'fizzle': { const [pan, g] = this.place(e.x, e.z); const o = this.out(pan, 0.3 * g, 0.1); this.noise(o, t, 0.4, 'highpass', 3000, 6000, 0.6, 0.4); break; }
      case 'charge': { const [pan, g] = this.place(e.x, e.z); const o = this.out(pan, 0.55 * Math.max(0.6, g), 0.3); this.tone(o, t, 1.4, 'sine', 300, 1800, 0.35, 0.1); this.tone(o, t, 1.4, 'sawtooth', 150, 900, 0.08, 0.1); break; }
      case 'beam': { const [pan, g] = this.place(e.x, e.z); const o = this.out(pan, 0.95 * Math.max(0.6, g), 0.5); this.tone(o, t, 0.6, 'sawtooth', 2400, 80, 0.5, 0.001, true); this.noise(o, t, 0.5, 'highpass', 2000, 800, 0.7, 0.7); this.tone(o, t, 0.4, 'sine', 70, 30, 0.8); break; }
      case 'hop': case 'leap': { if (!this.limit('hop', 0.1)) break; const [pan, g] = this.place(e.x, e.z); const o = this.out(pan, 0.35 * g, 0.2); this.noise(o, t, 0.35, 'bandpass', 500, 2500, 1, 0.5, 0.01); break; }
      case 'crash': { const [pan, g] = this.place(e.x, e.z); const o = this.out(pan, 0.4 * g, 0.2); this.tone(o, t, 1.2, 'sawtooth', 600, 90, 0.15, 0.05); break; }
      case 'pickup': {
        const o = this.out(0, 0.45, 0.35);
        if (e.a === 0) { this.tone(o, t, 0.3, 'sine', NOTE(84), NOTE(84), 0.35); this.tone(o, t + 0.06, 0.35, 'sine', NOTE(88), NOTE(88), 0.3); this.tone(o, t + 0.12, 0.5, 'sine', NOTE(91), NOTE(91), 0.3); this.noise(o, t, 0.4, 'highpass', 6000, 8000, 0.5, 0.15); }
        else { this.noise(o, t, 0.05, 'bandpass', 2000, 1500, 3, 0.6); this.metal(o, t + 0.08, 700, 0.1, 0.2); }
        break;
      }
      case 'reshape': {
        const o = this.out(0, 0.9, 0.6);
        this.tone(o, t, 3.2, 'sawtooth', 38, 55, 0.35, 0.3, true);
        this.noise(o, t, 3.0, 'lowpass', 200, 900, 1.2, 0.6, 0.4);
        this.noise(o, t + 0.2, 1.8, 'highpass', 3000, 5000, 0.5, 0.25, 0.3);
        for (let k = 0; k < 6; k++) this.metal(o, t + 0.4 + k * 0.45 + r() * 0.2, 90 + r() * 80, 0.6, 0.15);
        break;
      }
      case 'wave': {
        const o = this.out(0, 0.5, 0.6);
        for (let k = 0; k < 2; k++) { this.tone(o, t + k * 0.55, 0.45, 'sawtooth', 330, 330, 0.25, 0.04); this.tone(o, t + k * 0.55, 0.45, 'sawtooth', 392, 392, 0.2, 0.04); }
        break;
      }
      case 'clear': {
        const o = this.out(0, 0.5, 0.5);
        [62, 69, 74, 81].forEach((n, k) => this.tone(o, t + k * 0.09, 1.4, 'triangle', NOTE(n), NOTE(n), 0.2, 0.01));
        this.noise(o, t, 1.2, 'highpass', 4000, 7000, 0.5, 0.15, 0.05);
        break;
      }
      case 'bossin': { const o = this.out(0, 1, 0.7); this.tone(o, t, 4, 'sawtooth', 41, 41, 0.5, 0.5, true); this.tone(o, t, 4, 'sawtooth', 61.7, 61.7, 0.3, 0.5, true); this.noise(o, t, 4, 'lowpass', 150, 600, 1, 0.5, 1); break; }
      case 'bossready': { const o = this.out(0, 0.8, 0.6); this.tone(o, t, 1.2, 'square', 220, 110, 0.2, 0.01, true); this.metal(o, t, 110, 1.5, 0.4); break; }
      case 'pourstart': { const [pan, g] = this.place(e.x, e.z); const o = this.out(pan, 0.8, 0.5); this.noise(o, t, 2.5, 'lowpass', 400, 900, 1, 0.8, 0.3); this.noise(o, t, 2.5, 'highpass', 2500, 5000, 0.5, 0.25, 0.4); break; }
      case 'beamon': { const o = this.out(0, 0.8, 0.5); this.tone(o, t, 3.4, 'sawtooth', 70, 90, 0.25, 0.2, true); this.tone(o, t, 3.4, 'sine', 1400, 1900, 0.06, 0.3); break; }
      case 'ventbreak': { const o = this.out(0, 1, 0.6); this.tone(o, t, 0.9, 'sine', 80, 25, 1, 0.002, true); this.noise(o, t, 1.2, 'lowpass', 5000, 150, 0.6, 1); this.noise(o, t, 1.5, 'highpass', 3000, 6000, 0.5, 0.4, 0.05); break; }
      case 'phase2': { const o = this.out(0, 1, 0.7); this.tone(o, t, 1.6, 'sine', 60, 22, 1, 0.002, true); this.noise(o, t, 1.6, 'lowpass', 4000, 100, 0.6, 1); for (let k = 0; k < 8; k++) this.metal(o, t + k * 0.1, 150 + r() * 400, 0.5, 0.2); break; }
      case 'explode': { if (!this.limit('expl', 0.12)) break; const o = this.out((r() - 0.5), 0.8, 0.6); this.tone(o, t, 0.8, 'sine', 70, 22, 1, 0.002, true); this.noise(o, t, 1.0, 'lowpass', 3000, 120, 0.6, 1); break; }
      case 'bossdead': { const o = this.out(0, 1, 0.8); this.tone(o, t, 3, 'sine', 55, 18, 1, 0.002, true); this.noise(o, t, 3.5, 'lowpass', 5000, 60, 0.5, 1); this.noise(o, t + 0.5, 3, 'highpass', 2000, 6000, 0.4, 0.3, 0.5); break; }
      case 'over': {
        const o = this.out(0, 0.6, 0.7);
        const win = e.a === 1;
        const notes = win ? [50, 57, 62, 66, 69, 74] : [50, 53, 56, 49];
        notes.forEach((n, k) => this.tone(o, t + k * (win ? 0.14 : 0.32), win ? 2.5 : 1.4, 'triangle', NOTE(n + 12), NOTE(n + 12), 0.22, 0.02));
        if (!win) { this.noise(o, t, 2.5, 'highpass', 1500, 5000, 0.4, 0.4, 0.3); }
        break;
      }
      case 'start': { const o = this.out(0, 0.6, 0.5); this.noise(o, t, 0.6, 'bandpass', 300, 3000, 1, 0.6, 0.02); this.metal(o, t + 0.3, 140, 0.8, 0.3); break; }
    }
  }

  updateCharge(game) {
    const ar = game.arsenal;
    const c = ar.cur === 2 && game.phase === 'play' ? ar.st[2].charge : 0;
    const ctx = this.ctx;
    if (c > 0 && !this.charge) {
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      const o2 = ctx.createOscillator(); o2.type = 'sine';
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 4;
      const g = ctx.createGain(); g.gain.value = 0;
      o.connect(f); o2.connect(g); f.connect(g); g.connect(this.sfx);
      o.start(); o2.start();
      this.charge = { o, o2, f, g };
    }
    if (this.charge) {
      const t = ctx.currentTime;
      const ch = this.charge;
      ch.o.frequency.setTargetAtTime(110 + c * 300, t, 0.03);
      ch.o2.frequency.setTargetAtTime(400 + c * 1400 + (c >= 1 ? Math.sin(t * 60) * 60 : 0), t, 0.03);
      ch.f.frequency.setTargetAtTime(300 + c * 2600, t, 0.03);
      ch.g.gain.setTargetAtTime(c > 0 ? 0.05 + c * 0.12 : 0, t, 0.02);
      if (c <= 0) {
        const n = this.charge; this.charge = null;
        setTimeout(() => { try { n.o.stop(); n.o2.stop(); } catch (e) { /* stopped */ } }, 200);
      }
    }
  }

  // ---------- generative score ----------
  updateMusic(game) {
    const ctx = this.ctx, M = this.music;
    // intensity: calm on the title, builds with machines alive, heat and the boss
    let target = 0.15;
    if (game.phase === 'play') {
      const alive = game.enemies.count;
      target = 0.45 + Math.min(0.35, alive * 0.04) + (game.player.temp > 60 ? 0.15 : 0);
      if (game.boss) target = 1;
      if (game.director.state === 'reshape' || game.director.state === 'clear') target = 0.35;
    } else if (game.phase === 'over') target = 0.05;
    M.intensity += (target - M.intensity) * 0.01;
    const spb = 60 / M.bpm / 4; // sixteenth
    if (M.next < ctx.currentTime) M.next = ctx.currentTime + 0.05;
    while (M.next < ctx.currentTime + 0.12) {
      this.musicStep(M.step, M.next, M.intensity, !!game.boss);
      M.step++; M.next += spb;
    }
  }

  musicStep(s, t, I, boss) {
    const o = this.mus;
    const bar = Math.floor(s / 16) % 4, k = s % 16;
    const root = boss ? 38 : 38; // D
    const prog = boss ? [0, 1, 0, -2] : [0, -4, -2, -5]; // D minor movement
    const r = root + prog[bar];
    // kick
    if (I > 0.3 && (k % 4 === 0 || (I > 0.8 && k === 14))) { this.tone(o, t, 0.25, 'sine', 140, 40, 0.9, 0.002); }
    // clap/snare
    if (I > 0.5 && (k === 4 || k === 12)) { this.noise(o, t, 0.15, 'bandpass', 1800, 1200, 0.8, 0.45, 0.002); this.noise(o, t + 0.01, 0.12, 'highpass', 4000, 4000, 0.5, 0.2); }
    // hats
    if (I > 0.4 && k % 2 === 0) this.noise(o, t, 0.03 + (k % 4 === 2 ? 0.04 : 0), 'highpass', 8000, 8000, 0.6, k % 4 === 2 ? 0.18 : 0.08);
    // bass: driving sixteenths
    if (I > 0.35) {
      const pat = [0, 0, 12, 0, 0, 7, 0, 10, 0, 0, 12, 0, 3, 0, 7, 5];
      if (pat[k] !== undefined && (k % 2 === 0 || I > 0.7)) this.tone(o, t, 0.12, 'sawtooth', NOTE(r + pat[k] - 12), NOTE(r + pat[k] - 12), 0.18, 0.004, true);
    }
    // drone pad, every bar
    if (k === 0) {
      for (const n of [r, r + 7, r + 15]) this.tone(o, t, 60 / this.music.bpm * 4 + 0.3, 'sawtooth', NOTE(n), NOTE(n) * 1.002, 0.035 + (1 - I) * 0.03, 0.4);
    }
    // lead stabs at high intensity
    if (I > 0.75 && (k === 3 || k === 6 || k === 11)) {
      const ln = [74, 72, 77, 69][bar] + (k === 6 ? 3 : 0);
      this.tone(o, t, 0.18, 'square', NOTE(ln - 12), NOTE(ln - 12), 0.06, 0.005);
    }
    // metal percussion: anvil on the off beat
    if (I > 0.6 && k === 10) this.metal(o, t, 620, 0.12, 0.06);
  }
}
