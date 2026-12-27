// Every sound is synthesised here with Web Audio: ambience beds per zone,
// breathing and bubbles, creature calls, interface cues and a generative score
// that thickens with danger. Nothing is loaded.
import { metres, LANTERN } from './field.js';
import { clamp, smoothstep } from './util.js';

let ctx = null, master, wet, dry, under, comp, noiseBuf = null, verb;
const beds = {};
let voices = 0;
const MAXV = 28;

// scales per zone (semitones above the root) and roots: deeper is darker and slower
const ZONE_MUSIC = [
  { root: 57, scale: [0, 2, 4, 7, 9, 12, 14, 16], step: 0.42, chords: [[0, 4, 7], [-3, 0, 4], [5, 9, 12], [2, 5, 9]] },
  { root: 52, scale: [0, 3, 5, 7, 10, 12, 15], step: 0.6, chords: [[0, 3, 7], [-4, 0, 3], [-2, 2, 5], [-5, -1, 2]] },
  { root: 45, scale: [0, 1, 5, 7, 8, 12], step: 0.85, chords: [[0, 3, 7], [1, 5, 8], [-4, 0, 3], [-1, 3, 6]] },
  { root: 40, scale: [0, 2, 3, 7, 10, 14], step: 1.1, chords: [[0, 7, 14], [-2, 5, 10], [3, 7, 10], [0, 3, 7]] },
];
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

export const audio = {
  ok: false, muted: false, errs: 0, lastErr: '',
  init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      build();
      if (this.muted) master.gain.value = 0;
      this.ok = true;
    } catch (e) { ctx = null; this.ok = false; }
  },
  setMuted(m) {
    this.muted = m;
    if (ctx) master.gain.setTargetAtTime(m ? 0 : 0.9, ctx.currentTime, 0.1);
  },
  // a sound bug must never stop the game: count it and keep playing
  event(e, G, cam) { if (this.ok && !this.muted) try { onEvent(e, G, cam); } catch (err) { this.errs++; this.lastErr = String(err); } },
  update(G, cam, dt) { if (this.ok) try { onUpdate(G, cam, dt); } catch (err) { this.errs++; this.lastErr = String(err); } },
};

// ---------------------------------------------------------------------------
function build() {
  master = ctx.createGain(); master.gain.value = 0.9;
  comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18; comp.ratio.value = 3.5; comp.attack.value = 0.01; comp.release.value = 0.25;
  master.connect(comp); comp.connect(ctx.destination);
  // the water: everything passes through a lowpass that closes with depth
  under = ctx.createBiquadFilter(); under.type = 'lowpass'; under.frequency.value = 4200; under.Q.value = 0.4;
  under.connect(master);
  dry = ctx.createGain(); dry.gain.value = 0.85; dry.connect(under);
  // a long dark reverb from a generated impulse
  verb = ctx.createConvolver();
  verb.buffer = impulse(3.6, 2.6);
  wet = ctx.createGain(); wet.gain.value = 0.5;
  verb.connect(wet); wet.connect(under);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  buildBeds();
  music.next = ctx.currentTime + 0.5;
}

function impulse(sec, decay) {
  const n = Math.floor(ctx.sampleRate * sec);
  const b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      lp += (Math.random() * 2 - 1 - lp) * (0.35 - t * 0.25);
      d[i] = lp * Math.pow(1 - t, decay) * (i < 300 ? i / 300 : 1);
    }
  }
  return b;
}

function noise(loop = true) {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf; s.loop = loop;
  s.loopStart = Math.random(); s.loopEnd = 1.9;
  return s;
}
function filt(type, f, q) { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q !== undefined) b.Q.value = q; return b; }
function gain(v) { const g = ctx.createGain(); g.gain.value = v; return g; }
function osc(type, f) { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; return o; }
function chain(...nodes) { for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]); return nodes[nodes.length - 1]; }
function lfo(f, depth, target) { const o = osc('sine', f); const g = gain(depth); o.connect(g); g.connect(target); o.start(); return o; }

