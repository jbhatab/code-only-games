// A picture for every pane, drawn as stained glass in a 200 x 200 art space,
// plus the card face around it (frame, cost roundel, name band, rules text).

import { GlassDesign, processGlass, inkOnto, makeCanvas } from './glass.js';
import {
  Pen, rect, circle, ring, ellipse, poly, line, xf, leaf, leafVein, star, sparkle, wedge, petal, blade, bar,
  flame, waveBand, hills, roundHills, vine, archPath, roundRect, svg,
} from './motifs.js';
import { iconPath } from './icons.js';
import { GLASS } from '../data/colors.js';
import { CARDS, cardStats } from '../data/cards.js';
import { hashStr } from '../util/rng.js';

const R1 = '#c8213a', R2 = '#e23a4a', R3 = '#8e1426', R4 = '#ff6d5c', RD = '#4e0816';
const B1 = '#1f4fd1', B2 = '#3f7ae8', B3 = '#0e2b8c', B4 = '#93c3ff', BD = '#0a1440', NAVY = '#141c5a';
const A1 = '#e8a317', A2 = '#ffcf4d', A3 = '#b8740c', A4 = '#fff0a8', BROWN = '#5a2a0a';
const G1 = '#2a9d4b', G2 = '#5cc86e', G3 = '#16612f', G4 = '#a8e8a0', TEAL = '#0b3b2e';
const WHITE = '#eef4f8', SILVER = '#b9c5d8', GREY = '#767c8c', STONE = '#8f877c', VIOLET = '#6a33b0', PURPLE = '#3a1a6a';
const PINK = '#ec7fae', CREAM = '#f2e6c8', WOOD = '#7a4a20', DWOOD = '#4a2a10', ORANGE = '#f0782a';

function rays(d, cx, cy, n, c1, c2, r1 = 0, rot = 0) {
  for (let i = 0; i < n; i++) {
    const a0 = rot + (i / n) * Math.PI * 2, a1 = rot + ((i + 1) / n) * Math.PI * 2;
    d.fill(wedge(cx, cy, r1, 500, a0, a1), i % 2 ? c1 : c2, { cells: 'v', scale: 1.4 });
  }
}
function quarry(d, c, scale = 1.25) { d.bg(c, { cells: 'quarry', scale }); }
function sky(d, c, scale = 1.5) { d.bg(c, { cells: 'v', scale }); }
function bands(d, cols, y0, y1) {
  const h = (y1 - y0) / cols.length;
  for (let i = 0; i < cols.length; i++) d.fill(rect(-400, i === 0 ? -400 : y0 + i * h, 1000, i === 0 ? 400 + y0 + h : h + (i === cols.length - 1 ? 400 : 0)), cols[i], { cells: 'rows', scale: 1.3 });
}
function sparkles(d, pts, c = A2) { for (let i = 0; i < pts.length; i += 3) d.fill(sparkle(pts[i], pts[i + 1], pts[i + 2]), c, { cells: 'none' }); }
function crystal(d, cx, cy, w, h, light, mid, dark) {
  const top = cy - h / 2, bot = cy + h / 2;
  d.fill(poly([cx, top, cx - w, cy - h * 0.18, cx - w * 0.75, cy + h * 0.38, cx, bot]), dark, { cells: 'none' });
  d.fill(poly([cx, top, cx + w, cy - h * 0.18, cx + w * 0.75, cy + h * 0.38, cx, bot]), mid, { cells: 'none' });
  d.fill(poly([cx, top + h * 0.08, cx + w * 0.32, cy - h * 0.12, cx + w * 0.22, cy + h * 0.3, cx, bot - h * 0.06]), light, { cells: 'none' });
  d.paint(line([cx - w * 0.6, cy - h * 0.1, cx - w * 0.2, cy + h * 0.25]), 1.2, 0.4);
}
function sunDisk(d, cx, cy, r, n, c1, c2, core) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const tip = r * (i % 2 ? 1.55 : 1.9);
    d.fill(poly([cx + Math.cos(a - 0.17) * r * 0.9, cy + Math.sin(a - 0.17) * r * 0.9, cx + Math.cos(a) * tip, cy + Math.sin(a) * tip, cx + Math.cos(a + 0.17) * r * 0.9, cy + Math.sin(a + 0.17) * r * 0.9]), i % 2 ? c2 : c1, { cells: 'none' });
  }
  d.fill(circle(cx, cy, r), core || c1, { cells: 'rings', scale: 0.9, cx, cy });
}
function shieldPath(cx, cy, w, h) {
  const p = new Path2D();
  p.moveTo(cx - w, cy - h * 0.5);
  p.quadraticCurveTo(cx, cy - h * 0.62, cx + w, cy - h * 0.5);
  p.lineTo(cx + w, cy);
  p.quadraticCurveTo(cx + w * 0.9, cy + h * 0.38, cx, cy + h * 0.55);
  p.quadraticCurveTo(cx - w * 0.9, cy + h * 0.38, cx - w, cy);
  p.closePath();
  return p;
}
function rose(d, cx, cy, r, cols) {
  for (let k = 0; k < 3; k++) {
    const n = 5 + k;
    const rr = r * (1 - k * 0.28);
    for (let i = 0; i < n; i++) d.fill(petal(cx, cy, rr * 0.15, rr, (i / n) * Math.PI * 2 + k * 0.5, rr * 0.42), cols[k % cols.length], { cells: 'none' });
  }
  d.fill(circle(cx, cy, r * 0.18), cols[cols.length - 1], { cells: 'none' });
}

