// Where the ceilings have given way. One deterministic list shared by the ceiling mesh (it sags round each hole),
// the ceiling shader (it opens the hole and stains the plaster round it), the hole kit piece (the torn rim, the lath,
// the joists, what still hangs) and the debris (what came down lies under it).
import { ROOMS, PROPS } from './layout.js';

const COUNT = { lobby: 2, ballroom: 3, dining: 2, lounge: 1, gallery: 3, suite5: 1, suite6: 1, suite7: 1, writing: 1, office: 1,
  cloak: 1, porters: 1, phone: 1, kitchen: 1, service: 1, laundry: 1, bath5: 1 };

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// { k room, x, z, r radius, sag depth of the belly round it, v kit variant }
export const HOLES = [];
// bellied plaster with no hole yet
export const SAGS = [];

ROOMS.forEach((room, k) => {
  const R = rng(4049 + k * 131);
  const [x0, z0, x1, z1] = room.r;
  const n = COUNT[room.id] || 0;
  const avoid = PROPS.filter(p => p.t === 'chandelier').map(p => [p.p[0], p.p[1]]);
  avoid.push([(x0 + x1) / 2, (z0 + z1) / 2]);   // the rose in the middle of the room
  let tries = 0;
  while (HOLES.filter(h => h.k === k).length < n && tries++ < 60) {
    const big = room.h > 4;
    const r = (big ? 0.45 : 0.3) + R() * (big ? 0.45 : 0.25);
    const m = r + 0.7;
    if (x1 - x0 < 2 * m || z1 - z0 < 2 * m) break;
    const x = x0 + m + R() * (x1 - x0 - 2 * m), z = z0 + m + R() * (z1 - z0 - 2 * m);
    if (avoid.some(([ax, az]) => Math.hypot(ax - x, az - z) < r + 1.0)) continue;
    if (HOLES.some(h => h.k === k && Math.hypot(h.x - x, h.z - z) < h.r + r + 1.2)) continue;
    HOLES.push({ k, x, z, r, sag: 0.05 + R() * (big ? 0.14 : 0.08), v: Math.floor(R() * 3) });
  }
  const ns = room.h > 4 ? 2 : (n ? 1 : 0);
  for (let i = 0; i < ns; i++) {
    const x = x0 + 1 + R() * (x1 - x0 - 2), z = z0 + 1 + R() * (z1 - z0 - 2);
    if (x1 - x0 < 2.5 || z1 - z0 < 2.5) break;
    if (avoid.some(([ax, az]) => Math.hypot(ax - x, az - z) < 1.6)) continue;
    if (HOLES.some(h => h.k === k && Math.hypot(h.x - x, h.z - z) < h.r * 1.6 + 2.2)) continue;
    SAGS.push({ k, x, z, R: 0.8 + R() * 1.2, d: 0.04 + R() * 0.07 });
  }
});

// How far the ceiling of room k hangs below its line at (x, z).
export function sagAt(k, x, z) {
  let s = 0;
  for (const h of HOLES) {
    if (h.k !== k) continue;
    // flat across the hole and its rim (so the torn edge sits true on it), easing out to the ceiling line
    const d = Math.hypot(x - h.x, z - h.z);
    const e = Math.max(0, d - h.r * 1.45);
    s += h.sag * Math.exp(-(e * e) / (h.r * h.r * 1.6));
  }
  for (const g of SAGS) {
    if (g.k !== k) continue;
    const d = Math.hypot(x - g.x, z - g.z) / g.R;
    s += g.d * Math.exp(-d * d * 2.0);
  }
  return s;
}
