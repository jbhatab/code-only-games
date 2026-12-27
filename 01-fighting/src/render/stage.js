// Painted scenery for each sheet, built once per stage as static brush strokes:
// bamboo with jointed stalks and dagger leaves, a gnarled pine on a rock, grass and the ground line.

import { StrokeBatch, makeStrokeMaterial } from './strokes.js';
import { Rng, lerp } from '../util.js';

const P = new Float32Array(256);
const W = new Float32Array(128);

function ribbon(b, pts, n, w, o) { b.ribbon(pts, n, w, o); }

function leaf(b, x, y, ang, len, wid, dens, r) {
  const n = 6;
  const bend = r.range(-0.25, 0.25);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const a = ang + bend * t;
    P[i * 2] = x + Math.cos(a) * len * t;
    P[i * 2 + 1] = y + Math.sin(a) * len * t;
    W[i] = wid * (t < 0.3 ? lerp(0.25, 1, t / 0.3) : lerp(1, 0.04, (t - 0.3) / 0.7));
  }
  ribbon(b, P, n, W, { seed: r.next() * 10, dens, dry: 0.1, wet: 0.5 });
}

function bamboo(b, x, h, lean, dens, r, leaves = true) {
  let y = -0.04;
  const segLen = r.range(0.42, 0.6);
  const w = r.range(0.045, 0.065);
  let k = 0;
  while (y < h) {
    const y0 = y + 0.025, y1 = Math.min(h, y + segLen - 0.02);
    const x0 = x + lean * y0, x1 = x + lean * y1;
    // each joint is one stroke: pressed at both ends, a touch thinner in the middle
    const prof = [1.18, 1.0, 0.92, 0.9, 0.93, 1.02, 1.2];
    for (let i = 0; i < 7; i++) {
      const t = i / 6;
      P[i * 2] = x0 + (x1 - x0) * t; P[i * 2 + 1] = y0 + (y1 - y0) * t;
      W[i] = w * prof[i];
    }
    ribbon(b, P, 7, W, { seed: r.next() * 10, dens: dens * r.range(0.85, 1.05), dry: 0.25, wet: 0.7 });
    // node
    const nx = x + lean * (y + segLen);
    b.line(nx - w * 1.4, y + segLen + 0.005, nx + w * 1.4, y + segLen - 0.005, 0.012, 0.01, { seed: r.next() * 10, dens: dens * 1.1, dry: 0.2 }, 3);
    if (leaves && y > h * 0.45 && r.chance(0.5)) {
      // a twig with a cluster of leaves
      const side = r.chance(0.5) ? 1 : -1;
      const tx = nx + side * r.range(0.2, 0.45), ty = y + segLen + r.range(0.1, 0.3);
      b.line(nx, y + segLen, tx, ty, 0.01, 0.006, { seed: r.next() * 10, dens: dens * 0.9 }, 3);
      const m = r.int(3, 5);
      for (let i = 0; i < m; i++) {
        const ang = (side > 0 ? -0.2 : Math.PI + 0.2) + r.range(-0.9, 0.5) * side - 0.5;
        leaf(b, tx, ty, ang, r.range(0.3, 0.5), r.range(0.04, 0.06), dens * r.range(0.8, 1.1), r);
      }
    }
    y += segLen;
    k++;
  }
}

