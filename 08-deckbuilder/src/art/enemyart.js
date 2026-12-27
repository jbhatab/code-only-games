// The living glass. Each enemy is a small puppet of stained-glass parts.
// A part: canvas size (cw x ch), where it sits in the enemy's box (rect, fractions), its pivot (fractions of
// the part), draw order z, and a design drawn in a space 200 units wide.

import { GlassDesign, processGlass } from './glass.js';
import { Pen, rect, circle, ring, ellipse, poly, line, xf, leaf, leafVein, star, sparkle, wedge, petal, blade, bar, flame, vine, svg, archPath, roundRect } from './motifs.js';

const R1 = '#c8213a', R2 = '#e23a4a', R3 = '#8e1426', R4 = '#ff6d5c';
const B1 = '#1f4fd1', B2 = '#3f7ae8', B3 = '#0e2b8c', B4 = '#93c3ff';
const A1 = '#e8a317', A2 = '#ffcf4d', A3 = '#b8740c', A4 = '#fff0a8';
const G1 = '#2a9d4b', G2 = '#5cc86e', G3 = '#16612f', G4 = '#a8e8a0';
const WHITE = '#eef4f8', SILVER = '#b9c5d8', GREY = '#767c8c', VIOLET = '#6a33b0', PURPLE = '#3a1a6a', PINK = '#ec7fae', CREAM = '#f2e6c8', ORANGE = '#f0782a';

function eye(d, x, y, r, iris, slit) {
  d.fill(circle(x, y, r), iris || A2, { cells: 'none' });
  if (slit) d.paintFill(ellipse(x, y, r * 0.22, r * 0.8), 0.95);
  else d.paintFill(circle(x, y, r * 0.42), 0.95);
}

