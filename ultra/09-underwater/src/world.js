// World layout: where the wreck, forests, reefs, materials, air and creature homes are.
// Pure data, deterministic from a seed, built once at load.
import { field, dropTo, castToWall, axisX, axisZ, wallR, Z_SCALE, VENTS, LANTERN, floorH, gradient } from './field.js';
import { makeRng, clamp } from './util.js';

export const W = {
  wreck: null, spawn: null,
  kelp: [], reef: [], rocks: [], sponges: [], grass: [], eelColonies: [], skateSpots: [],
  nodes: [], air: [], homes: { glint: [], hatch: [], jelly: [], moon: [], lancer: [], chain: [], angler: [], crawler: [] },
  wallSpots: [], glassSponges: [], tubeWorms: [],
};

const g = { x: 0, y: 0, z: 0 };
function shelfPoint(th, rho) {
  const x = axisX(-35) + Math.cos(th) * rho;
  const z = axisZ(-35) + Math.sin(th) * rho * Z_SCALE;
  const y = dropTo(x, z, -12, -70);
  if (y == null) return null;
  gradient(field, x, y, z, g);
  return { x, y, z, nx: g.x, ny: g.y, nz: g.z };
}
function ledgePoint(th, rho, yFrom) {
  const x = axisX(yFrom) + Math.cos(th) * rho;
  const z = axisZ(yFrom) + Math.sin(th) * rho * Z_SCALE;
  const y = dropTo(x, z, yFrom, yFrom - 40);
  if (y == null) return null;
  gradient(field, x, y, z, g);
  return { x, y, z, nx: g.x, ny: g.y, nz: g.z };
}
function wallPoint(th, y) {
  const o = { x: 0, y: 0, z: 0 };
  if (!castToWall(th, y, o)) return null;
  gradient(field, o.x, o.y, o.z, g);
  return { x: o.x, y: o.y, z: o.z, nx: g.x, ny: g.y, nz: g.z };
}
function floorPoint(x, z) {
  const y = dropTo(x, z, -300, -390);
  if (y == null) return null;
  gradient(field, x, y, z, g);
  return { x, y, z, nx: g.x, ny: g.y, nz: g.z };
}
// an angle biased toward the wreck side of the trench
function nearTheta(rng, spread) { return (rng() - 0.5) * 2 * spread * (0.4 + 0.6 * rng()); }