// Endless beds: each zone has its own, crossfaded by depth.
function buildBeds() {
  const t0 = ctx.currentTime;
  const out = (g, rev) => { g.connect(dry); if (rev) { const s = gain(rev); g.connect(s); s.connect(verb); } };
  // sunlit: surf rumble, bright fizz, snapping shrimp handled in update
  {
    const g = gain(0);
    const n = noise(); const lp = filt('lowpass', 380, 0.7);
    const sw = gain(0.5); lfo(0.09, 0.25, sw.gain);
    chain(n, lp, sw, g);
    const n2 = noise(); const bp = filt('bandpass', 3200, 0.8); const g2 = gain(0.05);
    lfo(0.21, 0.03, g2.gain);
    chain(n2, bp, g2, g);
    n.start(t0); n2.start(t0);
    out(g, 0.2);
    beds.sun = g;
  }
  // twilight: a low breathing drone and a hollow wind
  {
    const g = gain(0);
    const n = noise(); const bp = filt('bandpass', 180, 2.5); lfo(0.05, 60, bp.frequency);
    const gn = gain(0.7);
    chain(n, bp, gn, g);
    for (const f of [55, 55.4, 82.4]) {
      const o = osc('sawtooth', f); const lp = filt('lowpass', 240, 1); const og = gain(0.05);
      lfo(0.07 + f * 0.001, 0.03, og.gain);
      chain(o, lp, og, g); o.start(t0);
    }
    n.start(t0);
    out(g, 0.4);
    beds.twi = g;
  }
  // midnight: sub pressure, distant groaning wind
  {
    const g = gain(0);
    const o = osc('sine', 41); const og = gain(0.35); lfo(0.11, 0.12, og.gain); chain(o, og, g); o.start(t0);
    const n = noise(); const bp = filt('bandpass', 90, 4); lfo(0.031, 30, bp.frequency); const gn = gain(0.9);
    chain(n, bp, gn, g); n.start(t0);
    const glass = osc('sine', 1568); const gg = gain(0.0); lfo(0.13, 0.008, gg.gain); chain(glass, gg, g); glass.start(t0);
    out(g, 0.6);
    beds.mid = g;
  }
  // hadal: vent roar and a glassy shimmer
  {
    const g = gain(0);
    const n = noise(); const lp = filt('lowpass', 140, 1.5); const gn = gain(1.1); lfo(0.23, 0.4, gn.gain);
    chain(n, lp, gn, g); n.start(t0);
    for (const f of [1046.5, 1318.5]) {
      const o = osc('sine', f); const og = gain(0); lfo(0.07 + f * 0.00003, 0.012, og.gain); chain(o, og, g); o.start(t0);
    }
    out(g, 0.7);
    beds.had = g;
  }
  // swimming: water rushing past the helmet
  {
    const n = noise(); const bp = filt('bandpass', 700, 0.6); const g = gain(0);
    chain(n, bp, g); g.connect(dry); n.start(t0);
    beds.swim = g; beds.swimF = bp;
  }
  // the lantern's hum: a pure chord that grows as you near it
  {
    const g = gain(0);
    for (const f of [130.8, 196, 261.6, 329.6, 392]) {
      const o = osc('sine', f); const og = gain(0.12 / (f / 130)); chain(o, og, g); o.start(t0);
      lfo(0.05 + f * 0.0002, 0.4, o.detune);
    }
    out(g, 0.8);
    beds.lantern = g;
  }
  // danger: a pulsing low cluster and a high trembling string
  {
    const g = gain(0);
    for (const f of [73.4, 77.8]) { const o = osc('sawtooth', f); const lp = filt('lowpass', 300, 2); chain(o, lp, g); o.start(t0); }
    const o = osc('sawtooth', 622); const bp = filt('bandpass', 1200, 6); const og = gain(0.12);
    lfo(6.5, 8, o.detune);
    chain(o, bp, og, g); o.start(t0);
    out(g, 0.3);
    beds.threat = g;
  }
}

// ---------------------------------------------------------------------------
// Positional helper: gain falls with distance, pan from the camera's right.
function spatial(e, cam, range) {
  if (e.x === undefined || !cam) return { g: 1, pan: 0 };
  const dx = e.x - cam.position.x, dy = e.y - cam.position.y, dz = e.z - cam.position.z;
  const d = Math.hypot(dx, dy, dz);
  if (d > range) return null;
  const e0 = cam.matrixWorld.elements; // right vector in the first column
  const rx = e0[0], ry = e0[1], rz = e0[2];
  const pan = clamp((dx * rx + dy * ry + dz * rz) / (d + 3), -0.9, 0.9);
  const g = 1 / (1 + d * d / (range * range * 0.08));
  return { g, pan };
}
function voice(dur) {
  if (voices >= MAXV) return null;
  voices++;
  setTimeout(() => { voices--; }, dur * 1000 + 100);
  return true;
}
function outTo(node, sp, rev) {
  const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  const g = gain(sp ? sp.g : 1);
  node.connect(g);
  if (p) { p.pan.value = sp ? sp.pan : 0; g.connect(p); p.connect(dry); } else g.connect(dry);
  if (rev) { const s = gain(rev); g.connect(s); s.connect(verb); }
  return g;
}
function env(g, t, a, peak, d) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
}