export const ART = {
  // ---------------- RUBY ----------------
  r_shard(d) {
    quarry(d, '#1c2a78');
    d.fill(circle(100, 110, 74), '#2c3c9a', { cells: 'rings', scale: 1.1, cx: 100, cy: 110 });
    crystal(d, 100, 112, 40, 158, R4, R1, R3);
    sparkles(d, [44, 62, 11, 158, 150, 9, 152, 52, 6]);
  },
  r_twin(d) {
    rays(d, 100, 110, 14, '#3a1a6a', '#4f2a8a');
    for (const s of [-1, 1]) {
      const x0 = 100 - s * 62, y0 = 178, x1 = 100 + s * 54, y1 = 30;
      d.fill(blade(x0, y0, x1, y1, 11), s < 0 ? R2 : R1, { cells: 'none' });
      d.fill(bar(x0 - s * 6 - 14, y0 - 22, x0 - s * 6 + 18, y0 - 6, 5), A1, { cells: 'none' });
      d.fill(circle(x0 - s * 4, y0 + 6, 7), A2, { cells: 'none' });
      d.paint(line([x0 + (x1 - x0) * 0.2, y0 + (y1 - y0) * 0.2, x0 + (x1 - x0) * 0.75, y0 + (y1 - y0) * 0.75]), 1.6, 0.5);
    }
  },
  r_storm(d) {
    sky(d, '#151d58', 1.6);
    d.fill(circle(100, 110, 40), '#26307a', { cells: 'rings', scale: 0.8, cx: 100, cy: 110 });
    for (let i = 0; i < 9; i++) {
      const a = i * 0.72, r = 22 + i * 8.5;
      const x = 100 + Math.cos(a) * r, y = 112 + Math.sin(a) * r;
      const s = 10 + i * 1.6;
      d.fill(poly(xf([0, -s, s * 0.6, s * 0.5, -s * 0.6, s * 0.5], x, y, a + 1.2)), [R1, R2, R4, R3, ORANGE][i % 5], { cells: 'none' });
    }
  },
  r_hammer(d) {
    quarry(d, '#6a3a10');
    crystal(d, 128, 140, 32, 96, R4, R1, R3);
    d.paint(line([128, 100, 118, 128, 134, 142, 122, 170]), 2, 0.85);
    d.paint(line([118, 128, 104, 132]), 1.5, 0.7);
    d.fill(bar(36, 172, 92, 70, 6), WOOD, { cells: 'rows', scale: 0.6 });
    d.fill(poly(xf([-30, -16, 30, -16, 34, 16, -26, 16], 94, 60, 0.5)), GREY, { cells: 'none' });
    d.fill(poly(xf([22, -16, 34, -16, 38, 16, 26, 16], 94, 60, 0.5)), SILVER, { cells: 'none' });
    sparkles(d, [150, 84, 12, 166, 112, 8, 104, 98, 7], A2);
  },
  r_ember(d) {
    sky(d, '#141a50', 1.4);
    d.fill(bar(36, 186, 140, 52, 5), WOOD, { cells: 'rows', scale: 0.5 });
    d.fill(flame(150, 70, 30, 74, 8), ORANGE, { cells: 'none' });
    d.fill(flame(150, 66, 20, 54, 4), A2, { cells: 'none' });
    d.fill(poly(xf([0, -36, 10, 0, 0, 10, -10, 0], 144, 44, 0.66)), SILVER, { cells: 'none' });
    d.fill(flame(56, 150, 12, 30, -4), R2, { cells: 'none' });
    sparkles(d, [176, 30, 7, 120, 30, 6], A4);
  },
  r_split(d) {
    rays(d, 100, 100, 12, '#2a1450', '#381c66');
    d.fill(poly([150, 46, 174, 104, 152, 170, 128, 108]), R1, { cells: 'none' });
    d.fill(poly([118, 58, 128, 108, 110, 172, 92, 112]), R3, { cells: 'none' });
    d.fill(bar(20, 120, 100, 110, 4), SILVER, { cells: 'none' });
    d.fill(poly([110, 104, 128, 110, 110, 118]), WHITE, { cells: 'none' });
    d.fill(poly([18, 110, 34, 116, 18, 128, 26, 118]), R2, { cells: 'none' });
    sparkles(d, [132, 80, 9, 116, 150, 7], A4);
  },
  r_temper(d) {
    quarry(d, '#3a1808', 1.1);
    d.fill(circle(100, 92, 60), '#6a2a10', { cells: 'rays', rays: 14, cx: 100, cy: 92 });
    d.fill(poly([40, 140, 160, 140, 172, 126, 140, 126, 132, 152, 150, 176, 50, 176, 68, 152, 62, 126, 28, 126]), GREY, { cells: 'none' });
    d.fill(poly([40, 140, 160, 140, 152, 148, 48, 148]), SILVER, { cells: 'none' });
    d.fill(blade(60, 120, 176, 96, 6), ORANGE, { cells: 'none' });
    d.fill(blade(60, 120, 150, 101, 3), A2, { cells: 'none' });
    d.fill(bar(30, 128, 60, 120, 6), DWOOD, { cells: 'none' });
    sparkles(d, [120, 70, 9, 146, 60, 7, 96, 56, 6, 168, 76, 5], A2);
  },
  r_chip(d) {
    quarry(d, '#7a1a2a', 1.0);
    d.fill(bar(40, 170, 118, 92, 9), WOOD, { cells: 'rows', scale: 0.5 });
    d.fill(poly(xf([-9, 0, 9, 0, 6, 30, 0, 38, -6, 30], 122, 88, -2.35)), SILVER, { cells: 'none' });
    d.fill(poly([138, 56, 162, 44, 158, 72, 142, 76]), R4, { cells: 'none' });
    d.fill(poly([150, 92, 170, 86, 164, 104]), R2, { cells: 'none' });
    sparkles(d, [128, 52, 8, 176, 64, 6], A2);
  },
  r_spectrum(d) {
    rays(d, 100, 110, 16, '#1c1238', '#2a1c50');
    const cols = [R1, A1, G1, B1];
    for (let i = 0; i < 4; i++) {
      const y0 = 46 + i * 28, y1 = y0 + 28;
      const w0 = 13 - i * 1.5, w1 = 13 - (i + 1) * 1.5;
      d.fill(poly([100 - w0, y1, 100 + w0, y1, 100 + w1 * 0.95, y0, 100 - w1 * 0.95, y0]), cols[3 - i], { cells: 'none' });
    }
    d.fill(poly([92, 46, 108, 46, 100, 20]), WHITE, { cells: 'none' });
    d.fill(roundRect(66, 158, 68, 12, 5), A2, { cells: 'none' });
    d.fill(rect(94, 170, 12, 22), DWOOD, { cells: 'none' });
    d.fill(circle(100, 194, 7), A1, { cells: 'none' });
  },
  r_rose(d) {
    sky(d, '#0f1648', 1.4);
    for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2 + 0.3; d.fill(flame(100 + Math.cos(a) * 56, 116 + Math.sin(a) * 56, 14, 40, Math.cos(a) * 10), i % 2 ? ORANGE : A1, { cells: 'none' }); }
    rose(d, 100, 112, 52, [R3, R1, R2, R4]);
    d.fill(leaf(60, 170, 40, 10, Math.PI * 1.2), G3, { cells: 'none' });
  },
  r_volley(d) {
    bands(d, ['#2a4ab0', '#3a5ec4', '#5a7ad4', '#7c95de'], 0, 200);
    for (let i = 0; i < 3; i++) {
      const y = 60 + i * 42, x = 40 + i * 20;
      d.fill(bar(x - 30, y + 18, x + 70, y - 22, 3), DWOOD, { cells: 'none' });
      d.fill(poly(xf([0, -9, 22, 0, 0, 9], x + 70, y - 22, -0.38)), i === 1 ? R4 : R1, { cells: 'none' });
      d.fill(poly(xf([0, 0, -14, -9, -18, -9, -8, 0, -18, 9, -14, 9], x - 28, y + 17, -0.38)), WHITE, { cells: 'none' });
    }
  },
  r_keystone(d) {
    sky(d, '#203a9a', 1.5);
    const blocks = 9;
    for (let i = 0; i < blocks; i++) {
      const a0 = Math.PI + (i / blocks) * Math.PI, a1 = Math.PI + ((i + 1) / blocks) * Math.PI;
      d.fill(wedge(100, 150, 54, 86, a0, a1), i === 4 ? R2 : i % 2 ? STONE : '#a29a8e', { cells: 'none' });
    }
    d.fill(rect(14, 150, 32, 60), '#a29a8e', { cells: 'rows', scale: 1.3 });
    d.fill(rect(154, 150, 32, 60), STONE, { cells: 'rows', scale: 1.3 });
    d.fill(circle(100, 50, 16), A4, { cells: 'none' });
    sparkles(d, [100, 30, 12, 70, 44, 6, 130, 44, 6], A2);
  },

  // ---------------- COBALT ----------------
  c_shard(d) {
    quarry(d, '#a87410', 1.25);
    d.fill(shieldPath(100, 108, 62, 150), SILVER, { cells: 'none' });
    d.fill(shieldPath(100, 108, 52, 130), B1, { cells: 'v', scale: 1.1 });
    d.fill(star(100, 102, 26, 11, 8), A2, { cells: 'none' });
    d.fill(circle(100, 102, 8), WHITE, { cells: 'none' });
  },
  c_bulwark(d) {
    sky(d, '#8fb2e8', 1.6);
    d.fill(rect(30, 80, 140, 140), B3, { cells: 'rows', scale: 1.1 });
    for (let i = 0; i < 5; i++) d.fill(rect(30 + i * 30, 60, 20, 22), B2, { cells: 'none' });
    d.fill(archPath(80, 130, 40, 80, 20), '#0a1238', { cells: 'none' });
    d.fill(archPath(46, 100, 16, 26, 8), A2, { cells: 'none' });
    d.fill(archPath(138, 100, 16, 26, 8), A2, { cells: 'none' });
  },
  c_frost(d) {
    sky(d, '#0d1a58', 1.4);
    d.fill(circle(100, 110, 78), '#1a2e7a', { cells: 'rings', scale: 1.2, cx: 100, cy: 110 });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      d.fill(bar(100, 110, 100 + Math.cos(a) * 74, 110 + Math.sin(a) * 74, 5), i % 2 ? WHITE : B4, { cells: 'none' });
      for (const t of [0.45, 0.72]) {
        const bx = 100 + Math.cos(a) * 74 * t, by = 110 + Math.sin(a) * 74 * t;
        for (const s of [-1, 1]) d.fill(bar(bx, by, bx + Math.cos(a + s * 0.8) * 20, by + Math.sin(a + s * 0.8) * 20, 3), B4, { cells: 'none' });
      }
    }
    d.fill(star(100, 110, 16, 8, 6), WHITE, { cells: 'none' });
  },
  c_tide(d) {
    sky(d, '#a8d0f0', 1.6);
    const p = new Path2D();
    p.moveTo(-10, 200); p.lineTo(-10, 150);
    p.bezierCurveTo(30, 120, 60, 40, 120, 40);
    p.bezierCurveTo(170, 40, 190, 80, 160, 100);
    p.bezierCurveTo(140, 110, 120, 90, 132, 76);
    p.bezierCurveTo(110, 80, 100, 130, 210, 160); p.lineTo(210, 220); p.closePath();
    d.fill(p, B1, { cells: 'v', scale: 0.9 });
    d.fill(waveBand(-10, 210, 160, 230, 6, 0.08, 1), B3, { cells: 'rows' });
    const f = new Path2D();
    f.moveTo(120, 40); f.bezierCurveTo(170, 40, 190, 80, 160, 100); f.bezierCurveTo(176, 76, 160, 52, 120, 40); f.closePath();
    d.fill(f, WHITE, { cells: 'none' });
    sparkles(d, [60, 60, 6, 40, 90, 4], WHITE);
  },
  c_deep(d) {
    d.bg(NAVY, { cells: 'v', scale: 1.5 });
    for (let i = 0; i < 5; i++) d.fill(waveBand(-10, 210, 90 + i * 22, 112 + i * 22, 4, 0.07, i), [B3, '#13308f', B1, '#0c2470', BD][i], { cells: 'rows', scale: 1.4 });
    d.fill(circle(100, 50, 22), A4, { cells: 'none' });
    for (let i = 0; i < 4; i++) d.fill(roundRect(86 - i * 3, 100 + i * 22, 28 + i * 6, 6, 3), A4, { cells: 'none' });
  },
  c_still(d) {
    bands(d, ['#1a1848', '#2a2a70', '#4a3a8a'], 0, 100);
    d.fill(rect(-50, 100, 300, 140), '#1c2a74', { cells: 'rows', scale: 1.6 });
    for (const [x, y, r] of [[40, 30, 6], [150, 50, 5], [90, 22, 4], [170, 20, 4]]) { d.fill(sparkle(x, y, r * 1.6), WHITE, { cells: 'none' }); d.fill(sparkle(x, 200 - y, r * 1.2), B4, { cells: 'none' }); }
    d.fill(circle(120, 60, 13), A4, { cells: 'none' });
    d.fill(ellipse(120, 140, 13, 6), '#d8d0a0', { cells: 'none' });
    d.lead(line([-10, 100, 210, 100]), 2.5);
  },
  c_vigil(d) {
    sky(d, '#0a1240', 1.5);
    sparkles(d, [30, 40, 5, 60, 20, 4, 168, 34, 5, 150, 70, 3, 40, 80, 3], WHITE);
    d.fill(circle(132, 48, 26), A4, { cells: 'none' });
    d.fill(circle(146, 40, 24), '#0a1240', { cells: 'none' });
    d.fill(rect(60, 70, 50, 160), B3, { cells: 'rows', scale: 1.0 });
    d.fill(poly([54, 72, 116, 72, 85, 30]), B1, { cells: 'none' });
    d.fill(archPath(76, 100, 18, 30, 9), A1, { cells: 'none' });
  },
  c_echo(d) {
    d.bg(NAVY, { cells: 'v', scale: 1.4 });
    for (let i = 5; i >= 1; i--) d.fill(circle(100, 112, i * 17), i % 2 ? B1 : B3, { cells: 'rings', scale: 1.0, cx: 100, cy: 112 });
    d.fill(svg('M100 88 Q110 88 112 98 Q116 112 120 122 H80 Q84 112 88 98 Q90 88 100 88 Z'), A1, { cells: 'none' });
    d.fill(circle(100, 126, 5), A2, { cells: 'none' });
  },
  c_frozen(d) {
    sky(d, '#2a52b0', 1.5);
    d.fill(roundRect(52, 32, 96, 12, 4), A1, { cells: 'none' });
    d.fill(roundRect(52, 170, 96, 12, 4), A1, { cells: 'none' });
    d.fill(svg('M62 44 H138 Q138 84 104 106 Q138 128 138 170 H62 Q62 128 96 106 Q62 84 62 44 Z'), B4, { cells: 'v', scale: 0.8 });
    d.fill(svg('M76 150 Q100 120 124 150 L132 170 H68 Z'), WHITE, { cells: 'none' });
    d.fill(svg('M74 52 H126 Q122 76 100 92 Q78 76 74 52 Z'), WHITE, { cells: 'none' });
    sparkles(d, [40, 70, 8, 164, 120, 8, 30, 150, 6], WHITE);
  },
  c_glacier(d) {
    sky(d, '#b8d8f4', 1.6);
    d.fill(hills(-20, 220, 200, [[20, 110], [60, 60], [96, 120], [140, 40], [190, 120]]), B1, { cells: 'v', scale: 1.0 });
    d.fill(poly([60, 60, 74, 86, 64, 82, 52, 92, 46, 80]), WHITE, { cells: 'none' });
    d.fill(poly([140, 40, 158, 74, 146, 70, 132, 84, 124, 66]), WHITE, { cells: 'none' });
    d.fill(hills(-20, 220, 210, [[0, 160], [80, 140], [150, 166], [220, 150]]), B3, { cells: 'rows' });
  },
  c_bastion(d) {
    rays(d, 100, 104, 16, '#0a1240', '#1a2468');
    d.fill(poly([100, 34, 150, 74, 128, 160, 72, 160, 50, 74]), A1, { cells: 'none' });
    d.fill(poly([100, 46, 140, 78, 122, 150, 78, 150, 60, 78]), B1, { cells: 'none' });
    d.fill(poly([100, 46, 140, 78, 100, 96, 60, 78]), B2, { cells: 'none' });
    d.fill(poly([100, 96, 122, 150, 78, 150]), B3, { cells: 'none' });
    d.fill(poly([84, 60, 100, 54, 96, 74]), B4, { cells: 'none' });
  },
  c_mirror(d) {
    quarry(d, '#3a62c0', 1.2);
    d.fill(bar(100, 140, 100, 194, 9), A3, { cells: 'none' });
    d.fill(ellipse(100, 92, 54, 64), A1, { cells: 'none' });
    d.fill(ellipse(100, 92, 44, 54), B4, { cells: 'v', scale: 1.0 });
    d.fill(poly([72, 60, 84, 52, 120, 120, 108, 128]), WHITE, { cells: 'none' });
    sparkles(d, [116, 76, 9], WHITE);
  },

  // ---------------- AMBER ----------------
  a_shard(d) {
    rays(d, 100, 110, 16, '#5a1a0a', '#7a2a0e');
    sunDisk(d, 100, 110, 36, 12, A1, A2, A2);
    d.fill(circle(100, 110, 16), A4, { cells: 'none' });
  },
  a_dawn(d) {
    bands(d, ['#4a2070', '#b0386a', '#f07840', '#ffc050'], 0, 140);
    sunDisk(d, 100, 128, 34, 14, A2, A1, A2);
    d.fill(roundHills(-30, 230, 140, [40, 20, 46, 18]), G3, { cells: 'v', scale: 1.1 });
    d.fill(roundHills(-30, 230, 170, [20, 30, 16]), G1, { cells: 'v', scale: 1.1 });
  },
  a_insight(d) {
    rays(d, 100, 90, 14, '#2a1450', '#3c1e66');
    d.fill(svg('M100 120 Q70 102 26 110 V172 Q70 164 100 182 Z'), CREAM, { cells: 'none' });
    d.fill(svg('M100 120 Q130 102 174 110 V172 Q130 164 100 182 Z'), '#e6d6ae', { cells: 'none' });
    for (let i = 0; i < 4; i++) { d.paint(line([38, 124 + i * 12, 88, 130 + i * 12]), 1.6, 0.6); d.paint(line([112, 130 + i * 12, 162, 124 + i * 12]), 1.6, 0.6); }
    d.fill(flame(100, 104, 16, 56, 0), A2, { cells: 'none' });
    d.fill(flame(100, 100, 8, 34, 0), A4, { cells: 'none' });
    sparkles(d, [60, 60, 8, 142, 56, 8], A2);
  },
  a_halo(d) {
    sky(d, '#1a2a80', 1.4);
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; d.fill(bar(100 + Math.cos(a) * 56, 104 + Math.sin(a) * 56, 100 + Math.cos(a) * 92, 104 + Math.sin(a) * 92, i % 2 ? 2.5 : 4), A2, { cells: 'none' }); }
    d.fill(ring(100, 104, 38, 52), A1, { cells: 'rings', scale: 0.8, cx: 100, cy: 104 });
    d.fill(circle(100, 104, 38), '#2c44a8', { cells: 'none' });
    d.fill(sparkle(100, 104, 20), A4, { cells: 'none' });
  },
  a_flare(d) {
    rays(d, 100, 110, 12, '#4a0a0a', '#6a1410');
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + 0.3; d.fill(flame(100 + Math.cos(a) * 44, 110 + Math.sin(a) * 44, 18, 46, Math.cos(a) * 18), i % 2 ? ORANGE : R2, { cells: 'none' }); }
    d.fill(circle(100, 110, 48), A1, { cells: 'rings', scale: 0.9, cx: 100, cy: 110 });
    d.fill(circle(100, 110, 24), A4, { cells: 'none' });
  },
  a_leaf(d) {
    quarry(d, '#0e4a2a', 1.2);
    d.fill(leaf(40, 170, 160, 40, -0.9), A1, { cells: 'v', scale: 1.0 });
    d.fill(leaf(56, 152, 80, 14, -0.9), A2, { cells: 'none' });
    d.paint(leafVein(40, 170, 160, -0.9), 2, 0.8);
    d.fill(bar(30, 182, 44, 166, 3), A3, { cells: 'none' });
  },
  a_sunbeam(d) {
    d.bg('#2a1c3a', { cells: 'v', scale: 1.5 });
    for (let i = 0; i < 3; i++) d.fill(poly([10 + i * 30, -10, 30 + i * 30, -10, 140 + i * 30, 200, 100 + i * 30, 200]), i === 1 ? A2 : A1, { cells: 'v', scale: 1.2 });
    d.fill(rect(-50, 172, 300, 60), STONE, { cells: 'rows', scale: 1.0 });
    d.fill(bar(150, 176, 150, 138, 2.5), G3, { cells: 'none' });
    rose(d, 150, 134, 14, [R1, R2]);
  },
  a_kindle(d) {
    sky(d, '#1a1240', 1.4);
    d.fill(circle(100, 108, 76), '#3a2a6a', { cells: 'none' });
    for (let i = 0; i < 12; i++) d.fill(petal(100, 108, 20, 72, (i / 12) * Math.PI * 2, 14), [R1, B1, A1, G1][i % 4], { cells: 'none' });
    d.fill(circle(100, 108, 22), '#24164a', { cells: 'none' });
    d.fill(flame(100, 122, 12, 34, 0), A2, { cells: 'none' });
  },
  a_lantern(d) {
    sky(d, '#0e1450', 1.5);
    d.fill(bar(100, -10, 100, 40, 2.5), GREY, { cells: 'none' });
    d.fill(poly([80, 40, 120, 40, 112, 30, 88, 30]), DWOOD, { cells: 'none' });
    d.fill(poly([70, 52, 130, 52, 136, 150, 64, 150]), A1, { cells: 'v', scale: 0.8 });
    d.fill(flame(100, 128, 12, 50, 0), A4, { cells: 'none' });
    d.fill(rect(64, 40, 72, 12), '#2a2a30', { cells: 'none' });
    d.fill(rect(60, 150, 80, 14), '#2a2a30', { cells: 'none' });
    d.lead(line([84, 52, 80, 150]), 3); d.lead(line([116, 52, 120, 150]), 3);
  },
  a_gilt(d) {
    sky(d, '#3a1a6a', 1.4);
    sunDisk(d, 76, 92, 30, 12, A1, A2, A2);
    sunDisk(d, 136, 142, 18, 10, A2, A4, A4);
    d.paint(svg('M98 116 Q114 120 118 132'), 2.5, 0.5);
  },
  a_zenith(d) {
    d.bg('#141c5a', { cells: 'v', scale: 1.4 });
    for (let i = 0; i < 9; i++) { const a = Math.PI * 0.18 + (i / 8) * Math.PI * 0.64; d.fill(poly([100, 40, 100 + Math.cos(a - 0.05) * 260, 40 + Math.sin(a - 0.05) * 260, 100 + Math.cos(a + 0.05) * 260, 40 + Math.sin(a + 0.05) * 260]), i % 2 ? A2 : A1, { cells: 'v', scale: 1.2 }); }
    sunDisk(d, 100, 40, 22, 12, A2, A4, A4);
  },
  a_kaleido(d) {
    d.bg('#1a1028', { cells: 'v', scale: 1.5 });
    const cols = [R1, A1, G1, B1, A2, VIOLET];
    for (let i = 0; i < 12; i++) {
      const a0 = (i / 12) * Math.PI * 2, a1 = ((i + 1) / 12) * Math.PI * 2;
      d.fill(wedge(100, 108, 20, 52, a0, a1), cols[i % 6], { cells: 'none' });
      d.fill(wedge(100, 108, 52, 80, a0 + 0.26, a1 + 0.26), cols[(i + 3) % 6], { cells: 'none' });
    }
    d.fill(star(100, 108, 20, 9, 6), WHITE, { cells: 'none' });
  },

  // ---------------- VERDANT ----------------
  v_shard(d) {
    quarry(d, '#b07a14', 1.25);
    d.fill(leaf(40, 172, 170, 42, -0.95), G1, { cells: 'v', scale: 1.0 });
    d.paint(leafVein(40, 172, 170, -0.95), 2.2, 0.8);
    d.fill(bar(28, 186, 44, 168, 3), G3, { cells: 'none' });
  },
  v_creep(d) {
    d.bg('#5a5660', { cells: 'rows', scale: 1.5 });
    d.fill(rect(70, -20, 60, 240), '#8a8478', { cells: 'rows', scale: 1.0 });
    const pts = [];
    for (let i = 0; i <= 20; i++) { const t = i / 20; pts.push(100 + Math.sin(t * 9) * 40, 205 - t * 200); }
    const v = vine(pts, 4, 2, 26);
    d.fill(v.stem, G3, { cells: 'none' });
    for (const l of v.leaves) d.fill(leaf(l.x, l.y, l.len, l.len * 0.32, l.ang), [G1, G2][Math.round(l.x) % 2], { cells: 'none' });
  },
  v_thorn(d) {
    sky(d, '#4a2a6a', 1.4);
    for (let k = 0; k < 3; k++) {
      const pts = [];
      for (let i = 0; i <= 14; i++) { const t = i / 14; pts.push(-10 + t * 220, 70 + k * 46 + Math.sin(t * 7 + k) * 16); }
      const v = vine(pts, 5, 3, 16);
      d.fill(v.stem, k % 2 ? '#3a5a20' : G3, { cells: 'none' });
      for (const l of v.leaves) d.fill(poly(xf([0, -5, 18, 0, 0, 5], l.x, l.y, l.ang)), '#c8d080', { cells: 'none' });
    }
    for (const [x, y] of [[40, 90], [120, 120], [170, 80], [70, 170]]) d.fill(circle(x, y, 7), R1, { cells: 'none' });
  },
  v_over(d) {
    sky(d, '#7ab0e0', 1.6);
    d.fill(rect(88, 120, 24, 100), WOOD, { cells: 'rows', scale: 0.6 });
    for (const [x, y, r, c] of [[100, 74, 52, G3], [56, 100, 38, G1], [146, 100, 38, G1], [80, 56, 30, G2], [124, 60, 32, G2], [100, 104, 34, G1]]) d.fill(circle(x, y, r), c, { cells: 'v', scale: 0.8 });
    d.fill(roundHills(-30, 230, 190, [12, 20]), G3, { cells: 'rows' });
  },
  v_bloom(d) {
    d.bg(TEAL, { cells: 'v', scale: 1.4 });
    for (let i = 0; i < 6; i++) d.fill(petal(100, 104, 14, 74, (i / 6) * Math.PI * 2, 30), i % 2 ? PINK : '#f8c0d8', { cells: 'none' });
    for (let i = 0; i < 6; i++) d.fill(petal(100, 104, 10, 40, (i / 6) * Math.PI * 2 + 0.52, 14), '#fde6f0', { cells: 'none' });
    d.fill(circle(100, 104, 14), A1, { cells: 'none' });
  },
  v_sapling(d) {
    bands(d, ['#6aa8e0', '#8ac0ea'], 0, 130);
    d.fill(roundHills(-30, 230, 140, [10, 14, 8]), '#6a3c1a', { cells: 'rows', scale: 1.1 });
    d.fill(bar(100, 140, 100, 80, 4), G3, { cells: 'none' });
    d.fill(leaf(100, 92, 58, 18, -0.5), G1, { cells: 'none' });
    d.fill(leaf(100, 100, 50, 16, Math.PI + 0.45), G2, { cells: 'none' });
    sunDisk(d, 160, 40, 16, 10, A2, A1, A2);
  },
  v_root(d) {
    d.bg('#3a2410', { cells: 'rows', scale: 1.2 });
    d.fill(ellipse(100, 92, 52, 42), GREY, { cells: 'none' });
    d.fill(ellipse(92, 84, 30, 22), '#9ea4b2', { cells: 'none' });
    const roots = [[-10, 40, 60, 86, 70, 130, 40, 210], [210, 50, 140, 84, 132, 126, 160, 210], [100, -10, 104, 40, 96, 60, 100, 70]];
    for (const r of roots) {
      const pts = [];
      for (let i = 0; i <= 12; i++) { const t = i / 12; const it = 1 - t; pts.push(it * it * it * r[0] + 3 * it * it * t * r[2] + 3 * it * t * t * r[4] + t * t * t * r[6], it * it * it * r[1] + 3 * it * it * t * r[3] + 3 * it * t * t * r[5] + t * t * t * r[7]); }
      d.fill(vine(pts, 7, 99, 0).stem, '#8a5a24', { cells: 'none' });
    }
    d.fill(leaf(98, 40, 30, 9, -1.9), G2, { cells: 'none' });
  },
  v_wild(d) {
    d.bg('#0e3424', { cells: 'v', scale: 1.4 });
    for (let k = 0; k < 4; k++) {
      const x = 30 + k * 46;
      const pts = [];
      for (let i = 0; i <= 10; i++) { const t = i / 10; pts.push(x + Math.sin(t * 3 + k) * 14, 210 - t * (120 + k * 10)); }
      const v = vine(pts, 2.5, 1, 18);
      d.fill(v.stem, G3, { cells: 'none' });
      for (const l of v.leaves) d.fill(leaf(l.x, l.y, l.len * 0.8, l.len * 0.22, l.ang), G2, { cells: 'none' });
    }
    for (const [x, y, s] of [[62, 172, 22], [140, 166, 28]]) {
      d.fill(rect(x - s * 0.18, y - s * 0.3, s * 0.36, s * 1.2), CREAM, { cells: 'none' });
      d.fill(svg(`M${x - s} ${y} Q${x} ${y - s * 1.3} ${x + s} ${y} Z`), R1, { cells: 'none' });
      d.fill(circle(x - s * 0.3, y - s * 0.4, s * 0.14), WHITE, { cells: 'none' });
    }
  },
  v_wither(d) {
    bands(d, ['#5a2a4a', '#a0483a', '#d07a3a'], 0, 200);
    const pts = [];
    for (let i = 0; i <= 16; i++) { const t = i / 16; pts.push(20 + t * 150, 30 + Math.sin(t * 5) * 30 + t * 40); }
    const v = vine(pts, 4, 4, 30);
    d.fill(v.stem, '#4a3a1a', { cells: 'none' });
    for (const l of v.leaves) d.fill(leaf(l.x, l.y, l.len, l.len * 0.3, l.ang), G1, { cells: 'none' });
    d.fill(leaf(110, 140, 50, 16, 0.9), '#a0601a', { cells: 'none' });
    d.paint(leafVein(110, 140, 50, 0.9), 1.5, 0.6);
  },
  v_moss(d) {
    d.bg('#14201a', { cells: 'v', scale: 1.5 });
    d.fill(svg('M100 182 Q36 136 30 96 Q26 52 64 46 Q90 44 100 70 Q110 44 136 46 Q174 52 170 96 Q164 136 100 182 Z'), G1, { cells: 'v', scale: 0.55 });
    d.fill(leaf(100, 70, 40, 12, -1.3), G2, { cells: 'none' });
    d.fill(leaf(100, 70, 36, 11, -1.9), G4, { cells: 'none' });
    for (const [x, y] of [[62, 84], [140, 90], [100, 140]]) d.fill(circle(x, y, 5), A2, { cells: 'none' });
  },
  v_guard(d) {
    quarry(d, '#c8b88a', 1.2);
    d.fill(shieldPath(100, 108, 58, 148), G3, { cells: 'v', scale: 1.0 });
    d.fill(shieldPath(100, 108, 46, 122), G1, { cells: 'v', scale: 1.0 });
    const pts = [];
    for (let i = 0; i <= 20; i++) { const t = i / 20; pts.push(40 + t * 120, 60 + t * 100 + Math.sin(t * 12) * 10); }
    const v = vine(pts, 3.5, 2, 14);
    d.fill(v.stem, '#5a3a10', { cells: 'none' });
    for (const l of v.leaves) d.fill(poly(xf([0, -4, 14, 0, 0, 4], l.x, l.y, l.ang)), '#e8e0b0', { cells: 'none' });
  },
  v_seed(d) {
    sky(d, '#8ac4e8', 1.6);
    d.fill(svg('M60 40 Q110 20 140 70 Q150 100 120 110 Q90 112 70 90 Q50 66 60 40 Z'), G1, { cells: 'none' });
    d.fill(svg('M70 46 Q110 32 132 72 Q136 92 118 98 Q94 98 80 82 Q66 66 70 46 Z'), '#c8a050', { cells: 'none' });
    for (const [x, y, a] of [[110, 140, 0.4], [80, 160, -0.2], [140, 168, 0.8], [100, 190, 0.1]]) d.fill(ellipse(x, y, 7, 4, a), A3, { cells: 'none' });
    d.fill(bar(60, 40, 40, 10, 3), G3, { cells: 'none' });
  },

  // ---------------- CLEAR / SOOT ----------------
  x_clear(d) {
    d.bg('#14141c', { cells: 'v', scale: 1.5 });
    d.fill(poly([0, 104, 70, 96, 70, 112]), WHITE, { cells: 'none' });
    const cols = [R1, ORANGE, A2, G1, B1, VIOLET];
    for (let i = 0; i < 6; i++) d.fill(poly([130, 100 + i * 2, 220, 40 + i * 26, 220, 66 + i * 26, 130, 102 + i * 2]), cols[i], { cells: 'none' });
    d.fill(poly([100, 50, 140, 140, 60, 140]), '#dde8f0', { cells: 'v', scale: 0.8 });
    d.fill(poly([100, 64, 124, 126, 84, 126]), WHITE, { cells: 'none' });
  },
  s_soot(d) {
    d.bg('#2a2628', { cells: 'v', scale: 1.0 });
    for (const [x, y, r] of [[70, 110, 40], [120, 96, 46], [100, 140, 36], [140, 140, 30]]) d.fill(circle(x, y, r), '#3e383a', { cells: 'v', scale: 0.7 });
    d.paint(svg('M30 40 L80 90 L70 120 L120 150 L110 190 M80 90 L140 60'), 3, 0.8);
  },
};

