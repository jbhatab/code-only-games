// Everything painted at load time on 2D canvases: vellum, inked borders, gold leaf, the battle
// maps on each spread, the cover leather, the desk and small atlases for effects.
import { PAL, PAGE_W, PAGE_H } from './config.js';
import { makeRng, fbm, valueNoise } from './util.js';
import { hillContour } from './world.js';

export const PX = 64;            // canvas pixels per page unit
export const PAGE_PX_W = PAGE_W * PX;   // 1024
export const PAGE_PX_H = PAGE_H * PX;   // 1408

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// A low resolution noise field drawn up to size gives soft mottling cheaply.
function noiseCanvas(w, h, scale, seed, oct = 4) {
  const c = canvas(w, h);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = fbm(x * scale, y * scale, oct, seed);
      const o = (y * w + x) * 4;
      const b = Math.round(v * 255);
      img.data[o] = b; img.data[o + 1] = b; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---- vellum ----------------------------------------------------------------------------------------
function vellum(ctx, w, h, seed, outerLeft) {
  const rng = makeRng(seed);
  ctx.fillStyle = PAL.parchment;
  ctx.fillRect(0, 0, w, h);
  // broad mottling
  const n1 = noiseCanvas(48, 66, 0.11, seed, 4);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = 0.28;
  ctx.drawImage(n1, 0, 0, w, h);
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = 0.18;
  ctx.drawImage(noiseCanvas(32, 44, 0.2, seed + 9, 3), 0, 0, w, h);
  ctx.restore();
  // fine fibres and grain, straight into the pixels
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    const rowN = valueNoise(0.5, y * 0.35, seed + 3) * 2 - 1;
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const fib = valueNoise(x * 0.04, y * 0.9, seed + 5) - 0.5;
      const g = (rng() - 0.5) * 9 + fib * 10 + rowN * 2;
      d[o] = Math.max(0, Math.min(255, d[o] + g));
      d[o + 1] = Math.max(0, Math.min(255, d[o + 1] + g * 0.95));
      d[o + 2] = Math.max(0, Math.min(255, d[o + 2] + g * 0.85));
    }
  }
  ctx.putImageData(img, 0, 0);
  // foxing: old brown spots
  for (let i = 0; i < 34; i++) {
    const x = rng() * w, y = rng() * h, r = 4 + rng() * rng() * 46;
    const gr = ctx.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(150,105,55,${0.12 + rng() * 0.14})`);
    gr.addColorStop(0.6, `rgba(160,120,70,${0.05 + rng() * 0.05})`);
    gr.addColorStop(1, 'rgba(160,120,70,0)');
    ctx.fillStyle = gr;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  // edges age darker; the gutter side gets a soft shadow
  const edge = (x0, y0, x1, y1, a) => {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, `rgba(120,80,40,${a})`);
    g.addColorStop(1, 'rgba(120,80,40,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  };
  const outerX = outerLeft ? 0 : w, gutterX = outerLeft ? w : 0;
  edge(outerX, 0, outerLeft ? 60 : w - 60, 0, 0.35);
  edge(0, 0, 0, 50, 0.3);
  edge(0, h, 0, h - 50, 0.3);
  const gg = ctx.createLinearGradient(gutterX, 0, outerLeft ? w - 120 : 120, 0);
  gg.addColorStop(0, 'rgba(70,45,20,0.42)');
  gg.addColorStop(0.35, 'rgba(90,60,30,0.12)');
  gg.addColorStop(1, 'rgba(90,60,30,0)');
  ctx.fillStyle = gg;
  ctx.fillRect(0, 0, w, h);
}

// ---- ink and gold helpers -------------------------------------------------------------------------
function wobble(ctx, pts, rng, amp = 0.8) {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i];
    const jx = (rng() - 0.5) * amp, jy = (rng() - 0.5) * amp;
    if (i === 0) ctx.moveTo(x + jx, y + jy); else ctx.lineTo(x + jx, y + jy);
  }
}

function inkStroke(ctx, x0, y0, x1, y1, rng, width, color = PAL.ink, alpha = 0.85) {
  const n = Math.max(2, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 18));
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push([x0 + (x1 - x0) * (i / n), y0 + (y1 - y0) * (i / n)]);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  wobble(ctx, pts, rng, 0.9);
  ctx.stroke();
  ctx.restore();
}

// paint on both the colour canvas and the gold mask at once
class Gilder {
  constructor(ctx, mctx) { this.c = ctx; this.m = mctx; }
  gold(pathFn, opts = {}) {
    const c = this.c, m = this.m;
    c.save();
    pathFn(c);
    const g = c.createLinearGradient(0, opts.y0 ?? 0, opts.x1 ?? 40, opts.y1 ?? 40);
    g.addColorStop(0, PAL.goldHi);
    g.addColorStop(0.45, PAL.gold);
    g.addColorStop(1, PAL.goldLo);
    c.fillStyle = opts.flat ? PAL.gold : g;
    c.fill();
    if (opts.outline !== false) {
      c.strokeStyle = 'rgba(70,40,10,0.85)';
      c.lineWidth = opts.lw ?? 1.2;
      c.stroke();
    }
    c.restore();
    m.save();
    pathFn(m);
    m.fillStyle = `rgb(255,${opts.rough ?? 80},0)`;
    m.fill();
    m.restore();
  }
}

function leaf(ctx, x, y, a, s) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(a);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(s * 0.5, -s * 0.45, s, 0);
  ctx.quadraticCurveTo(s * 0.5, s * 0.45, 0, 0);
  ctx.restore();
}

function quatrefoil(ctx, x, y, r) {
  ctx.beginPath();
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2;
    ctx.moveTo(x + Math.cos(a) * r * 0.5 + r * 0.5, y + Math.sin(a) * r * 0.5);
    ctx.arc(x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5, r * 0.5, 0, Math.PI * 2);
  }
}

// A scrolling vine along a band, with leaves, berries and gold bosses.
function vine(ctx, G, x0, y0, x1, y1, rng, opts = {}) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const ux = (x1 - x0) / len, uy = (y1 - y0) / len, nx = -uy, ny = ux;
  const amp = opts.amp ?? 9, period = opts.period ?? 70;
  const pts = [];
  for (let s = 0; s <= len; s += 6) {
    const w = Math.sin((s / period) * Math.PI * 2) * amp;
    pts.push([x0 + ux * s + nx * w, y0 + uy * s + ny * w]);
  }
  ctx.save();
  ctx.strokeStyle = PAL.malachiteDeep;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  wobble(ctx, pts, rng, 0.6);
  ctx.stroke();
  ctx.restore();
  for (let s = period * 0.25; s < len; s += period / 2) {
    const k = Math.round(s / (period / 2));
    const side = k % 2 ? 1 : -1;
    const w = Math.sin((s / period) * Math.PI * 2) * amp;
    const px = x0 + ux * s + nx * w, py = y0 + uy * s + ny * w;
    const a = Math.atan2(uy, ux) + side * (0.9 + rng() * 0.4);
    ctx.save();
    leaf(ctx, px, py, a, 13 + rng() * 6);
    ctx.fillStyle = rng() < 0.5 ? PAL.malachite : '#86a85f';
    ctx.fill();
    ctx.strokeStyle = 'rgba(43,30,20,0.8)';
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.restore();
    if (k % 3 === 0) {
      const bx = px + Math.cos(a) * 16, by = py + Math.sin(a) * 16;
      G.gold((c) => { c.beginPath(); c.arc(bx, by, 3.4, 0, Math.PI * 2); }, { lw: 0.8, flat: true });
    } else if (k % 3 === 1) {
      const bx = px - Math.cos(a) * 12, by = py - Math.sin(a) * 12;
      ctx.fillStyle = rng() < 0.5 ? PAL.vermilion : PAL.lapis;
      ctx.beginPath(); ctx.arc(bx, by, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,240,210,0.7)';
      ctx.beginPath(); ctx.arc(bx - 1, by - 1, 1.1, 0, Math.PI * 2); ctx.fill();
    }
  }
}

// The framed border of one page: ink rules, a lapis band with gold, corner bosses and vines.
function border(ctx, mctx, w, h, outerLeft, rng, spreadIdx) {
  const G = new Gilder(ctx, mctx);
  const ox = outerLeft ? 38 : w - 38;     // outer band centre
  const top = 40, bot = h - 40;
  const gx = outerLeft ? w - 6 : 6;        // just shy of the gutter
  // double ruled frame
  const rule = (inset, lw, a) => {
    const xo = outerLeft ? ox + inset : ox - inset;
    inkStroke(ctx, xo, top + inset, gx, top + inset, rng, lw, PAL.ink, a);
    inkStroke(ctx, xo, bot - inset, gx, bot - inset, rng, lw, PAL.ink, a);
    inkStroke(ctx, xo, top + inset, xo, bot - inset, rng, lw, PAL.ink, a);
  };
  // lapis band
  const bandW = 20;
  ctx.save();
  ctx.fillStyle = PAL.lapisDeep;
  const bx = outerLeft ? ox - bandW / 2 : ox - bandW / 2;
  ctx.fillRect(bx, top - bandW / 2, bandW, bot - top + bandW);
  const hx0 = outerLeft ? ox : gx, hx1 = outerLeft ? gx : ox;
  ctx.fillRect(Math.min(hx0, hx1), top - bandW / 2, Math.abs(hx1 - hx0), bandW);
  ctx.fillRect(Math.min(hx0, hx1), bot - bandW / 2, Math.abs(hx1 - hx0), bandW);
  // a lighter azurite stripe and white dots like real penwork
  ctx.fillStyle = PAL.lapis;
  ctx.fillRect(bx + 4, top, bandW - 8, bot - top);
  ctx.fillRect(Math.min(hx0, hx1), top - bandW / 2 + 4, Math.abs(hx1 - hx0), bandW - 8);
  ctx.fillRect(Math.min(hx0, hx1), bot - bandW / 2 + 4, Math.abs(hx1 - hx0), bandW - 8);
  ctx.fillStyle = 'rgba(255,246,226,0.85)';
  for (let y = top + 12; y < bot - 6; y += 14) { ctx.beginPath(); ctx.arc(ox, y, 1.3, 0, Math.PI * 2); ctx.fill(); }
  for (let x = Math.min(hx0, hx1) + 12; x < Math.max(hx0, hx1) - 6; x += 14) {
    ctx.beginPath(); ctx.arc(x, top, 1.3, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(x, bot, 1.3, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  // gold fillets along both edges of the band
  const fillet = (x0, y0, x1, y1) => G.gold((c) => { c.beginPath(); c.rect(Math.min(x0, x1), Math.min(y0, y1), Math.max(2.4, Math.abs(x1 - x0)), Math.max(2.4, Math.abs(y1 - y0))); }, { outline: false, flat: true });
  fillet(bx - 2, top - bandW / 2 - 2, bx, bot + bandW / 2 + 2);
  fillet(bx + bandW, top - bandW / 2 - 2, bx + bandW + 2, bot + bandW / 2 + 2);
  fillet(Math.min(hx0, hx1), top - bandW / 2 - 2, Math.max(hx0, hx1), top - bandW / 2);
  fillet(Math.min(hx0, hx1), top + bandW / 2, Math.max(hx0, hx1), top + bandW / 2 + 2);
  fillet(Math.min(hx0, hx1), bot - bandW / 2 - 2, Math.max(hx0, hx1), bot - bandW / 2);
  fillet(Math.min(hx0, hx1), bot + bandW / 2, Math.max(hx0, hx1), bot + bandW / 2 + 2);
  rule(18, 1.2, 0.7);
  // corner bosses: gold squares with a lapis quatrefoil
  for (const cy of [top, bot]) {
    G.gold((c) => { c.beginPath(); c.rect(ox - 16, cy - 16, 32, 32); }, { lw: 1.4 });
    ctx.save();
    ctx.fillStyle = PAL.vermilion;
    quatrefoil(ctx, ox, cy, 11);
    ctx.fill();
    ctx.strokeStyle = PAL.ink; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();
    G.gold((c) => { c.beginPath(); c.arc(ox, cy, 3.5, 0, Math.PI * 2); }, { lw: 0.8 });
  }
  // mid band bosses
  for (let y = top + 220; y < bot - 150; y += 330) {
    G.gold((c) => { c.beginPath(); c.moveTo(ox, y - 15); c.lineTo(ox + 13, y); c.lineTo(ox, y + 15); c.lineTo(ox - 13, y); c.closePath(); }, { lw: 1.2 });
    ctx.fillStyle = PAL.lapisDeep;
    ctx.beginPath(); ctx.arc(ox, y, 4.5, 0, Math.PI * 2); ctx.fill();
  }
  // vines in the outer margin and along the foot
  const mx = outerLeft ? 12 : w - 12;
  vine(ctx, G, mx, top + 30, mx, bot - 30, rng, { amp: 7, period: 80 });
  vine(ctx, G, outerLeft ? ox + 40 : ox - 40, h - 14, outerLeft ? gx - 40 : gx + 40, h - 14, rng, { amp: 6, period: 90 });
  vine(ctx, G, outerLeft ? ox + 40 : ox - 40, 13, outerLeft ? gx - 40 : gx + 40, 13, rng, { amp: 5, period: 100 });
  // a running header in rubric red
  ctx.save();
  ctx.fillStyle = PAL.vermDeep;
  ctx.font = 'italic 600 15px "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.globalAlpha = 0.85;
  const head = outerLeft ? ['Liber de bellis', 'Liber de bellis', 'Liber de bellis'][spreadIdx] : ['folium primum', 'folium secundum', 'folium tertium'][spreadIdx];
  ctx.restore();
  return head;
}

// A big illuminated initial in the top outer corner.
function initial(ctx, mctx, x, y, s, letter, rng) {
  const G = new Gilder(ctx, mctx);
  ctx.save();
  // lapis ground with white penwork
  ctx.fillStyle = PAL.lapisDeep;
  ctx.fillRect(x, y, s, s);
  ctx.fillStyle = PAL.lapis;
  ctx.fillRect(x + 5, y + 5, s - 10, s - 10);
  ctx.strokeStyle = 'rgba(255,246,226,0.75)';
  ctx.lineWidth = 1;
  for (let k = 0; k < 9; k++) {
    const cx = x + 14 + rng() * (s - 28), cy = y + 14 + rng() * (s - 28);
    ctx.beginPath(); ctx.arc(cx, cy, 6 + rng() * 6, rng() * 6, rng() * 6 + 3); ctx.stroke();
  }
  ctx.restore();
  G.gold((c) => { c.beginPath(); c.rect(x - 3, y - 3, s + 6, 3); c.rect(x - 3, y + s, s + 6, 3); c.rect(x - 3, y, 3, s); c.rect(x + s, y, 3, s); }, { outline: false, flat: true });
  // the letter itself in gold
  const font = `700 ${Math.round(s * 0.86)}px "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif`;
  const draw = (c) => { c.font = font; c.textAlign = 'center'; c.textBaseline = 'middle'; };
  ctx.save();
  draw(ctx);
  ctx.lineWidth = 5; ctx.strokeStyle = PAL.ink;
  ctx.strokeText(letter, x + s / 2, y + s / 2 + s * 0.05);
  const g = ctx.createLinearGradient(x, y, x + s, y + s);
  g.addColorStop(0, PAL.goldHi); g.addColorStop(0.5, PAL.gold); g.addColorStop(1, PAL.goldLo);
  ctx.fillStyle = g;
  ctx.fillText(letter, x + s / 2, y + s / 2 + s * 0.05);
  ctx.restore();
  mctx.save();
  draw(mctx);
  mctx.fillStyle = 'rgb(255,70,0)';
  mctx.fillText(letter, x + s / 2, y + s / 2 + s * 0.05);
  mctx.fillRect(x - 3, y - 3, s + 6, 3); mctx.fillRect(x - 3, y + s, s + 6, 3); mctx.fillRect(x - 3, y, 3, s); mctx.fillRect(x + s, y, 3, s);
  mctx.restore();
}