export const ENEMY_ART = {
  mite: {
    parts: [{
      id: 'body', cw: 220, ch: 180, rect: [0, 0, 1, 1], pivot: [0.5, 1], z: 0, anim: 'hop',
      draw(d) {
        for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
          const x0 = 100 + s * 30, y0 = 110 + i * 10;
          d.fill(bar(x0, y0, x0 + s * (44 + i * 6), y0 + 22 + i * 4, 3.5), '#3a2a30', { cells: 'none' });
          d.fill(bar(x0 + s * (44 + i * 6), y0 + 22 + i * 4, x0 + s * (52 + i * 8), y0 + 52, 3), '#3a2a30', { cells: 'none' });
        }
        d.fill(poly([100, 50, 150, 96, 136, 140, 100, 156, 64, 140, 50, 96]), R3, { cells: 'none' });
        d.fill(poly([100, 50, 150, 96, 100, 108]), R1, { cells: 'none' });
        d.fill(poly([100, 50, 50, 96, 100, 108]), R2, { cells: 'none' });
        d.fill(poly([100, 108, 136, 140, 100, 156]), A1, { cells: 'none' });
        d.fill(poly([100, 108, 64, 140, 100, 156]), A3, { cells: 'none' });
        d.fill(poly([72, 56, 100, 40, 128, 56, 100, 74]), R4, { cells: 'none' });
        eye(d, 88, 62, 7, A4);
        eye(d, 112, 62, 7, A4);
        d.paint(line([100, 74, 100, 150]), 1.4, 0.5);
      },
    }],
  },
  toad: {
    parts: [
      {
        id: 'body', cw: 240, ch: 180, rect: [0, 0, 1, 1], pivot: [0.5, 1], z: 0, anim: 'breathe',
        draw(d) {
          d.fill(ellipse(46, 136, 30, 16), G3, { cells: 'none' });
          d.fill(ellipse(154, 136, 30, 16), G3, { cells: 'none' });
          d.fill(svg('M20 140 Q16 80 60 62 Q100 48 140 62 Q184 80 180 140 Q150 156 100 156 Q50 156 20 140 Z'), G1, { cells: 'v', scale: 0.9 });
          d.fill(svg('M56 140 Q60 108 100 104 Q140 108 144 140 Q124 152 100 152 Q76 152 56 140 Z'), '#d8d080', { cells: 'rows', scale: 0.7 });
          d.fill(svg('M30 96 Q60 70 100 72 Q140 70 170 96 Q150 82 100 82 Q50 82 30 96 Z'), B1, { cells: 'none' });
          for (const [x, y] of [[50, 110], [150, 112], [70, 94], [134, 92]]) d.fill(circle(x, y, 6), G2, { cells: 'none' });
          d.fill(circle(66, 62, 19), G1, { cells: 'none' });
          d.fill(circle(134, 62, 19), G1, { cells: 'none' });
          eye(d, 66, 60, 13, A2, true);
          eye(d, 134, 60, 13, A2, true);
          d.paint(svg('M60 98 Q100 112 140 98'), 2.4, 0.85);
        },
      },
      {
        id: 'sac', cw: 120, ch: 90, rect: [0.34, 0.5, 0.66, 0.74], pivot: [0.5, 0.2], z: 1, anim: 'sac',
        draw(d) { d.fill(ellipse(100, 70, 80, 60), '#f0b8a0', { cells: 'none' }); d.fill(ellipse(84, 56, 28, 18), '#ffe0d0', { cells: 'none' }); },
      },
    ],
  },
  moth: {
    parts: [
      { id: 'wingL', cw: 160, ch: 200, rect: [0, 0.02, 0.52, 0.9], pivot: [1, 0.45], z: 0, anim: 'flapL', draw(d) { mothWing(d, 1); } },
      { id: 'wingR', cw: 160, ch: 200, rect: [0.48, 0.02, 1, 0.9], pivot: [0, 0.45], z: 0, anim: 'flapR', draw(d) { mothWing(d, -1); } },
      {
        id: 'body', cw: 100, ch: 200, rect: [0.4, 0.02, 0.6, 0.96], pivot: [0.5, 0.5], z: 1, anim: 'hover',
        draw(d) {
          d.fill(bar(84, 40, 40, 2, 3), '#3a2a30', { cells: 'none' });
          d.fill(bar(116, 40, 160, 2, 3), '#3a2a30', { cells: 'none' });
          d.fill(ellipse(100, 70, 34, 34), '#6a4a5a', { cells: 'v', scale: 0.6 });
          d.fill(ellipse(100, 160, 30, 92), '#5a3a4e', { cells: 'rows', scale: 0.5 });
          eye(d, 86, 66, 9, B4);
          eye(d, 114, 66, 9, B4);
        },
      },
    ],
  },
  serpent: {
    parts: [
      {
        id: 'coil', cw: 240, ch: 200, rect: [0, 0.34, 1, 1], pivot: [0.5, 1], z: 0, anim: 'breathe',
        draw(d) {
          const coil = (cx, cy, rx, ry, t, col) => {
            const p = new Path2D();
            p.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
            p.ellipse(cx, cy - 2, rx - t, Math.max(4, ry - t * 0.55), 0, 0, Math.PI * 2);
            d.fill(p, col, { cells: 'quarry', scale: 0.45 });
            const belly = new Path2D();
            belly.ellipse(cx, cy + ry * 0.35, rx * 0.86, ry * 0.62, 0, 0.15 * Math.PI, 0.85 * Math.PI);
            belly.ellipse(cx, cy + ry * 0.1, rx * 0.8, ry * 0.42, 0, 0.85 * Math.PI, 0.15 * Math.PI, true);
            d.fill(belly, '#e9dc9c', { cells: 'rows', scale: 0.35 });
          };
          coil(100, 158, 94, 36, 30, '#4e5a70');
          coil(102, 116, 72, 28, 26, '#6a7890');
          coil(104, 82, 48, 20, 22, '#8a98ae');
          d.fill(svg('M92 70 Q86 30 100 0 L124 0 Q116 34 122 72 Z'), '#7a889e', { cells: 'quarry', scale: 0.45 });
          d.fill(svg('M100 70 Q96 40 106 0 L114 0 Q108 38 112 72 Z'), '#e9dc9c', { cells: 'rows', scale: 0.35 });
          d.fill(svg('M152 150 Q190 150 196 128 Q200 116 190 112 Q192 130 160 136 Z'), '#4e5a70', { cells: 'none' });
        },
      },
      {
        id: 'head', cw: 200, ch: 200, rect: [0.16, 0, 0.88, 0.5], pivot: [0.5, 1], z: 1, anim: 'sway',
        draw(d) {
          // the cobra hood
          d.fill(svg('M100 196 Q40 170 30 110 Q24 50 100 22 Q176 50 170 110 Q160 170 100 196 Z'), '#1f8a86', { cells: 'v', scale: 0.7 });
          d.fill(svg('M100 186 Q58 162 52 112 Q50 66 100 44 Q150 66 148 112 Q142 162 100 186 Z'), '#2fb3a6', { cells: 'none' });
          for (const [x, y, r] of [[100, 150, 10], [76, 118, 8], [124, 118, 8], [100, 120, 7]]) d.fill(poly([x, y - r, x + r * 0.8, y, x, y + r, x - r * 0.8, y]), '#e9dc9c', { cells: 'none' });
          // the head
          d.fill(svg('M64 70 Q66 26 100 22 Q134 26 136 70 Q134 100 100 108 Q66 100 64 70 Z'), '#8a98ae', { cells: 'v', scale: 0.6 });
          d.fill(svg('M72 54 Q100 36 128 54 Q100 46 72 54 Z'), '#4e5a70', { cells: 'none' });
          eye(d, 84, 66, 10, R2, true);
          eye(d, 116, 66, 10, R2, true);
          d.fill(svg('M78 88 Q100 104 122 88 Q118 100 100 104 Q82 100 78 88 Z'), '#3a1420', { cells: 'none' });
          d.fill(poly([84, 90, 88, 90, 86, 100]), WHITE, { cells: 'none' });
          d.fill(poly([112, 90, 116, 90, 114, 100]), WHITE, { cells: 'none' });
          d.fill(svg('M98 104 L97 124 L90 134 L99 128 L100 138 L102 128 L110 134 L103 124 L102 104 Z'), R1, { cells: 'none' });
        },
      },
    ],
  },
  wraith: {
    parts: [
      {
        id: 'tail', cw: 160, ch: 200, rect: [0.22, 0.46, 0.78, 1], pivot: [0.5, 0], z: 0, anim: 'wisp',
        draw(d) {
          d.fill(svg('M30 0 Q40 80 90 120 Q120 150 96 200 Q150 150 130 100 Q118 60 170 0 Z'), '#8ac8f0', { cells: 'v', scale: 0.8 });
          d.fill(svg('M70 0 Q80 60 104 90 Q118 110 110 150 Q136 110 120 80 Q110 50 130 0 Z'), '#cfeaff', { cells: 'none' });
        },
      },
      {
        id: 'bell', cw: 200, ch: 200, rect: [0.02, 0, 0.98, 0.66], pivot: [0.5, 0.06], z: 1, anim: 'swing',
        draw(d) {
          d.fill(rect(88, 4, 24, 20), '#5a3a14', { cells: 'none' });
          d.fill(svg('M100 20 Q140 20 146 70 Q150 120 176 160 Q100 176 24 160 Q50 120 54 70 Q60 20 100 20 Z'), A3, { cells: 'v', scale: 0.8 });
          d.fill(svg('M100 28 Q126 30 132 70 Q134 110 150 150 Q130 140 120 100 Q114 50 100 28 Z'), A2, { cells: 'none' });
          d.fill(ellipse(100, 160, 74, 14), '#2a1a0a', { cells: 'none' });
          d.fill(ellipse(100, 100, 30, 34), '#aee0ff', { cells: 'none' });
          d.paintFill(ellipse(88, 94, 6, 9), 0.9);
          d.paintFill(ellipse(112, 94, 6, 9), 0.9);
          d.paintFill(ellipse(100, 116, 8, 6), 0.8);
          d.fill(ring(100, 46, 20, 26), A1, { cells: 'none' });
        },
      },
    ],
  },
  hound: {
    parts: [
      {
        id: 'body', cw: 240, ch: 216, rect: [0.12, 0.2, 1, 1], pivot: [0.5, 1], z: 0, anim: 'breathe',
        draw(d) {
          d.fill(svg('M62 96 Q60 70 78 52 L96 62 Q86 80 92 100 Z'), '#8aa4d8', { cells: 'none' });
          d.fill(svg('M150 70 Q176 66 186 92 Q190 120 170 132 L176 176 H160 L152 138 Q120 144 90 140 L84 176 H68 L66 134 Q40 120 44 90 Q56 66 90 68 Z'), '#8aa4d8', { cells: 'v', scale: 0.8 });
          d.fill(svg('M90 68 Q120 60 150 70 Q130 86 100 84 Q80 82 90 68 Z'), B4, { cells: 'none' });
          d.fill(svg('M44 90 Q30 60 10 56 Q30 80 30 104 Z'), B2, { cells: 'none' });
          for (const [x, y] of [[100, 100], [130, 104], [118, 120]]) d.fill(poly([x, y - 8, x + 8, y, x, y + 8, x - 8, y]), WHITE, { cells: 'none' });
        },
      },
      {
        id: 'head', cw: 160, ch: 160, rect: [0.03, 0.08, 0.53, 0.7], pivot: [0.85, 0.85], z: 1, anim: 'snap',
        draw(d) {
          d.fill(svg('M170 150 Q150 100 120 70 Q100 50 70 60 L30 84 Q16 92 22 104 Q40 116 70 112 Q100 120 120 150 Z'), '#9db6e6', { cells: 'v', scale: 0.7 });
          d.fill(svg('M100 56 L118 20 L128 70 Z'), B1, { cells: 'none' });
          d.fill(svg('M30 100 Q50 112 72 110 Q60 126 40 120 Z'), R2, { cells: 'none' });
          d.fill(circle(28, 88, 7), '#1a1a2a', { cells: 'none' });
          eye(d, 84, 74, 8, R4);
        },
      },
    ],
  },
  sprite: {
    parts: [
      {
        id: 'body', cw: 120, ch: 200, rect: [0.12, 0.36, 0.88, 1], pivot: [0.5, 1], z: 0, anim: 'breathe',
        draw(d) {
          d.fill(roundRect(52, 30, 96, 160, 14), CREAM, { cells: 'rows', scale: 0.7 });
          d.fill(svg('M52 40 Q60 70 70 60 Q76 90 86 70 Q96 100 104 64 Q118 86 124 56 Q136 76 148 40 Z'), '#fff8ea', { cells: 'none' });
          d.paintFill(ellipse(84, 100, 5, 8), 0.85);
          d.paintFill(ellipse(116, 100, 5, 8), 0.85);
          d.paint(svg('M88 124 Q100 132 112 124'), 2, 0.7);
          d.fill(roundRect(40, 186, 120, 16, 6), A3, { cells: 'none' });
        },
      },
      {
        id: 'flame', cw: 120, ch: 160, rect: [0.1, 0, 0.9, 0.46], pivot: [0.5, 1], z: 1, anim: 'flicker',
        draw(d) {
          d.fill(flame(100, 200, 60, 190, 6), ORANGE, { cells: 'none' });
          d.fill(flame(100, 200, 40, 140, 2), A2, { cells: 'none' });
          d.fill(flame(100, 200, 20, 80, 0), A4, { cells: 'none' });
        },
      },
    ],
  },
  briar: {
    parts: [
      {
        id: 'tendrils', cw: 240, ch: 180, rect: [0, 0, 1, 0.7], pivot: [0.5, 1], z: 0, anim: 'sway',
        draw(d) {
          for (const k of [-1, 1]) {
            const pts = [];
            for (let i = 0; i <= 12; i++) { const t = i / 12; pts.push(100 + k * (20 + t * 70) + Math.sin(t * 6) * 8, 180 - t * 160); }
            const v = vine(pts, 6, 2, 16);
            d.fill(v.stem, '#3a5a1a', { cells: 'none' });
            for (const l of v.leaves) d.fill(poly(xf([0, -5, 20, 0, 0, 5], l.x, l.y, l.ang)), '#d8d890', { cells: 'none' });
          }
        },
      },
      {
        id: 'body', cw: 240, ch: 200, rect: [0, 0.18, 1, 1], pivot: [0.5, 1], z: 1, anim: 'breathe',
        draw(d) {
          d.fill(svg('M10 200 Q0 120 40 90 Q70 40 120 50 Q180 56 190 120 Q200 170 190 200 Z'), G3, { cells: 'v', scale: 0.8 });
          for (let i = 0; i < 9; i++) d.fill(leaf(30 + i * 18, 190 - (i % 3) * 30, 34, 10, -1.2 - (i % 4) * 0.3), i % 2 ? G1 : G2, { cells: 'none' });
          d.fill(ellipse(100, 104, 46, 36), '#0e2a12', { cells: 'none' });
          eye(d, 84, 100, 9, A2, true);
          eye(d, 118, 100, 9, A2, true);
          for (const [x, y] of [[40, 100], [160, 90], [70, 160], [150, 160]]) { for (let i = 0; i < 5; i++) d.fill(petal(x, y, 2, 14, (i / 5) * Math.PI * 2, 6), R1, { cells: 'none' }); d.fill(circle(x, y, 4), A2, { cells: 'none' }); }
          for (const [x, y, a] of [[30, 70, -2.4], [176, 80, -0.6], [100, 60, -1.57]]) d.fill(poly(xf([0, -5, 20, 0, 0, 5], x, y, a)), '#e8e0b0', { cells: 'none' });
        },
      },
    ],
  },
  petal: {
    parts: [{
      id: 'body', cw: 140, ch: 160, rect: [0, 0, 1, 1], pivot: [0.5, 0.6], z: 0, anim: 'float',
      draw(d) {
        d.fill(svg('M100 10 Q170 60 150 140 Q100 200 50 140 Q30 60 100 10 Z'), PINK, { cells: 'v', scale: 0.9 });
        d.fill(svg('M100 26 Q140 70 128 120 Q110 90 100 26 Z'), '#ffc8de', { cells: 'none' });
        eye(d, 100, 110, 16, R2, true);
      },
    }],
  },
  knight: {
    parts: [
      {
        id: 'body', cw: 200, ch: 260, rect: [0.12, 0, 0.88, 1], pivot: [0.5, 1], z: 1, anim: 'breathe',
        draw(d) {
          d.fill(svg('M40 90 Q20 200 30 258 H170 Q180 200 160 90 Z'), R3, { cells: 'v', scale: 1.0 });
          d.fill(svg('M60 80 H140 L150 210 Q100 230 50 210 Z'), B1, { cells: 'v', scale: 0.9 });
          d.fill(star(100, 140, 20, 9, 8), A2, { cells: 'none' });
          d.fill(rect(56, 196, 88, 14), A3, { cells: 'none' });
          d.fill(rect(62, 210, 30, 48), GREY, { cells: 'none' });
          d.fill(rect(108, 210, 30, 48), GREY, { cells: 'none' });
          d.fill(ellipse(100, 84, 52, 16), SILVER, { cells: 'none' });
          d.fill(svg('M64 56 Q64 10 100 8 Q136 10 136 56 L132 84 H68 Z'), SILVER, { cells: 'v', scale: 0.7 });
          d.fill(rect(74, 44, 52, 8), '#14101a', { cells: 'none' });
          d.fill(svg('M96 8 Q100 -2 104 8 L102 30 H98 Z'), R2, { cells: 'none' });
          d.paint(line([100, 56, 100, 82]), 2, 0.6);
        },
      },
      {
        id: 'shield', cw: 140, ch: 180, rect: [0, 0.34, 0.42, 0.8], pivot: [0.6, 0.4], z: 2, anim: 'shield',
        draw(d) {
          const p = new Path2D(); p.moveTo(30, 20); p.quadraticCurveTo(100, 0, 170, 20); p.lineTo(170, 100); p.quadraticCurveTo(160, 170, 100, 196); p.quadraticCurveTo(40, 170, 30, 100); p.closePath();
          d.fill(p, A1, { cells: 'none' });
          const q = new Path2D(); q.moveTo(46, 32); q.quadraticCurveTo(100, 16, 154, 32); q.lineTo(154, 100); q.quadraticCurveTo(146, 156, 100, 178); q.quadraticCurveTo(54, 156, 46, 100); q.closePath();
          d.fill(q, B3, { cells: 'quarry', scale: 0.9 });
          d.fill(circle(100, 96, 22), R1, { cells: 'none' });
        },
      },
      {
        id: 'sword', cw: 100, ch: 260, rect: [0.66, 0, 0.98, 0.74], pivot: [0.5, 0.86], z: 0, anim: 'sword',
        draw(d) {
          d.fill(blade(100, 420, 100, 20, 16), SILVER, { cells: 'none' });
          d.fill(blade(100, 400, 100, 30, 6), WHITE, { cells: 'none' });
          d.fill(rect(50, 428, 100, 18), A1, { cells: 'none' });
          d.fill(rect(90, 446, 20, 46), '#4a2a10', { cells: 'none' });
          d.fill(circle(100, 500, 12), A2, { cells: 'none' });
        },
      },
    ],
  },
  warden: {
    parts: [
      { id: 'armL', cw: 120, ch: 200, rect: [0, 0.2, 0.3, 0.86], pivot: [0.7, 0.1], z: 0, anim: 'armL', draw(d) { wardenArm(d); } },
      { id: 'armR', cw: 120, ch: 200, rect: [0.7, 0.2, 1, 0.86], pivot: [0.3, 0.1], z: 0, anim: 'armR', draw(d) { wardenArm(d); } },
      {
        id: 'body', cw: 220, ch: 240, rect: [0.15, 0, 0.85, 1], pivot: [0.5, 1], z: 1, anim: 'breathe',
        draw(d) {
          d.fill(svg('M30 60 Q100 30 170 60 L184 180 Q100 210 16 180 Z'), A3, { cells: 'quarry', scale: 1.0 });
          d.fill(circle(100, 120, 30), ORANGE, { cells: 'rays', rays: 10, cx: 100, cy: 120, scale: 0.5 });
          d.fill(circle(100, 120, 14), A4, { cells: 'none' });
          d.fill(roundRect(60, 0, 80, 60, 16), '#6a5a4a', { cells: 'rows', scale: 0.6 });
          d.fill(rect(70, 24, 24, 8), A4, { cells: 'none' });
          d.fill(rect(106, 24, 24, 8), A4, { cells: 'none' });
          d.fill(rect(40, 196, 50, 50), '#5a4a3a', { cells: 'rows' });
          d.fill(rect(110, 196, 50, 50), '#5a4a3a', { cells: 'rows' });
        },
      },
    ],
  },
  choir: {
    variants: [R1, B1, G1],
    parts: [
      {
        id: 'halo', cw: 220, ch: 220, rect: [-0.12, -0.12, 1.12, 1.12], pivot: [0.5, 0.5], z: 0, anim: 'spin',
        draw(d, v) {
          for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; d.fill(poly([100 + Math.cos(a - 0.1) * 60, 100 + Math.sin(a - 0.1) * 60, 100 + Math.cos(a) * 98, 100 + Math.sin(a) * 98, 100 + Math.cos(a + 0.1) * 60, 100 + Math.sin(a + 0.1) * 60]), i % 2 ? A2 : v, { cells: 'none' }); }
          d.fill(ring(100, 100, 56, 66), A1, { cells: 'rings', scale: 0.6, cx: 100, cy: 100 });
        },
      },
      {
        id: 'face', cw: 180, ch: 180, rect: [0.1, 0.1, 0.9, 0.9], pivot: [0.5, 0.5], z: 1, anim: 'sing',
        draw(d) {
          d.fill(circle(100, 100, 86), CREAM, { cells: 'v', scale: 0.9 });
          d.paint(svg('M54 80 Q68 70 82 80'), 3, 0.85);
          d.paint(svg('M118 80 Q132 70 146 80'), 3, 0.85);
          d.fill(ellipse(100, 130, 20, 26), '#2a1420', { cells: 'none' });
          d.fill(ellipse(70, 110, 12, 7), '#f0b0b0', { cells: 'none' });
          d.fill(ellipse(130, 110, 12, 7), '#f0b0b0', { cells: 'none' });
        },
      },
    ],
  },
  eye: {
    parts: [
      {
        id: 'ring', cw: 400, ch: 400, rect: [0, 0, 1, 1], pivot: [0.5, 0.5], z: 0, anim: 'spinSlow',
        draw(d) {
          d.fill(circle(100, 100, 99), '#5a5048', { cells: 'none' });
          for (let i = 0; i < 24; i++) d.fill(wedge(100, 100, 84, 96, (i / 24) * Math.PI * 2, ((i + 1) / 24) * Math.PI * 2), i % 2 ? '#8a7e70' : '#a49886', { cells: 'none' });
          const cols = [R1, B1, A1, G1];
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * Math.PI * 2;
            d.fill(petal(100, 100, 42, 84, a, 16), cols[i % 4], { cells: 'v', scale: 0.5 });
            d.fill(circle(100 + Math.cos(a + 0.26) * 74, 100 + Math.sin(a + 0.26) * 74, 6), A2, { cells: 'none' });
          }
          d.fill(circle(100, 100, 44), '#2a1a3a', { cells: 'none' });
        },
      },
      {
        id: 'white', cw: 220, ch: 220, rect: [0.29, 0.29, 0.71, 0.71], pivot: [0.5, 0.5], z: 1, anim: 'blink',
        draw(d) {
          d.fill(svg('M10 100 Q100 10 190 100 Q100 190 10 100 Z'), '#f4eee0', { cells: 'v', scale: 0.8 });
        },
      },
      {
        id: 'iris', cw: 140, ch: 140, rect: [0.415, 0.415, 0.585, 0.585], pivot: [0.5, 0.5], z: 2, anim: 'look', tintable: true,
        draw(d) {
          d.fill(circle(100, 100, 96), '#e6e6e6', { cells: 'rays', rays: 14, cx: 100, cy: 100, scale: 0.4 });
          d.fill(circle(100, 100, 44), '#101014', { cells: 'none' });
          d.fill(circle(80, 78, 14), '#ffffff', { cells: 'none' });
        },
      },
    ],
  },
};