// ---------------------------------------------------------------- card faces
export const FACE_W = 256, FACE_H = 360;
export const ART_BOX = { x: 18, y: 18, w: 220, h: 186, spring: 64 };
export const PANE_W = 128, PANE_H = 224;

const FONT = '"Palatino Linotype", Palatino, "Book Antiqua", Georgia, "Times New Roman", serif';

function drawArtInto(design, id, box, clip) {
  const g = design.g;
  const pen = new Pen(design);
  const fn = ART[id] || ART.s_soot;
  const s = Math.max(box.w / 200, box.h / 200);
  const ox = box.x + (box.w - 200 * s) / 2;
  const oy = box.y + (box.h - 200 * s) / 2 + (box.h > box.w * 1.3 ? box.h * 0.06 : 0);
  g.save();
  if (clip) { g.beginPath(); g.clip(clip); }
  g.setTransform(s, 0, 0, s, ox, oy);
  const p = design.paint;
  p.save();
  if (clip) p.clip(clip);
  p.setTransform(s, 0, 0, s, ox, oy);
  fn(pen);
  p.restore();
  g.restore();
}

// The pane on its own (no frame): used in the lancet window and for light on the floor.
export function makePane(id) {
  const d = new GlassDesign(PANE_W, PANE_H, { cell: 15, seed: hashStr(id) % 1000, leadW: 1.0, leadWeak: 0.5, pillow: 5 });
  const gl = GLASS[CARDS[id].color];
  // a border of the pane's own color, so every pane in the window reads as its color at a glance
  d.g.fillStyle = d.P(gl.base, { cells: 'rows', scale: 0.55 });
  d.g.fillRect(0, 0, PANE_W, PANE_H);
  const b = 12, cx = PANE_W / 2, hw = cx - b, apex = 17, spring = apex + hw * 1.732;
  const inner = new Path2D();
  inner.moveTo(b, PANE_H - b);
  inner.lineTo(b, spring);
  inner.arc(cx + hw, spring, 2 * hw, Math.PI, (4 * Math.PI) / 3);
  inner.arc(cx - hw, spring, 2 * hw, -Math.PI / 3, 0);
  inner.lineTo(PANE_W - b, PANE_H - b);
  inner.closePath();
  d.g.save();
  d.g.clip(inner);
  d.g.fillStyle = d.P(gl.deep, { cells: 'none' });
  d.g.fillRect(0, 0, PANE_W, PANE_H);
  d.g.restore();
  drawArtInto(d, id, { x: b - 4, y: apex, w: PANE_W - 2 * b + 8, h: PANE_H - b - apex }, inner);
  return processGlass(d);
}

