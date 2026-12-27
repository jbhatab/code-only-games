// Larger glass pieces: the great rose window, the map window, node medallions, chapel vignettes.

import { GlassDesign, processGlass } from './glass.js';
import { Pen, rect, circle, ring, ellipse, poly, line, xf, leaf, star, sparkle, wedge, petal, bar, flame, svg, archPath, roundRect } from './motifs.js';
import { iconPath } from './icons.js';

const R1 = '#c8213a', R2 = '#e23a4a', B1 = '#1f4fd1', B2 = '#3f7ae8', B3 = '#0e2b8c', A1 = '#e8a317', A2 = '#ffcf4d', A4 = '#fff0a8';
const G1 = '#2a9d4b', G2 = '#5cc86e', WHITE = '#eef4f8', GREY = '#767c8c', VIOLET = '#6a33b0', PINK = '#ec7fae', CREAM = '#f2e6c8';

function design(w, h, opts) { return new GlassDesign(w, h, Object.assign({ cell: 16, seed: 7 }, opts || {})); }
function scaled(d, s) { d.g.setTransform(s, 0, 0, s, 0, 0); d.paint.setTransform(s, 0, 0, s, 0, 0); return new Pen(d); }

// The great rose window for the title and the end.
export function makeRose(size = 512, broken = false) {
  const d = design(size, size, { cell: 18, seed: 21, leadW: 1.6, leadWeak: 0.7, pillow: 7 });
  const s = size / 200;
  const p = scaled(d, s);
  const cx = 100, cy = 100;
  p.fill(circle(cx, cy, 99), '#4a4038', { cells: 'none' });
  for (let i = 0; i < 32; i++) p.fill(wedge(cx, cy, 90, 98, (i / 32) * Math.PI * 2, ((i + 1) / 32) * Math.PI * 2), i % 2 ? '#8a7e70' : '#a89c88', { cells: 'none' });
  const cols = [R1, B1, A1, G1];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    p.fill(petal(cx, cy, 46, 90, a, 15), cols[i % 4], { cells: 'v', scale: 0.55 });
    p.fill(circle(cx + Math.cos(a + Math.PI / 16) * 80, cy + Math.sin(a + Math.PI / 16) * 80, 7), i % 2 ? A2 : '#9ad0ff', { cells: 'none' });
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    p.fill(petal(cx, cy, 20, 46, a, 11), i % 2 ? B2 : R2, { cells: 'none' });
  }
  p.fill(circle(cx, cy, 20), A2, { cells: 'rays', rays: 12, cx: size / 2, cy: size / 2, scale: 0.7 });
  p.fill(star(cx, cy, 12, 5, 8), A4, { cells: 'none' });
  if (broken) {
    for (let i = 0; i < 9; i++) {
      const a = i * 0.7 + 0.3, r0 = 10 + (i % 3) * 20;
      p.lead(line([cx + Math.cos(a) * r0, cy + Math.sin(a) * r0, cx + Math.cos(a + 0.2) * 95, cy + Math.sin(a + 0.2) * 95]), 1.2);
    }
  }
  return processGlass(d);
}

