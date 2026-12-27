// Stained glass from flat shapes.
// A design is drawn with region "index colors" (one per piece of colored glass). The processor then:
//  1. reads which region every pixel belongs to,
//  2. cuts each region into pieces (warped Voronoi, diamond quarries, rays, or rows),
//  3. finds the seams and runs a chamfer distance transform to lay lead came of real width,
//  4. pillows each piece (thicker toward the lead), mottles and streaks the glass, adds seeds (bubbles),
//  5. applies grisaille paint strokes,
// and returns RGBA bytes: rgb = glass color, alpha = packed material
//   0 = outside, 0.03..0.20 = lead (its rounded profile), 0.25..1 = glass height.

import { hash2 } from '../util/rng.js';
import { rgbToHsl, hslToRgb, hexToRgb, clamp } from '../util/math.js';

// one shared tileable fbm noise table
const NS = 128;
let NOISE = null;
function noiseTable() {
  if (NOISE) return NOISE;
  NOISE = new Float32Array(NS * NS);
  const oct = [[8, 0.5], [16, 0.3], [32, 0.2]];
  for (let y = 0; y < NS; y++) for (let x = 0; x < NS; x++) {
    let v = 0;
    for (const [f, a] of oct) {
      const fx = (x / NS) * f, fy = (y / NS) * f;
      const ix = Math.floor(fx), iy = Math.floor(fy);
      const tx = fx - ix, ty = fy - iy;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const h = (a2, b2) => hash2(((a2 % f) + f) % f, ((b2 % f) + f) % f, f);
      const v00 = h(ix, iy), v10 = h(ix + 1, iy), v01 = h(ix, iy + 1), v11 = h(ix + 1, iy + 1);
      v += a * (v00 + (v10 - v00) * sx + (v01 - v00) * sy + (v00 - v10 - v01 + v11) * sx * sy);
    }
    NOISE[y * NS + x] = v;
  }
  return NOISE;
}
export function noiseAt(x, y) {
  const T = noiseTable();
  const xi = ((Math.floor(x) % NS) + NS) % NS, yi = ((Math.floor(y) % NS) + NS) % NS;
  return T[yi * NS + xi];
}

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
export { makeCanvas };

export class GlassDesign {
  constructor(w, h, opts = {}) {
    this.w = w; this.h = h;
    this.canvas = makeCanvas(w, h);
    this.g = this.canvas.getContext('2d', { willReadFrequently: true });
    this.paintCanvas = null;
    this.regions = [null];
    this.cell = opts.cell || 20;
    this.seed = opts.seed || 1;
    this.leadW = opts.leadW || 1.25; // strong seam half width in px
    this.leadWeak = opts.leadWeak || 0.55;
    this.pillow = opts.pillow || 6;
    this.mottle = opts.mottle === undefined ? 1 : opts.mottle;
  }
  // Register a glass region and get the fill style that marks it.
  P(color, opts) {
    const i = this.regions.length;
    if (i > 250) throw new Error('too many regions');
    const rgb = Array.isArray(color) ? color : hexToRgb(color);
    this.regions.push(Object.assign({ rgb, cells: 'v', scale: 1, vary: 1, cx: this.w / 2, cy: this.h / 2 }, opts || {}));
    return `rgb(${i},${255 - i},${(i * 67) & 255})`;
  }
  get paint() {
    if (!this.paintCanvas) {
      this.paintCanvas = makeCanvas(this.w, this.h);
      const p = this.paintCanvas.getContext('2d', { willReadFrequently: true });
      p.lineCap = 'round'; p.lineJoin = 'round';
      this._paint = p;
    }
    return this._paint;
  }
}

// Chamfer distance transform (in place). dist has 0 at seeds and big numbers elsewhere.
function chamfer(dist, w, h) {
  const D = 1, E = 1.4142;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let d = dist[i];
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, dist[i - 1] + D);
      if (y > 0) {
        d = Math.min(d, dist[i - w] + D);
        if (x > 0) d = Math.min(d, dist[i - w - 1] + E);
        if (x < w - 1) d = Math.min(d, dist[i - w + 1] + E);
      }
      dist[i] = d;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      let d = dist[i];
      if (d === 0) continue;
      if (x < w - 1) d = Math.min(d, dist[i + 1] + D);
      if (y < h - 1) {
        d = Math.min(d, dist[i + w] + D);
        if (x < w - 1) d = Math.min(d, dist[i + w + 1] + E);
        if (x > 0) d = Math.min(d, dist[i + w - 1] + E);
      }
      dist[i] = d;
    }
  }
}

const tmpRGB = [0, 0, 0];

