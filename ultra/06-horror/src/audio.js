// Every sound in the game is made here. One shots are rendered into buffers from small DSP recipes when the
// game starts; live layers (rain, wind, sea, breath, the score, the record) run on oscillators and noise.
// Sounds out in the building travel to you through it: they arrive from the doorway they came through,
// muffled by walls and closed doors, with the reverb of the room you are in.
import { G, clamp } from './state.js';
import { P } from './player.js';
import { H } from './hunter.js';
import { soundPath, roomAt } from './world.js';
import { ROOMS, WINDOWS } from './layout.js';

let ctx = null, ready = false, SR = 44100, phone = false;
const A = {};            // buses
const B = {};            // buffers by name, each an array of variants
const L = {};            // live layers
const path = { d: 0, vx: 0, vz: 0, walls: 0, doors: 0 };
const timing = { sum: 0, max: 0, each: [] };
const AMB = 0.32;   // the weather sits well under everything else
const winCount = ROOMS.map(r => WINDOWS.filter(w => w.room === r.id).length);

// ---------------------------------------------------------------- a small offline DSP kit
let seed = 12345;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const nz = () => rnd() * 2 - 1;
function mk(sec, fn, ch) {
  const n = Math.max(1, Math.floor(sec * SR));
  const b = ctx.createBuffer(ch || 1, n, SR);
  for (let c = 0; c < (ch || 1); c++) fn(b.getChannelData(c), n, c);
  return b;
}
// RBJ biquads for offline use
function biq(type, f, q) {
  const k = { x1: 0, x2: 0, y1: 0, y2: 0 };
  k.set = (ff) => {
    const w = 2 * Math.PI * Math.min(ff, SR * 0.45) / SR, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'bp') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
    else if (type === 'lp') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
    else { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
    k.b0 = b0 / a0; k.b1 = b1 / a0; k.b2 = b2 / a0; k.a1 = a1 / a0; k.a2 = a2 / a0;
  };
  k.set(f);
  k.run = (x) => { const y = k.b0 * x + k.b1 * k.x1 + k.b2 * k.x2 - k.a1 * k.y1 - k.a2 * k.y2; k.x2 = k.x1; k.x1 = x; k.y2 = k.y1; k.y1 = y; return y; };
  return k;
}
function norm(d, peak) {
  let m = 0; for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
  if (m > 0) { const g = (peak || 0.9) / m; for (let i = 0; i < d.length; i++) d[i] *= g; }
}
function fadeEnds(d, ms) {
  const n = Math.min(d.length >> 1, Math.floor(SR * (ms || 4) / 1000));
  for (let i = 0; i < n; i++) { const g = i / n; d[i] *= g; d[d.length - 1 - i] *= g; }
}
// a struck body: decaying sine modes added from a start sample
// (a damped sine by recurrence: two multiplies a sample)
function modes(d, start, freqs, decays, amps, gain) {
  for (let m = 0; m < freqs.length; m++) {
    const w = 2 * Math.PI * Math.min(freqs[m], SR * 0.45) / SR, r = Math.exp(-1 / (decays[m] * SR)), a = amps[m] * gain;
    const c = 2 * r * Math.cos(w), r2 = r * r;
    const n = Math.min(d.length - start, Math.ceil(7.6 * decays[m] * SR));
    let y1 = 0, y2 = 0, y0 = r * Math.sin(w) * a;
    if (n > 1 && start + 1 < d.length) d[start + 1] += y0;
    y2 = 0; y1 = y0;
    for (let i = 2; i < n; i++) {
      const y = c * y1 - r2 * y2;
      d[start + i] += y;
      y2 = y1; y1 = y;
    }
  }
}

// ---------------------------------------------------------------- recipes
function rFoot(surf, v) {
  return mk(0.32, (d, n) => {
    const hp = biq('hp', 1200, 0.7), bp1 = biq('bp', 2600 + v * 300, 4), bp2 = biq('bp', 600 + v * 80, 1.5), lp = biq('lp', 700, 0.7);
    const knockF = 90 + v * 12;
    for (let i = 0; i < n; i++) {
      const t = i / SR, x = nz();
      let s = 0;
      if (surf === 'marble' || surf === 'tile') {
        s += hp.run(x) * Math.exp(-t * 260) * 0.9 + bp1.run(x) * Math.exp(-t * 55) * 1.6 + Math.sin(2 * Math.PI * knockF * t) * Math.exp(-t * 40) * 0.5;
        if (t > 0.045) s += bp1.run(x) * Math.exp(-(t - 0.045) * 90) * 0.5;
      } else if (surf === 'wood' || surf === 'parquet' || surf === 'runner') {
        const soft = surf === 'runner' ? 0.45 : 1;
        s += bp2.run(x) * Math.exp(-t * 45) * 1.4 * soft + Math.sin(2 * Math.PI * (knockF + 20) * t) * Math.exp(-t * 30) * 0.8 + hp.run(x) * Math.exp(-t * 300) * 0.4 * soft;
      } else if (surf === 'carpet') {
        s += lp.run(x) * Math.min(1, t / 0.012) * Math.exp(-t * 28) * 1.1 + Math.sin(2 * Math.PI * 70 * t) * Math.exp(-t * 35) * 0.4;
      } else if (surf === 'concrete') {
        s += hp.run(x) * Math.exp(-t * 120) * 0.9 + bp2.run(x) * Math.exp(-t * 50) * 0.8 + Math.sin(2 * Math.PI * 80 * t) * Math.exp(-t * 35) * 0.5;
      } else if (surf === 'wet') {
        s += bp1.run(x) * Math.exp(-t * 18) * 0.5 * (0.5 + 0.5 * Math.sin(t * 900 + v)) + lp.run(x) * Math.exp(-t * 25) * 0.9 + Math.sin(2 * Math.PI * 70 * t) * Math.exp(-t * 30) * 0.5;
      } else s += lp.run(x) * Math.exp(-t * 30) * 0.4;
      d[i] = s;
    }
    if (surf === 'wet') for (let k = 0; k < 7; k++) {
      const st = Math.floor((0.01 + rnd() * 0.18) * SR), f0 = 900 + rnd() * 1600;
      for (let i = 0; i < SR * 0.03 && st + i < n; i++) { const t = i / SR; d[st + i] += Math.sin(2 * Math.PI * (f0 + t * 9000) * t) * Math.exp(-t * 140) * 0.35; }
    }
    if (surf === 'glass') for (let k = 0; k < 40; k++) {
      const st = Math.floor(rnd() * 0.16 * SR);
      modes(d, st, [3000 + rnd() * 5000, 6000 + rnd() * 4000], [0.004 + rnd() * 0.006, 0.003], [1, 0.6], 0.5 * (1 - st / (0.2 * SR)));
    }
    norm(d, 0.9); fadeEnds(d, 2);
  });
}