// simple instruments
function tone(f, dur, opt = {}) {
  if (!voice(dur)) return;
  const t = ctx.currentTime + (opt.delay || 0);
  const o = osc(opt.type || 'sine', f);
  const g = gain(0);
  if (opt.slide) o.frequency.exponentialRampToValueAtTime(opt.slide, t + dur);
  let n = o;
  if (opt.lp) { const lp = filt('lowpass', opt.lp, opt.q || 1); o.connect(lp); n = lp; }
  n.connect(g);
  env(g, t, opt.a || 0.005, opt.v || 0.2, dur);
  outTo(g, opt.sp, opt.rev);
  o.start(t); o.stop(t + dur + 0.1);
}
function fm(f, dur, ratio, index, opt = {}) {
  if (!voice(dur)) return;
  const t = ctx.currentTime + (opt.delay || 0);
  const c = osc('sine', f), m = osc('sine', f * ratio), mg = gain(f * index);
  m.connect(mg); mg.connect(c.frequency);
  mg.gain.setValueAtTime(f * index, t); mg.gain.exponentialRampToValueAtTime(f * index * 0.05 + 0.01, t + dur);
  const g = gain(0);
  c.connect(g);
  env(g, t, opt.a || 0.004, opt.v || 0.15, dur);
  outTo(g, opt.sp, opt.rev);
  c.start(t); m.start(t); c.stop(t + dur + 0.1); m.stop(t + dur + 0.1);
}
function hiss(dur, f0, f1, opt = {}) {
  if (!voice(dur)) return;
  const t = ctx.currentTime + (opt.delay || 0);
  const n = noise(false);
  const bp = filt(opt.type || 'bandpass', f0, opt.q || 1.2);
  bp.frequency.setValueAtTime(f0, t);
  bp.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = gain(0);
  chain(n, bp, g);
  env(g, t, opt.a || 0.01, opt.v || 0.2, dur);
  outTo(g, opt.sp, opt.rev);
  n.start(t, Math.random()); n.stop(t + dur + 0.1);
}
function blub(sp, v = 0.08, delay = 0) {
  const f = 280 + Math.random() * 500;
  tone(f, 0.05 + Math.random() * 0.04, { slide: f * (2 + Math.random()), v, a: 0.002, sp, delay, rev: 0.1 });
}

// ---------------------------------------------------------------------------
const lastAt = {};
function rate(key, sec) {
  const t = ctx.currentTime;
  if (lastAt[key] && t - lastAt[key] < sec) return false;
  lastAt[key] = t; return true;
}