// Node medallion atlas: 7 roundels in a row.
export const NODE_ORDER = ['fight', 'elite', 'event', 'shop', 'rest', 'treasure', 'boss'];
const NODE_STYLE = {
  fight: ['#8e1426', '#c8213a', 'sword'], elite: ['#3a1a6a', '#7a3ad0', 'mask'], event: ['#0e2b8c', '#3f7ae8', 'question'],
  shop: ['#7a4a08', '#e8a317', 'bag'], rest: ['#6a2a08', '#f07a2a', 'rest'], treasure: ['#5a4a10', '#ffcf4d', 'chest'], boss: ['#5a0a2a', '#ec4a7a', 'rose'],
};
export function makeNodeAtlas(cellPx = 96) {
  const n = NODE_ORDER.length;
  const d = design(cellPx * n, cellPx, { cell: 12, seed: 3, leadW: 1.4, leadWeak: 0.6, pillow: 5 });
  const g = d.g;
  for (let i = 0; i < n; i++) {
    const [deep, lit, icon] = NODE_STYLE[NODE_ORDER[i]];
    const cx = i * cellPx + cellPx / 2, cy = cellPx / 2, r = cellPx * 0.46;
    g.fillStyle = d.P('#3a3440', { cells: 'none' });
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
    g.fillStyle = d.P(deep, { cells: 'rays', rays: 10, cx, cy, scale: 0.6 });
    g.beginPath(); g.arc(cx, cy, r * 0.86, 0, Math.PI * 2); g.fill();
    g.fillStyle = d.P(lit, { cells: 'none' });
    g.beginPath(); g.arc(cx, cy, r * 0.56, 0, Math.PI * 2); g.fill();
    // the icon as a piece of pale glass, leaded in
    g.save();
    g.translate(cx - r * 0.56, cy - r * 0.56);
    g.scale((r * 1.12) / 24, (r * 1.12) / 24);
    g.fillStyle = d.P('#fbf1d6', { cells: 'none' });
    g.fill(iconPath(icon), 'evenodd');
    g.restore();
  }
  return processGlass(d);
}

// The map: a tall (or wide) window with lead paths between medallion sockets.
export function makeMapGlass(w, h, nodes, vertical) {
  const d = design(Math.round(w), Math.round(h), { cell: 22, seed: 11, leadW: 1.5, leadWeak: 0.6, pillow: 6 });
  const g = d.g;
  g.fillStyle = d.P('#141a46', { cells: 'quarry', scale: 1.4, cx: w / 2, cy: h / 2 });
  g.fillRect(0, 0, w, h);
  // soft bands of color down the window so it reads as one great picture
  const bandCols = ['#1c1f58', '#26195a', '#1a2a66', '#2a1a4e'];
  for (let i = 0; i < 4; i++) {
    g.fillStyle = d.P(bandCols[i], { cells: 'quarry', scale: 1.4, cx: w / 2, cy: h / 2 });
    if (vertical) g.fillRect(0, (i / 4) * h, w, h / 4 + 1);
    else g.fillRect((i / 4) * w, 0, w / 4 + 1, h);
  }
  // paths: pale glass ribbons edged with lead
  const byId = new Map(nodes.map((n) => [n.id, n]));
  g.lineCap = 'round';
  for (const n of nodes) {
    for (const nid of n.node.next) {
      const m = byId.get(nid);
      if (!m) continue;
      g.strokeStyle = d.P('#c8b890', { cells: 'none', vary: 0.4 });
      g.lineWidth = 9;
      g.beginPath(); g.moveTo(n.x, n.y); g.lineTo(m.x, m.y); g.stroke();
    }
  }
  // sockets for the medallions
  for (const n of nodes) {
    g.fillStyle = d.P('#2c2834', { cells: 'none' });
    g.beginPath(); g.arc(n.x, n.y, n.r + 5, 0, Math.PI * 2); g.fill();
  }
  // a leaded border of amber and ruby glass with corner roundels, like the edge of a real window
  const b = 13;
  const seg = (x, y, sw, sh, k) => { g.fillStyle = d.P(k % 2 ? '#9a6410' : '#c88a1c', { cells: 'none' }); g.fillRect(x, y, sw, sh); };
  let k = 0;
  for (let x = b; x < w - b; x += 44) { const sw = Math.min(44, w - b - x); seg(x, 0, sw, b, k); seg(x, h - b, sw, b, k + 1); k++; }
  for (let y = b; y < h - b; y += 44) { const sh = Math.min(44, h - b - y); seg(0, y, b, sh, k); seg(w - b, y, b, sh, k + 1); k++; }
  for (const [x, y] of [[0, 0], [w - b, 0], [0, h - b], [w - b, h - b]]) {
    g.fillStyle = d.P('#8e1426', { cells: 'none' }); g.fillRect(x, y, b, b);
    g.fillStyle = d.P('#ff6d5c', { cells: 'none' }); g.beginPath(); g.arc(x + b / 2, y + b / 2, b * 0.3, 0, Math.PI * 2); g.fill();
  }
  g.strokeStyle = '#000';
  g.lineWidth = 2;
  g.strokeRect(b, b, w - 2 * b, h - 2 * b);
  return processGlass(d);
}