// stick and slip: a pulse train whose rate wanders, ringing a wooden body
function rCreak(len, lowF, highF, v, res) {
  return mk(len, (d, n) => {
    const r = (res || [520, 1180, 2150]).map((f, k) => biq('bp', f * (0.9 + 0.2 * rnd()), 14 - k * 3));
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const f = lowF + (highF - lowF) * (0.5 - 0.5 * Math.cos(t * Math.PI * (1 + v * 0.7))) + Math.sin(i / SR * 13 + v) * 6;
      ph += f / SR;
      let x = 0;
      if (ph >= 1) { ph -= 1; x = rnd() < 0.92 ? 0.6 + 0.4 * rnd() : 0; }
      let y = 0; for (const b of r) y += b.run(x);
      d[i] = y * Math.pow(Math.sin(t * Math.PI), 0.6);
    }
    norm(d, 0.8); fadeEnds(d, 8);
  });
}

function rClick(f, dec, body, len) {
  return mk(len || 0.12, (d, n) => {
    const bp = biq('bp', f, 5);
    for (let i = 0; i < n; i++) d[i] = bp.run(nz()) * Math.exp(-i / SR / dec) * 2;
    modes(d, 0, [f * 0.62, f * 1.37], [dec * 1.5, dec], [0.4, 0.25], 1);
    if (body) modes(d, 0, [body], [0.02], [0.6], 1);
    norm(d, 0.9); fadeEnds(d, 1);
  });
}

// its voice: a hard wet click from deep in a throat, a knock of bone under it
function rHunterClick(v) {
  return mk(0.16, (d, n) => {
    const bp = biq('bp', 2100 + v * 350, 7), bp2 = biq('bp', 900 + v * 90, 4);
    for (let i = 0; i < n; i++) { const t = i / SR; d[i] = bp.run(nz()) * Math.exp(-t * 160) * 3 + bp2.run(nz()) * Math.exp(-t * 70) * 1.2; }
    modes(d, 0, [1350 + v * 120, 2980 + v * 200, 610], [0.018, 0.009, 0.03], [0.8, 0.5, 0.6], 1);
    norm(d, 0.95); fadeEnds(d, 1);
  });
}
// joints: a run of small dry pops, like knuckles
function rPops(count, spread) {
  return mk(spread + 0.1, (d) => {
    for (let k = 0; k < count; k++) {
      const st = Math.floor((k / count) * spread * SR + rnd() * 0.02 * SR);
      modes(d, st, [180 + rnd() * 120, 1400 + rnd() * 900, 3400 + rnd() * 1500], [0.02, 0.006, 0.003], [0.8, 0.6, 0.4], 0.6 + rnd() * 0.5);
    }
    norm(d, 0.9);
  });
}

function rBreath(len, f1, f2, inhale, wet) {
  return mk(len, (d, n) => {
    const b1 = biq('bp', f1, 2.2), b2 = biq('bp', f2, 3), hp = biq('hp', 300, 0.7);
    for (let i = 0; i < n; i++) {
      const t = i / n, x = nz();
      const env = inhale ? Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.1)), 1.5) : Math.exp(-t * 2.5) * Math.min(1, t * 20);
      let y = (b1.run(x) + b2.run(x) * 0.6 + hp.run(x) * 0.15) * env;
      if (wet) y *= 0.55 + 0.45 * Math.pow(Math.sin(i / SR * 2 * Math.PI * (24 + 6 * Math.sin(t * 7))), 2);
      d[i] = y;
    }
    norm(d, 0.8); fadeEnds(d, 10);
  });
}

function rThud(f, dec, noiseAmt, len) {
  return mk(len || 0.5, (d, n) => {
    const lp = biq('lp', f * 4, 0.7);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      ph += f * (1 + 1.5 * Math.exp(-t * 40)) / SR;
      d[i] = Math.sin(2 * Math.PI * ph) * Math.exp(-t / dec) + lp.run(nz()) * Math.exp(-t * 30) * noiseAmt;
    }
    norm(d, 0.95); fadeEnds(d, 2);
  });
}

function rMetal(freqs, dec, hits, spread, len) {
  return mk(len || 0.8, (d, n) => {
    for (let k = 0; k < hits; k++) {
      const st = Math.floor((hits > 1 ? rnd() * spread : 0) * SR), det = 0.92 + rnd() * 0.16;
      modes(d, st, freqs.map(f => f * det), freqs.map((f, m) => dec / (1 + m * 0.6)), freqs.map((f, m) => 1 / (1 + m * 0.7)), 0.5 + rnd() * 0.5);
      const hp = biq('hp', 2000, 0.7);
      for (let i = 0; i < SR * 0.004 && st + i < n; i++) d[st + i] += hp.run(nz()) * 0.6;
    }
    norm(d, 0.9); fadeEnds(d, 3);
  });
}

function rCrackle(len, density, f) {
  return mk(len, (d, n) => {
    const bp = biq('bp', f, 1.2);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      d[i] = bp.run((rnd() < density / SR * (1 - t * 0.6) ? nz() * 3 : 0) + nz() * 0.02) * Math.min(1, (1 - t) * 8);
    }
    norm(d, 0.8); fadeEnds(d, 5);
  });
}

function rThunder(close) {
  const len = close ? 6.5 : 7.5;
  const b = mk(len, (d, n, c) => {
    if (c === 1) return;
    const lp = biq('lp', close ? 700 : 260, 0.7), lp2 = biq('lp', 90, 0.7);
    let br = 0, env = 0;
    const at = [], amp = [], dec = Math.exp(-(close ? 1.2 : 0.8) / SR), cur = [];
    for (let k = 0; k < 7; k++) { at.push(Math.floor(rnd() * (close ? 2.5 : 4) * SR)); amp.push(0.4 + rnd() * 0.6); cur.push(0); }
    for (let i = 0; i < n; i++) {
      br = br * 0.985 + nz() * 0.15;
      let a = 0;
      for (let k = 0; k < 7; k++) { if (i === at[k]) cur[k] = amp[k]; cur[k] *= dec; a += cur[k]; }
      env += (a - env) * 0.0008;
      let y = lp.run(br) * env * 2 + lp2.run(nz()) * env * 1.5;
      if (close && i < SR * 0.35) y += nz() * Math.exp(-i / SR * 12) * (rnd() < 0.3 ? 0.9 : 0.25);
      d[i] = y;
    }
    norm(d, 0.95); fadeEnds(d, 60);
  }, 2);
  // the other ear hears it a little later off another wall
  const l = b.getChannelData(0), r = b.getChannelData(1), off = Math.floor(SR * 0.011);
  for (let i = 0; i < r.length; i++) r[i] = i >= off ? l[i - off] * 0.9 : 0;
  return b;
}