// Frame + art. Text is added separately so numbers can change without regenerating the glass.
export function makeFaceBase(id) {
  const def = CARDS[id];
  const col = GLASS[def.color];
  const d = new GlassDesign(FACE_W, FACE_H, { cell: 17, seed: hashStr(id) % 1000, leadW: 1.3, leadWeak: 0.55, pillow: 6 });
  const g = d.g;
  const rare = def.rarity === 'R', unc = def.rarity === 'U';
  // border glass
  g.fillStyle = d.P(col.deep, { cells: 'rows', scale: 1.15, vary: 1.2 });
  g.fill(roundRect(0, 0, FACE_W, FACE_H, 14));
  // spandrel jewels on either side of the arch
  g.fillStyle = d.P(rare ? '#c89a30' : unc ? '#8a9ab8' : col.base, { cells: 'quarry', scale: 0.7 });
  g.fill(poly([ART_BOX.x - 4, ART_BOX.y + ART_BOX.spring + 8, ART_BOX.x - 4, 8, ART_BOX.x + ART_BOX.w / 2 - 10, 8]));
  g.fillStyle = d.P(rare ? '#c89a30' : unc ? '#8a9ab8' : col.base, { cells: 'quarry', scale: 0.7 });
  g.fill(poly([ART_BOX.x + ART_BOX.w + 4, ART_BOX.y + ART_BOX.spring + 8, ART_BOX.x + ART_BOX.w + 4, 8, ART_BOX.x + ART_BOX.w / 2 + 10, 8]));
  // the picture, inside a pointed arch
  const arch = archPath(ART_BOX.x, ART_BOX.y, ART_BOX.w, ART_BOX.h, ART_BOX.spring);
  drawArtInto(d, id, ART_BOX, arch);
  // name band
  g.fillStyle = d.P(def.color === 'S' ? '#8a8486' : '#efe3c4', { cells: 'none', vary: 0.3 });
  g.fill(roundRect(12, 208, FACE_W - 24, 34, 8));
  // text panel: pale frosted glass tinted by the color
  const tint = { R: '#f6e2dc', C: '#e2e8f6', A: '#f6ecd2', V: '#e2f0dc', X: '#eef2f4', S: '#c8c2c4' }[def.color];
  g.fillStyle = d.P(tint, { cells: 'none', vary: 0.25 });
  g.fill(roundRect(14, 246, FACE_W - 28, 102, 10));
  // cost roundel
  if (def.type !== 'status' || def.cost > 0) {
    g.fillStyle = d.P('#7a4a08', { cells: 'none' });
    g.fill(circle(32, 32, 25));
    g.fillStyle = d.P('#f0b020', { cells: 'rays', rays: 10, cx: 32, cy: 32, scale: 0.5 });
    g.fill(circle(32, 32, 20));
  }
  // type roundel
  g.fillStyle = d.P(col.lit, { cells: 'none' });
  g.fill(circle(FACE_W - 32, 32, 17));
  const glass = processGlass(d);
  return glass;
}