function onEvent(e, G, cam) {
  if (ctx.state === 'suspended') return;
  switch (e.type) {
    case 'breath': {
      // regulator: inhale hiss, then a bubbling exhale
      const fast = e.fast;
      hiss(fast ? 0.45 : 0.75, 1400, 2600, { q: 2, v: 0.05, a: 0.15 });
      for (let i = 0; i < (fast ? 5 : 8); i++) blub(null, 0.05, (fast ? 0.55 : 0.95) + i * 0.07 + Math.random() * 0.05);
      hiss(0.6, 500, 260, { q: 0.8, v: 0.06, delay: fast ? 0.5 : 0.9 });
      break;
    }
    case 'pickup': {
      const sp = spatial(e, cam, 30);
      fm(880, 0.4, 2, 1.5, { v: 0.12, rev: 0.25 });
      fm(1318.5, 0.5, 2, 1.2, { v: 0.1, delay: 0.08, rev: 0.25 });
      for (let i = 0; i < 4; i++) blub(sp, 0.04, i * 0.04);
      break;
    }
    case 'scanTick': {
      if (!rate('scan', 0.12)) break;
      tone(500 + e.prog * 900, 0.06, { type: 'triangle', v: 0.05 });
      break;
    }
    case 'lock': tone(1200, 0.08, { type: 'triangle', v: 0.06 }); tone(1600, 0.1, { type: 'triangle', v: 0.05, delay: 0.06 }); break;
    case 'species': {
      // discovery: a rising arpeggio with shimmer
      const m = [72, 76, 79, 84, 88];
      m.forEach((n, i) => fm(mtof(n), 1.2, 3, 0.8, { v: 0.09, delay: i * 0.07, rev: 0.5 }));
      break;
    }
    case 'crafted': {
      // the fabricator: ratchets, then a bright chord
      for (let i = 0; i < 6; i++) hiss(0.03, 2500, 2000, { v: 0.12, delay: i * 0.06, q: 4 });
      tone(110, 0.3, { type: 'square', lp: 400, v: 0.1, delay: 0.38 });
      [60, 67, 72, 76].forEach((n, i) => fm(mtof(n + 12), 1.6, 2, 1, { v: 0.07, delay: 0.42 + i * 0.03, rev: 0.6 }));
      break;
    }
    case 'openCraft': hiss(0.25, 800, 2400, { v: 0.05 }); tone(660, 0.12, { type: 'triangle', v: 0.05 }); break;
    case 'closeCraft': hiss(0.25, 2400, 800, { v: 0.05 }); break;
    case 'sonar': {
      fm(1250, 2.4, 1.0, 0.3, { v: 0.18, rev: 1.2 });
      fm(1250, 2.0, 1.0, 0.2, { v: 0.06, delay: 0.9, rev: 1 });
      break;
    }
    case 'lamp': tone(e.on ? 2400 : 1600, 0.03, { type: 'square', v: 0.05 }); tone(80, 0.1, { v: 0.12 }); break;
    case 'flare': hiss(1.4, 3000, 1500, { v: 0.12, a: 0.02 }); tone(180, 0.4, { type: 'sawtooth', lp: 600, v: 0.06 }); break;
    case 'jet': hiss(0.7, 300, 1800, { v: 0.25, q: 0.7 }); for (let i = 0; i < 10; i++) blub(null, 0.05, i * 0.03); break;
    case 'pod': { const sp = spatial(e, cam, 30); for (let i = 0; i < 12; i++) blub(sp, 0.07, i * 0.03); hiss(0.5, 900, 300, { v: 0.1, sp }); break; }
    case 'air': fm(523, 0.6, 2, 0.5, { v: 0.08, rev: 0.4 }); fm(784, 0.8, 2, 0.5, { v: 0.07, delay: 0.1, rev: 0.4 }); break;
    case 'hurt': {
      tone(70, 0.35, { slide: 40, v: 0.5 });
      hiss(0.25, 900, 200, { v: 0.25, q: 0.8 });
      if (e.kind === 'pressure') tone(55, 0.6, { type: 'sawtooth', lp: 220, v: 0.2 });
      break;
    }
    case 'bite': { const sp = spatial(e, cam, 40); hiss(0.08, 3000, 1500, { v: 0.4, sp, q: 0.6 }); tone(140, 0.15, { slide: 60, v: 0.35, sp }); break; }
    case 'sting': { const sp = spatial(e, cam, 30); tone(1800, 0.12, { type: 'square', v: 0.08, slide: 900, sp }); hiss(0.15, 6000, 4000, { v: 0.12, sp, q: 3 }); break; }
    case 'lowAir': if (rate('low', 0.9)) { tone(880, 0.12, { type: 'square', lp: 2000, v: 0.08 }); tone(660, 0.14, { type: 'square', lp: 2000, v: 0.08, delay: 0.16 }); } break;
    case 'creak': {
      if (!rate('creak', 0.8)) break;
      const f = e.hard ? 70 + Math.random() * 30 : 120 + Math.random() * 60;
      fm(f, e.hard ? 1.2 : 0.8, 1.41, 6, { v: e.hard ? 0.16 : 0.07, a: 0.08, rev: 0.4 });
      break;
    }
    case 'bump': if (rate('bump', 0.25)) { tone(90, 0.2, { slide: 50, v: Math.min(0.4, 0.06 * e.v) }); hiss(0.15, 600, 200, { v: 0.08 }); } break;
    case 'zone': {
      // descending into a new zone: a deep swell
      const r = ZONE_MUSIC[clamp(e.zone, 0, 3)].root;
      [r - 24, r - 12, r - 5].forEach((n, i) => tone(mtof(n), 4.5, { type: 'sawtooth', lp: 500, v: 0.08, a: 1.4, delay: i * 0.1, rev: 0.8 }));
      break;
    }
    case 'moan': {
      const sp = spatial(e, cam, 260);
      if (!sp) break;
      // the leviathan: a huge slow voice through two formants
      if (!voice(6)) break;
      const t = ctx.currentTime;
      const o = osc('sawtooth', 46); o.frequency.setValueAtTime(52, t); o.frequency.linearRampToValueAtTime(38, t + 5);
      const o2 = osc('sawtooth', 69); o2.frequency.setValueAtTime(78, t); o2.frequency.linearRampToValueAtTime(55, t + 5);
      const f1 = filt('bandpass', 320, 5), f2 = filt('bandpass', 700, 6);
      f1.frequency.linearRampToValueAtTime(240, t + 5);
      const g = gain(0);
      o.connect(f1); o2.connect(f1); o.connect(f2); f1.connect(g); f2.connect(g);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.9 * Math.max(0.25, sp.g), t + 1.6); g.gain.exponentialRampToValueAtTime(0.0001, t + 5.5);
      outTo(g, { g: 1, pan: sp.pan }, 1.4);
      o.start(t); o2.start(t); o.stop(t + 5.8); o2.stop(t + 5.8);
      break;
    }
    case 'leviNotice': { const sp = spatial(e, cam, 120); if (sp) tone(36, 3, { type: 'sawtooth', lp: 120, v: 0.4, a: 1, sp, rev: 0.8 }); break; }
    case 'leviBump': tone(50, 0.5, { slide: 30, v: 0.4 }); break;
    case 'lancerNotice': {
      const sp = spatial(e, cam, 60); if (!sp) break;
      for (let i = 0; i < 7; i++) hiss(0.02, 4000, 3000, { v: 0.15, q: 6, sp, delay: i * 0.05 + Math.random() * 0.02 });
      break;
    }
    case 'strike': case 'lunge': { const sp = spatial(e, cam, 40); if (sp) hiss(0.35, 400, 2400, { v: 0.2, sp, q: 1 }); break; }
    case 'anglerOpen': { const sp = spatial(e, cam, 40); if (sp) fm(60, 0.8, 1.5, 4, { v: 0.15, sp, a: 0.1 }); break; }
    case 'chainFlash': { const sp = spatial(e, cam, 50); if (sp) for (let i = 0; i < 6; i++) tone(1800 + i * 300, 0.2, { v: 0.03, delay: i * 0.03, sp, rev: 0.6 }); break; }
    case 'puff': { const sp = spatial(e, cam, 30); if (sp) tone(500, 0.18, { slide: 1100, v: 0.08, sp }); break; }
    case 'eelHide': { const sp = spatial(e, cam, 25); if (sp && rate('eel', 0.1)) tone(900, 0.04, { slide: 400, v: 0.05, sp }); break; }
    case 'sandPuff': { const sp = spatial(e, cam, 30); if (sp) hiss(0.4, 500, 200, { v: 0.12, sp }); break; }
    case 'eat': { const sp = spatial(e, cam, 30); if (sp && rate('eat', 0.2)) hiss(0.06, 2000, 900, { v: 0.12, sp, q: 1 }); break; }
    case 'spearTurn': { const sp = spatial(e, cam, 30); if (sp) tone(300, 0.2, { slide: 700, type: 'triangle', v: 0.05, sp }); break; }
    case 'edge': hiss(0.6, 300, 150, { v: 0.1 }); break;
    case 'ending': {
      // the light answers: a long rising chord
      [36, 48, 55, 60, 64, 67, 72, 76, 79].forEach((n, i) => tone(mtof(n), 12, { type: i < 3 ? 'sawtooth' : 'sine', lp: 900 + i * 300, v: 0.06, a: 3 + i * 0.4, delay: i * 0.25, rev: 1.2 }));
      break;
    }
    case 'win': [60, 64, 67, 72, 76, 79, 84].forEach((n, i) => fm(mtof(n), 3, 2, 0.6, { v: 0.08, delay: i * 0.12, rev: 1 })); break;
    case 'lose': [57, 53, 50, 45].forEach((n, i) => tone(mtof(n), 2.5, { type: 'sawtooth', lp: 500, v: 0.08, delay: i * 0.3, rev: 1 })); break;
    case 'start': [48, 55, 60].forEach((n, i) => tone(mtof(n), 3, { type: 'sine', v: 0.08, a: 0.4, delay: i * 0.15, rev: 0.8 })); for (let i = 0; i < 16; i++) blub(null, 0.06, i * 0.04); break;
    default: break;
  }
}