// a stab from the score: a cluster of detuned saws through a closing filter over a falling sub
function rSting(hard) {
  const b = mk(hard ? 3.5 : 3.0, (d, n, c) => {
    if (c === 1) return;
    const notes = hard ? [55, 58.27, 77.78, 116.54, 155.56, 233.08, 311.13, 369.99] : [73.42, 77.78, 103.83, 155.56, 220, 293.66];
    const ph = notes.map(() => rnd());
    const lp = biq('lp', 4000, 0.9);
    let sub = 0;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      let s = 0;
      for (let k = 0; k < notes.length; k++) { ph[k] = (ph[k] + notes[k] * (1 + 0.004 * Math.sin(t * (5 + k) + c * 2)) / SR) % 1; s += ph[k] * 2 - 1; }
      s /= notes.length;
      if ((i & 63) === 0) lp.set(260 + 5200 * Math.exp(-t * (hard ? 1.6 : 2.4)));
      sub += (45 - t * 6) / SR;
      let y = lp.run(s) * Math.min(1, t * 60) * Math.exp(-t * (hard ? 0.7 : 1.0));
      y += nz() * Math.exp(-t * 6) * 0.25 + Math.sin(2 * Math.PI * sub) * Math.exp(-t * 2.2) * 0.8;
      if (hard) y += Math.sin(2 * Math.PI * (2400 + 300 * Math.sin(t * 9)) * t) * Math.exp(-t * 2) * 0.1 * (0.5 + 0.5 * Math.sin(t * 60));
      d[i] = y;
    }
    norm(d, 0.95); fadeEnds(d, 30);
  }, 2);
  const l = b.getChannelData(0), r = b.getChannelData(1), off = Math.floor(SR * 0.007);
  for (let i = 0; i < r.length; i++) r[i] = i >= off ? l[i - off] : 0;
  return b;
}

function rPiano(notes, len) {
  return mk(len, (d) => {
    for (const [f, a, delay] of notes) {
      const st = Math.floor((delay || 0) * SR);
      const parts = [1, 2, 3, 4, 5, 6].map(k => f * k * Math.sqrt(1 + 0.0004 * k * k));
      const all = parts.concat(parts.map(p => p * 1.003));
      modes(d, st, all, all.map((p, k) => 2.2 / (1 + (k % 6) * 0.8)), all.map((p, k) => a * 0.5 / (1 + (k % 6) * 1.2)), 1);
      for (let i = 0; i < SR * 0.01; i++) d[st + i] += nz() * 0.15 * a;
    }
    norm(d, 0.9); fadeEnds(d, 30);
  });
}

// an old desk telephone: two bells hammered at twenty strokes a second
function rBell(f) {
  return mk(2.0, (d) => {
    const ratios = [1, 2.76, 5.4, 8.93];
    for (let k = 0; k < 30; k++) modes(d, Math.floor(k * 0.05 * SR), ratios.map(r => f * r * (k % 2 ? 1.06 : 1)), [0.35, 0.18, 0.08, 0.04], [1, 0.5, 0.3, 0.15], k % 2 ? 0.24 : 0.3);
    norm(d, 0.9); fadeEnds(d, 20);
  });
}

function rIR(len, decay, bright) {
  return mk(len, (d, n) => {
    const lp = biq('lp', bright, 0.7);
    for (let i = 0; i < n; i++) {
      let x = nz() * Math.exp(-i / SR * 6.9 / decay);
      if (i < SR * 0.08 && rnd() < 0.003) x += nz() * 2;
      d[i] = lp.run(x);
    }
    for (let i = 0; i < Math.min(n, SR * 0.004); i++) d[i] *= i / (SR * 0.004);
  }, 2);
}

function rLoop(len, kind) {
  return mk(len, (d, n) => {
    let b0 = 0, b1 = 0, b2 = 0, br = 0;
    for (let i = 0; i < n; i++) {
      const w = nz();
      if (kind === 'pink') { b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0527; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2; }
      else if (kind === 'brown') { br = (br + w * 0.02) * 0.998; d[i] = br * 3; }
      else if (kind === 'drops') d[i] = rnd() < 0.0016 ? nz() * (0.3 + rnd()) : 0;
      else if (kind === 'vinyl') d[i] = (rnd() < 0.0008 ? nz() * 2 : 0) + nz() * 0.03;
      else d[i] = w * 0.5;
    }
    const f = Math.floor(SR * 0.05);
    for (let i = 0; i < f; i++) { const g = i / f; d[i] = d[i] * g + d[n - f + i] * (1 - g); }
  }, 2);
}

