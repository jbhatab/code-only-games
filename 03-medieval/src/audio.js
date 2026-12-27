// Sound, all of it made here with Web Audio: plucked lute strings (Karplus-Strong), a reed
// drone, a tabor, horns, and the noises of battle built from filtered noise. The music follows
// the fighting: calm strings while the armies form, drum and horn when the lines meet.

const SCALE = [0, 2, 3, 5, 7, 9, 10];        // dorian steps
const ROOT = 50;                              // D3
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

// motifs as scale degrees; the player hears a few of these varied for the whole game
const MOTIFS = [
  [0, 2, 4, 2, 3, 1, 0, -1],
  [4, 3, 2, 1, 2, 0, 1, -3],
  [0, 4, 3, 4, 5, 4, 2, 4],
  [7, 6, 4, 5, 4, 2, 3, 1],
  [2, 1, 0, 1, 2, 4, 2, 0],
];

export class Audio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.paused = false;
    this.ok = false;
    this.panFn = null;
    // per frame tallies from simulation events
    this.tally = { clash: 0, death: 0, arrowHit: 0, volley: 0, impact: 0, brace: 0 };
    this.tx = { clash: 0, death: 0, arrowHit: 0, impact: 0 };
    this.last = {};
    this.music = { next: 0, step: 0, motif: 0, bar: 0, intensity: 0, target: 0 };
    this.hoof = 0;
  }

  // Must run inside a tap or key handler the first time.
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !this.paused) this.ctx.resume().catch(() => {});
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
    this.master.gain.value = this.muted ? 0 : 0.9;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 4;
    comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master.connect(comp);
    comp.connect(c.destination);
    this.sfx = c.createGain(); this.sfx.gain.value = 0.85; this.sfx.connect(this.master);
    this.mus = c.createGain(); this.mus.gain.value = 0.42; this.mus.connect(this.master);
    // a short room so plucks and horns sit in a hall
    this.verb = c.createConvolver();
    this.verb.buffer = this.makeVerb(1.6);
    const vg = c.createGain(); vg.gain.value = 0.22;
    this.verb.connect(vg); vg.connect(this.master);
    this.noise = this.makeNoise(2);
    this.strings = new Map();
    for (let d = -3; d <= 14; d++) this.string(this.degToMidi(d));
    this.startDrone();
    this.startHooves();
    this.ok = true;
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.05);
  }

  setPaused(p) {
    this.paused = p;
    if (!this.ctx) return;
    if (p) this.ctx.suspend().catch(() => {});
    else this.ctx.resume().catch(() => {});
  }

  // ---- building blocks ------------------------------------------------------------------------
  makeNoise(sec) {
    const c = this.ctx, n = Math.floor(c.sampleRate * sec);
    const b = c.createBuffer(1, n, c.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  makeVerb(sec) {
    const c = this.ctx, n = Math.floor(c.sampleRate * sec);
    const b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2);
    }
    return b;
  }

  degToMidi(d) {
    const o = Math.floor(d / 7), k = ((d % 7) + 7) % 7;
    return ROOT + o * 12 + SCALE[k];
  }

  // a plucked string, made once per pitch
  string(midi) {
    if (this.strings.has(midi)) return this.strings.get(midi);
    const c = this.ctx, sr = c.sampleRate;
    const f = mtof(midi), len = Math.floor(sr * 1.8);
    const N = Math.max(2, Math.round(sr / f));
    const b = c.createBuffer(1, len, sr);
    const d = b.getChannelData(0);
    for (let i = 0; i < N; i++) d[i] = (Math.random() * 2 - 1) * 0.8;
    // soften the pluck a touch so it sounds like gut, not wire
    for (let i = 1; i < N; i++) d[i] = d[i] * 0.6 + d[i - 1] * 0.4;
    const decay = 0.996 - Math.max(0, midi - 60) * 0.0004;
    for (let i = N; i < len; i++) d[i] = (d[i - N] + d[i - N + 1]) * 0.5 * decay;
    this.strings.set(midi, b);
    return b;
  }

  out(pan) {
    // a gain into the effects bus, panned
    const c = this.ctx;
    const g = c.createGain();
    if (pan && c.createStereoPanner) {
      const p = c.createStereoPanner();
      p.pan.value = Math.max(-0.9, Math.min(0.9, pan));
      g.connect(p); p.connect(this.sfx);
    } else g.connect(this.sfx);
    return g;
  }

  noiseHit(t, { freq = 1000, q = 1, type = 'bandpass', dur = 0.1, vol = 0.3, attack = 0.002, pan = 0, sweep = 0, verb = 0, dest = null }) {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * sweep), t + dur);
    const g = dest || this.out(pan);
    const e = c.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(vol, t + attack);
    e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(e); e.connect(g);
    if (verb) { const v = c.createGain(); v.gain.value = verb; e.connect(v); v.connect(this.verb); }
    s.start(t, Math.random() * 1.5, dur + 0.05);
  }

  tone(t, { freq = 440, type = 'sine', dur = 0.2, vol = 0.2, attack = 0.005, slide = 0, pan = 0, verb = 0, dest = null, filter = 0 }) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
    const e = c.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(vol, t + attack);
    e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node = o;
    if (filter) {
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filter; f.Q.value = 0.7;
      o.connect(f); node = f;
    }
    node.connect(e);
    e.connect(dest || this.out(pan));
    if (verb) { const v = c.createGain(); v.gain.value = verb; e.connect(v); v.connect(this.verb); }
    o.start(t); o.stop(t + dur + 0.05);
  }

  pluck(t, midi, vol = 0.25, pan = 0) {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = this.string(midi);
    const g = c.createGain();
    g.gain.value = vol;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2600;
    s.connect(f); f.connect(g);
    if (pan && c.createStereoPanner) {
      const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p); p.connect(this.mus);
    } else g.connect(this.mus);
    const v = c.createGain(); v.gain.value = 0.5; g.connect(v); v.connect(this.verb);
    s.start(t);
    s.stop(t + 1.8);
  }

  horn(t, notes, { vol = 0.16, dur = 0.42, gap = 0.36, dest = null, bright = 1 } = {}) {
    // a brassy reed: two detuned saws through a swelling low pass
    const c = this.ctx;
    notes.forEach((m, k) => {
      const tt = t + k * gap;
      const d = k === notes.length - 1 ? dur * 2.2 : dur;
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 2;
      f.frequency.setValueAtTime(300, tt);
      f.frequency.linearRampToValueAtTime(1800 * bright, tt + 0.08);
      f.frequency.exponentialRampToValueAtTime(700, tt + d);
      const e = c.createGain();
      e.gain.setValueAtTime(0.0001, tt);
      e.gain.exponentialRampToValueAtTime(vol, tt + 0.05);
      e.gain.setValueAtTime(vol, tt + d * 0.7);
      e.gain.exponentialRampToValueAtTime(0.0001, tt + d);
      for (const det of [-6, 5]) {
        const o = c.createOscillator();
        o.type = 'sawtooth'; o.frequency.value = mtof(m); o.detune.value = det;
        o.connect(f); o.start(tt); o.stop(tt + d + 0.05);
      }
      f.connect(e); e.connect(dest || this.sfx);
      const v = c.createGain(); v.gain.value = 0.6; e.connect(v); v.connect(this.verb);
    });
  }

  drum(t, vol = 0.3, low = false) {
    // a tabor: pitched skin and a slap of the snare string
    this.tone(t, { freq: low ? 120 : 190, slide: 0.5, dur: low ? 0.28 : 0.16, vol: vol, dest: this.mus });
    this.noiseHit(t, { freq: 1800, q: 0.8, dur: 0.07, vol: vol * 0.45, dest: this.mus });
  }

  // ---- loops ------------------------------------------------------------------------------------
  startDrone() {
    const c = this.ctx;
    this.droneGain = c.createGain();
    this.droneGain.gain.value = 0.0;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 520; f.Q.value = 0.8;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.07;
    const lg = c.createGain(); lg.gain.value = 160;
    lfo.connect(lg); lg.connect(f.frequency); lfo.start();
    for (const [m, det] of [[38, -4], [38, 4], [45, 0], [50, 2]]) {
      const o = c.createOscillator();
      o.type = m === 50 ? 'triangle' : 'sawtooth';
      o.frequency.value = mtof(m); o.detune.value = det;
      const g = c.createGain(); g.gain.value = m === 50 ? 0.4 : 0.28;
      o.connect(g); g.connect(f); o.start();
    }
    f.connect(this.droneGain);
    this.droneGain.connect(this.mus);
  }

  startHooves() {
    // a looping gallop rumble whose loudness follows the riders at a run
    const c = this.ctx;
    const len = Math.floor(c.sampleRate * 0.75);
    const b = c.createBuffer(1, len, c.sampleRate);
    const d = b.getChannelData(0);
    const beats = [0, 0.09, 0.19, 0.375, 0.465, 0.565];
    for (const bt of beats) {
      const s0 = Math.floor(bt * c.sampleRate);
      for (let i = 0; i < 2600 && s0 + i < len; i++) {
        const env = Math.exp(-i / 420);
        d[s0 + i] += (Math.random() * 2 - 1) * env * 0.8 + Math.sin(i * 0.035) * env * 0.6;
      }
    }
    const src = c.createBufferSource();
    src.buffer = b; src.loop = true;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420;
    this.hoofGain = c.createGain(); this.hoofGain.gain.value = 0;
    src.connect(f); f.connect(this.hoofGain); this.hoofGain.connect(this.sfx);
    src.start();
    // a second loop out of step so many riders blur into thunder
    const src2 = c.createBufferSource();
    src2.buffer = b; src2.loop = true; src2.playbackRate.value = 1.13;
    src2.connect(f); src2.start(c.currentTime + 0.21);
  }

  // ---- events -------------------------------------------------------------------------------------
  live() { return this.ok && this.ctx.state === 'running' && !this.paused; }

  event(e) {
    if (!this.live()) return;
    const T = this.tally;
    switch (e.k) {
      case 'clash': T.clash++; this.tx.clash = e.x; break;
      case 'death': T.death++; this.tx.death = e.x; break;
      case 'arrowHit': T.arrowHit++; this.tx.arrowHit = e.x; break;
      case 'impact': T.impact++; this.tx.impact = e.x; break;
      case 'brace': T.brace++; break;
      case 'volley': if (this.gap('volley', 0.12)) this.volley(e); break;
      case 'stoneLaunch': this.launch(e); break;
      case 'stoneHit': if (!e.a) this.thud(e); break;
      case 'wallHit': this.wallHit(e, false); break;
      case 'wallBreak': this.wallHit(e, true); break;
      case 'engineWind': if (this.gap('wind', 0.5)) this.creak(e); break;
      case 'engineDown': this.crash(e); break;
      case 'rout': this.routCall(e); break;
      case 'rally': if (e.a === 0) this.horn(this.ctx.currentTime + 0.02, [57, 62], { vol: 0.08, dur: 0.3, gap: 0.22 }); break;
      case 'charge': if (e.b === 0 && this.gap('chargeHorn', 1.2)) this.horn(this.ctx.currentTime + 0.03, [57, 62, 66, 69], { vol: 0.12, dur: 0.22, gap: 0.14 }); break;
    }
  }

  gap(key, sec) {
    const now = this.ctx.currentTime;
    if (now - (this.last[key] || -9) < sec) return false;
    this.last[key] = now;
    return true;
  }

  pan(x, z) { return this.panFn ? this.panFn(x, z) : x / 16; }

  volley(e) {
    const t = this.ctx.currentTime, p = this.pan(e.x, e.z);
    const n = Math.min(1, e.a / 20);
    // bowstrings, then the hiss of many shafts
    for (let k = 0; k < 3; k++) this.tone(t + k * 0.03 + Math.random() * 0.02, { freq: 180 + Math.random() * 60, type: 'triangle', slide: 0.6, dur: 0.09, vol: 0.05 + n * 0.04, pan: p });
    this.noiseHit(t + 0.05, { freq: 1400, q: 1.6, dur: 0.75, vol: 0.05 + n * 0.08, attack: 0.25, sweep: 2.4, pan: p });
  }

  launch(e) {
    const t = this.ctx.currentTime, p = this.pan(e.x, e.z);
    this.tone(t, { freq: 90, type: 'sawtooth', slide: 0.45, dur: 0.35, vol: 0.12, filter: 500, pan: p });
    this.noiseHit(t + 0.05, { freq: 500, q: 0.9, dur: 0.7, vol: 0.16, attack: 0.2, sweep: 3, pan: p });
  }

  creak(e) {
    const t = this.ctx.currentTime, p = this.pan(e.x, e.z);
    for (let k = 0; k < 5; k++) this.tone(t + k * 0.09, { freq: 300 + Math.random() * 200, type: 'square', dur: 0.04, vol: 0.025, filter: 1200, pan: p });
  }

  thud(e) {
    const t = this.ctx.currentTime, p = this.pan(e.x, e.z);
    this.tone(t, { freq: 75, slide: 0.45, dur: 0.5, vol: 0.4, pan: p });
    this.noiseHit(t, { freq: 400, type: 'lowpass', q: 0.7, dur: 0.6, vol: 0.32, pan: p, verb: 0.3 });
  }

  wallHit(e, big) {
    const t = this.ctx.currentTime, p = this.pan(e.x, e.z);
    this.tone(t, { freq: 60, slide: 0.5, dur: big ? 1.2 : 0.6, vol: big ? 0.55 : 0.4, pan: p });
    this.noiseHit(t, { freq: big ? 700 : 1100, type: 'lowpass', dur: big ? 2.2 : 0.7, vol: big ? 0.5 : 0.3, pan: p, verb: 0.5 });
    // tumbling stones
    const n = big ? 14 : 4;
    for (let k = 0; k < n; k++) this.noiseHit(t + 0.08 + Math.random() * (big ? 1.4 : 0.5), { freq: 300 + Math.random() * 600, q: 3, dur: 0.08, vol: 0.12 + Math.random() * 0.1, pan: p });
    if (big) {
      const gate = e.a === 1;
      this.horn(t + 0.5, gate ? [62, 66, 69, 74] : [62, 69], { vol: 0.11, dur: 0.3, gap: 0.2 });
    }
  }

  crash(e) {
    const t = this.ctx.currentTime, p = this.pan(e.x, e.z);
    for (let k = 0; k < 8; k++) this.noiseHit(t + Math.random() * 0.5, { freq: 500 + Math.random() * 900, q: 2.5, dur: 0.12, vol: 0.15, pan: p });
    this.tone(t, { freq: 110, slide: 0.5, dur: 0.4, vol: 0.2, pan: p });
  }

  routCall(e) {
    const t = this.ctx.currentTime;
    if (e.a === 1) {
      // theirs: a falling, broken call; ours cheer
      this.horn(t + 0.02, [57, 55, 52], { vol: 0.09, dur: 0.3, gap: 0.24, bright: 0.6 });
      this.noiseHit(t + 0.1, { freq: 900, q: 0.6, dur: 1.2, vol: 0.06, attack: 0.3 });
    } else {
      this.horn(t + 0.02, [50, 49], { vol: 0.12, dur: 0.5, gap: 0.4, bright: 0.5 });
    }
  }

  // input and game moments
  ui(type) {
    if (!this.live()) return;
    const t = this.ctx.currentTime;
    switch (type) {
      case 'select': this.noiseHit(t, { freq: 3800, q: 1.2, dur: 0.05, vol: 0.12 }); this.tone(t, { freq: 880, type: 'triangle', dur: 0.08, vol: 0.05 }); break;
      case 'deny': this.tone(t, { freq: 160, type: 'square', dur: 0.12, vol: 0.05, filter: 600 }); break;
      case 'move': this.drum(t + 0.01, 0.2); this.drum(t + 0.16, 0.14); break;
      case 'line': this.noiseHit(t, { freq: 2500, q: 0.6, dur: 0.25, vol: 0.08, sweep: 1.6 }); this.drum(t + 0.05, 0.22, true); this.drum(t + 0.25, 0.18); break;
      case 'attack': this.tone(t, { freq: 440, type: 'sawtooth', dur: 0.18, vol: 0.06, filter: 1600 }); this.drum(t, 0.22); break;
      case 'charge': break;   // the horn comes from the simulation
      case 'quill': if (this.gap('quill', 0.06)) this.noiseHit(t, { freq: 4200 + Math.random() * 1500, q: 2, dur: 0.05, vol: 0.035 }); break;
    }
  }

  cue(kind) {
    if (!this.live()) return;
    const t = this.ctx.currentTime;
    switch (kind) {
      case 'start': this.pageTurn(t); this.horn(t + 0.4, [62, 69, 74], { vol: 0.1, dur: 0.3, gap: 0.22 }); break;
      case 'turn': this.pageTurn(t); break;
      case 'won': this.horn(t, [62, 66, 69, 74, 74], { vol: 0.14, dur: 0.26, gap: 0.2 }); this.horn(t + 0.8, [57, 62, 66], { vol: 0.08, dur: 0.6, gap: 0.0 }); break;
      case 'lost': this.horn(t, [62, 60, 57, 53], { vol: 0.12, dur: 0.45, gap: 0.4, bright: 0.5 }); break;
      case 'victory': {
        const ch = [[50, 57, 62, 66], [52, 59, 64, 67], [54, 57, 62, 69], [50, 57, 62, 66, 74]];
        ch.forEach((c, k) => this.horn(t + k * 0.5, c, { vol: 0.06, dur: 0.5, gap: 0.0 }));
        break;
      }
      case 'note': this.noiseHit(t, { freq: 5000, q: 1.5, dur: 0.18, vol: 0.04, sweep: 0.7 }); break;
      case 'warn': this.horn(t, [62, 62], { vol: 0.08, dur: 0.16, gap: 0.18, bright: 0.8 }); break;
    }
  }

  pageTurn(t) {
    // a stiff page: a long airy sweep and a few crisp crinkles
    this.noiseHit(t, { freq: 900, q: 0.7, dur: 1.1, vol: 0.18, attack: 0.35, sweep: 3.5 });
    for (let k = 0; k < 6; k++) this.noiseHit(t + 0.15 + Math.random() * 0.7, { freq: 3000 + Math.random() * 3000, q: 4, dur: 0.03, vol: 0.06 });
  }

  // ---- per frame: battle beds, aggregated hits and the music ------------------------------------
  update(game, dt) {
    if (!this.live()) return;
    const c = this.ctx, t = c.currentTime;
    const T = this.tally;
    // melee: a few voices for many clashes
    if (T.clash && this.gap('clash', 0.07)) {
      const n = Math.min(3, Math.ceil(T.clash / 3)), p = this.pan(this.tx.clash, 0);
      for (let k = 0; k < n; k++) {
        const tt = t + Math.random() * 0.05;
        this.noiseHit(tt, { freq: 2600 + Math.random() * 2400, q: 6, dur: 0.06, vol: 0.06, pan: p });
        this.tone(tt, { freq: 1900 + Math.random() * 1600, type: 'triangle', dur: 0.12, vol: 0.022, pan: p });
      }
      T.clash = 0;
    }
    if (T.arrowHit && this.gap('arrowHit', 0.06)) {
      const n = Math.min(3, T.arrowHit);
      for (let k = 0; k < n; k++) this.noiseHit(t + Math.random() * 0.05, { freq: 700 + Math.random() * 500, q: 1.5, dur: 0.05, vol: 0.05, pan: this.pan(this.tx.arrowHit, 0) });
      T.arrowHit = 0;
    }
    if (T.death && this.gap('death', 0.09)) {
      // a soft paper fold for each fall
      const n = Math.min(2, T.death);
      for (let k = 0; k < n; k++) this.noiseHit(t + Math.random() * 0.06, { freq: 1500 + Math.random() * 800, q: 0.9, dur: 0.09, vol: 0.05, sweep: 0.5, pan: this.pan(this.tx.death, 0) });
      T.death = 0;
    }
    if ((T.impact || T.brace) && this.gap('impact', 0.1)) {
      const big = Math.min(1, (T.impact + T.brace) / 8);
      this.tone(t, { freq: 95, slide: 0.5, dur: 0.25, vol: 0.12 + big * 0.18 });
      this.noiseHit(t, { freq: 800, type: 'lowpass', dur: 0.3, vol: 0.1 + big * 0.2, pan: this.pan(this.tx.impact, 0) });
      T.impact = 0; T.brace = 0;
    }
    // riders at a run
    const s = game.sim;
    let riders = 0, fighting = 0;
    for (const R of s.regs) {
      if (R.alive <= 0) continue;
      if (R.type === 2 && R.moving && R.run) riders += R.alive;
      fighting += R.fighting;
    }
    this.hoofGain.gain.setTargetAtTime(Math.min(0.5, riders / 60) * (game.phase === 'play' ? 1 : 0), t, 0.15);
    // music intensity follows the melee
    const M = this.music;
    M.target = game.phase !== 'play' ? 0.05 : game.sub === 'battle' ? Math.min(1, 0.25 + fighting / 140) : 0.15;
    M.intensity += (M.target - M.intensity) * Math.min(1, dt * 0.6);
    this.droneGain.gain.setTargetAtTime(game.phase === 'play' ? 0.05 + M.intensity * 0.05 : 0.04, t, 0.4);
    this.schedule(game);
  }

  schedule(game) {
    const c = this.ctx, M = this.music;
    const bpm = 80 + M.intensity * 36;
    const step = 60 / bpm / 2;   // eighth notes
    if (M.next < c.currentTime) M.next = c.currentTime + 0.05;
    while (M.next < c.currentTime + 0.25) {
      const t = M.next;
      const i = M.step % 8;
      const motif = MOTIFS[M.motif];
      const I = M.intensity;
      // lute: the motif, thinned out when calm
      const play = I > 0.45 || i % 2 === 0 || Math.random() < 0.3;
      if (play) {
        const deg = motif[i] + (M.bar % 4 === 3 ? 2 : 0);
        this.pluck(t, this.degToMidi(deg + 7), 0.16 + I * 0.06, -0.2);
        if (i === 0) this.pluck(t, this.degToMidi((M.bar % 2) ? 4 : 0), 0.18, 0.15);
      }
      // a second voice a third above in the thick of it
      if (I > 0.6 && i % 2 === 1) this.pluck(t, this.degToMidi(motif[i] + 9), 0.08, 0.3);
      // tabor once the lines meet
      if (I > 0.35) {
        const pat = I > 0.7 ? [1, 0, 1, 1, 1, 0, 1, 1] : [1, 0, 0, 1, 1, 0, 0, 0];
        if (pat[i]) this.drum(t, (i === 0 ? 0.24 : 0.14) * Math.min(1, I + 0.2), i === 0);
      }
      M.step++;
      if (M.step % 8 === 0) {
        M.bar++;
        if (M.bar % 2 === 0) M.motif = (M.motif + 1 + (Math.random() < 0.4 ? 1 : 0)) % MOTIFS.length;
      }
      M.next += step;
    }
  }
}