const TYPE_ICON = { attack: 'sword', skill: 'ward', power: 'sun', status: 'cloud' };
const KW_COL = {
  Ward: '#1d3f9a', Ivy: '#1c6a2c', Crack: '#6a2aa0', Dim: '#3a3a80', Temper: '#9a1a24', Thorns: '#3a5a14',
  Light: '#8a5a00', Radiance: '#8a5a00', Shatter: '#555060', Deepens: '#0e3a6a', Deepened: '#0e3a6a', Deepen: '#0e3a6a',
  Amber: '#8a5a00', Ruby: '#9a1a24', Cobalt: '#1d3f9a', Verdant: '#1c6a2c', Clear: '#4a5a62', ALL: '#24180f', Dark: '#24180f',
};

let inkCanvas = null;
function inkCtx() {
  if (!inkCanvas) inkCanvas = makeCanvas(FACE_W, FACE_H);
  const g = inkCanvas.getContext('2d', { willReadFrequently: true });
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, FACE_W, FACE_H);
  return g;
}

// Lay out rules text into the panel: returns lines of tokens {t, color}
function layoutText(g, text, nums, maxW, size) {
  g.font = `bold ${size}px ${FONT}`;
  const words = [];
  const re = /\{(\d)\}/g;
  const filled = text.replace(re, (m, i) => `\u0001${i}\u0001`);
  for (const raw of filled.split(' ')) {
    let color = '#24180f';
    let t = raw;
    const m = raw.match(/\u0001(\d)\u0001/);
    if (m) {
      const n = nums[+m[1]];
      const v = n ? n.v : '?';
      if (n && n.v > n.base) color = '#1b6e1b';
      else if (n && n.v < n.base) color = '#a01818';
      else color = '#24180f';
      t = raw.replace(/\u0001\d\u0001/, String(v));
    } else {
      const key = raw.replace(/[.,:']/g, '').replace(/s$/, (s) => (KW_COL[raw.replace(/[.,:']/g, '')] ? s : ''));
      const k2 = raw.replace(/[.,:']/g, '');
      if (KW_COL[k2]) color = KW_COL[k2];
      else if (KW_COL[key]) color = KW_COL[key];
    }
    words.push({ t, color, w: g.measureText(t).width });
  }
  const space = g.measureText(' ').width;
  const lines = [];
  let cur = [], cw = 0;
  for (const w of words) {
    if (cur.length && cw + space + w.w > maxW) { lines.push({ words: cur, w: cw }); cur = []; cw = 0; }
    cw += (cur.length ? space : 0) + w.w;
    cur.push(w);
  }
  if (cur.length) lines.push({ words: cur, w: cw });
  return { lines, space };
}