// ---------------------------------------------------------------- start up (inside the first tap)
export function init() {
  if (ctx) { resume(); return; }
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC({ latencyHint: 'interactive' });
  } catch (e) { ctx = null; return; }
  resume();
  SR = ctx.sampleRate;
  phone = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  A.master = ctx.createGain(); A.master.gain.value = 0.9;
  A.comp = ctx.createDynamicsCompressor();
  A.comp.threshold.value = -14; A.comp.ratio.value = 4; A.comp.attack.value = 0.004; A.comp.release.value = 0.25;
  A.master.connect(A.comp); A.comp.connect(ctx.destination);
  A.an = ctx.createAnalyser(); A.an.fftSize = 2048; A.comp.connect(A.an); A.anBuf = new Float32Array(2048);
  A.sfx = gainN(1, A.master); A.amb = gainN(AMB, A.master); A.mus = gainN(0.8, A.master);
  A.small = ctx.createConvolver(); A.hall = ctx.createConvolver();
  A.verb = gainN(1); A.wetSmall = gainN(1, A.small); A.wetHall = gainN(0, A.hall);
  A.verb.connect(A.wetSmall); A.verb.connect(A.wetHall);
  const vout = gainN(0.55, A.master); A.small.connect(vout); A.hall.connect(vout);
  // render the library a piece at a time so the first frames stay smooth
  const jobs = [
    () => { A.small.buffer = rIR(0.9, 0.7, 4500); A.hall.buffer = rIR(3.2, 2.8, 2600); },
    ...['marble', 'tile', 'wood', 'parquet', 'runner', 'carpet', 'concrete', 'wet', 'glass'].map(s => () => { B['step_' + s] = [0, 1, 2, 3].map(v => rFoot(s, v)); }),
    () => { B.creak = [0, 1, 2, 3].map(v => rCreak(0.28 + v * 0.08, 30, 70 + v * 15, v)); B.doorCreak = [0, 1, 2].map(v => rCreak(0.9 + v * 0.35, 18, 55 + v * 20, v, [380, 860, 1900])); },
    () => { B.hClick = [0, 1, 2, 3].map(v => rHunterClick(v)); B.pops = [rPops(4, 0.25), rPops(6, 0.4)]; },
    () => { B.latch = [rClick(2600, 0.012, 140, 0.15), rClick(3100, 0.01, 120, 0.15)]; B.tick = [rClick(3400, 0.006, 900, 0.1)]; B.lightOn = [rClick(4200, 0.004, 0, 0.06)]; B.lightOff = [rClick(3600, 0.005, 0, 0.06)]; },
    () => { B.hStep = [0, 1, 2].map(v => rThud(55 + v * 6, 0.09, 1.4, 0.4)); B.thud = [rThud(48, 0.25, 0.6, 0.9)]; B.slam = [rThud(60, 0.18, 2.5, 0.8)]; B.heart = [rThud(42, 0.09, 0.2, 0.3)]; },
    () => { B.keys = [rMetal([2900, 4700, 6900], 0.12, 9, 0.45, 0.8)]; B.chain = [rMetal([1300, 2600, 4100], 0.09, 18, 0.7, 1.1)]; B.rattle = [rMetal([900, 1900, 3300], 0.05, 5, 0.35, 0.6)]; },
    () => { B.pipe = [rMetal([280, 690, 1330, 2100], 0.6, 1, 0, 1.6), rMetal([340, 760, 1500], 0.5, 2, 0.15, 1.6)]; B.pots = [rMetal([520, 1240, 2700], 0.25, 6, 0.5, 1.2)]; B.glassT = [rMetal([3100, 5200, 7600], 0.15, 8, 0.5, 1.0)]; },
    () => { B.breathIn = [0, 1].map(v => rBreath(1.0 + v * 0.2, 900 + v * 100, 2300, true)); B.breathOut = [0, 1].map(v => rBreath(1.2, 700 + v * 80, 1800, false)); B.gasp = [rBreath(0.7, 1300, 2800, true)]; },
    () => { B.hBreath = [rBreath(2.2, 420, 1100, true, true), rBreath(2.6, 360, 950, false, true)]; B.groan = [rBreath(2.0, 250, 700, false, true)]; },
    () => { B.paper = [rCrackle(0.45, 900, 3500), rCrackle(0.3, 1200, 4200)]; B.rustle = [rCrackle(0.6, 2200, 1600)]; B.static = [rCrackle(1.6, 9000, 2400)]; B.needle = [rCrackle(1.2, 300, 2000)]; },
    () => { B.thunderNear = [rThunder(true)]; },
    () => { B.thunderNear.push(rThunder(true)); },
    () => { B.thunderFar = [rThunder(false)]; },
    () => { B.thunderFar.push(rThunder(false)); },
    () => { B.sting = [rSting(false)]; },
    () => { B.stingHard = [rSting(true)]; },
    () => { B.piano = [rPiano([[73.42, 1, 0], [110, 0.8, 0.01], [146.8, 0.7, 0.02], [155.56, 0.7, 0.025], [207.65, 0.5, 0.03]], 4.0)]; },
    () => { B.bell = [rBell(1180)]; },
    () => {
      B.crash = [rThud(40, 0.5, 4, 2.0)]; B.debris = [rCrackle(1.6, 700, 900)];
      B.drip = [mk(0.12, (d, n) => { let ph = 0; for (let i = 0; i < n; i++) { const t = i / SR; ph += (700 + t * 24000) / SR; d[i] = Math.sin(2 * Math.PI * ph) * Math.exp(-t * 60); } norm(d, 0.8); })];
    },
    () => { L.loops = { pink: rLoop(4, 'pink'), brown: rLoop(5, 'brown') }; },
    () => { Object.assign(L.loops, { drops: rLoop(3, 'drops'), white: rLoop(2, 'white'), vinyl: rLoop(4, 'vinyl') }); },
    () => { startLayers(); ready = true; startAmbience(); },
  ];
  let k = 0;
  const run = () => {
    const t0 = performance.now();
    try { if (k < jobs.length) jobs[k++](); } catch (e) { k = jobs.length; }
    const dt = performance.now() - t0; timing.sum += dt; timing.max = Math.max(timing.max, dt); timing.each.push(Math.round(dt));
    if (k < jobs.length) setTimeout(run, 0);
  };
  run();
}
export function suspend() { try { if (ctx && ctx.state === 'running') ctx.suspend().catch(() => {}); } catch (e) { /* ignore */ } }
export function resume() { try { if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); } catch (e) { /* ignore */ } }

// ---------------------------------------------------------------- helpers
const now = () => ctx.currentTime;
function gainN(v, to) { const g = ctx.createGain(); g.gain.value = v; if (to) g.connect(to); return g; }
function filt(type, f, q) { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q || 0.7; return b; }
function loopSrc(buf, rate) { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = rate || 1; s.start(now() + Math.random() * 0.1); return s; }
function setPos(p, x, y, z) { if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else p.setPosition(x, y, z); }
function ramp(param, v, tc) { param.setTargetAtTime(v, now(), tc || 0.1); }
function pick(name) { const a = B[name]; return a ? a[Math.floor(Math.random() * a.length)] : null; }
function panner(ref, roll) {
  const p = ctx.createPanner();
  p.panningModel = phone ? 'equalpower' : 'HRTF'; p.distanceModel = 'inverse';
  p.refDistance = ref || 1.2; p.rolloffFactor = roll || 1; p.maxDistance = 80;
  return p;
}

// in your head: your body, your hands, the score
function play2(name, gain, rate, bus, when) {
  if (!ctx) return null;
  const b = pick(name); if (!b) return null;
  const s = ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = rate || 1;
  const g = gainN(gain, bus || A.sfx);
  s.connect(g); s.start(when || now());
  return g;
}