// Chapel vignettes for events, the kiln and the reliquary.
export const VIGNETTES = {
  font(p) {
    p.bg('#1a2a5a', { cells: 'v', scale: 1.5 });
    p.fill(archPath(30, 10, 140, 190, 60), '#26387a', { cells: 'quarry', scale: 1.2 });
    p.fill(rect(40, 150, 120, 60), '#7a7068', { cells: 'rows', scale: 1.0 });
    p.fill(svg('M30 120 Q100 150 170 120 L160 156 Q100 176 40 156 Z'), '#9a9084', { cells: 'none' });
    p.fill(ellipse(100, 122, 66, 12), '#6ad0ff', { cells: 'rows', scale: 0.8 });
    for (const [x, y] of [[80, 90], [120, 70], [100, 50]]) p.fill(sparkle(x, y, 9), A4, { cells: 'none' });
  },
  ghost(p) {
    p.bg('#2a1a24', { cells: 'v', scale: 1.4 });
    p.fill(roundRect(110, 70, 80, 130, 20), '#5a4a40', { cells: 'rows' });
    p.fill(archPath(126, 110, 48, 60, 24), '#f07a2a', { cells: 'none' });
    p.fill(flame(150, 168, 14, 40, 0), A2, { cells: 'none' });
    p.fill(svg('M40 200 Q30 120 50 80 Q60 40 80 40 Q100 40 104 80 Q110 130 100 200 Z'), '#b8d8f0', { cells: 'v', scale: 0.9 });
    p.paintFill(ellipse(66, 70, 4, 6), 0.9); p.paintFill(ellipse(84, 70, 4, 6), 0.9);
  },
  medallion(p) {
    p.bg('#24202a', { cells: 'rows', scale: 1.2 });
    p.fill(circle(100, 100, 70), A1, { cells: 'none' });
    p.fill(circle(100, 100, 56), R1, { cells: 'rays', rays: 12, scale: 0.6 });
    p.fill(star(100, 100, 30, 12, 8), A2, { cells: 'none' });
    for (const [x, y, r] of [[60, 150, 20], [140, 60, 16], [150, 140, 14]]) p.fill(circle(x, y, r), '#3a3438', { cells: 'none' });
  },
  moths(p) {
    p.bg('#0e1440', { cells: 'v', scale: 1.5 });
    p.fill(bar(100, -10, 100, 70, 3), GREY, { cells: 'none' });
    p.fill(poly([76, 70, 124, 70, 130, 150, 70, 150]), A1, { cells: 'none' });
    p.fill(flame(100, 136, 12, 46, 0), A4, { cells: 'none' });
    for (const [x, y, a] of [[40, 60, 0.3], [160, 90, -0.4], [50, 160, 0.6], [150, 40, -0.2], [170, 170, 0.2]]) {
      p.fill(ellipse(x - 8, y, 10, 6, a), VIOLET, { cells: 'none' });
      p.fill(ellipse(x + 8, y, 10, 6, -a), VIOLET, { cells: 'none' });
    }
  },
  mirror(p) {
    p.bg('#1a1430', { cells: 'v', scale: 1.4 });
    p.fill(archPath(46, 10, 108, 190, 54), '#b8a070', { cells: 'none' });
    p.fill(archPath(56, 22, 88, 172, 44), '#c8d8f0', { cells: 'v', scale: 1.1 });
    p.fill(poly([70, 50, 84, 40, 130, 160, 116, 172]), WHITE, { cells: 'none' });
  },
  bell(p) {
    p.bg('#1c2450', { cells: 'v', scale: 1.4 });
    p.fill(rect(20, 10, 160, 14), '#5a3a14', { cells: 'none' });
    p.fill(svg('M100 26 Q140 26 146 80 Q150 130 176 168 Q100 186 24 168 Q50 130 54 80 Q60 26 100 26 Z'), A1, { cells: 'v', scale: 0.9 });
    p.fill(ellipse(100, 170, 74, 14), '#2a1a0a', { cells: 'none' });
    p.fill(circle(100, 186, 10), '#5a3a14', { cells: 'none' });
    p.fill(bar(160, 24, 176, 200, 2), CREAM, { cells: 'none' });
  },
  pilgrim(p) {
    p.bg('#20183a', { cells: 'v', scale: 1.4 });
    p.fill(svg('M60 200 Q60 110 90 90 Q100 60 120 70 Q140 90 140 200 Z'), '#5a3a6a', { cells: 'v', scale: 0.8 });
    p.fill(circle(108, 66, 18), '#d8b890', { cells: 'none' });
    p.fill(svg('M86 60 Q108 30 130 60 Q108 50 86 60 Z'), '#3a2a4a', { cells: 'none' });
    p.fill(bar(150, 60, 150, 200, 3), '#4a2a10', { cells: 'none' });
    p.fill(poly([138, 60, 162, 60, 166, 96, 134, 96]), A1, { cells: 'none' });
    p.fill(flame(150, 90, 7, 24, 0), A4, { cells: 'none' });
  },
  kiln(p) {
    p.bg('#2a1410', { cells: 'rows', scale: 1.2 });
    p.fill(svg('M20 200 L30 70 Q100 20 170 70 L180 200 Z'), '#6a4a3a', { cells: 'rows', scale: 0.9 });
    p.fill(archPath(64, 96, 72, 104, 36), '#1a0a06', { cells: 'none' });
    for (let i = 0; i < 4; i++) p.fill(flame(78 + i * 15, 200, 12, 60 + (i % 2) * 24, (i - 1.5) * 4), i % 2 ? A2 : '#f07a2a', { cells: 'none' });
    p.fill(flame(100, 200, 10, 46, 0), A4, { cells: 'none' });
    for (const [x, y] of [[50, 60], [150, 50], [100, 34]]) p.fill(sparkle(x, y, 7), A2, { cells: 'none' });
  },
  reliquary(p) {
    p.bg('#1a1430', { cells: 'v', scale: 1.4 });
    p.fill(svg('M30 110 Q30 60 100 60 Q170 60 170 110 Z'), '#8a5a14', { cells: 'none' });
    p.fill(rect(30, 110, 140, 80), '#6a4010', { cells: 'rows', scale: 0.8 });
    p.fill(rect(30, 110, 140, 12), A1, { cells: 'none' });
    p.fill(roundRect(88, 104, 24, 34, 4), A2, { cells: 'none' });
    for (const [x, y] of [[60, 150], [140, 150], [100, 170]]) p.fill(circle(x, y, 8), [R1, B1, G1][(x + y) % 3], { cells: 'none' });
    for (const [x, y] of [[40, 40], [160, 36], [100, 24]]) p.fill(sparkle(x, y, 9), A4, { cells: 'none' });
  },
};

export function makeVignette(id, size = 256) {
  const d = design(size, size, { cell: 15, seed: id.length * 13, leadW: 1.3, leadWeak: 0.55, pillow: 6 });
  const s = size / 200;
  const p = scaled(d, s);
  // a round-topped window shape
  const clip = new Path2D();
  clip.moveTo(6, 200); clip.lineTo(6, 70); clip.quadraticCurveTo(6, 6, 100, 6); clip.quadraticCurveTo(194, 6, 194, 70); clip.lineTo(194, 200); clip.closePath();
  d.g.save(); d.g.clip(clip);
  d.paint.save(); d.paint.clip(clip);
  (VIGNETTES[id] || VIGNETTES.font)(p);
  d.paint.restore();
  d.g.restore();
  return processGlass(d);
}