export function processGlass(design) {
  const { w, h, regions } = design;
  const N = w * h;
  const img = design.g.getImageData(0, 0, w, h).data;
  const rid = new Int16Array(N);
  const nreg = regions.length;
  for (let i = 0; i < N; i++) {
    const a = img[i * 4 + 3];
    if (a < 90) { rid[i] = 0; continue; }
    const r = img[i * 4], g = img[i * 4 + 1], b = img[i * 4 + 2];
    if (a > 250 && r > 0 && r < nreg && g === 255 - r && b === ((r * 67) & 255)) rid[i] = r;
    else rid[i] = -1;
  }
  // AA pixels take the most common real neighbor so pieces stay whole; they still become seams.
  const cid = new Int32Array(N);
  const S0 = design.cell;
  const seed = design.seed;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const r = rid[i];
      if (r <= 0) { cid[i] = r; continue; }
      const R = regions[r];
      const S = S0 * R.scale;
      let c = 0;
      switch (R.cells) {
        case 'none': c = 0; break;
        case 'quarry': {
          const u = (x - R.cx + (y - R.cy) * 0.75) / S, v = (x - R.cx - (y - R.cy) * 0.75) / S;
          c = (Math.floor(u) + 500) * 1000 + (Math.floor(v) + 500);
          break;
        }
        case 'rays': {
          const dx = x - R.cx, dy = y - R.cy;
          const ang = Math.atan2(dy, dx);
          const n = R.rays || 16;
          const rr = Math.sqrt(dx * dx + dy * dy);
          const ring = Math.floor((rr + (noiseAt(x * 0.5, y * 0.5) - 0.5) * S * 0.6) / (S * 1.6));
          c = Math.floor(((ang / (Math.PI * 2)) + 1) * n + ring * 0.5) % n + ring * 100 + 1;
          break;
        }
        case 'rows': {
          const wy = y + (noiseAt(x * 0.7 + 31, y * 0.2) - 0.5) * S * 0.5;
          const row = Math.floor(wy / (S * 0.8));
          const off = hash2(row, 7, seed) * S * 1.6;
          const col = Math.floor((x + off) / (S * 1.6 + hash2(row, 3, seed) * S));
          c = (row + 500) * 1000 + col + 500;
          break;
        }
        case 'rings': {
          const dx = x - R.cx, dy = y - R.cy;
          const rr = Math.sqrt(dx * dx + dy * dy);
          const ring = Math.floor(rr / S);
          const n = Math.max(3, Math.round(ring * 2.5 + 3));
          const ang = Math.atan2(dy, dx) + ring * 0.7;
          c = ring * 1000 + Math.floor(((ang / (Math.PI * 2)) + 1) * n) % n + 1;
          break;
        }
        default: {
          const wx = x + (noiseAt(x * 0.6, y * 0.6 + 50) - 0.5) * S * 0.9;
          const wy = y + (noiseAt(x * 0.6 + 70, y * 0.6) - 0.5) * S * 0.9;
          const gx = Math.floor(wx / S), gy = Math.floor(wy / S);
          let best = 1e9, bc = 0;
          for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
            const cx = gx + ox, cy = gy + oy;
            const sx = (cx + 0.15 + 0.7 * hash2(cx, cy, seed + 11)) * S;
            const sy = (cy + 0.15 + 0.7 * hash2(cx, cy, seed + 23)) * S;
            const d = (wx - sx) * (wx - sx) + (wy - sy) * (wy - sy);
            if (d < best) { best = d; bc = (cx + 1000) * 4096 + (cy + 1000); }
          }
          c = bc;
        }
      }
      cid[i] = c;
    }
  }
  // seams
  const dS = new Float32Array(N), dW = new Float32Array(N);
  const BIG = 1e6;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const r = rid[i], c = cid[i];
      let strong = r === -1, weak = false;
      if (!strong) {
        const check = (j) => {
          const r2 = rid[j];
          if (r2 !== r) { if (r > 0 || r2 > 0 || r2 === -1) strong = true; }
          else if (r > 0 && cid[j] !== c) weak = true;
        };
        if (x > 0) check(i - 1);
        if (x < w - 1) check(i + 1);
        if (y > 0) check(i - w);
        if (y < h - 1) check(i + w);
      }
      dS[i] = strong ? 0 : BIG;
      dW[i] = weak ? 0 : BIG;
    }
  }
  chamfer(dS, w, h);
  chamfer(dW, w, h);
  // paint
  let paint = null;
  if (design.paintCanvas) paint = design._paint.getImageData(0, 0, w, h).data;
  // colors per piece
  const pieceCol = new Map();
  const out = new Uint8Array(N * 4);
  const lwS = design.leadW, lwW = design.leadWeak, P = design.pillow;
  const lead = [27, 26, 31];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const o = i * 4;
      const ds = dS[i], dw = dW[i];
      let r = rid[i];
      // which region does a seam pixel borrow its neighbours from? (only matters for inside pixels)
      const inLeadS = ds <= lwS;
      const inLeadW = r > 0 && dw <= lwW;
      if (r === 0 && !inLeadS) { out[o + 3] = 0; continue; }
      if (inLeadS || inLeadW || r === -1) {
        // lead came: brighter at its crown
        let prof;
        if (inLeadS) prof = 1 - ds / (lwS + 0.5);
        else if (inLeadW) prof = 1 - dw / (lwW + 0.5);
        else prof = 0.5;
        prof = clamp(prof, 0, 1);
        const k = 0.55 + 1.5 * prof * prof;
        const n = noiseAt(x * 2.3, y * 2.3);
        out[o] = clamp(lead[0] * k * (0.85 + n * 0.3), 0, 255);
        out[o + 1] = clamp(lead[1] * k * (0.85 + n * 0.3), 0, 255);
        out[o + 2] = clamp(lead[2] * k * (0.9 + n * 0.3), 0, 255);
        out[o + 3] = Math.round((0.03 + 0.17 * prof) * 255);
        continue;
      }
      // glass
      const R = regions[r];
      const c = cid[i];
      const key = r * 100000000 + (c % 100000000);
      let pc = pieceCol.get(key);
      if (!pc) {
        const [hh, ss, ll] = rgbToHsl(R.rgb[0], R.rgb[1], R.rgb[2]);
        const hv = hash2(c & 0xffff, (c >>> 16) + r * 7, seed);
        const hv2 = hash2(c & 0xffff, (c >>> 16) + r * 13, seed + 5);
        const hv3 = hash2(c & 0xffff, (c >>> 16) + r * 3, seed + 9);
        const v = R.vary;
        const nh = (hh + (hv - 0.5) * 0.03 * v + 1) % 1;
        const ns = clamp(ss + (hv2 - 0.5) * 0.16 * v, 0, 1);
        const nl = clamp(ll + (hv3 - 0.5) * 0.14 * v, 0.03, 0.97);
        hslToRgb(nh, ns, nl, tmpRGB);
        const ang = hash2(c & 0xffff, r, seed + 77) * Math.PI;
        pc = [tmpRGB[0], tmpRGB[1], tmpRGB[2], Math.cos(ang), Math.sin(ang), hv];
        pieceCol.set(key, pc);
      }
      const dd = Math.min(ds - lwS, r > 0 ? dw - lwW : 1e9);
      let hgt = clamp(dd / P, 0, 1);
      hgt = 1 - (1 - hgt) * (1 - hgt);
      const n1 = noiseAt(x * 0.9 + pc[5] * 300, y * 0.9);
      const n2 = noiseAt(x * 3.1, y * 3.1 + pc[5] * 100);
      const streak = Math.sin((x * pc[3] + y * pc[4]) * 0.35 + n1 * 9);
      let m = 1 + design.mottle * ((n1 - 0.5) * 0.34 + (n2 - 0.5) * 0.12 + streak * 0.05);
      m *= 0.62 + 0.38 * hgt;
      // seeds: tiny bubbles in the glass
      if (hash2(x, y, seed + 99) > 0.9982) m *= 1.45;
      let cr = pc[0] * m, cg = pc[1] * m, cb = pc[2] * m;
      if (paint) {
        const pa = paint[o + 3] / 255;
        if (pa > 0) {
          const k = 1 - pa * 0.9;
          cr *= k; cg *= k; cb *= k;
          hgt = hgt * (1 - pa * 0.5);
        }
      }
      out[o] = clamp(cr, 0, 255);
      out[o + 1] = clamp(cg, 0, 255);
      out[o + 2] = clamp(cb, 0, 255);
      out[o + 3] = Math.round((0.25 + 0.75 * hgt) * 255);
    }
  }
  return { w, h, data: out };
}