function pine(b, x, y0, s, dens, r) {
  // a leaning trunk that bends twice, pressed hard at the root
  const n = 11;
  const ph = r.range(0, 6.28), lean = r.range(-0.25, 0.35);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    P[i * 2] = x + s * (0.22 * Math.sin(t * 2.6 + ph) + lean * t * 1.4);
    P[i * 2 + 1] = y0 + t * 3.3 * s;
    W[i] = s * lerp(0.15, 0.05, t) * (t < 0.08 ? 1.25 : 1);
  }
  ribbon(b, P, n, W, { seed: r.next() * 10, dens: dens * 0.8, dry: 0.15, wet: 0.8 });
  // the shadowed edge of the bark, a drier second stroke
  const T = new Float32Array(P.subarray(0, n * 2));
  for (let i = 0; i < n; i++) { P[i * 2] = T[i * 2] + W[i] * 0.55; W[i] *= 0.35; }
  ribbon(b, P, n, W, { seed: r.next() * 10, dens: dens, dry: 0.55, wet: 0.3 });
  // bark scales: small curved ticks across the trunk
  for (let i = 1; i < n - 2; i++) {
    if (!r.chance(0.6)) continue;
    const bx = T[i * 2], by = T[i * 2 + 1] + r.range(-0.1, 0.1) * s;
    const ww = s * lerp(0.12, 0.05, i / (n - 1));
    b.line(bx - ww * 0.6, by + 0.02 * s, bx + ww * 0.4, by - 0.03 * s, 0.012 * s, 0.006 * s, { seed: r.next() * 10, dens: dens * 1.05, dry: 0.4 }, 3);
  }
  // branches: out, a slight lift, then a droop at the tip, each ending in needle clusters
  const nb = r.int(3, 5);
  for (let k = 0; k < nb; k++) {
    const i = Math.min(n - 1, 4 + Math.floor(r.next() * (n - 4)));
    const sx = T[i * 2], sy = T[i * 2 + 1];
    const dir = k % 2 ? 1 : -1;
    const len = r.range(0.7, 1.4) * s * (1 - (i / n) * 0.4);
    const m = 6;
    for (let j = 0; j < m; j++) {
      const t = j / (m - 1);
      P[j * 2] = sx + dir * len * t;
      P[j * 2 + 1] = sy + Math.sin(t * Math.PI * 0.8) * 0.16 * s - t * t * 0.12 * s;
      W[j] = s * lerp(0.045, 0.012, t);
    }
    ribbon(b, P, m, W, { seed: r.next() * 10, dens: dens * 0.95, dry: 0.35, wet: 0.4 });
    const ex = P[(m - 1) * 2], ey = P[(m - 1) * 2 + 1];
    const mx = P[3 * 2], my = P[3 * 2 + 1];
    for (const [cx, cy, sz] of [[ex, ey, 1], [mx, my, 0.75]]) {
      const pw = r.range(0.32, 0.5) * s * sz;
      // a pale pad of wash under the needles
      b.line(cx - pw, cy + 0.03 * s, cx + pw, cy + 0.05 * s, 0.11 * s * sz, 0.08 * s * sz, { seed: r.next() * 10, dens: dens * 0.28, mode: 2, wet: 0.8 }, 4);
      const hubs = sz > 0.9 ? 3 : 2;
      for (let h = 0; h < hubs; h++) {
        const hx = cx + lerp(-pw * 0.7, pw * 0.7, hubs > 1 ? h / (hubs - 1) : 0.5);
        const hy = cy + r.range(0.0, 0.05) * s;
        const nn = r.int(9, 13);
        for (let j = 0; j < nn; j++) {
          const a = Math.PI * (0.12 + 0.76 * (j / (nn - 1))) + r.range(-0.06, 0.06);
          const L = r.range(0.15, 0.23) * s * sz;
          b.line(hx, hy, hx + Math.cos(a) * L, hy + Math.sin(a) * L * 0.62, 0.012 * s, 0.002 * s, { seed: r.next() * 10, dens: dens * 0.9, dry: 0.2 }, 3);
        }
      }
    }
  }
}