// ---- the battle map painted inside the frame ------------------------------------------------------
function groundCanvas(world, battle, seed) {
  // a low resolution colour field for the painted ground, the same for both pages
  const W = 150, H = 100;
  const c = canvas(W, H), cx = c.getContext('2d');
  const img = cx.createImageData(W, H);
  const d = img.data;
  const dry = battle.key === 'castle' ? 0.35 : battle.key === 'ford' ? 0.12 : 0.2;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const x = -15 + (i / (W - 1)) * 30, z = -10 + (j / (H - 1)) * 20;
      const n = fbm(x * 0.16, z * 0.16, 4, seed);
      const m = fbm(x * 0.5 + 7, z * 0.5, 3, seed + 3);
      const t = Math.max(0, Math.min(1, (n - 0.5 + dry) * 2.2));
      // meadow green to dry ochre, with darker mottling
      let r = 140 + t * 70, g = 178 + t * 18, b = 98 + t * 22;
      const k = 0.86 + m * 0.24;
      r *= k; g *= k; b *= k;
      // fade out softly at the frame
      const ex = Math.min(1, (15 - Math.abs(x)) / 0.9), ez = Math.min(1, (10 - Math.abs(z)) / 0.9);
      const a = Math.max(0, Math.min(ex, ez)) * (0.62 + m * 0.18);
      const o = (j * W + i) * 4;
      d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = a * 255;
    }
  }
  cx.putImageData(img, 0, 0);
  return c;
}

