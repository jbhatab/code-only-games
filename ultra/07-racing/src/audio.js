// All sound is synthesised here with Web Audio: the engine, turbo, gear
// shifts and backfires, tyres on each surface, wind, rain, thunder, impacts,
// the co-driver's chimes and a driving soundtrack that follows the race.
// Nothing starts until a tap or key press allows it.
import { SURF } from './track.js';
import { clamp } from './util.js';

const KEYS = [ // per section: root note (midi) and a chord loop in scale steps
  { root: 45, prog: [0, 5, 3, 6], minor: true }, // desert: A minor
  { root: 50, prog: [0, 3, 5, 4], minor: true }, // canyon: D minor
  { root: 41, prog: [0, 4, 5, 3], minor: false }, // forest: F major
  { root: 40, prog: [0, 5, 6, 4], minor: true }, // switchbacks: E minor
  { root: 48, prog: [0, 5, 3, 4], minor: true }, // summit: C minor
];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

export class Sound {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.ok = false;
    this.section = 0;
    this.musicOn = false;
    this.intensity = 0;
    this.nextBeat = 0;
    this.beat = 0;
    this.bpm = 116;
    this.lastThrottle = 0;
    this.lastGear = 1;
  }

  // Must be called from inside a tap or key handler.
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.build();
      this.ok = true;
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch (e) { this.ctx = null; this.ok = false; }
  }

  noiseBuffer(sec, brown) {
    const ctx = this.ctx;
    const n = Math.floor(ctx.sampleRate * sec);
    const b = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
    }
    return b;
  }

  loopNoise(buf) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf; s.loop = true;
    s.loopStart = 0; s.loopEnd = buf.duration;
    s.start(0, Math.random() * buf.duration);
    return s;
  }

  build() {
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master.connect(comp); comp.connect(ctx.destination);
    this.sfx = ctx.createGain(); this.sfx.gain.value = 1; this.sfx.connect(this.master);
    this.musicBus = ctx.createGain(); this.musicBus.gain.value = 0.0; this.musicBus.connect(this.master);
    this.white = this.noiseBuffer(2.0, false);
    this.brown = this.noiseBuffer(3.0, true);

    // engine: three detuned oscillators through a soft clipper and a filter
    this.eng = ctx.createGain(); this.eng.gain.value = 0;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = (i / 1023) * 2 - 1; curve[i] = Math.tanh(x * 2.6); }
    shaper.curve = curve;
    this.engFilter = ctx.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.Q.value = 2.5;
    this.engAM = ctx.createGain(); this.engAM.gain.value = 0.7;
    this.o1 = ctx.createOscillator(); this.o1.type = 'sawtooth';
    this.o2 = ctx.createOscillator(); this.o2.type = 'square';
    this.o3 = ctx.createOscillator(); this.o3.type = 'sawtooth';
    const g1 = ctx.createGain(); g1.gain.value = 0.5;
    const g2 = ctx.createGain(); g2.gain.value = 0.35;
    const g3 = ctx.createGain(); g3.gain.value = 0.18;
    this.o1.connect(g1); this.o2.connect(g2); this.o3.connect(g3);
    g1.connect(shaper); g2.connect(shaper); g3.connect(shaper);
    shaper.connect(this.engAM); this.engAM.connect(this.engFilter); this.engFilter.connect(this.eng);
    // a firing order lump: amplitude wobble at half the engine pitch
    this.lfo = ctx.createOscillator(); this.lfo.type = 'sine';
    this.lfoG = ctx.createGain(); this.lfoG.gain.value = 0.3;
    this.lfo.connect(this.lfoG); this.lfoG.connect(this.engAM.gain);
    const panE = ctx.createStereoPanner(); panE.pan.value = 0;
    this.eng.connect(panE); panE.connect(this.sfx);
    for (const o of [this.o1, this.o2, this.o3, this.lfo]) o.start();
    // intake roar: noise shaped by the throttle
    this.intake = ctx.createGain(); this.intake.gain.value = 0;
    const inF = ctx.createBiquadFilter(); inF.type = 'bandpass'; inF.frequency.value = 900; inF.Q.value = 0.8;
    this.inF = inF;
    this.loopNoise(this.brown).connect(inF); inF.connect(this.intake); this.intake.connect(this.sfx);
    // turbo whistle
    this.turbo = ctx.createOscillator(); this.turbo.type = 'sine';
    this.turboG = ctx.createGain(); this.turboG.gain.value = 0;
    this.turbo.connect(this.turboG); this.turboG.connect(this.sfx); this.turbo.start();

    // tyres: loose surfaces crunch, tarmac squeals
    this.crunch = ctx.createGain(); this.crunch.gain.value = 0;
    this.crunchF = ctx.createBiquadFilter(); this.crunchF.type = 'bandpass'; this.crunchF.Q.value = 0.7; this.crunchF.frequency.value = 2200;
    const grain = ctx.createGain(); grain.gain.value = 0.6;
    this.grainLfo = ctx.createOscillator(); this.grainLfo.type = 'square'; this.grainLfo.frequency.value = 23;
    const grainDepth = ctx.createGain(); grainDepth.gain.value = 0.4;
    this.grainLfo.connect(grainDepth); grainDepth.connect(grain.gain); this.grainLfo.start();
    this.loopNoise(this.white).connect(this.crunchF); this.crunchF.connect(grain); grain.connect(this.crunch); this.crunch.connect(this.sfx);
    this.squeal = ctx.createGain(); this.squeal.gain.value = 0;
    this.sqO = ctx.createOscillator(); this.sqO.type = 'triangle'; this.sqO.frequency.value = 820;
    this.sqVib = ctx.createOscillator(); this.sqVib.frequency.value = 7;
    const sqVibG = ctx.createGain(); sqVibG.gain.value = 30;
    this.sqVib.connect(sqVibG); sqVibG.connect(this.sqO.frequency);
    const sqF = ctx.createBiquadFilter(); sqF.type = 'bandpass'; sqF.frequency.value = 1500; sqF.Q.value = 3;
    this.loopNoise(this.white).connect(sqF);
    const sqN = ctx.createGain(); sqN.gain.value = 0.5; sqF.connect(sqN); sqN.connect(this.squeal);
    this.sqO.connect(this.squeal); this.squeal.connect(this.sfx);
    this.sqO.start(); this.sqVib.start();
    // rolling rumble, wind, rain, storm
    this.roll = ctx.createGain(); this.roll.gain.value = 0;
    this.rollF = ctx.createBiquadFilter(); this.rollF.type = 'lowpass'; this.rollF.frequency.value = 300;
    this.loopNoise(this.brown).connect(this.rollF); this.rollF.connect(this.roll); this.roll.connect(this.sfx);
    this.wind = ctx.createGain(); this.wind.gain.value = 0;
    this.windF = ctx.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.Q.value = 0.6;
    this.loopNoise(this.white).connect(this.windF); this.windF.connect(this.wind); this.wind.connect(this.sfx);
    this.rain = ctx.createGain(); this.rain.gain.value = 0;
    const rF = ctx.createBiquadFilter(); rF.type = 'highpass'; rF.frequency.value = 2500;
    this.loopNoise(this.white).connect(rF); rF.connect(this.rain); this.rain.connect(this.sfx);
    this.howl = ctx.createGain(); this.howl.gain.value = 0;
    this.howlF = ctx.createBiquadFilter(); this.howlF.type = 'bandpass'; this.howlF.Q.value = 6; this.howlF.frequency.value = 500;
    const hl = ctx.createOscillator(); hl.frequency.value = 0.13;
    const hlg = ctx.createGain(); hlg.gain.value = 220; hl.connect(hlg); hlg.connect(this.howlF.frequency); hl.start();
    this.loopNoise(this.white).connect(this.howlF); this.howlF.connect(this.howl); this.howl.connect(this.sfx);
    this.scrape = ctx.createGain(); this.scrape.gain.value = 0;
    const scF = ctx.createBiquadFilter(); scF.type = 'bandpass'; scF.frequency.value = 3200; scF.Q.value = 2;
    this.loopNoise(this.white).connect(scF); scF.connect(this.scrape); this.scrape.connect(this.sfx);
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.05);
  }

  // One shot noise burst through a filter.
  burst(t, dur, freq, q, gain, type = 'bandpass', brown = false, pan = 0) {
    const ctx = this.ctx;
    const s = ctx.createBufferSource(); s.buffer = brown ? this.brown : this.white;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner(); p.pan.value = pan;
    s.connect(f); f.connect(g); g.connect(p); p.connect(this.sfx);
    s.start(t, Math.random()); s.stop(t + dur + 0.05);
    return f;
  }
  tone(t, freq, dur, gain, type = 'sine', pan = 0, bus, slideTo) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner(); p.pan.value = pan;
    o.connect(g); g.connect(p); p.connect(bus || this.sfx);
    o.start(t); o.stop(t + dur + 0.05);
  }

  backfire() {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    this.burst(t, 0.12, 300, 0.8, 0.9, 'lowpass', true);
    this.burst(t + 0.05, 0.08, 900, 1.2, 0.5, 'bandpass');
    this.tone(t, 70, 0.12, 0.5, 'sine', 0, null, 40);
  }
  blowoff() {
    if (!this.ok) return;
    const f = this.burst(this.ctx.currentTime, 0.35, 2400, 2.5, 0.18, 'bandpass');
    f.frequency.exponentialRampToValueAtTime(900, this.ctx.currentTime + 0.35);
  }
  impact(v) {
    if (!this.ok) return;
    const t = this.ctx.currentTime, k = clamp(v / 15, 0.1, 1);
    this.tone(t, 90, 0.25, 0.8 * k, 'sine', 0, null, 40);
    this.burst(t, 0.2, 600, 0.7, 0.7 * k, 'lowpass', true);
    if (v > 6) this.burst(t + 0.01, 0.3, 3000, 1.5, 0.25 * k, 'bandpass');
  }
  land(power) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    this.tone(t, 65, 0.3, 0.9 * power, 'sine', 0, null, 35);
    this.burst(t, 0.25, 250, 0.7, 0.8 * power, 'lowpass', true);
  }
  thunder(power) {
    if (!this.ok) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.brown;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 180 + power * 300;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1.4 * power, t + 0.08 + Math.random() * 0.2);
    g.gain.exponentialRampToValueAtTime(0.4 * power, t + 1.2); g.gain.exponentialRampToValueAtTime(0.0001, t + 4.5);
    s.connect(f); f.connect(g); g.connect(this.sfx);
    s.start(t, Math.random() * 1.5); s.stop(t + 4.6);
    if (power > 0.6) this.burst(t, 0.4, 1800, 0.5, 0.4 * power, 'highpass');
  }
  // The co-driver: a short call panned to the side of the corner, lower and
  // more notes for tighter corners, a rising call for crests.
  call(n) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    if (n.kind === 'corner') {
      const pan = n.dir * 0.75;
      const base = 520 + n.sev * 70;
      const count = n.sev === 0 ? 3 : n.sev <= 2 ? 2 : 1;
      for (let i = 0; i < count; i++) this.tone(t + i * 0.09, base * (1 - i * 0.12), 0.11, 0.22, 'triangle', pan);
      if (n.wall) this.tone(t + count * 0.09, 300, 0.18, 0.18, 'square', pan);
    } else if (n.kind === 'jump') {
      this.tone(t, 500, 0.18, 0.2, 'triangle', 0, null, 1000);
    } else if (n.kind === 'bridge') {
      this.tone(t, 660, 0.12, 0.18, 'triangle'); this.tone(t + 0.12, 660, 0.12, 0.18, 'triangle');
    }
  }
  beep(hi) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    this.tone(t, hi ? 880 : 440, hi ? 0.6 : 0.25, 0.35, 'square');
  }
  chime(kind) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    const seqs = {
      cp: [72, 76, 79, 84], pass: [74, 79], passed: [70, 65], best: [72, 79, 84, 88],
      win: [60, 64, 67, 72, 76, 79, 84], lose: [64, 60, 55], timeout: [55, 52, 48],
    };
    const s = seqs[kind] || [72];
    s.forEach((m, i) => this.tone(t + i * 0.09, mtof(m), 0.35, 0.16, 'triangle'));
  }

  setSection(i) { this.section = clamp(i, 0, KEYS.length - 1); }

  // Music: a step sequencer scheduled a little ahead of the audio clock.
  music(on, intensity) {
    this.musicOn = on;
    this.intensity = intensity;
    if (!this.ok) return;
    const ctx = this.ctx;
    this.musicBus.gain.setTargetAtTime(this.muted ? 0 : on ? 0.32 : 0.12, ctx.currentTime, 0.5);
    const spb = 60 / this.bpm / 2; // eighth notes
    if (this.nextBeat < ctx.currentTime) this.nextBeat = ctx.currentTime + 0.05;
    while (this.nextBeat < ctx.currentTime + 0.25) {
      this.playStep(this.beat, this.nextBeat, spb);
      this.beat++;
      this.nextBeat += spb;
    }
  }

  playStep(b, t, spb) {
    const K = KEYS[this.section];
    const sc = K.minor ? MINOR : MAJOR;
    const bar = Math.floor(b / 8) % 4;
    const step = b % 8;
    const deg = K.prog[bar];
    const note = (d, oct) => K.root + 12 * oct + sc[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
    const I = this.intensity;
    const bus = this.musicBus;
    // pad on the bar
    if (step === 0) {
      for (const d of [0, 2, 4]) this.tone(t, mtof(note(deg + d, 1)), spb * 8, 0.05, 'sawtooth', (d - 2) * 0.2, bus);
    }
    // bass pulse
    if (this.musicOn) {
      const bn = note(deg, 0) - 12;
      if (step % 2 === 0 || I > 0.6) this.tone(t, mtof(bn + (step === 6 ? 12 : 0)), spb * 0.9, 0.22, 'square', 0, bus);
      // arpeggio as the race heats up
      if (I > 0.3) {
        const arp = [0, 2, 4, 7, 4, 2, 4, 7];
        this.tone(t, mtof(note(deg + arp[step], 2)), spb * 0.7, 0.05 + I * 0.04, 'triangle', step % 2 ? 0.4 : -0.4, bus);
      }
      // drums
      if (step % 4 === 0) { this.tone(t, 120, 0.18, 0.6, 'sine', 0, bus, 40); }
      if (I > 0.5 && step % 4 === 2) this.burstBus(t, 0.12, 1800, 0.8, 0.22, bus);
      if (step % 2 === 1 || I > 0.75) this.burstBus(t, 0.04, 8000, 1, 0.06 + I * 0.04, bus, 'highpass');
    }
  }
  burstBus(t, dur, f, q, g, bus, type = 'bandpass') {
    const ctx = this.ctx;
    const s = ctx.createBufferSource(); s.buffer = this.white;
    const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const gn = ctx.createGain(); gn.gain.setValueAtTime(g, t); gn.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(fl); fl.connect(gn); gn.connect(bus);
    s.start(t, Math.random()); s.stop(t + dur + 0.02);
  }

  // Continuous sounds follow the player's car every frame.
  update(car, inp, env, dt) {
    if (!this.ok) return;
    const ctx = this.ctx, t = ctx.currentTime, tc = 0.03;
    const rpm = car.rpm;
    const thr = inp.throttle;
    const f = 38 + rpm * 175;
    this.o1.frequency.setTargetAtTime(f, t, tc);
    this.o2.frequency.setTargetAtTime(f * 0.5, t, tc);
    this.o3.frequency.setTargetAtTime(f * 2.01, t, tc);
    this.lfo.frequency.setTargetAtTime(f * 0.5, t, tc);
    const load = env.racing ? thr : thr * 0.5;
    this.engFilter.frequency.setTargetAtTime(300 + load * 1900 + rpm * 1400, t, tc);
    const limiter = car.revLimit && Math.sin(t * 60) > 0 ? 0.55 : 1;
    this.eng.gain.setTargetAtTime((0.12 + load * 0.16 + rpm * 0.08) * limiter, t, tc);
    this.inF.frequency.setTargetAtTime(500 + rpm * 1600, t, tc);
    this.intake.gain.setTargetAtTime(load * rpm * 0.25, t, tc);
    this.turbo.frequency.setTargetAtTime(2600 + rpm * 3800, t, 0.1);
    this.turboG.gain.setTargetAtTime(load * rpm * rpm * 0.025, t, 0.15);
    if (this.lastThrottle > 0.7 && thr < 0.2 && rpm > 0.55) { this.blowoff(); if (Math.random() < 0.5) this.backfire(); }
    this.lastThrottle = thr;
    if (car.gear > this.lastGear && rpm > 0.4) this.backfire();
    this.lastGear = car.gear;
    // tyres
    let slipLoose = 0, slipHard = 0, surf = car.surf;
    for (let i = 0; i < 4; i++) {
      if (!car.wContact[i]) continue;
      if (car.wSurf[i] === SURF.TARMAC) slipHard += car.wSlip[i]; else slipLoose += car.wSlip[i];
    }
    const spd = car.speed;
    const grounded = car.grounded > 0 ? 1 : 0;
    const loose = surf !== SURF.TARMAC;
    this.crunchF.frequency.setTargetAtTime(surf === SURF.SNOW ? 1400 : surf === SURF.MUD ? 700 : surf === SURF.SAND ? 1700 : 2600, t, 0.1);
    this.grainLfo.frequency.setTargetAtTime(14 + spd * 0.8, t, 0.1);
    this.crunch.gain.setTargetAtTime(grounded * clamp(slipLoose * 0.025 + (loose ? spd * 0.004 : 0), 0, 0.5), t, 0.05);
    this.squeal.gain.setTargetAtTime(grounded * clamp((slipHard - 6) * 0.01, 0, 0.16), t, 0.05);
    this.sqO.frequency.setTargetAtTime(700 + clamp(slipHard, 0, 30) * 12, t, 0.08);
    this.rollF.frequency.setTargetAtTime(120 + spd * 6, t, 0.1);
    this.roll.gain.setTargetAtTime(grounded * clamp(spd * (loose ? 0.012 : 0.006), 0, 0.45), t, 0.08);
    this.windF.frequency.setTargetAtTime(400 + spd * 18, t, 0.1);
    this.wind.gain.setTargetAtTime(clamp(spd * spd * 0.00006, 0, 0.3) + (1 - grounded) * 0.05, t, 0.1);
    this.rain.gain.setTargetAtTime(env.rain * 0.12, t, 0.3);
    this.howl.gain.setTargetAtTime(env.storm * 0.12, t, 0.5);
    this.scrape.gain.setTargetAtTime(clamp(car.scrape, 0, 1) * 0.3, t, 0.03);
    car.scrape *= Math.exp(-dt * 8);
  }
}