export function buildWorld() {
  const rng = makeRng(2024);
  // ---- wreck and spawn ----
  const wp = shelfPoint(0.02, 84);
  W.wreck = { x: wp.x, y: wp.y, z: wp.z, rot: Math.PI * 0.08 };
  W.spawn = { x: wp.x - 7, y: wp.y + 5.5, z: wp.z + 6, yaw: Math.PI / 2 + 0.15 };
  W.air.push({ x: wp.x + 1, y: wp.y + 3, z: wp.z + 1, r: 6.5, kind: 'wreck', amount: 0, cd: 0 });

  // ---- kelp forest ----
  for (let i = 0; i < 520 && W.kelp.length < 230; i++) {
    const th = 0.28 + rng() * 0.78, rho = 70 + rng() * 75;
    // clumps: reject by noise
    const cl = Math.sin(th * 23.0) * Math.cos(rho * 0.21) + rng() * 0.9;
    if (cl < 0.15) continue;
    const p = shelfPoint(th, rho);
    if (!p || p.ny < 0.75) continue;
    W.kelp.push({ ...p, h: 11 + rng() * 14, ph: rng() * 6.28, s: 0.8 + rng() * 0.5 });
  }
  // ---- coral reef ----
  for (let i = 0; i < 900 && W.reef.length < 360; i++) {
    const th = -0.25 - rng() * 0.85, rho = 66 + rng() * 64;
    const cl = Math.sin(th * 17.0 + 1) * Math.cos(rho * 0.17) + rng();
    if (cl < 0.2) continue;
    const p = shelfPoint(th, rho);
    if (!p || p.ny < 0.55) continue;
    W.reef.push({ ...p, type: rng.int(0, 4), s: 0.6 + rng() * 1.1, rot: rng() * 6.28, hue: rng() });
  }
  // a few coral clumps near the wreck to frame it
  for (let i = 0; i < 26; i++) {
    const p = shelfPoint(rng.range(-0.25, 0.3), rng.range(72, 110));
    if (p && p.ny > 0.6) W.reef.push({ ...p, type: rng.int(0, 4), s: 0.5 + rng() * 0.7, rot: rng() * 6.28, hue: rng() });
  }
  // ---- rocks everywhere on the shelf, sparser further out ----
  for (let i = 0; i < 140; i++) {
    const th = rng() * Math.PI * 2, rho = 66 + Math.pow(rng(), 1.5) * 110;
    const p = shelfPoint(th, rho);
    if (p) W.rocks.push({ ...p, s: 1 + rng() * 3.2, rot: rng() * 6.28, kind: 0 });
  }
  // sea grass meadows on the sand
  for (let i = 0; i < 2600 && W.grass.length < 1300; i++) {
    const th = -0.35 + rng() * 0.9, rho = 74 + rng() * 80;
    const m = Math.sin(th * 9 + 2) * Math.sin(rho * 0.11);
    if (m < 0.25 + rng() * 0.3) continue;
    const p = shelfPoint(th, rho);
    if (!p || p.ny < 0.8) continue;
    W.grass.push({ ...p, h: 0.6 + rng() * 0.9, rot: rng() * 6.28 });
  }
  // ---- garden eel colonies on open sand ----
  for (const [th, rho] of [[0.1, 104], [-0.16, 128], [0.2, 152]]) {
    const c = shelfPoint(th, rho);
    const col = { x: c.x, y: c.y, z: c.z, eels: [] };
    for (let k = 0; k < 34; k++) {
      const a = rng() * 6.28, r = Math.sqrt(rng()) * 7.5;
      const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r;
      const y = dropTo(x, z, c.y + 6, c.y - 8);
      if (y != null) col.eels.push({ x, y, z });
    }
    W.eelColonies.push(col);
  }
  // sand skate resting spots
  for (let i = 0; i < 24; i++) {
    const p = shelfPoint(rng.range(-0.4, 0.35), rng.range(80, 160));
    if (p && p.ny > 0.85) W.skateSpots.push(p);
  }

  // ---- materials ----
  const addNode = (type, p, lift = 0.25) => {
    if (!p) return;
    W.nodes.push({ type, x: p.x + p.nx * lift, y: p.y + p.ny * lift, z: p.z + p.nz * lift, nx: p.nx, ny: p.ny, nz: p.nz, alive: true, t: 0, rot: rng() * 6.28 });
  };
  for (let i = 0; i < 13; i++) {
    const a = rng() * 6.28, r = 7 + rng() * 26;
    const x = W.wreck.x + Math.cos(a) * r - 4, z = W.wreck.z + Math.sin(a) * r;
    const y = dropTo(x, z, -14, -70);
    if (y != null) { gradient(field, x, y, z, g); addNode('scrap', { x, y, z, nx: g.x, ny: g.y, nz: g.z }); }
  }
  for (let i = 0; i < 5; i++) addNode('scrap', ledgePoint(nearTheta(rng, 0.5), 54 + rng() * 4, -100));
  // kelp bulbs at the feet of kelp
  const near = (o) => Math.hypot(o.x - W.wreck.x, o.z - W.wreck.z);
  const kelpIdx = W.kelp.map((k, i) => i).sort((a, b) => near(W.kelp[a]) - near(W.kelp[b]) + (rng() - 0.5) * 60).filter((i, j) => j % 2 === 0).slice(0, 15);
  for (const i of kelpIdx) { const k = W.kelp[i]; addNode('kelp', { x: k.x + 0.7, y: k.y, z: k.z, nx: 0, ny: 1, nz: 0 }, 0.4); k.bulb = true; }
  // shells on the reef
  const reefIdx = W.reef.map((k, i) => i).sort((a, b) => near(W.reef[a]) - near(W.reef[b]) + (rng() - 0.5) * 60).filter((i, j) => j % 3 === 0).slice(0, 13);
  for (const i of reefIdx) { const c = W.reef[i]; addNode('shell', shelfPoint(Math.atan2((c.z - axisZ(-35)) / Z_SCALE, c.x - axisX(-35)) + 0.012, Math.hypot(c.x - axisX(-35), (c.z - axisZ(-35)) / Z_SCALE) + 1.6)); }
  for (let i = 0; i < 4; i++) addNode('shell', ledgePoint(nearTheta(rng, 1.0), 53 + rng() * 6, -100));
  // glow gel on twilight walls and ledges
  for (let i = 0; i < 18; i++) {
    const th = nearTheta(rng, 1.6) + (i % 4 === 0 ? Math.PI : 0);
    const y = -118 - rng() * 68;
    addNode('glow', wallPoint(th, y), 0.3);
  }
  // nodules on midnight walls and the floor
  for (let i = 0; i < 16; i++) {
    const th = nearTheta(rng, 1.8) + (i % 4 === 0 ? Math.PI : 0);
    const y = -205 - rng() * 78;
    addNode('nodule', wallPoint(th, y), 0.3);
  }
  for (let i = 0; i < 5; i++) {
    const a = rng() * 6.28, r = 20 + rng() * 25;
    addNode('nodule', floorPoint(LANTERN.x + Math.cos(a) * r, LANTERN.z + Math.sin(a) * r * 1.3), 0.3);
  }

  // ---- air ----
  for (let i = 0; i < 5; i++) {
    const k = W.kelp[Math.floor(rng() * W.kelp.length)];
    W.air.push({ x: k.x, y: k.y + 4 + rng() * 4, z: k.z, r: 2.6, kind: 'pod', amount: 20, cd: 0 });
  }
  const vent = (p, kind = 'vent') => { if (p) W.air.push({ x: p.x, y: p.y, z: p.z, r: 3.6, kind, amount: 0, cd: 0, h: 14 }); };
  vent(ledgePoint(0.25, 55, -100)); vent(ledgePoint(2.4, 55, -100)); vent(ledgePoint(-2.0, 55, -100));
  vent(ledgePoint(-0.6, 45.5, -146));
  vent(ledgePoint(0.15, 41, -186)); vent(ledgePoint(2.2, 41, -186)); vent(ledgePoint(-2.4, 41, -186));
  vent(ledgePoint(0.9, 31.5, -234));
  for (const v of VENTS) { const p = floorPoint(v.x, v.z); if (p) { v.y = p.y; vent(p, 'hot'); } }

  // ---- creature homes ----
  for (const [th, rho, y] of [[0.5, 95, -20], [-0.55, 92, -22], [0.05, 100, -18], [-0.1, 70, -32], [0.75, 120, -18], [-0.8, 115, -20]]) {
    W.homes.glint.push({ x: axisX(-35) + Math.cos(th) * rho, y, z: axisZ(-35) + Math.sin(th) * rho * Z_SCALE });
  }
  for (let i = 0; i < 4; i++) {
    const th = (i / 4) * 6.28 + 0.3, y = -122 - i * 12;
    const r = wallR(y) * 0.55;
    W.homes.hatch.push({ x: axisX(y) + Math.cos(th) * r, y, z: axisZ(y) + Math.sin(th) * r * Z_SCALE });
  }
  // wall spots for anglers and crawlers on the cavern floor
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * 6.28 + 0.4, r = 18 + (i % 2) * 14;
    const p = floorPoint(LANTERN.x + Math.cos(a) * r, LANTERN.z + Math.sin(a) * r * 1.3);
    if (p) W.homes.angler.push(p);
  }
  // glass sponges and tube worms on the hadal floor
  for (let i = 0; i < 70; i++) {
    const a = rng() * 6.28, r = 12 + Math.pow(rng(), 0.7) * 58;
    const p = floorPoint(LANTERN.x + Math.cos(a) * r, LANTERN.z + Math.sin(a) * r * 1.25);
    if (p && p.ny > 0.6) W.glassSponges.push({ ...p, s: 0.7 + rng() * 1.6, rot: rng() * 6.28 });
  }
  for (const v of VENTS) {
    for (let k = 0; k < 22; k++) {
      const a = rng() * 6.28, r = 3 + rng() * 6;
      const p = floorPoint(v.x + Math.cos(a) * r, v.z + Math.sin(a) * r);
      if (p) W.tubeWorms.push({ ...p, s: 0.7 + rng() * 0.6, rot: rng() * 6.28, ph: rng() * 6.28 });
    }
  }
  // sponges and sea pens on twilight and midnight ledges
  for (let i = 0; i < 160; i++) {
    const band = i % 4;
    const th = rng() * 6.28;
    let p = null;
    if (band === 0) p = ledgePoint(th, 52 + rng() * 7, -100);
    else if (band === 1) p = ledgePoint(th, 44 + rng() * 3, -146);
    else if (band === 2) p = ledgePoint(th, 38 + rng() * 6, -186);
    else p = wallPoint(th, -120 - rng() * 150);
    if (p && (band === 3 || p.ny > 0.5)) W.sponges.push({ ...p, s: 0.6 + rng() * 1.3, rot: rng() * 6.28, type: rng.int(0, 2), deep: p.y < -192 ? 1 : 0 });
  }
  return W;
}