function mothWing(d, side) {
  // side 1: left wing (pivot on the right), -1: right wing
  const m = (x) => (side > 0 ? x : 200 - x);
  const p = new Path2D();
  p.moveTo(m(196), 100); p.bezierCurveTo(m(150), 10, m(40), -10, m(10), 60); p.bezierCurveTo(m(0), 120, m(60), 150, m(120), 140);
  p.bezierCurveTo(m(80), 180, m(70), 230, m(120), 240); p.bezierCurveTo(m(170), 240, m(196), 180, m(196), 100); p.closePath();
  d.fill(p, VIOLET, { cells: 'v', scale: 0.9 });
  d.fill(circle(m(84), 70, 30), A1, { cells: 'none' });
  d.fill(circle(m(84), 70, 20), B2, { cells: 'none' });
  d.fill(circle(m(84), 70, 9), '#14101e', { cells: 'none' });
  d.fill(circle(m(140), 196, 16), PINK, { cells: 'none' });
  d.fill(svg(`M${m(196)} 104 Q${m(130)} 100 ${m(40)} 44 Q${m(130)} 80 ${m(196)} 96 Z`), PURPLE, { cells: 'none' });
}

function wardenArm(d) {
  d.fill(svg('M60 0 Q100 -6 140 0 L150 150 Q100 170 50 150 Z'), '#6a5a4a', { cells: 'rows', scale: 0.7 });
  d.fill(roundRect(40, 140, 120, 90, 24), A3, { cells: 'quarry', scale: 0.8 });
  d.fill(rect(50, 60, 100, 14), ORANGE, { cells: 'none' });
}

// Build processed glass for every part of an enemy (variant for multi-colored kinds).
export function makeEnemyParts(id, variant = 0) {
  const def = ENEMY_ART[id];
  const out = [];
  for (const part of def.parts) {
    const des = new GlassDesign(part.cw, part.ch, { cell: Math.max(11, part.cw / 13), seed: (id.length * 31 + part.id.length * 7 + variant) | 0, leadW: 1.25, leadWeak: 0.55, pillow: 6 });
    const s = part.cw / 200;
    des.g.setTransform(s, 0, 0, s, 0, 0);
    des.paint.setTransform(s, 0, 0, s, 0, 0);
    const v = def.variants ? def.variants[variant % def.variants.length] : null;
    part.draw(new Pen(des), v);
    const glass = processGlass(des);
    out.push({ part, glass });
  }
  return out;
}