// out in the building
function play3(name, x, y, z, gain, o) {
  if (!ctx) return null;
  const b = pick(name); if (!b) return null;
  o = o || {};
  const lx = P.camX, lz = P.camZ;
  soundPath(x, z, lx, lz, path);
  const dx = path.vx - lx, dz = path.vz - lz, dl = Math.hypot(dx, dz) || 0.001;
  const dist = Math.max(0.3, path.d);
  const s = ctx.createBufferSource(); s.buffer = b;
  s.playbackRate.value = (o.rate || 1) * (o.vary === false ? 1 : 0.94 + Math.random() * 0.12);
  const g = gainN(gain * (path.walls > 0 ? Math.pow(0.4, path.walls) : 1));
  const f = filt('lowpass', path.walls > 0 ? 520 / path.walls : path.doors ? 5000 : 16000);
  const pn = panner(o.ref, o.roll);
  setPos(pn, lx + dx / dl * dist, y, lz + dz / dl * dist);
  s.connect(g); g.connect(f); f.connect(pn); pn.connect(A.sfx);
  const send = gainN((o.verb !== undefined ? o.verb : 0.35) * Math.min(1, 0.4 + dist / 12), A.verb);
  f.connect(send);
  s.start(now() + (o.delay || 0));
  return g;
}

// ---------------------------------------------------------------- live layers
function startLayers() {
  const lp = L.loops;
  // rain: hiss on the glass, single drops, the drum of it on the roof
  L.rainG = gainN(0, A.amb);
  L.rainHiss = filt('bandpass', 4200, 0.4); loopSrc(lp.pink).connect(L.rainHiss); L.rainHiss.connect(L.rainG);
  const df = filt('highpass', 1800); loopSrc(lp.drops, 0.9).connect(df); df.connect(gainN(0.9, L.rainG));
  const rf = filt('lowpass', 420); loopSrc(lp.brown, 1.3).connect(rf); rf.connect(gainN(0.6, L.rainG));
  // wind in the frames, and gusts that whistle
  L.windG = gainN(0, A.amb);
  L.windF = filt('lowpass', 500, 0.9); loopSrc(lp.pink, 0.5).connect(L.windF); L.windF.connect(L.windG);
  L.gustG = gainN(0, A.amb);
  L.gustF = filt('bandpass', 700, 9); loopSrc(lp.white, 0.7).connect(L.gustF); L.gustF.connect(L.gustG);
  // the sea, under everything
  L.seaG = gainN(0, A.amb);
  const sf = filt('lowpass', 300); loopSrc(lp.brown, 0.8).connect(sf); sf.connect(L.seaG);
  // the score: a low drone that opens with danger, high glass that comes with fear
  L.droneG = gainN(0, A.mus);
  L.droneF = filt('lowpass', 160, 1.5); L.droneF.connect(L.droneG);
  [36.71, 36.95, 55.0, 73.42].forEach((f, k) => { const o = ctx.createOscillator(); o.type = k < 2 ? 'sawtooth' : 'triangle'; o.frequency.value = f; o.connect(gainN(k < 2 ? 0.5 : 0.25, L.droneF)); o.start(); });
  L.highG = gainN(0, A.mus);
  [1661.2, 1760, 1864.7, 2217.5].forEach((f, k) => {
    const o = ctx.createOscillator(); o.frequency.value = f;
    const g = gainN(0.25, L.highG);
    const tr = ctx.createOscillator(); tr.frequency.value = 3 + k * 1.3; tr.connect(gainN(0.12, g.gain)); tr.start();
    o.connect(g); o.start();
  });
  const hv = ctx.createConvolver(); hv.buffer = A.hall.buffer; L.highG.connect(hv); hv.connect(gainN(0.6, A.mus));
  // your own breathing
  L.breathG = gainN(0.7, A.sfx);
  // its breathing, when it is near
  L.hbP = panner(1, 1.4); L.hbP.connect(A.sfx);
  L.hbF = filt('lowpass', 4000); L.hbF.connect(L.hbP);
  L.hbG = gainN(0, L.hbF);
  const hb = ctx.createBufferSource(); hb.buffer = B.hBreath[0]; hb.loop = true; hb.playbackRate.value = 0.8; hb.connect(L.hbG); hb.start();
  // mains hum once the power is back
  L.humG = gainN(0, A.amb);
  const hum = ctx.createOscillator(); hum.type = 'sawtooth'; hum.frequency.value = 50; const huf = filt('lowpass', 300); hum.connect(huf); huf.connect(L.humG); hum.start();
  // the shutter motor, grinding above the front doors
  L.motorP = panner(2, 0.8); setPos(L.motorP, 25, 3.2, 1.2); L.motorP.connect(A.sfx);
  L.motorG = gainN(0, L.motorP);
  const mo = ctx.createOscillator(); mo.type = 'sawtooth'; mo.frequency.value = 74;
  const mo2 = ctx.createOscillator(); mo2.type = 'square'; mo2.frequency.value = 148.6;
  const mf = filt('bandpass', 600, 1.2); mo.connect(mf); mo2.connect(gainN(0.3, mf)); mf.connect(L.motorG);
  loopSrc(lp.drops, 2.5).connect(gainN(4, L.motorG));
  mo.start(); mo2.start();
  // the record: through a small speaker, wobbling
  L.recP = panner(2.5, 0.8); setPos(L.recP, 21.2, 1.0, 21.5); L.recP.connect(A.sfx);
  L.recG = gainN(0, L.recP); L.recG.connect(gainN(0.5, A.verb));
  L.recBand = filt('bandpass', 1100, 0.5); L.recBand.connect(L.recG);
  L.recIn = gainN(1, L.recBand);
  L.wow = ctx.createOscillator(); L.wow.frequency.value = 0.55; L.wowG = gainN(9); L.wow.connect(L.wowG); L.wow.start();
  L.vinyl = ctx.createBufferSource(); L.vinyl.buffer = lp.vinyl; L.vinyl.loop = true; L.vinylG = gainN(0, L.recIn); L.vinyl.connect(L.vinylG); L.vinyl.start();
  L.next = { creak: 6, gust: 4, heart: 0, breath: 0, pulse: 0 };
}

let waltzOn = false, endingKind = null, silence = 0, roomBig = 0.5, lastPhase = '';
export function startAmbience() {
  if (!ready) return;
  ramp(A.amb.gain, AMB, 0.4); ramp(A.sfx.gain, 1, 0.4);
  ramp(A.mus.gain, 0.8, 0.4);
  ramp(L.droneG.gain, 0, 0.5); ramp(L.recG.gain, 0, 0.3); ramp(L.motorG.gain, 0, 0.2); ramp(L.humG.gain, 0, 0.3); ramp(L.vinylG.gain, 0, 0.2);
  waltzOn = false; endingKind = null;
}