// Blend ink (from a white-on-transparent canvas) into processed glass bytes.
export function inkOnto(glass, inkCanvas, color, opts = {}) {
  const { w, h, data } = glass;
  const ink = inkCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const [ir, ig, ib] = Array.isArray(color) ? color : hexToRgb(color);
  const flat = opts.flat !== false;
  for (let i = 0; i < w * h; i++) {
    const a = ink[i * 4 + 3] / 255;
    if (a <= 0) continue;
    const o = i * 4;
    // ink canvas can carry its own color (white = use `color`, otherwise its rgb)
    const tr = ink[i * 4], tg = ink[i * 4 + 1], tb = ink[i * 4 + 2];
    const useOwn = opts.own;
    const cr = useOwn ? tr : ir, cg = useOwn ? tg : ig, cb = useOwn ? tb : ib;
    data[o] = data[o] + (cr - data[o]) * a;
    data[o + 1] = data[o + 1] + (cg - data[o + 1]) * a;
    data[o + 2] = data[o + 2] + (cb - data[o + 2]) * a;
    if (flat && data[o + 3] > 60) data[o + 3] = Math.max(data[o + 3], Math.round(255 * (0.25 + 0.75 * (0.85 * a + (data[o + 3] / 255 - 0.25) / 0.75 * (1 - a)))));
  }
  return glass;
}