function rock(b, x, y, wdt, hgt, dens, r) {
  // a boulder: a lumpy contour pressed harder on its shadow side, axe-cut texture strokes, moss dots
  const n = 14;
  const top = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const prof = Math.pow(Math.sin(t * Math.PI), 0.55) * (0.82 + 0.3 * Math.sin(t * 7.3 + x));
    top[i * 2] = x - wdt / 2 + wdt * t;
    top[i * 2 + 1] = y + hgt * prof;
  }
  // body: side by side washes dropped from the crown to the foot, darker toward the shadow side
  const cols = 9;
  for (let k = 0; k < cols; k++) {
    const t = (k + 0.5) / cols;
    const i = Math.min(n - 1, Math.round(t * (n - 1)));
    const tx = x - wdt / 2 + wdt * t, ty = top[i * 2 + 1] - 0.03;
    if (ty - y < 0.08) continue;
    b.line(tx, ty, tx + r.range(-0.04, 0.04), y - 0.02, wdt / cols * 0.75, wdt / cols * 0.6, { seed: r.next() * 10, dens: dens * lerp(0.22, 0.5, t), dry: 0.35, wet: 0.5, mode: 2 }, 4);
  }
  // contour, pressed harder on the shadow side
  for (let i = 0; i < n; i++) { P[i * 2] = top[i * 2]; P[i * 2 + 1] = top[i * 2 + 1]; W[i] = lerp(0.022, 0.065, i / (n - 1)) * (0.8 + 0.4 * r.next()); }
  ribbon(b, P, n, W, { seed: r.next() * 10, dens, dry: 0.4, wet: 0.7 });
  // a few hard axe-cut strokes inside the shadow side
  for (let k = 0; k < 4; k++) {
    const i = r.int(Math.floor(n * 0.5), n - 3);
    const tx = top[i * 2] - 0.05, ty = top[i * 2 + 1] - 0.08;
    const L = r.range(0.25, 0.5) * hgt;
    b.line(tx, ty, tx - L * 0.35, ty - L, 0.035, 0.008, { seed: r.next() * 10, dens: dens * 0.75, dry: 0.55 }, 4);
  }
  // moss dots on the crown
  for (let k = 0; k < 6; k++) {
    const i = r.int(2, n - 3);
    const tx = top[i * 2] + r.range(-0.05, 0.05), ty = top[i * 2 + 1] + r.range(0.0, 0.04);
    b.line(tx, ty, tx + 0.035, ty + 0.01, 0.026, 0.02, { seed: r.next() * 10, dens: dens * 1.05, wet: 0.8 }, 2);
  }
}

function grass(b, x, dens, r, h = 0.25) {
  const m = r.int(4, 8);
  for (let i = 0; i < m; i++) {
    const a = Math.PI / 2 + r.range(-0.7, 0.7);
    const len = r.range(0.4, 1) * h;
    const n = 4;
    const bend = r.range(-0.4, 0.4);
    for (let k = 0; k < n; k++) {
      const t = k / (n - 1);
      const aa = a + bend * t;
      P[k * 2] = x + Math.cos(aa) * len * t + r.range(-0.01, 0.01);
      P[k * 2 + 1] = Math.sin(aa) * len * t - 0.01;
      W[k] = 0.012 * (1 - t * 0.9);
    }
    ribbon(b, P, n, W, { seed: r.next() * 10, dens, dry: 0.3 });
  }
}