// ---------------------------------------------------------------- every tick
const fw = { x: 0, y: 0, z: 0 };
export function update(dt) {
  if (!ctx || !ready) return;
  const t = now();
  const l = ctx.listener;
  const cp = Math.cos(P.camPitch);
  fw.x = -Math.sin(P.camYaw) * cp; fw.y = Math.sin(P.camPitch); fw.z = -Math.cos(P.camYaw) * cp;
  if (l.positionX) {
    l.positionX.value = P.camX; l.positionY.value = P.camY; l.positionZ.value = P.camZ;
    l.forwardX.value = fw.x; l.forwardY.value = fw.y; l.forwardZ.value = fw.z; l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
  } else { l.setPosition(P.camX, P.camY, P.camZ); l.setOrientation(fw.x, fw.y, fw.z, 0, 1, 0); }
  if (G.phase !== lastPhase) { if (G.phase === 'play' && lastPhase !== 'play') startAmbience(); lastPhase = G.phase; }

  const playing = G.phase === 'play';
  silence += ((G.silenceTarget || 0) - silence) * Math.min(1, dt * 1.5);
  const room = roomAt(P.camX, P.camZ);
  const R = room >= 0 ? ROOMS[room] : null;
  const big = R ? clamp((R.r[2] - R.r[0]) * (R.r[3] - R.r[1]) * (R.h || 3) / 500, 0, 1) : 0.5;
  roomBig += (big - roomBig) * Math.min(1, dt * 2);
  A.wetSmall.gain.value = 1 - roomBig; A.wetHall.gain.value = roomBig;

  // weather, louder by the windows
  const win = R ? Math.min(1, winCount[room] * 0.3) : 0.3;
  const out = playing ? 1 - silence : 1;
  ramp(L.rainG.gain, (0.1 + win * 0.32) * out * (P.hidden ? 0.6 : 1), 0.5);
  L.rainHiss.frequency.value = 2600 + win * 2600;
  ramp(L.windG.gain, (0.12 + 0.1 * Math.sin(t * 0.13) + 0.06 * Math.sin(t * 0.41)) * out, 0.6);
  L.windF.frequency.value = 300 + 260 * (0.5 + 0.5 * Math.sin(t * 0.21)) + win * 200;
  L.next.gust -= dt;
  if (L.next.gust <= 0) {
    L.next.gust = 6 + Math.random() * 12;
    const f0 = 500 + Math.random() * 500;
    const f = L.gustF.frequency, g = L.gustG.gain;
    f.cancelScheduledValues(t); f.setValueAtTime(f0, t); f.linearRampToValueAtTime(f0 * 1.6, t + 1.5); f.linearRampToValueAtTime(f0 * 0.8, t + 3.5);
    g.cancelScheduledValues(t); g.setValueAtTime(0, t); g.linearRampToValueAtTime(0.05 * out * (0.5 + win), t + 1.4); g.linearRampToValueAtTime(0, t + 3.8);
  }
  ramp(L.seaG.gain, (0.16 + 0.1 * Math.pow(Math.sin(t * 0.7), 2)) * out, 0.8);

  if (!playing) {
    ramp(L.droneG.gain, 0, 0.6); ramp(L.highG.gain, 0, 0.6); ramp(L.hbG.gain, 0, 0.3); ramp(L.breathG.gain, 0, 0.3);
    if (G.phase === 'over' && endingKind === 'waltz') waltz(true); else waltz(false);
    return;
  }
  ramp(L.breathG.gain, 0.7, 0.2);

  // the score follows the danger
  const hd = H.dist;
  const active = H.state === 'go' || H.state === 'search' || H.state === 'turn' || H.state === 'script' || H.state === 'found';
  const threat = clamp((active ? 1.2 : 0.5) - hd / (active ? 22 : 14), 0, 1);
  ramp(L.droneG.gain, (0.04 + threat * 0.4) * (1 - silence * 0.85), 1.2);
  L.droneF.frequency.value = 110 + threat * 260;
  ramp(L.highG.gain, Math.pow(P.fear, 2.2) * 0.035 * (1 - silence), 0.8);
  if (H.rush && H.state === 'go' && hd < 16) {
    L.next.pulse -= dt;
    if (L.next.pulse <= 0) { L.next.pulse = 0.42 - threat * 0.12; play2('thud', 0.3 + threat * 0.4, 0.9, A.mus); }
  }
  // your heart
  if (P.fear > 0.3) {
    L.next.heart -= dt;
    if (L.next.heart <= 0) {
      L.next.heart = 60 / (64 + P.fear * 70);
      const g = (P.fear - 0.3) * 0.9;
      play2('heart', g, 1); play2('heart', g * 0.6, 1.15, A.sfx, now() + 0.17);
    }
  }
  // its breath, close
  if (hd < 9 && H.state !== 'caught') {
    setPos(L.hbP, H.x - Math.sin(H.yaw) * 0.25, 2.0, H.z - Math.cos(H.yaw) * 0.25);
    soundPath(H.x, H.z, P.camX, P.camZ, path);
    L.hbF.frequency.value = path.walls ? 400 : path.doors ? 3000 : 7000;
    ramp(L.hbG.gain, (1 - hd / 9) * 0.9 * (path.walls ? 0.4 : 1), 0.3);
  } else ramp(L.hbG.gain, 0, 0.5);
  // your breathing: faster and louder with fear and running, gone while held
  L.next.breath -= dt;
  if (L.next.breath <= 0 && !P.holding) {
    const fast = clamp(P.fear * 0.8 + (P.mode === 'run' ? 0.6 : 0), 0, 1);
    L.next.breath = 3.6 - fast * 2.1;
    const g = 0.04 + fast * 0.22;
    play2('breathIn', g, 1 + fast * 0.25, L.breathG);
    play2('breathOut', g * 0.9, 1 + fast * 0.2, L.breathG, now() + 1.0 - fast * 0.35);
  }
  // the building settles on its own
  L.next.creak -= dt;
  if (L.next.creak <= 0) {
    L.next.creak = 3 + Math.random() * 7;
    const a = Math.random() * Math.PI * 2, r = 4 + Math.random() * 10, k = Math.random(), q = 1 - silence;
    const x = P.x + Math.cos(a) * r, z = P.z + Math.sin(a) * r;
    if (k < 0.45) play3('creak', x, 2.8, z, 0.22 * q, { rate: 0.7 + Math.random() * 0.3 });
    else if (k < 0.7) play3('drip', x, 1.0, z, 0.18 * q);
    else if (k < 0.85) play3('pipe', x, 2.5, z, 0.06 * q, { rate: 0.8 + Math.random() * 0.5 });
    else play3('doorCreak', x, 1.2, z, 0.1 * q, { rate: 0.6 });
  }
  waltz(false);
  ramp(L.humG.gain, G.power ? 0.012 : 0, 0.8);
}