function tuft(ctx, x, z, s, rng) {
  ctx.beginPath();
  for (let k = -1; k <= 1; k++) {
    ctx.moveTo(x + k * s * 0.35, z);
    ctx.lineTo(x + k * s * 0.6 + (rng() - 0.5) * s * 0.2, z - s * (k ? 0.75 : 1));
  }
  ctx.stroke();
}

function mapPainting(ctx, world, battle, x0World) {
  // world to canvas transform for this page; the same random sequence on both pages keeps the
  // painting continuous across the gutter
  const seed = 300 + battle.key.charCodeAt(0) * 7 + battle.key.length;
  const rng = makeRng(seed);
  ctx.save();
  ctx.setTransform(PX, 0, 0, PX, -x0World * PX, 11 * PX);
  const blob = (x, z, r, col, a) => {
    const g = ctx.createRadialGradient(x, z, 0, x, z, r);
    g.addColorStop(0, col.replace('A', a));
    g.addColorStop(1, col.replace('A', 0));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, z, r, 0, Math.PI * 2); ctx.fill();
  };
  // the painted ground
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(groundCanvas(world, battle, seed), -15, -10, 30, 20);
  // watercolour pools: darker greens where the brush lingered
  ctx.globalCompositeOperation = 'multiply';
  for (let i = 0; i < 40; i++) {
    const x = -14 + rng() * 28, z = -9 + rng() * 18;
    blob(x, z, 0.8 + rng() * 2.2, rng() < 0.7 ? 'rgba(150,180,115,A)' : 'rgba(215,185,120,A)', 0.18 + rng() * 0.16);
  }
  ctx.globalCompositeOperation = 'source-over';
  // strip fields with hatching
  ctx.globalCompositeOperation = 'source-over';
  const fields = battle.key === 'meadow' ? [[-12.5, -8.4, 4.5, 2.6, 0.2], [11, 6.8, 3.6, 2.4, -0.3], [3.4, 2.6, 2.8, 3.6, 0.1]]
    : battle.key === 'ford' ? [[-12, 1.5, 3.6, 3.2, 0.15], [9.6, -2.2, 3.2, 2.4, -0.2], [12.6, 7.6, 2.6, 2.0, 0.4]]
      : [[-12.6, 0.4, 3.4, 4.0, 0.1], [-4.6, -2.2, 2.8, 2.6, -0.2], [11.0, 6.6, 3.0, 2.6, 0]];
  const stripCols = ['rgba(222,190,105,0.8)', 'rgba(170,190,95,0.75)', 'rgba(196,150,90,0.7)', 'rgba(232,206,128,0.8)'];
  for (const [fx, fz, fw, fh, fa] of fields) {
    ctx.save();
    ctx.translate(fx, fz); ctx.rotate(fa);
    // strips of different crops, each furrowed
    const nStrip = Math.max(2, Math.round(fw / 0.9));
    const sw = fw / nStrip;
    for (let k = 0; k < nStrip; k++) {
      const x = -fw / 2 + k * sw;
      ctx.fillStyle = stripCols[(k + ((fx * 3) | 0)) % stripCols.length];
      ctx.fillRect(x, -fh / 2, sw, fh);
      ctx.strokeStyle = 'rgba(110,80,40,0.42)';
      ctx.lineWidth = 0.022;
      for (let q = x + 0.1; q < x + sw - 0.04; q += 0.13) {
        ctx.beginPath(); ctx.moveTo(q, -fh / 2); ctx.lineTo(q + (rng() - 0.5) * 0.04, fh / 2); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(43,30,20,0.5)';
      ctx.lineWidth = 0.03;
      ctx.beginPath(); ctx.moveTo(x, -fh / 2); ctx.lineTo(x, fh / 2); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(43,30,20,0.6)';
    ctx.lineWidth = 0.035;
    ctx.strokeRect(-fw / 2, -fh / 2, fw, fh);
    ctx.restore();
  }
  // a road
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(214,186,140,0.9)';
  ctx.lineWidth = 0.36;
  ctx.beginPath();
  (battle.key === 'castle' ? [[-15, 2.6], [-8, 1.4], [-2, 0.3], [4, 0], [6.4, 0]] : battle.key === 'ford' ? [[-15, -6.2], [-6, -5.0], [-1.6, -4.2], [1.6, -4.2], [7, -2.6], [15, -1.4]] : [[-15, 1.8], [-6, 0.8], [0, 1.6], [7, 0.4], [15, -0.6]])
    .forEach(([x, z], k) => (k ? ctx.lineTo(x, z) : ctx.moveTo(x, z)));
  ctx.stroke();
  ctx.strokeStyle = 'rgba(100,70,40,0.7)';
  ctx.lineWidth = 0.035;
  ctx.setLineDash([0.22, 0.1]);
  const road = battle.key === 'castle' ? [[-15, 2.6], [-8, 1.4], [-2, 0.3], [4, 0], [6.4, 0]] : battle.key === 'ford' ? [[-15, -6.2], [-6, -5.0], [-1.6, -4.2], [1.6, -4.2], [7, -2.6], [15, -1.4]] : [[-15, 1.8], [-6, 0.8], [0, 1.6], [7, 0.4], [15, -0.6]];
  for (const off of [-0.16, 0.16]) {
    ctx.beginPath();
    road.forEach(([x, z], k) => (k ? ctx.lineTo(x, z + off) : ctx.moveTo(x, z + off)));
    ctx.stroke();
  }
  ctx.setLineDash([]);
  // the river in the gutter
  if (world.river) {
    const R = world.river;
    ctx.save();
    const grd = ctx.createLinearGradient(-R.halfW - 0.4, 0, R.halfW + 0.4, 0);
    grd.addColorStop(0, 'rgba(30,79,163,0)');
    grd.addColorStop(0.18, 'rgba(46,96,170,0.55)');
    grd.addColorStop(0.5, 'rgba(30,79,163,0.75)');
    grd.addColorStop(0.82, 'rgba(46,96,170,0.55)');
    grd.addColorStop(1, 'rgba(30,79,163,0)');
    ctx.fillStyle = grd;
    ctx.beginPath();
    for (let z = -11; z <= 11; z += 0.25) ctx.lineTo(-R.halfW - 0.15 + Math.sin(z * 1.3) * 0.12, z);
    for (let z = 11; z >= -11; z -= 0.25) ctx.lineTo(R.halfW + 0.15 + Math.sin(z * 1.1 + 2) * 0.12, z);
    ctx.fill();
    // banks inked
    ctx.strokeStyle = 'rgba(19,48,107,0.85)'; ctx.lineWidth = 0.045;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      for (let z = -11; z <= 11; z += 0.25) ctx.lineTo(s * (R.halfW + 0.12) + Math.sin(z * (s > 0 ? 1.1 : 1.3) + (s > 0 ? 2 : 0)) * 0.12, z);
      ctx.stroke();
    }
    // wave strokes
    ctx.strokeStyle = 'rgba(240,235,220,0.7)'; ctx.lineWidth = 0.03;
    for (let z = -10.6; z < 10.6; z += 0.55) {
      const x = (rng() - 0.5) * 1.2;
      ctx.beginPath(); ctx.moveTo(x - 0.2, z); ctx.quadraticCurveTo(x, z - 0.12, x + 0.2, z); ctx.stroke();
    }
    // the ford: pale stones
    for (const f of R.fords) {
      ctx.fillStyle = 'rgba(222,205,160,0.55)';
      ctx.fillRect(-R.halfW, f.z0, R.halfW * 2, f.z1 - f.z0);
      ctx.fillStyle = 'rgba(120,100,70,0.6)';
      for (let k = 0; k < 40; k++) { ctx.beginPath(); ctx.arc((rng() - 0.5) * 2.1, f.z0 + rng() * (f.z1 - f.z0), 0.05 + rng() * 0.06, 0, 7); ctx.fill(); }
    }
    ctx.restore();
  }
  // printed woods under the pop up trees
  for (const f of world.forests) {
    blob(f.x, f.z, f.r * 1.25, 'rgba(70,115,55,A)', 0.55);
  }
  // hills: a faint printed shadow round their feet
  for (const H of world.hills) {
    ctx.fillStyle = 'rgba(60,90,40,0.2)';
    ctx.beginPath();
    hillContour(H, -0.12, 48).forEach(([x, z], k) => (k ? ctx.lineTo(x, z) : ctx.moveTo(x, z)));
    ctx.closePath(); ctx.fill();
  }
  // grass tufts and painted flowers, kept off the river and the castle yard
  const clear = (x, z) => (!world.river || Math.abs(x) > world.river.halfW + 0.4) && (!world.sections || x < 5.4);
  ctx.strokeStyle = 'rgba(52,84,38,0.6)';
  ctx.lineWidth = 0.028;
  ctx.lineCap = 'round';
  for (let i = 0; i < 520; i++) {
    const x = -14.4 + rng() * 28.8, z = -9.3 + rng() * 18.6;
    if (clear(x, z)) tuft(ctx, x, z, 0.13 + rng() * 0.1, rng);
  }
  const petals = ['rgba(194,54,31,0.85)', 'rgba(247,240,220,0.95)', 'rgba(217,169,58,0.9)', 'rgba(91,134,214,0.85)'];
  for (let i = 0; i < 300; i++) {
    const x = -14.4 + rng() * 28.8, z = -9.3 + rng() * 18.6;
    if (!clear(x, z)) continue;
    ctx.fillStyle = petals[(rng() * petals.length) | 0];
    const r = 0.035 + rng() * 0.03;
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2;
      ctx.beginPath(); ctx.arc(x + Math.cos(a) * r, z + Math.sin(a) * r, r * 0.8, 0, 7); ctx.fill();
    }
    ctx.fillStyle = 'rgba(217,169,58,0.95)';
    ctx.beginPath(); ctx.arc(x, z, r * 0.6, 0, 7); ctx.fill();
  }
  // the castle's yard: cobbles
  if (world.sections) {
    ctx.fillStyle = 'rgba(160,140,110,0.35)';
    ctx.fillRect(7.4, -9.8, 7.6, 19.6);
    ctx.strokeStyle = 'rgba(90,70,50,0.35)'; ctx.lineWidth = 0.02;
    for (let z = -9.6; z < 9.8; z += 0.3) for (let x = 7.6 + ((z * 10) % 2 ? 0.15 : 0); x < 15; x += 0.3) { ctx.strokeRect(x, z, 0.28, 0.26); }
    // a ditch before the wall
    ctx.fillStyle = 'rgba(60,90,140,0.28)';
    ctx.fillRect(5.6, -11, 0.7, 22);
    // the keep yard
    const C = world.capture;
    ctx.strokeStyle = 'rgba(194,54,31,0.75)'; ctx.lineWidth = 0.05; ctx.setLineDash([0.2, 0.14]);
    ctx.beginPath(); ctx.arc(C.x, C.z, C.r, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

// A small faded label in the margin of the map.
function label(ctx, text, x, y, size, color, a = 0.8) {
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = color;
  ctx.font = `italic 600 ${size}px "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
  ctx.restore();
}

// Paint one page. side: 'L' or 'R'. Returns {color, mask} canvases.
export function paintPage(spreadIdx, side, battle, world) {
  const w = PAGE_PX_W, h = PAGE_PX_H;
  const color = canvas(w, h), mask = canvas(w >> 1, h >> 1);
  const ctx = color.getContext('2d');
  const mfull = canvas(w, h);
  const mctx = mfull.getContext('2d');
  mctx.fillStyle = '#000';
  mctx.fillRect(0, 0, w, h);
  const rng = makeRng(1000 + spreadIdx * 37 + (side === 'L' ? 0 : 7));
  const outerLeft = side === 'L';
  vellum(ctx, w, h, 50 + spreadIdx * 13 + (side === 'L' ? 0 : 5), outerLeft);
  mapPainting(ctx, world, battle, side === 'L' ? -16 : 0);
  border(ctx, mctx, w, h, outerLeft, rng, spreadIdx);
  if (outerLeft) {
    initial(ctx, mctx, 62, 62, 118, battle.name.split(' ').pop()[0], rng);
    label(ctx, battle.folio, 440, 40, 22, PAL.vermDeep, 0.9);
  } else {
    label(ctx, battle.name, w - 440, 40, 22, PAL.vermDeep, 0.9);
  }
  // shrink the mask to half size
  mask.getContext('2d').drawImage(mfull, 0, 0, w >> 1, h >> 1);
  return { color, mask };
}

// ---- other surfaces ------------------------------------------------------------------------------
export function paintDesk() {
  const w = 512, h = 512;
  const c = canvas(w, h), ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const plank = Math.floor(y / 128);
      const g = fbm(x * 0.006, y * 0.09 + plank * 7, 4, 3 + plank);
      const ring = Math.sin(g * 26 + x * 0.004) * 0.5 + 0.5;
      const v = 0.55 + g * 0.5 + ring * 0.18 - ((y % 128) < 2 ? 0.35 : 0);
      const o = (y * w + x) * 4;
      img.data[o] = 52 * v; img.data[o + 1] = 33 * v; img.data[o + 2] = 20 * v; img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export function paintLeather() {
  const w = 512, h = 512;
  const c = canvas(w, h), ctx = c.getContext('2d');
  ctx.fillStyle = '#1a2c5a';
  ctx.fillRect(0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    const n = fbm(x * 0.05, y * 0.05, 3, 21) - 0.5 + (valueNoise(x * 0.4, y * 0.4, 4) - 0.5) * 0.4;
    img.data[o] += n * 40; img.data[o + 1] += n * 40; img.data[o + 2] += n * 50;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export function paintPageEdges() {
  const w = 64, h = 256;
  const c = canvas(w, h), ctx = c.getContext('2d');
  const rng = makeRng(77);
  for (let y = 0; y < h; y++) {
    const v = 0.78 + rng() * 0.18;
    ctx.fillStyle = `rgb(${Math.round(238 * v)},${Math.round(222 * v)},${Math.round(186 * v)})`;
    ctx.fillRect(0, y, w, 1);
  }
  // a gilt edge on the very top of the block
  return c;
}

// A tileable paper fibre normal map.
export function paintPaperNormal(size = 256) {
  const c = canvas(size, size), ctx = c.getContext('2d');
  const hgt = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    // tileable by sampling on a torus
    const a = u * Math.PI * 2, b = v * Math.PI * 2;
    const nx = Math.cos(a) * 3, ny = Math.sin(a) * 3, nz = Math.cos(b) * 3, nw = Math.sin(b) * 3;
    hgt[y * size + x] = fbm(nx + nz * 0.5 + 10, ny + nw * 0.5 + 10, 4, 5) + valueNoise(nx * 6 + nz * 3, ny * 6 + nw * 3, 8) * 0.3;
  }
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const l = hgt[y * size + ((x + size - 1) % size)], r = hgt[y * size + ((x + 1) % size)];
    const t = hgt[((y + size - 1) % size) * size + x], b = hgt[((y + 1) % size) * size + x];
    let dx = (l - r) * 3.2, dy = (t - b) * 3.2;
    const o = (y * size + x) * 4;
    img.data[o] = Math.round((dx * 0.5 + 0.5) * 255);
    img.data[o + 1] = Math.round((dy * 0.5 + 0.5) * 255);
    img.data[o + 2] = 255; img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// Atlas for particles: 4x2 cells of 64 px.
export function paintParticles() {
  const cs = 64, c = canvas(cs * 4, cs * 2), ctx = c.getContext('2d');
  const rng = makeRng(5);
  const cell = (i, fn) => { ctx.save(); ctx.translate((i % 4) * cs, Math.floor(i / 4) * cs); fn(); ctx.restore(); };
  // 0: soft puff
  cell(0, () => {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.5, 'rgba(255,255,255,0.5)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  });
  // 1: ink blot
  cell(1, () => {
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    for (let k = 0; k <= 24; k++) { const a = (k / 24) * 6.283; const r = 18 + rng() * 8; ctx.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r); }
    ctx.fill();
    for (let k = 0; k < 9; k++) { const a = rng() * 6.283, r = 22 + rng() * 8; ctx.beginPath(); ctx.arc(32 + Math.cos(a) * r, 32 + Math.sin(a) * r, 1.5 + rng() * 3, 0, 7); ctx.fill(); }
  });
  // 2: sparkle star
  cell(2, () => {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 12);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.moveTo(32, 2); ctx.lineTo(35, 29); ctx.lineTo(62, 32); ctx.lineTo(35, 35); ctx.lineTo(32, 62); ctx.lineTo(29, 35); ctx.lineTo(2, 32); ctx.lineTo(29, 29); ctx.closePath(); ctx.fill();
  });
  // 3: paper scrap
  cell(3, () => {
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.moveTo(14, 20); ctx.lineTo(50, 12); ctx.lineTo(54, 40); ctx.lineTo(22, 52); ctx.closePath(); ctx.fill();
  });
  // 4: dust cloud (lumpy)
  cell(4, () => {
    for (let k = 0; k < 7; k++) {
      const x = 20 + rng() * 24, y = 22 + rng() * 20, r = 10 + rng() * 10;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,255,255,0.7)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
    }
  });
  // 5: ring
  cell(5, () => { ctx.strokeStyle = '#fff'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(32, 32, 24, 0, 7); ctx.stroke(); });
  // 6: splinter
  cell(6, () => { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(8, 34); ctx.lineTo(56, 28); ctx.lineTo(58, 33); ctx.lineTo(10, 38); ctx.closePath(); ctx.fill(); });
  // 7: crack star (stone impact decal)
  cell(7, () => {
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    for (let k = 0; k < 9; k++) { const a = rng() * 6.283; ctx.beginPath(); ctx.moveTo(32, 32); ctx.lineTo(32 + Math.cos(a) * (14 + rng() * 16), 32 + Math.sin(a) * (14 + rng() * 16)); ctx.stroke(); }
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(32, 32, 8, 0, 7); ctx.fill();
  });
  return c;
}

// Badges: a shield per (team, type) with the type's emblem. 4 columns (types) x 2 rows (teams).
export function paintBadges() {
  const cs = 128, c = canvas(cs * 4, cs * 2), ctx = c.getContext('2d');
  for (let team = 0; team < 2; team++) {
    for (let type = 0; type < 4; type++) {
      ctx.save();
      ctx.translate(type * cs, team * cs);
      const field = team === 0 ? PAL.lapis : PAL.vermilion;
      const deep = team === 0 ? PAL.lapisDeep : PAL.vermDeep;
      // heater shield
      const shield = () => {
        ctx.beginPath();
        ctx.moveTo(22, 18); ctx.lineTo(106, 18); ctx.lineTo(106, 60);
        ctx.quadraticCurveTo(104, 96, 64, 116);
        ctx.quadraticCurveTo(24, 96, 22, 60);
        ctx.closePath();
      };
      shield();
      ctx.fillStyle = PAL.gold; ctx.fill();
      ctx.lineWidth = 5; ctx.strokeStyle = PAL.ink; ctx.stroke();
      ctx.save();
      ctx.translate(64, 64); ctx.scale(0.82, 0.82); ctx.translate(-64, -64);
      shield();
      const g = ctx.createLinearGradient(0, 18, 0, 116);
      g.addColorStop(0, field); g.addColorStop(1, deep);
      ctx.fillStyle = g; ctx.fill();
      ctx.restore();
      // emblem in pale gold
      ctx.fillStyle = PAL.goldHi; ctx.strokeStyle = PAL.ink; ctx.lineWidth = 2.5;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      if (type === 0) { // spear
        ctx.moveTo(62, 32); ctx.lineTo(72, 50); ctx.lineTo(67, 50); ctx.lineTo(67, 98); ctx.lineTo(61, 98); ctx.lineTo(61, 50); ctx.lineTo(56, 50); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.rect(50, 58, 28, 6); ctx.fill(); ctx.stroke();
      } else if (type === 1) { // bow
        ctx.lineWidth = 7; ctx.strokeStyle = PAL.goldHi;
        ctx.beginPath(); ctx.arc(52, 64, 32, -1.15, 1.15); ctx.stroke();
        ctx.lineWidth = 2; ctx.strokeStyle = PAL.ink;
        ctx.beginPath(); ctx.arc(52, 64, 35.5, -1.15, 1.15); ctx.stroke();
        ctx.beginPath(); ctx.arc(52, 64, 28.5, -1.15, 1.15); ctx.stroke();
        ctx.strokeStyle = PAL.goldHi; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(65, 35); ctx.lineTo(65, 93); ctx.stroke();
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(50, 64); ctx.lineTo(96, 64); ctx.stroke();
        ctx.fillStyle = PAL.goldHi; ctx.beginPath(); ctx.moveTo(100, 64); ctx.lineTo(90, 58); ctx.lineTo(90, 70); ctx.closePath(); ctx.fill();
      } else if (type === 2) { // horse head
        ctx.moveTo(44, 100); ctx.lineTo(48, 70); ctx.quadraticCurveTo(50, 44, 70, 34); ctx.lineTo(74, 26); ctx.lineTo(78, 36);
        ctx.quadraticCurveTo(90, 46, 92, 62); ctx.lineTo(84, 68); ctx.lineTo(74, 58); ctx.quadraticCurveTo(70, 74, 76, 100); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = PAL.ink; ctx.beginPath(); ctx.arc(76, 46, 3, 0, 7); ctx.fill();
      } else { // trebuchet: a beam on a frame
        ctx.lineWidth = 6; ctx.strokeStyle = PAL.goldHi; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(40, 100); ctx.lineTo(64, 58); ctx.lineTo(88, 100); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(36, 40); ctx.lineTo(96, 72); ctx.stroke();
        ctx.fillStyle = PAL.goldHi; ctx.fillRect(84, 70, 16, 14);
        ctx.beginPath(); ctx.arc(34, 38, 6, 0, 7); ctx.fill();
      }
      ctx.restore();
    }
  }
  return c;
}