export function buildStage(noise, stageId) {
  const r = new Rng(1000 + stageId * 77);
  const midMat = makeStrokeMaterial(noise, 0.35);
  const mid = new StrokeBatch(16000, midMat, false);
  const nearMat = makeStrokeMaterial(noise, 0);
  const near = new StrokeBatch(8000, nearMat, false);
  mid.begin(); near.begin();
  if (stageId === 0 || stageId === 3) {
    // bamboo grove: pale far stalks, darker nearer ones
    const count = stageId === 3 ? 10 : 18;
    for (let i = 0; i < count; i++) {
      const x = r.range(-11, 11);
      if (stageId === 3 && Math.abs(x) < 3.2) continue;
      const far = r.next();
      bamboo(mid, x, r.range(3.5, 6.5), r.range(-0.05, 0.05), lerp(0.13, 0.34, far), r);
    }
    for (let i = 0; i < 6; i++) {
      const side = i % 2 ? 1 : -1;
      bamboo(near, side * r.range(7.6, 10), r.range(5, 7), r.range(-0.04, 0.04) - side * 0.02, 0.85, r);
    }
  } else if (stageId === 1) {
    // the boulders are painted by the sheet itself; the pines grow out of them
    pine(mid, -4.9, 1.0, 0.95, 0.6, r);
    pine(mid, 5.6, 0.6, 0.7, 0.45, r);
    for (let i = 0; i < 3; i++) pine(mid, r.range(-10, 10), r.range(0.6, 1.2), r.range(0.35, 0.55), 0.22, r);
  } else {
    // the unfinished scroll: almost nothing, one dead tree and a huge unfinished stroke in the sky
    const n = 10;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      P[i * 2] = lerp(-6, 7, t); P[i * 2 + 1] = 4.6 + Math.sin(t * 2.4) * 0.6;
      W[i] = 0.32 * Math.sin(Math.min(1, t * 1.3 + 0.1) * Math.PI) + 0.02;
    }
    mid.ribbon(P, n, W, { seed: 3.3, dens: 0.12, dry: 0.75, wet: 0.4 });
    // a dead tree
    let px = 5.4, py = 0;
    const m = 7;
    for (let i = 0; i < m; i++) { P[i * 2] = px; P[i * 2 + 1] = py; W[i] = lerp(0.1, 0.02, i / (m - 1)); px += r.range(-0.2, 0.25); py += 0.45; }
    mid.ribbon(P, m, W, { seed: 1.1, dens: 0.42, dry: 0.5 });
    for (let k = 0; k < 6; k++) {
      const i = r.int(2, m - 1);
      const sx = P[i * 2], sy = P[i * 2 + 1];
      const dir = r.chance(0.5) ? 1 : -1;
      mid.line(sx, sy, sx + dir * r.range(0.4, 1.0), sy + r.range(0.1, 0.6), 0.025, 0.006, { seed: r.next() * 10, dens: 0.4, dry: 0.5 }, 4);
    }
    for (let i = 0; i < 2; i++) {
      const side = i % 2 ? 1 : -1;
      bamboo(near, side * r.range(8, 10), r.range(5, 7), 0, 0.8, r, true);
    }
  }
  // ground line: long broken strokes
  let x = -13;
  while (x < 13) {
    const len = r.range(1.2, 3.2);
    near.line(x, r.range(-0.01, 0.015), x + len, r.range(-0.015, 0.01), r.range(0.012, 0.024), r.range(0.008, 0.02), { seed: r.next() * 10, dens: r.range(0.55, 0.85), dry: r.range(0.3, 0.7), wet: 0.3 }, 6);
    x += len + r.range(-0.2, 0.3);
  }
  // floor perspective strokes and grass
  for (let i = 0; i < 26; i++) {
    const y = -r.range(0.15, 1.8);
    const xx = r.range(-12, 12);
    const len = r.range(0.4, 1.6) * (1 + -y * 0.5);
    near.line(xx, y, xx + len, y + r.range(-0.02, 0.02), 0.01 + -y * 0.008, 0.006, { seed: r.next() * 10, dens: r.range(0.12, 0.3), dry: 0.7 }, 4);
  }
  for (let i = 0; i < 26; i++) {
    const xx = r.range(-12, 12);
    grass(near, xx, r.range(0.5, 0.85), r, r.range(0.18, 0.32));
  }
  for (let i = 0; i < 14; i++) {
    const xx = r.range(-12, 12), y = -r.range(0.02, 0.6);
    near.line(xx, y, xx + r.range(0.04, 0.09), y + r.range(-0.01, 0.02), 0.022, 0.02, { seed: r.next() * 10, dens: r.range(0.4, 0.75), wet: 0.8 }, 3);
  }
  mid.end(); near.end();
  return { mid, near };
}