// ---------------------------------------------------------------- the record: an original slow waltz in D minor
const MEL = [[69, 2], [74, 1], [77, 2], [76, 1], [74, 1], [70, 2], [67, 3], [69, 2], [73, 1], [76, 2], [79, 1], [77, 1], [76, 1], [74, 1], [69, 3],
  [74, 2], [77, 1], [82, 2], [81, 1], [79, 1], [77, 1], [76, 1], [74, 2], [70, 1], [76, 2], [79, 1], [73, 2], [76, 1], [74, 1], [69, 1], [65, 1], [62, 3]];
const CHORDS = [[50, 62, 65, 69], [50, 62, 65, 69], [43, 62, 67, 70], [43, 62, 67, 70], [45, 61, 64, 67], [45, 61, 64, 67], [50, 62, 65, 69], [50, 62, 65, 69],
  [46, 62, 65, 70], [46, 62, 65, 70], [43, 62, 67, 70], [43, 62, 67, 70], [40, 62, 64, 67], [45, 61, 64, 67], [50, 62, 65, 69], [50, 62, 65, 69]];
const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);
const BEAT = 60 / 96;
let melI = 0, melT = 0, barT = 0, barI = 0;
function note(f, start, dur, type, gain, vib) {
  const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
  L.wowG.connect(o.detune);
  if (vib) { const v = ctx.createOscillator(); v.frequency.value = 5.2; v.connect(gainN(f * 0.006, o.frequency)); v.start(start); v.stop(start + dur + 0.3); }
  const g = gainN(0, L.recIn);
  g.gain.setValueAtTime(0, start); g.gain.linearRampToValueAtTime(gain, start + 0.02); g.gain.setTargetAtTime(gain * 0.5, start + 0.05, dur * 0.4);
  g.gain.setTargetAtTime(0, start + dur, 0.08);
  o.connect(g); o.start(start); o.stop(start + dur + 0.6);
  o.onended = () => { try { L.wowG.disconnect(o.detune); } catch (e) { /* gone */ } };
}
function waltz(ending) {
  const on = G.radiogramOn || ending;
  if (!on) {
    if (waltzOn) { ramp(L.recG.gain, 0, 0.2); ramp(L.vinylG.gain, 0, 0.2); waltzOn = false; }
    return;
  }
  const t = now();
  if (!waltzOn) {
    waltzOn = true; melI = 0; barI = 0; melT = barT = t + 0.9;
    ramp(L.recG.gain, ending ? 0.9 : 1.6, 0.3); ramp(L.vinylG.gain, 0.5, 0.1);
  }
  while (barT < t + 0.4) {
    const ch = CHORDS[barI % CHORDS.length];
    note(midi(ch[0]), barT, BEAT * 0.9, 'triangle', 0.32, false);
    for (let b = 1; b < 3; b++) for (let k = 1; k < 4; k++) note(midi(ch[k]), barT + b * BEAT, BEAT * 0.6, 'triangle', 0.07, false);
    barT += BEAT * 3; barI++;
  }
  while (melT < t + 0.4) {
    const [m, len] = MEL[melI % MEL.length];
    note(midi(m), melT, BEAT * len * 0.95, 'square', 0.06, true);
    note(midi(m) * 2, melT, BEAT * len * 0.7, 'sine', 0.035, true);
    melT += BEAT * len; melI++;
  }
}