// ---------------------------------------------------------------------------
// The score: a slow chord pad and a sparse melody whose scale and tempo follow
// depth; the danger bed rises with the threat around you.
const music = { next: 0, bar: 0, step: 0, chord: 0 };
function onUpdate(G, cam, dt) {
  if (ctx.state === 'suspended') return;
  const t = ctx.currentTime;
  const camY = cam ? cam.position.y : 0;
  const m = metres(Math.min(camY, 0));
  const play = G.phase === 'play';
  // zone weights by depth in metres
  const w = [
    1 - smoothstep(120, 260, m),
    smoothstep(120, 260, m) * (1 - smoothstep(800, 1150, m)),
    smoothstep(800, 1150, m) * (1 - smoothstep(2700, 3200, m)),
    smoothstep(2700, 3200, m),
  ];
  const tc = 0.6;
  beds.sun.gain.setTargetAtTime(w[0] * 0.35, t, tc);
  beds.twi.gain.setTargetAtTime(w[1] * 0.45, t, tc);
  beds.mid.gain.setTargetAtTime(w[2] * 0.5, t, tc);
  beds.had.gain.setTargetAtTime(w[3] * 0.45, t, tc);
  under.frequency.setTargetAtTime(Math.max(900, 4200 - m * 0.6), t, 0.5);
  wet.gain.setTargetAtTime(0.35 + Math.min(0.5, m / 6000), t, 0.5);
  const p = G.p;
  const speed = p && play ? Math.min(1, p.speed / 9) : 0;
  beds.swim.gain.setTargetAtTime(speed * speed * 0.22, t, 0.12);
  beds.swimF.frequency.setTargetAtTime(400 + speed * 900, t, 0.2);
  // the lantern hum: heard from far below, overwhelming at the end
  let lk = 0;
  if (cam) {
    const d = Math.hypot(cam.position.x - LANTERN.x, cam.position.y - LANTERN.y, cam.position.z - LANTERN.z);
    lk = clamp(1 - d / 160, 0, 1);
    lk = lk * lk * 0.5 + (G.ending ? Math.min(1, G.ending.t / 6) * 0.6 : 0);
  }
  beds.lantern.gain.setTargetAtTime(lk, t, 0.5);
  beds.threat.gain.setTargetAtTime(play ? clamp(G.threat, 0, 1) * 0.22 : 0, t, 0.3);
  // snapping shrimp on the shelf
  if (w[0] > 0.3 && Math.random() < dt * 6 * w[0]) hiss(0.012, 5000 + Math.random() * 3000, 4000, { v: 0.04 + Math.random() * 0.06, q: 2, sp: { g: 1, pan: Math.random() * 1.6 - 0.8 } });
  // distant groans in the trench
  if (w[2] + w[3] > 0.3 && Math.random() < dt * 0.05) fm(45 + Math.random() * 30, 3, 1.5, 3, { v: 0.12, a: 1, rev: 1.2, sp: { g: 1, pan: Math.random() - 0.5 } });
  // music
  const zi = w.indexOf(Math.max(...w));
  const Z = ZONE_MUSIC[zi];
  if (music.next < t) music.next = t + 0.05;
  while (music.next < t + 0.25) {
    const at = music.next - t;
    const step = music.step;
    if (step % 16 === 0) {
      // new chord every bar: a soft pad
      music.chord = (music.chord + 1) % Z.chords.length;
      const ch = Z.chords[music.chord];
      const calm = G.ending ? 1.3 : 1;
      for (const n of ch) tone(mtof(Z.root - 12 + n), Z.step * 16 * 1.1, { type: 'triangle', lp: 700, v: 0.022 * calm, a: Z.step * 3, delay: at, rev: 0.9 });
    }
    // sparse melody: more notes when calm, fewer when deep
    const density = [0.36, 0.26, 0.17, 0.12][zi] * (G.phase === 'title' ? 0.7 : 1);
    if (Math.random() < density) {
      const deg = Z.scale[Math.floor(Math.random() * Z.scale.length)];
      const n = Z.root + deg + (Math.random() < 0.3 ? 12 : 0);
      fm(mtof(n), 1.6 + zi * 0.4, zi >= 2 ? 3.5 : 2, 0.7, { v: 0.035, delay: at, rev: 0.9 });
    }
    // danger pulse: low tom on the beat
    if (play && G.threat > 0.35 && step % 4 === 0) tone(62, 0.3, { slide: 42, v: 0.15 * G.threat, delay: at });
    music.step++;
    music.next += Z.step * (G.threat > 0.5 ? 0.75 : 1);
  }
}