// Final face: base glass + ink. nums: [{v, base}] for the {i} placeholders.
export function composeFace(base, inst, nums, opts = {}) {
  const st = cardStats(inst);
  const def = CARDS[inst.id];
  const out = { w: base.w, h: base.h, data: new Uint8Array(base.data) };
  const g = inkCtx();
  // name
  let ns = 25;
  g.font = `bold ${ns}px ${FONT}`;
  while (g.measureText(st.name).width > FACE_W - 44 && ns > 16) { ns--; g.font = `bold ${ns}px ${FONT}`; }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#fff';
  g.fillText(st.name, FACE_W / 2, 226);
  inkOnto(out, inkCanvas, st.up ? '#1b5e1b' : '#2a1a0c');
  // rules text, as large as fits in three lines
  const g2 = inkCtx();
  let size = 31, lay;
  for (; size >= 20; size--) {
    lay = layoutText(g2, st.text, nums, FACE_W - 46, size);
    if (lay.lines.length * size * 1.08 <= 96) break;
  }
  const lh = size * 1.08;
  const y0 = 297 - (lay.lines.length * lh) / 2 + lh / 2;
  g2.textBaseline = 'middle';
  g2.textAlign = 'left';
  g2.font = `bold ${size}px ${FONT}`;
  lay.lines.forEach((ln, li) => {
    let x = FACE_W / 2 - ln.w / 2;
    for (const w of ln.words) {
      g2.fillStyle = w.color;
      g2.fillText(w.t, x, y0 + li * lh);
      x += w.w + lay.space;
    }
  });
  inkOnto(out, inkCanvas, '#000', { own: true });
  // cost number and type icon
  const g3 = inkCtx();
  if (def.type !== 'status' || st.cost > 0) {
    g3.font = `bold 34px ${FONT}`;
    g3.textAlign = 'center';
    g3.textBaseline = 'middle';
    g3.lineWidth = 6;
    g3.strokeStyle = '#3a1e02';
    g3.strokeText(String(st.cost), 32, 34);
    g3.fillStyle = opts.costColor || (st.cost < def.cost ? '#c8ffb0' : '#fff8e0');
    g3.fillText(String(st.cost), 32, 34);
  }
  g3.save();
  g3.translate(FACE_W - 32 - 12, 32 - 12);
  g3.fillStyle = '#1a1420';
  g3.fill(iconPath(TYPE_ICON[def.type] || 'spark'), 'evenodd');
  g3.restore();
  inkOnto(out, inkCanvas, '#000', { own: true });
  return out;
}