// ---------------------------------------------------------------- what the game calls
export function footstep(surf, gait, side) {
  if (!ctx) return;
  const name = B['step_' + surf] ? 'step_' + surf : 'step_wood';
  const r = (gait === 0 ? 0.9 : gait === 2 ? 1.06 : 1) * (side ? 1.02 : 0.98) * (0.95 + Math.random() * 0.1);
  const g = play2(name, gait === 0 ? 0.18 : gait === 2 ? 0.95 : 0.55, r);
  if (g && A.verb) g.connect(gainN(0.2 + roomBig * 0.35, A.verb));
}
export function creak(x, y, z, amt) { play3('creak', x, 0.1, z, 0.3 * (amt || 0.5), { verb: 0.3, rate: 0.85 + Math.random() * 0.3 }); }
export function click(on) { play2(on ? 'lightOn' : 'lightOff', 0.35, 1); }
export function breathHold(on) {
  if (!ctx) return;
  if (on) play2('breathIn', 0.3, 1.25, L.breathG || A.sfx);
  else play2('breathOut', 0.5, 0.85, L.breathG || A.sfx);
  if (L.next) L.next.breath = on ? 99 : 1.4;
}
export function gasp() { play2('gasp', 0.8, 1); if (L.next) L.next.breath = 0.8; }
export function hideRustle(kind, enter) {
  if (kind === 'curtain') play2('rustle', 0.4, enter ? 1 : 1.2);
  else if (kind === 'wardrobe') { play2('doorCreak', 0.16, 1.8); play2('rustle', 0.18, 0.7); }
  else { play2('rustle', 0.3, 0.6); play2('creak', 0.14, 1.2); }
}
export function doorLatch(x, y, z, amt) { play3('latch', x, y, z, 0.5 * (amt || 1), { verb: 0.4 }); }
export function doorCreak(x, y, z, amt, speed, dbl) { play3('doorCreak', x, y, z, 0.45 * (amt || 1), { rate: (speed > 1.5 ? 1.4 : 1) * (dbl ? 0.8 : 1), verb: 0.45 }); }
export function barLift(x, y, z) { play3('creak', x, y, z, 0.5, { rate: 0.6 }); play3('thud', x, y, z, 0.4, { delay: 0.3 }); }
export function rattle(x, y, z) { play3('rattle', x, y, z, 0.6, { verb: 0.4 }); }
export function unlock(x, y, z) { play3('keys', x, y, z, 0.35); play3('latch', x, y, z, 0.6, { delay: 0.35, rate: 0.8 }); }
export function keys() { play2('keys', 0.45, 1); }
export function battery() { play2('latch', 0.3, 1.6); play2('rattle', 0.15, 2); }
export function clockTick(x, y, z) { for (let k = 0; k < 4; k++) play3('tick', x, y, z, 0.35, { delay: k * 0.5, rate: k % 2 ? 0.8 : 1, vary: false }); }
export function paper() { play2('paper', 0.4, 1); }
export function dial() { play2('tick', 0.3, 1.5); play2('tick', 0.2, 1.7, A.sfx, ctx ? now() + 0.04 : 0); }
export function safeOpen() { play3('thud', 1.95, 0.8, 6.6, 0.9, { rate: 0.7 }); play3('doorCreak', 1.95, 0.8, 6.6, 0.6, { rate: 0.55, delay: 0.4 }); play3('pipe', 1.95, 0.8, 6.6, 0.3, { rate: 1.6 }); }
export function breaker() { play3('slam', 61.8, 1.45, 11.2, 0.9, { rate: 0.8, verb: 0.6 }); play3('pipe', 61.8, 1.45, 11.2, 0.5, { rate: 1.3 }); play3('static', 61.8, 1.45, 11.2, 0.3, { rate: 2 }); }
export function needle() { play3('needle', 21.2, 1, 21.5, 0.6); play3('latch', 21.2, 1, 21.5, 0.3, { rate: 0.6 }); }
export function chain(off) { play3('chain', 25, 1.3, 1.1, off ? 0.9 : 0.6, { verb: 0.6 }); if (off) play3('thud', 25, 0.2, 1.3, 0.5, { delay: 0.5 }); }
export function relays() { for (let k = 0; k < 7; k++) play3('latch', 58 + Math.random() * 4, 2.5, 9 + Math.random() * 6, 0.6, { delay: k * (0.08 + Math.random() * 0.1), rate: 0.7 }); }
export function powerOn() { play3('static', 58.5, 2, 12, 0.5); }
export function radioBlurt(x, y, z) { play3('static', x, y, z, 1.1, { verb: 0.6 }); play3('static', x, y, z, 0.9, { delay: 0.8, rate: 0.7 }); }
export function motor(on) { if (!ready) return; ramp(L.motorG.gain, on ? 0.5 : 0, on ? 0.3 : 0.1); if (on) play3('slam', 25, 3, 1.2, 0.5, { rate: 0.7 }); }
export function shutterStop() { play3('slam', 25, 3, 1.2, 0.9, { rate: 0.6 }); play3('chain', 25, 3, 1.2, 0.4, { rate: 0.7 }); }
export function hunterNotice(x, z, margin) {
  play3('pops', x, 2.0, z, 0.5 + margin * 0.6, { verb: 0.5, ref: 1.6 });
  play3('breathIn', x, 2.0, z, 0.35 + margin * 0.3, { rate: 0.55, delay: 0.25, ref: 1.6 });
}
export function hunterClick(x, z, n) {
  for (let k = 0; k < (n || 1); k++) play3('hClick', x, 2.0, z, 1.1, { delay: k * (0.11 + Math.random() * 0.05), verb: 0.7, ref: 2.2, roll: 0.8 });
}
export function hunterSettle(x, z) { play3('groan', x, 1.9, z, 0.5, { rate: 0.8, ref: 1.6, verb: 0.5 }); }
export function hunterStep(x, z, amt) { play3('hStep', x, 0.05, z, 0.9 * (amt || 0.6), { verb: 0.45, ref: 1.8, roll: 0.9 }); }
export function caughtSting() {
  if (!ready) return;
  play2('stingHard', 1.0, 1, A.mus); play2('pops', 0.9, 0.8);
  ramp(A.amb.gain, 0, 0.6);
}
export function phantomClick(x, y, z) { play3('hClick', x, y, z, 0.7, { verb: 0.2, ref: 1.2 }); play3('hClick', x, y, z, 0.6, { delay: 0.14, verb: 0.2 }); }
export function sting(a) { play2('sting', 0.7 * (a || 1), 1, A.mus); }
export function phoneRing(x, y, z) { play3('bell', x, y, z, 1.0, { verb: 0.6, ref: 2 }); }
export function pianoChord(x, y, z) { play3('piano', x, y, z, 1.0, { verb: 0.9, ref: 3, rate: 0.98, vary: false }); }
export function drip(x, y, z, a) { play3('drip', x, y, z, 0.5 * (a || 1), { verb: 0.5 }); }
export function plasterCrash(x, y, z) { play3('crash', x, y, z, 1.2, { verb: 0.8, ref: 3 }); play3('debris', x, y - 1.5, z, 0.8, { delay: 0.15 }); play3('pipe', x, y, z, 0.25, { delay: 0.05, rate: 0.6 }); }
export function flashlightDie() { play2('static', 0.25, 3); if (ctx) play2('lightOff', 0.4, 0.8, A.sfx, now() + 0.4); }
export function breathNear(x, y, z) { play3('hBreath', x, y, z, 1.2, { verb: 0.1, ref: 0.6, rate: 0.9 }); }
export function thunder(a) {
  if (!ready) return;
  const g = play2(a > 0.75 ? 'thunderNear' : 'thunderFar', (0.3 + a * 0.6) * (1 - silence * 0.7), 0.9 + Math.random() * 0.2, A.sfx);
  if (g) g.connect(gainN(0.3, A.verb));
}
export function setBolt() { /* the sky draws the bolt; the thunder carries it */ }
export function worldNoise(kind, x, y, z) {
  if (kind === 'pipes') play3('pipe', x, 2.6, z, 0.9, { verb: 0.8, ref: 3 });
  else if (kind === 'frame') { play3('creak', x, 2.0, z, 0.9, { rate: 0.5, verb: 0.6, ref: 3 }); play3('thud', x, 2, z, 0.4, { delay: 0.3 }); }
  else if (kind === 'door') play3('slam', x, 1.2, z, 0.9, { verb: 0.8, ref: 3 });
  else if (kind === 'pots') play3('pots', x, 1, z, 0.8, { verb: 0.6, ref: 3 });
  else play3('glassT', x, 1, z, 0.7, { verb: 0.7, ref: 3 });
}
export function ending(kind) {
  if (!ready) return;
  endingKind = kind;
  if (kind === 'caught') { ramp(A.amb.gain, 0, 0.8); ramp(L.droneG.gain, 0, 0.5); }
  else if (kind === 'storm') { ramp(A.amb.gain, AMB * 2.2, 1.5); play2('thunderNear', 0.8, 0.9, A.sfx, now() + 0.6); }
  ramp(L.motorG.gain, 0, 0.2); ramp(L.hbG.gain, 0, 0.3);
}

// for checking from the console
export function level() {
  if (!A.an) return null;
  A.an.getFloatTimeDomainData(A.anBuf);
  let pk = 0, ss = 0; for (let i = 0; i < A.anBuf.length; i++) { const v = A.anBuf[i]; pk = Math.max(pk, Math.abs(v)); ss += v * v; }
  return { peak: +(20 * Math.log10(pk + 1e-9)).toFixed(1), rms: +(10 * Math.log10(ss / A.anBuf.length + 1e-12)).toFixed(1) };
}
export function info() { return { ctx: ctx ? ctx.state : 'none', ready, buffers: Object.keys(B).length, rate: SR, ms: Math.round(timing.sum), worst: Math.round(timing.max), each: timing.each.join(' ') }; }
