// The living trench: thirteen species that school, hunt, hide, drift and watch,
// reacting to each other and to the diver. Pure simulation, no drawing.
import { fieldCheap, fieldBase, field, gradient, axisX, axisZ, wallR, Z_SCALE, LANTERN, floorH, VENTS } from './field.js';
import { W } from './world.js';
import { makeRng, clamp, noise3 } from './util.js';
import { isPhone } from './gfx.js';

const rng = makeRng(77);
const g3 = { x: 0, y: 0, z: 0 };
let G = null; // game state, set on update
let emitFn = () => {};
let hurtFn = () => {};
export function bindEco(emit, hurt) { emitFn = emit; hurtFn = hurt; }

// --------------------------------------------------------------------------
// Threats: a flat list rebuilt every tick that small fish run from.
const MAXT = 64;
const TH = { n: 0, x: new Float32Array(MAXT), y: new Float32Array(MAXT), z: new Float32Array(MAXT), r: new Float32Array(MAXT), k: new Float32Array(MAXT), lunge: new Uint8Array(MAXT) };
function addThreat(x, y, z, r, k, lunge) {
  if (TH.n >= MAXT) return;
  const i = TH.n++;
  TH.x[i] = x; TH.y[i] = y; TH.z[i] = z; TH.r[i] = r; TH.k[i] = k; TH.lunge[i] = lunge ? 1 : 0;
}

// Push a creature out of rock (sampling the cheap field) into its velocity.
function avoidRock(o, look, strength) {
  const px = o.x + o.vx * look, py = o.y + o.vy * look, pz = o.z + o.vz * look;
  const f = fieldCheap(px, py, pz);
  if (f > 4) return f;
  const e = 0.6;
  const gx = fieldCheap(px + e, py, pz) - fieldCheap(px - e, py, pz);
  const gy = fieldCheap(px, py + e, pz) - fieldCheap(px, py - e, pz);
  const gz = fieldCheap(px, py, pz + e) - fieldCheap(px, py, pz - e);
  const l = Math.hypot(gx, gy, gz) || 1;
  const k = (4 - f) * strength;
  o.vx += gx / l * k; o.vy += gy / l * k; o.vz += gz / l * k;
  return f;
}
function steerTo(o, tx, ty, tz, speed, rate, dt) {
  const dx = tx - o.x, dy = ty - o.y, dz = tz - o.z;
  const d = Math.hypot(dx, dy, dz) || 1;
  const k = Math.min(1, rate * dt);
  o.vx += (dx / d * speed - o.vx) * k;
  o.vy += (dy / d * speed - o.vy) * k;
  o.vz += (dz / d * speed - o.vz) * k;
  return d;
}
function integrate(o, dt) { o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt; }
function speedOf(o) { return Math.hypot(o.vx, o.vy, o.vz); }
function limitSpeed(o, max) {
  const s = speedOf(o);
  if (s > max) { const k = max / s; o.vx *= k; o.vy *= k; o.vz *= k; }
}
// random point inside the trench at depth y, a fraction of the way to the wall
function trenchPoint(y, frac, th) {
  const r = wallR(y) * frac;
  return { x: axisX(y) + Math.cos(th) * r, y, z: axisZ(y) + Math.sin(th) * r * Z_SCALE };
}

// --------------------------------------------------------------------------
// Schools (glintfish on the shelf, silver hatchets in the twilight)
class School {
  constructor(sp, home, n, opt) {
    this.sp = sp; this.home = home; this.n = n; this.opt = opt;
    this.p = new Float32Array(n * 3); this.v = new Float32Array(n * 3);
    this.alive = new Uint8Array(n); this.resp = new Float32Array(n); this.ph = new Float32Array(n);
    this.lead = { x: home.x, y: home.y, z: home.z, vx: 0, vy: 0, vz: 0, tx: home.x, ty: home.y, tz: home.z, t: 0 };
    this.cx = home.x; this.cy = home.y; this.cz = home.z; this.r = 6; this.panic = 0;
    this.id = School.count++;
    this.reset();
  }
  reset() {
    const h = this.home;
    this.lead.x = h.x; this.lead.y = h.y; this.lead.z = h.z; this.lead.t = 0;
    for (let i = 0; i < this.n; i++) {
      this.alive[i] = 1;
      this.p[i * 3] = h.x + (rng() - 0.5) * 8; this.p[i * 3 + 1] = h.y + (rng() - 0.5) * 3; this.p[i * 3 + 2] = h.z + (rng() - 0.5) * 8;
      this.v[i * 3] = (rng() - 0.5); this.v[i * 3 + 1] = 0; this.v[i * 3 + 2] = (rng() - 0.5);
      this.ph[i] = rng() * 6.28;
    }
  }
  update(dt, P) {
    const o = this.opt, L = this.lead, h = this.home;
    // leader wanders around home, stays off the rock and inside its depth band
    L.t -= dt;
    if (L.t <= 0) {
      L.t = 4 + rng() * 5;
      L.tx = h.x + (rng() - 0.5) * o.range * 2; L.tz = h.z + (rng() - 0.5) * o.range * 2;
      L.ty = h.y + (rng() - 0.5) * o.vrange;
    }
    steerTo(L, L.tx, L.ty, L.tz, o.cruise * 0.85, 0.8, dt);
    // the leader also shies from big threats so the whole school turns away
    for (let t = 0; t < TH.n; t++) {
      const dx = L.x - TH.x[t], dy = L.y - TH.y[t], dz = L.z - TH.z[t];
      const rr = TH.r[t] * 1.6;
      if (Math.abs(dx) > rr || Math.abs(dz) > rr || Math.abs(dy) > rr) continue;
      const d = Math.hypot(dx, dy, dz);
      if (d < rr && d > 0.01) { const k = (1 - d / rr) * TH.k[t] * 3 * dt; L.vx += dx / d * k * 4; L.vy += dy / d * k * 2; L.vz += dz / d * k * 4; }
    }
    avoidRock(L, 1.5, 0.5);
    if (L.y > -4) L.vy -= 2 * dt;
    integrate(L, dt);
    // centre and mean velocity
    let cx = 0, cy = 0, cz = 0, vx = 0, vy = 0, vz = 0, cnt = 0;
    const p = this.p, v = this.v, n = this.n;
    for (let i = 0; i < n; i++) {
      if (!this.alive[i]) continue;
      const k = i * 3;
      cx += p[k]; cy += p[k + 1]; cz += p[k + 2]; vx += v[k]; vy += v[k + 1]; vz += v[k + 2]; cnt++;
    }
    if (cnt) { cx /= cnt; cy /= cnt; cz /= cnt; vx /= cnt; vy /= cnt; vz /= cnt; }
    this.cx = cx; this.cy = cy; this.cz = cz;
    let rad = 0;
    this.panic = Math.max(0, this.panic - dt * 0.5);
    const sepR = o.sep, sepR2 = sepR * sepR;
    const tick = G.tick;
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      if (!this.alive[i]) {
        this.resp[i] -= dt;
        if (this.resp[i] <= 0) {
          this.alive[i] = 1;
          p[k] = L.x + (rng() - 0.5) * 6; p[k + 1] = L.y + (rng() - 0.5) * 2; p[k + 2] = L.z + (rng() - 0.5) * 6;
          v[k] = L.vx; v[k + 1] = 0; v[k + 2] = L.vz;
        }
        continue;
      }
      let ax = 0, ay = 0, az = 0;
      const px = p[k], py = p[k + 1], pz = p[k + 2];
      // cohesion toward the leader (and a little to the centre), alignment
      ax += (L.x - px) * o.coh + (cx - px) * o.coh * 0.5;
      ay += (L.y - py) * o.coh * 1.2 + (cy - py) * o.coh * 0.4;
      az += (L.z - pz) * o.coh + (cz - pz) * o.coh * 0.5;
      ax += (vx - v[k]) * o.ali; ay += (vy - v[k + 1]) * o.ali; az += (vz - v[k + 2]) * o.ali;
      // separation (school mates)
      for (let j = i + 1; j < n; j++) {
        const q = j * 3;
        const dx = px - p[q];
        if (dx > sepR || dx < -sepR) continue;
        const dy = py - p[q + 1], dz = pz - p[q + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < sepR2 && d2 > 1e-5) {
          const d = Math.sqrt(d2);
          const f = (sepR - d) / d * o.sepK;
          ax += dx * f; ay += dy * f; az += dz * f;
          v[q] -= dx * f * dt; v[q + 1] -= dy * f * dt; v[q + 2] -= dz * f * dt;
        }
      }
      // threats: flee, and flash outward when something lunges
      let fleeing = 0;
      for (let t = 0; t < TH.n; t++) {
        const dx = px - TH.x[t], dy = py - TH.y[t], dz = pz - TH.z[t];
        const r = TH.r[t];
        if (dx > r || dx < -r || dz > r || dz < -r || dy > r || dy < -r) continue;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= r * r) continue;
        const d = Math.sqrt(d2) + 0.01;
        const w = (1 - d / r);
        const f = w * w * TH.k[t] * (TH.lunge[t] ? 3 : 1) * 30 / d;
        ax += dx * f; ay += dy * f * 0.6; az += dz * f;
        fleeing = Math.max(fleeing, w * (TH.lunge[t] ? 1.5 : 1));
      }
      if (fleeing > 0.3) this.panic = Math.min(1, this.panic + dt * 2);
      // rock and surface
      if ((i + tick) % 6 === 0) {
        const f = fieldCheap(px + v[k] * 0.6, py + v[k + 1] * 0.6, pz + v[k + 2] * 0.6);
        if (f < 3) {
          const e = 0.8;
          const gx = fieldCheap(px + e, py, pz) - fieldCheap(px - e, py, pz);
          const gy = fieldCheap(px, py + e, pz) - fieldCheap(px, py - e, pz);
          const gz = fieldCheap(px, py, pz + e) - fieldCheap(px, py, pz - e);
          const l = Math.hypot(gx, gy, gz) || 1;
          const s = (3 - f) * 10;
          v[k] += gx / l * s * dt * 6; v[k + 1] += gy / l * s * dt * 6; v[k + 2] += gz / l * s * dt * 6;
        }
      }
      if (py > -3) ay -= (py + 3) * 3;
      v[k] += ax * dt; v[k + 1] += ay * dt; v[k + 2] += az * dt;
      // keep speed between cruise and burst
      const sp = Math.hypot(v[k], v[k + 1], v[k + 2]);
      const maxS = o.cruise + (o.burst - o.cruise) * Math.min(1, fleeing * 1.4 + this.panic * 0.4);
      const minS = o.cruise * 0.45;
      if (sp > maxS) { const s = maxS / sp; v[k] *= s; v[k + 1] *= s; v[k + 2] *= s; }
      else if (sp < minS && sp > 1e-4) { const s = minS / sp; v[k] *= s; v[k + 1] *= s; v[k + 2] *= s; }
      v[k + 1] *= 0.985;
      p[k] += v[k] * dt; p[k + 1] += v[k + 1] * dt; p[k + 2] += v[k + 2] * dt;
      this.ph[i] += dt * (6 + sp * 2.5);
      const dd = Math.abs(p[k] - cx) + Math.abs(p[k + 2] - cz);
      if (dd > rad) rad = dd;
    }
    this.r = rad + 2;
  }
  // nearest alive fish to a point (for predators)
  nearest(x, y, z, maxD) {
    let best = maxD * maxD, bi = -1;
    for (let i = 0; i < this.n; i++) {
      if (!this.alive[i]) continue;
      const k = i * 3;
      const d = (this.p[k] - x) ** 2 + (this.p[k + 1] - y) ** 2 + (this.p[k + 2] - z) ** 2;
      if (d < best) { best = d; bi = i; }
    }
    return bi;
  }
  eat(i) { this.alive[i] = 0; this.resp[i] = 18 + rng() * 12; this.panic = 1; }
}
School.count = 0;

// --------------------------------------------------------------------------
export const eco = {
  schools: [], glint: [], hatch: [], spears: [], eels: [], skates: [], puffs: [], rays: [], jellies: [],
  lancers: [], chains: [], levi: null, anglers: [], crawlers: [], current: { x: 0, y: 0, z: 0 },
  built: false, threat: 0,
};

const SP = { glint: 0, spear: 1, ribbon: 2, skate: 3, puff: 4, moon: 5, jelly: 6, hatch: 7, lancer: 8, chain: 9, levi: 10, angler: 11, crawler: 12, lantern: 99 };
export const SPECIES_ID = SP;

function build() {
  const nGlint = isPhone ? 34 : 42, nHatch = isPhone ? 30 : 38;
  for (const h of W.homes.glint) {
    const s = new School(SP.glint, h, nGlint, { cruise: 3.6, burst: 11, coh: 0.55, ali: 1.4, sep: 0.85, sepK: 7, range: 22, vrange: 8 });
    eco.schools.push(s); eco.glint.push(s);
  }
  for (const h of W.homes.hatch) {
    const s = new School(SP.hatch, h, nHatch, { cruise: 2.8, burst: 9, coh: 0.5, ali: 1.2, sep: 0.75, sepK: 6, range: 18, vrange: 14 });
    eco.schools.push(s); eco.hatch.push(s);
  }
  // spearjaws, each shadowing a shelf school
  for (let i = 0; i < 5; i++) eco.spears.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, school: eco.glint[i % eco.glint.length], state: 0, t: 0, prey: -1, aggro: 0, biteCd: 0, ph: rng() * 6, sz: 1 + rng() * 0.25 });
  // ribbon eels
  for (let c = 0; c < W.eelColonies.length; c++) {
    for (const e of W.eelColonies[c].eels) eco.eels.push({ x: e.x, y: e.y, z: e.z, ext: 1, tgt: 1, hide: 0, lx: 0, lz: 0, ph: rng() * 6.28, col: c, h: 0.9 + rng() * 0.5 });
  }
  for (let i = 0; i < 7; i++) eco.skates.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, state: 0, t: 0, spot: null, bury: 1, flap: rng() * 6, yaw: rng() * 6.28 });
  const reefHome = W.reef.length ? W.reef : [W.wreck];
  for (let i = 0; i < 9; i++) {
    const h = reefHome[Math.floor(rng() * reefHome.length)];
    eco.puffs.push({ hx: h.x, hy: h.y + 2.5, hz: h.z, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, state: 0, t: 0, puff: 0, orbit: rng() * 6.28, ph: rng() * 6, look: 0 });
  }
  for (let i = 0; i < 4; i++) {
    const y = -122 - i * 11;
    eco.rays.push({ hy: y, hth: i * 1.6, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, state: 0, t: 0, ang: i * 1.6, flap: rng() * 6, roll: 0, side: i % 2 ? 1 : -1, loop: 0 });
  }
  const nJ = isPhone ? 30 : 42;
  for (let i = 0; i < nJ; i++) eco.jellies.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ph: rng(), rate: 0.35 + rng() * 0.3, glow: 0, sting: 0, s: 0.7 + rng() * 0.7, top: 0, bot: 0, hue: rng(), tilt: 0 });
  for (let i = 0; i < 9; i++) {
    const nodes = new Float32Array(16 * 3);
    eco.lancers.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, state: 0, t: 0, cd: 0, tx: 0, ty: 0, tz: 0, nodes, ph: rng() * 6, circ: rng() * 6, sz: 0.9 + rng() * 0.3, eye: 0 });
  }
  for (let i = 0; i < 5; i++) eco.chains.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, nodes: new Float32Array(26 * 3), wave: -1, cd: 0, ph: rng() * 6, t: 0 });
  eco.levi = { s: 0.12, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, nodes: new Float32Array(44 * 3), speed: 7, notice: 0, lookX: 0, lookY: 0, lookZ: 0, moanT: 6, eye: 0, mode: 0, ex: 0, ey: 0, ez: 0 };
  for (const h of W.homes.angler) eco.anglers.push({ hx: h.x, hy: h.y + 1.1, hz: h.z, x: h.x, y: h.y + 1.1, z: h.z, vx: 0, vy: 0, vz: 0, state: 0, t: 0, cd: 0, yaw: rng() * 6.28, jaw: 0, blink: rng() * 3 });
  for (let i = 0; i < (isPhone ? 26 : 34); i++) eco.crawlers.push({ x: 0, y: 0, z: 0, yaw: rng() * 6.28, sp: 0, state: 0, t: 0, alive: 1, resp: 0, ph: rng() * 6, s: 0.7 + rng() * 0.6 });
  eco.built = true;
}

let runSeed = 1;
eco.reset = function () {
  if (!eco.built) build();
  // every dive plays out a little differently
  rng.seed((runSeed++ * 2654435761 + Math.floor(Math.random() * 1e6)) >>> 0);
  for (const s of eco.schools) s.reset();
  for (const s of eco.spears) {
    const h = s.school.home;
    s.x = h.x + 12; s.y = h.y - 1; s.z = h.z; s.vx = 0; s.vy = 0; s.vz = 0; s.state = 0; s.t = 3 + rng() * 4; s.biteCd = 0; s.aggro = 0;
  }
  for (const e of eco.eels) { e.ext = 1; e.tgt = 1; e.hide = 0; }
  const spots = W.skateSpots;
  eco.skates.forEach((k, i) => { const s = spots[(i * 3) % spots.length]; k.spot = s; k.x = s.x; k.y = s.y + 0.15; k.z = s.z; k.state = 0; k.bury = 1; k.vx = k.vy = k.vz = 0; });
  for (const p of eco.puffs) { p.x = p.hx; p.y = p.hy; p.z = p.hz; p.state = 0; p.puff = 0; p.vx = p.vy = p.vz = 0; }
  for (const r of eco.rays) { const p = trenchPoint(r.hy, 0.55, r.hth); r.x = p.x; r.y = p.y; r.z = p.z; r.ang = r.hth; r.state = 0; r.vx = r.vy = r.vz = 0; }
  for (const j of eco.jellies) {
    const deep = rng() < 0.3;
    j.top = deep ? -196 : -110; j.bot = deep ? -262 : -186;
    const y = j.top + (j.bot - j.top) * rng();
    const p = trenchPoint(y, 0.2 + rng() * 0.7, rng() * 6.28);
    j.x = p.x; j.y = p.y; j.z = p.z; j.vx = j.vy = j.vz = 0; j.sting = 0;
  }
  eco.lancers.forEach((l, i) => {
    const y = -206 - (i % 7) * 11 - rng() * 6, p = trenchPoint(y, 0.4 + rng() * 0.4, i * 1.9 + rng());
    l.x = p.x; l.y = p.y; l.z = p.z; l.vx = l.vy = l.vz = 0; l.state = 0; l.t = 0; l.cd = 0;
    for (let k = 0; k < 16; k++) { l.nodes[k * 3] = l.x; l.nodes[k * 3 + 1] = l.y + k * 0.5; l.nodes[k * 3 + 2] = l.z; }
  });
  eco.chains.forEach((c, i) => {
    const y = -212 - i * 14, p = trenchPoint(y, 0.4, i * 2.4 + 1);
    c.x = p.x; c.y = p.y; c.z = p.z; c.vx = c.vy = c.vz = 0; c.wave = -1;
    for (let k = 0; k < 26; k++) { c.nodes[k * 3] = c.x; c.nodes[k * 3 + 1] = c.y - k * 0.7; c.nodes[k * 3 + 2] = c.z; }
  });
  const L = eco.levi;
  L.s = 0.12; L.mode = 0; L.notice = 0; L.moanT = 8;
  leviPath(L.s, L);
  for (let k = 0; k < 44; k++) { L.nodes[k * 3] = L.x; L.nodes[k * 3 + 1] = L.y + k * 2.2; L.nodes[k * 3 + 2] = L.z; }
  for (const a of eco.anglers) { a.x = a.hx; a.y = a.hy; a.z = a.hz; a.state = 0; a.cd = 0; a.jaw = 0; }
  for (const c of eco.crawlers) spawnCrawler(c);
};

function spawnCrawler(c) {
  const a = rng() * 6.28, r = 10 + rng() * 50;
  c.x = LANTERN.x + Math.cos(a) * r; c.z = LANTERN.z + Math.sin(a) * r * 1.2;
  c.y = floorH(c.x, c.z); c.alive = 1; c.state = 0;
}

// The leviathan's loop: four turns of a helix that rises and falls between twilight and the cavern.
const lp = { x: 0, y: 0, z: 0 };
function leviPath(s, out) {
  const y = -150 - 158 * (0.5 - 0.5 * Math.cos(s * Math.PI * 2));
  const th = s * Math.PI * 2 * 4 + 0.6;
  const r = wallR(y) * (y < -270 ? 0.35 : 0.52);
  out.x = axisX(y) + Math.cos(th) * r;
  out.y = y;
  out.z = axisZ(y) + Math.sin(th) * r * Z_SCALE;
  return out;
}

// --------------------------------------------------------------------------
function buildThreats(P) {
  TH.n = 0;
  if (P) {
    const r = 3.6 + Math.min(P.speed, 12) * 0.45;
    addThreat(P.x, P.y, P.z, r, 1.2, P.dashT > 0);
  }
  for (const s of eco.spears) addThreat(s.x, s.y, s.z, s.state === 2 ? 9 : 5.5, 2.2, s.state === 2);
  for (const l of eco.lancers) addThreat(l.x, l.y, l.z, l.state === 3 ? 10 : 6, 2.5, l.state === 3);
  for (const a of eco.anglers) if (a.state >= 1) addThreat(a.x, a.y, a.z, 6, 3, true);
  const L = eco.levi;
  addThreat(L.x, L.y, L.z, 26, 4, false);
  for (let k = 8; k < 44; k += 9) addThreat(L.nodes[k * 3], L.nodes[k * 3 + 1], L.nodes[k * 3 + 2], 13, 3, false);
}

function dist3(a, x, y, z) { return Math.hypot(a.x - x, a.y - y, a.z - z); }

// ---- spearjaw: shadows a school, stalks one fish, lunges ----
function updateSpears(dt, P) {
  for (const s of eco.spears) {
    const sch = s.school;
    s.t -= dt; s.biteCd -= dt;
    s.ph += dt * (3 + speedOf(s) * 1.2);
    const dp = P ? dist3(s, P.x, P.y, P.z) : 999;
    if (P && dp < 4 && s.state !== 4 && s.state !== 5) { s.aggro += dt; } else s.aggro = Math.max(0, s.aggro - dt * 0.5);
    if (P && s.aggro > 1.3 && s.biteCd <= 0) { s.state = 4; s.t = 0.8; s.aggro = 0; emitFn('spearTurn', { x: s.x, y: s.y, z: s.z }); }
    switch (s.state) {
      case 0: { // cruise near the school
        const a = G.time * 0.3 + s.ph * 0.1;
        steerTo(s, sch.cx + Math.cos(a) * 14, sch.cy - 1 + Math.sin(a * 0.7) * 2, sch.cz + Math.sin(a) * 14, 3.2, 1.2, dt);
        if (s.t <= 0) { s.prey = sch.nearest(s.x, s.y, s.z, 30); if (s.prey >= 0) { s.state = 1; s.t = 7; } else s.t = 2; }
        break;
      }
      case 1: { // stalk
        if (!sch.alive[s.prey] || s.t <= 0) { s.state = 0; s.t = 3; break; }
        const k = s.prey * 3;
        const d = steerTo(s, sch.p[k], sch.p[k + 1], sch.p[k + 2], 5.2, 1.6, dt);
        if (d < 6.5) { s.state = 2; s.t = 0.75; emitFn('lunge', { x: s.x, y: s.y, z: s.z }); }
        break;
      }
      case 2: { // lunge
        if (!sch.alive[s.prey]) { s.state = 3; s.t = 2.5; break; }
        const k = s.prey * 3;
        const d = steerTo(s, sch.p[k] + sch.v[k] * 0.2, sch.p[k + 1], sch.p[k + 2] + sch.v[k + 2] * 0.2, 15, 6, dt);
        if (d < 1.2) { sch.eat(s.prey); s.state = 3; s.t = 3; emitFn('eat', { x: s.x, y: s.y, z: s.z }); }
        else if (s.t <= 0) { s.state = 3; s.t = 2; }
        break;
      }
      case 3: { // rest, glide
        s.vx *= Math.exp(-1.2 * dt); s.vy *= Math.exp(-1.2 * dt); s.vz *= Math.exp(-1.2 * dt);
        if (speedOf(s) < 1.5) steerTo(s, sch.cx, sch.cy, sch.cz, 1.6, 0.6, dt);
        if (s.t <= 0) { s.state = 0; s.t = 3 + rng() * 5; }
        break;
      }
      case 4: { // turn on the diver
        if (!P) { s.state = 0; break; }
        const d = steerTo(s, P.x, P.y, P.z, s.t > 0.4 ? 3 : 13, 5, dt);
        if (d < 1.5) { hurtFn(9, 'bite', s.x, s.y, s.z); s.biteCd = 7; s.state = 5; s.t = 2.5; emitFn('bite', { x: s.x, y: s.y, z: s.z }); }
        else if (s.t <= 0) { s.state = 5; s.t = 1.5; s.biteCd = 4; }
        break;
      }
      case 5: { // swim off
        if (P) { const d = dist3(s, P.x, P.y, P.z) || 1; s.vx += (s.x - P.x) / d * 10 * dt; s.vz += (s.z - P.z) / d * 10 * dt; }
        if (s.t <= 0) { s.state = 0; s.t = 4; }
        break;
      }
      default: break;
    }
    avoidRock(s, 1.2, 1.5);
    if (s.y > -4) s.vy -= 3 * dt;
    limitSpeed(s, 16);
    integrate(s, dt);
  }
}

// ---- ribbon eels: sink into their burrows as you pass ----
function updateEels(dt, P) {
  for (const e of eco.eels) {
    let threatD = 99;
    if (P) {
      const dx = P.x - e.x, dz = P.z - e.z, dy = (P.y - e.y) * 0.8;
      threatD = Math.sqrt(dx * dx + dy * dy + dz * dz) - Math.min(P.speed, 10) * 0.35;
      if (threatD < 16 && e.ext > 0.4) {
        const d = Math.hypot(dx, dz) || 1;
        e.lx += (dx / d * 0.5 - e.lx) * dt * 2; e.lz += (dz / d * 0.5 - e.lz) * dt * 2;
      } else { e.lx *= 1 - dt; e.lz *= 1 - dt; }
    }
    for (const s of eco.spears) { const d = dist3(s, e.x, e.y, e.z); if (d < threatD) threatD = d + 1.5; }
    for (const k of eco.skates) { if (k.state !== 0) { const d = dist3(k, e.x, e.y, e.z); if (d < threatD) threatD = d + 2; } }
    if (threatD < 7.5) { e.tgt = 0; e.hide = 2.5 + rng() * 2.5; }
    else if (e.hide > 0) { e.hide -= dt; if (e.hide <= 0) e.tgt = 1; }
    if (e.tgt < e.ext) { const was = e.ext; e.ext = Math.max(e.tgt, e.ext - dt * 5.5); if (was > 0.8 && e.ext <= 0.8 && rng() < 0.15) emitFn('eelHide', { x: e.x, y: e.y, z: e.z }); }
    else e.ext = Math.min(e.tgt, e.ext + dt * 0.45);
    e.ph += dt * 1.6;
  }
}

// ---- sand skates: buried flat, bolt when found ----
function updateSkates(dt, P) {
  for (const k of eco.skates) {
    k.flap += dt * (k.state === 1 ? 9 : k.state === 2 ? 4 : 1);
    k.t -= dt;
    if (k.state === 0) {
      k.bury = Math.min(1, k.bury + dt * 0.6);
      if (P) {
        const d = dist3(k, P.x, P.y, P.z);
        if (d < 5.5 + Math.min(P.speed, 10) * 0.35) {
          k.state = 1; k.t = 1.3; k.bury = 0;
          const dx = k.x - P.x, dz = k.z - P.z, l = Math.hypot(dx, dz) || 1;
          k.vx = dx / l * 9; k.vz = dz / l * 9; k.vy = 3.5;
          emitFn('sandPuff', { x: k.x, y: k.y, z: k.z, big: 1 });
        }
      }
    } else if (k.state === 1) {
      k.vy -= 4 * dt;
      if (k.t <= 0) {
        // choose a far resting spot
        let best = null, bd = -1;
        for (let i = 0; i < 5; i++) {
          const s = W.skateSpots[Math.floor(rng() * W.skateSpots.length)];
          const d = P ? Math.hypot(s.x - P.x, s.z - P.z) : 10;
          if (d > bd && Math.hypot(s.x - k.x, s.z - k.z) < 45) { bd = d; best = s; }
        }
        k.spot = best || k.spot; k.state = 2; k.t = 12;
      }
    } else if (k.state === 2) {
      const d = steerTo(k, k.spot.x, k.spot.y + 1.2, k.spot.z, 4.2, 1.2, dt);
      if (d < 1.6 || k.t <= 0) { k.state = 3; k.t = 1.6; }
    } else if (k.state === 3) {
      k.vx *= Math.exp(-3 * dt); k.vz *= Math.exp(-3 * dt); k.vy = (k.spot.y + 0.15 - k.y) * 2;
      k.bury = Math.min(1, k.bury + dt * 0.5);
      if (k.t <= 0) { k.state = 0; emitFn('sandPuff', { x: k.x, y: k.y, z: k.z, big: 0 }); }
    }
    if (k.state !== 0) {
      const hl = Math.hypot(k.vx, k.vz);
      if (hl > 0.4) { const ty = Math.atan2(k.vx, k.vz); let dy = ty - k.yaw; while (dy > Math.PI) dy -= 6.283; while (dy < -Math.PI) dy += 6.283; k.yaw += dy * Math.min(1, dt * 4); }
      avoidRock(k, 0.5, 1.2);
      integrate(k, dt);
    } else { k.vx = k.vy = k.vz = 0; }
  }
}

// ---- pufflings: curious, orbit the diver, puff up when startled ----
function updatePuffs(dt, P) {
  for (const p of eco.puffs) {
    p.t -= dt; p.ph += dt * 5;
    p.puff = p.state === 2 ? Math.min(1, p.puff + dt * 5) : Math.max(0, p.puff - dt * 0.6);
    let threat = null;
    for (const s of eco.spears) if (dist3(s, p.x, p.y, p.z) < 7) threat = s;
    const dpl = P ? dist3(p, P.x, P.y, P.z) : 99;
    if (P && p.state !== 2 && dpl < 4.5) {
      const rel = ((P.vx) * (p.x - P.x) + (P.vy) * (p.y - P.y) + (P.vz) * (p.z - P.z)) / (dpl || 1);
      if (rel > 5 || P.dashT > 0) threat = P;
    }
    if (threat && p.state !== 2) { p.state = 2; p.t = 3.5; p.fx = threat.x; p.fy = threat.y; p.fz = threat.z; emitFn('puff', { x: p.x, y: p.y, z: p.z }); }
    if (p.state === 2) {
      const dx = p.x - p.fx, dy = p.y - p.fy, dz = p.z - p.fz, l = Math.hypot(dx, dy, dz) || 1;
      steerTo(p, p.x + dx / l * 5, p.y + dy / l * 2, p.z + dz / l * 5, 2.6 * (1 - p.puff * 0.5) + 0.8, 2, dt);
      if (p.t <= 0) p.state = 0;
    } else if (P && dpl < 24 && p.state !== 2) {
      p.state = 1;
      p.orbit += dt * 0.5;
      const r = 3.4;
      steerTo(p, P.x + Math.cos(p.orbit) * r, P.y + 0.9 + Math.sin(p.orbit * 1.7) * 0.6, P.z + Math.sin(p.orbit) * r, 3.4 + Math.min(P.speed, 9) * 0.6, 1.8, dt);
    } else {
      p.state = 0;
      if (p.t <= 0) { p.t = 3 + rng() * 3; p.tx = p.hx + (rng() - 0.5) * 8; p.ty = p.hy + rng() * 2; p.tz = p.hz + (rng() - 0.5) * 8; }
      if (p.tx !== undefined) steerTo(p, p.tx, p.ty, p.tz, 1.2, 0.8, dt);
    }
    avoidRock(p, 0.6, 1.5);
    integrate(p, dt);
  }
}

// ---- moonrays: glide in loops, escort a lit diver ----
function updateRays(dt, P) {
  for (const r of eco.rays) {
    r.flap += dt * (1.3 + speedOf(r) * 0.25);
    r.t -= dt;
    let lancerNear = null;
    for (const l of eco.lancers) if (dist3(l, r.x, r.y, r.z) < 14) lancerNear = l;
    const dpl = P ? dist3(r, P.x, P.y, P.z) : 999;
    if (lancerNear || (P && P.dashT > 0 && dpl < 8)) { r.state = 2; r.t = 3; r.fx = (lancerNear || P).x; r.fz = (lancerNear || P).z; }
    if (r.state === 2) {
      const dx = r.x - r.fx, dz = r.z - r.fz, l = Math.hypot(dx, dz) || 1;
      r.vx += dx / l * 10 * dt; r.vz += dz / l * 10 * dt;
      limitSpeed(r, 9);
      if (r.t <= 0) r.state = 0;
    } else if (P && dpl < 36 && P.lampOn && P.y < -95 && P.y > -200) {
      r.state = 1;
      // escort: a point beside and a little ahead of the diver
      const hl = Math.hypot(P.vx, P.vz);
      const fx = hl > 0.5 ? P.vx / hl : Math.cos(r.ang), fz = hl > 0.5 ? P.vz / hl : Math.sin(r.ang);
      const tx = P.x + (-fz * r.side) * 7 + fx * 3, tz = P.z + (fx * r.side) * 7 + fz * 3, ty = P.y + 1.5 + Math.sin(G.time * 0.4 + r.hth) * 1.5;
      steerTo(r, tx, ty, tz, Math.max(2.5, Math.min(P.speed + 1, 8)), 0.9, dt);
      if (r.t <= 0 && rng() < 0.15) { r.loop = 1; r.t = 6; }
      r.t = Math.max(r.t, 0);
    } else {
      r.state = 0;
      r.ang += dt * 0.16;
      const p = trenchPoint(r.hy + Math.sin(G.time * 0.1 + r.hth) * 8, 0.55, r.ang + r.hth);
      steerTo(r, p.x, p.y, p.z, 4.2, 0.6, dt);
    }
    r.loop = Math.max(0, r.loop - dt * 0.4);
    avoidRock(r, 1.5, 1.2);
    integrate(r, dt);
    const hl = Math.hypot(r.vx, r.vz) || 1;
    r.roll = r.loop > 0 ? (1 - r.loop) * Math.PI * 2 : 0;
  }
}

// ---- lantern jellies: drift, pulse, glow, sting ----
function updateJellies(dt, P) {
  const cur = eco.current;
  for (const j of eco.jellies) {
    const prev = j.ph;
    j.ph += dt * j.rate;
    if (j.ph >= 1) {
      j.ph -= 1;
      const up = j.y < j.bot + 6 ? 2.2 : j.y > j.top - 4 ? 0.2 : 1.1;
      j.vy += up; j.vx += Math.sin(j.hue * 40 + G.time * 0.1) * 0.25; j.vz += Math.cos(j.hue * 33 + G.time * 0.1) * 0.25;
      j.glow = Math.min(1, j.glow + 0.35);
    }
    j.vy -= 0.22 * dt;
    j.vx += cur.x * 0.3 * dt; j.vz += cur.z * 0.3 * dt;
    const k = Math.exp(-0.9 * dt);
    j.vx *= k; j.vy *= k; j.vz *= k;
    j.glow = Math.max(0.12, j.glow - dt * 0.35);
    j.sting -= dt;
    if (P) {
      const dx = P.x - j.x, dy = P.y - j.y, dz = P.z - j.z;
      if (Math.abs(dx) < 8 && Math.abs(dz) < 8 && Math.abs(dy) < 8) {
        const d = Math.hypot(dx, dy, dz);
        if (d < 6) j.glow = Math.min(1, j.glow + dt * 1.5);
        const hd = Math.hypot(dx, dz);
        if (hd < 1.0 * j.s + 0.6 && dy < 0.9 * j.s && dy > -3.4 * j.s && j.sting <= 0) {
          j.sting = 1.4; hurtFn(6, 'sting', j.x, j.y - 1, j.z); emitFn('sting', { x: j.x, y: j.y, z: j.z });
        }
        if (d < 2.2) { j.vx -= dx / d * dt * 2; j.vz -= dz / d * dt * 2; }
      }
    }
    if ((G.tick + (j.hue * 100 | 0)) % 10 === 0) avoidRock(j, 1, 0.4);
    integrate(j, dt);
    j.tilt = Math.atan2(Math.hypot(j.vx, j.vz), Math.max(0.3, j.vy + 0.5)) * 0.5;
  }
}

// ---- lancer eels: drawn to light, circle, strike ----
function lightTarget(l, P) {
  // flares first, then the diver's lamp
  let best = null, bs = 0;
  for (const f of G.flares) {
    const d = dist3(l, f.x, f.y, f.z);
    if (d < 60) { const s = 3 - d / 30; if (s > bs) { bs = s; best = f; } }
  }
  if (best) return best;
  if (!P) return null;
  const d = dist3(l, P.x, P.y, P.z);
  const reach = P.lampOn ? (P.lampLevel ? 34 : 28) : 6.5;
  if (d < reach) return P;
  return null;
}
function updateLancers(dt, P) {
  for (const l of eco.lancers) {
    l.t -= dt; l.cd -= dt;
    l.ph += dt * (2.5 + speedOf(l) * 0.8);
    const tgt = l.cd <= 0 ? lightTarget(l, P) : null;
    const isFlare = tgt && tgt !== P;
    switch (l.state) {
      case 0: { // roam the dark
        l.eye = Math.max(0, l.eye - dt);
        if (l.t <= 0) { const p = trenchPoint(-205 - rng() * 78, 0.3 + rng() * 0.55, rng() * 6.28); l.tx = p.x; l.ty = p.y; l.tz = p.z; l.t = 6 + rng() * 6; }
        steerTo(l, l.tx, l.ty, l.tz, 3.6, 0.7, dt);
        if (tgt) { l.state = 1; l.t = 9; emitFn('lancerNotice', { x: l.x, y: l.y, z: l.z }); }
        break;
      }
      case 1: { // approach the light
        l.eye = Math.min(1, l.eye + dt * 2);
        if (!tgt) { l.state = 0; l.t = 0; break; }
        const d = steerTo(l, tgt.x, tgt.y, tgt.z, 6.5, 1.4, dt);
        if (d < 10) { l.state = 2; l.t = isFlare ? 99 : 1.4 + rng() * 1.2; l.circ = Math.atan2(l.z - tgt.z, l.x - tgt.x); }
        break;
      }
      case 2: { // circle it
        if (!tgt) { l.state = 0; l.t = 0; break; }
        l.circ += dt * 0.9;
        steerTo(l, tgt.x + Math.cos(l.circ) * 8, tgt.y + Math.sin(l.circ * 1.3) * 2, tgt.z + Math.sin(l.circ) * 8, 6, 2.2, dt);
        if (isFlare) { if (!G.flares.includes(tgt)) { l.state = 0; l.t = 0; } break; }
        if (l.t <= 0) { l.state = 3; l.t = 0.85; emitFn('strike', { x: l.x, y: l.y, z: l.z }); }
        break;
      }
      case 3: { // strike
        if (!P) { l.state = 0; break; }
        const d = steerTo(l, P.x + P.vx * 0.25, P.y + P.vy * 0.25, P.z + P.vz * 0.25, 17, 5.5, dt);
        if (d < 1.7) { hurtFn(16, 'bite', l.x, l.y, l.z); emitFn('bite', { x: l.x, y: l.y, z: l.z }); l.state = 4; l.t = 3; l.cd = 6; }
        else if (l.t <= 0) { l.state = 4; l.t = 2; l.cd = 3.5; }
        break;
      }
      case 4: { // retreat into the dark
        if (P) { const d = dist3(l, P.x, P.y, P.z) || 1; l.vx += (l.x - P.x) / d * 9 * dt; l.vy += (l.y - P.y) / d * 3 * dt; l.vz += (l.z - P.z) / d * 9 * dt; }
        limitSpeed(l, 8);
        if (l.t <= 0) { l.state = 0; l.t = 0; }
        break;
      }
      default: break;
    }
    // hunt hatchets that stray too deep
    if (l.state === 0) for (const s of eco.hatch) {
      if (Math.abs(s.cy - l.y) < 14 && Math.hypot(s.cx - l.x, s.cz - l.z) < 14) {
        const i = s.nearest(l.x, l.y, l.z, 2);
        if (i >= 0) { s.eat(i); emitFn('eat', { x: l.x, y: l.y, z: l.z }); }
      }
    }
    if (l.y > -196) l.vy -= 3 * dt;
    if (l.y < -292) l.vy += 3 * dt;
    avoidRock(l, 1.0, 1.6);
    limitSpeed(l, 18);
    integrate(l, dt);
    followChain(l.nodes, 16, l.x, l.y, l.z, 0.55 * l.sz, 0);
  }
}

// follow-the-leader spine with a little gravity sag
function followChain(nodes, n, hx, hy, hz, seg, sag) {
  nodes[0] = hx; nodes[1] = hy; nodes[2] = hz;
  for (let k = 1; k < n; k++) {
    const a = (k - 1) * 3, b = k * 3;
    nodes[b + 1] -= sag;
    const dx = nodes[b] - nodes[a], dy = nodes[b + 1] - nodes[a + 1], dz = nodes[b + 2] - nodes[a + 2];
    const d = Math.hypot(dx, dy, dz) || 1e-4;
    const s = seg / d;
    nodes[b] = nodes[a] + dx * s; nodes[b + 1] = nodes[a + 1] + dy * s; nodes[b + 2] = nodes[a + 2] + dz * s;
  }
}

// ---- chain drifters: slow strings that flash a wave of light when touched ----
function updateChains(dt, P) {
  for (const c of eco.chains) {
    c.t += dt; c.cd -= dt;
    const a = c.t * 0.05 + c.ph;
    c.vx += (Math.cos(a) * 0.5 - c.vx) * dt * 0.3; c.vz += (Math.sin(a * 1.3) * 0.5 - c.vz) * dt * 0.3;
    c.vy += ((-240 + Math.sin(a * 0.7 + c.ph) * 30) - c.y) * 0.002 * dt;
    if ((G.tick + c.ph * 10 | 0) % 12 === 0) avoidRock(c, 6, 0.5);
    integrate(c, dt);
    followChain(c.nodes, 26, c.x, c.y, c.z, 0.75, 0.012);
    if (c.wave >= 0) { c.wave += dt * 14; if (c.wave > 34) c.wave = -1; }
    if (c.cd <= 0 && P && G.tick % 6 === 0) {
      for (let k = 0; k < 26; k += 2) {
        const d = Math.hypot(c.nodes[k * 3] - P.x, c.nodes[k * 3 + 1] - P.y, c.nodes[k * 3 + 2] - P.z);
        if (d < 4.5) { c.wave = 0; c.cd = 3; emitFn('chainFlash', { x: c.x, y: c.y, z: c.z }); break; }
      }
    }
    if (c.cd <= 0) for (const l of eco.lancers) if (dist3(l, c.x, c.y, c.z) < 5) { c.wave = 0; c.cd = 4; }
  }
}

// ---- the leviathan: follows its old loop, turns to look at you ----
function updateLevi(dt, P) {
  const L = eco.levi;
  // held still only by a staged photograph (never in play)
  if (L.hold) return;
  L.moanT -= dt;
  if (L.moanT <= 0) { L.moanT = 20 + rng() * 14; emitFn('moan', { x: L.x, y: L.y, z: L.z }); }
  if (G.ending) {
    // circle the Lantern
    L.mode = Math.min(1, L.mode + dt * 0.15);
  }
  const speed = L.notice > 0 ? 4.5 : 6.5;
  // advance along the path at constant speed
  leviPath(L.s, lp);
  const x0 = lp.x, y0 = lp.y, z0 = lp.z;
  leviPath(L.s + 0.0005, lp);
  const ds = Math.hypot(lp.x - x0, lp.y - y0, lp.z - z0) / 0.0005;
  L.s = (L.s + speed * dt / Math.max(ds, 1)) % 1;
  leviPath(L.s, lp);
  let tx = lp.x, ty = lp.y, tz = lp.z;
  if (L.mode > 0) {
    const a = G.time * 0.12;
    const cx = LANTERN.x + Math.cos(a) * 34, cy = LANTERN.y + 18, cz = LANTERN.z + Math.sin(a) * 34 * 1.2;
    tx += (cx - tx) * L.mode; ty += (cy - ty) * L.mode; tz += (cz - tz) * L.mode;
  }
  // curiosity: bend the head toward the diver when close and ahead
  if (P) {
    const d = dist3(L, P.x, P.y, P.z);
    if (d < 48) { if (L.notice <= 0) emitFn('leviNotice', { x: L.x, y: L.y, z: L.z }); L.notice = 6; }
    else L.notice = Math.max(0, L.notice - dt);
    if (L.notice > 0 && d > 10) {
      const k = Math.min(1, 10 / d) * 0.6;
      tx += (P.x - tx) * k * 0.35; ty += (P.y - ty) * k * 0.35; tz += (P.z - tz) * k * 0.35;
    }
  }
  L.eye += ((L.notice > 0 ? 1 : 0.25) - L.eye) * dt;
  const px = L.x, py = L.y, pz = L.z;
  L.x += (tx - L.x) * Math.min(1, dt * 1.2); L.y += (ty - L.y) * Math.min(1, dt * 1.2); L.z += (tz - L.z) * Math.min(1, dt * 1.2);
  L.vx = (L.x - px) / dt; L.vy = (L.y - py) / dt; L.vz = (L.z - pz) / dt;
  followChain(L.nodes, 44, L.x, L.y, L.z, 2.15, 0);
  // the diver gets pushed aside by the body
  if (P) {
    for (let k = 0; k < 44; k += 2) {
      const r = leviRadius(k / 43) + 1.0;
      const dx = P.x - L.nodes[k * 3], dy = P.y - L.nodes[k * 3 + 1], dz = P.z - L.nodes[k * 3 + 2];
      if (Math.abs(dx) > r || Math.abs(dy) > r || Math.abs(dz) > r) continue;
      const d = Math.hypot(dx, dy, dz);
      if (d < r && d > 0.01) {
        const push = (r - d);
        P.x += dx / d * push; P.y += dy / d * push; P.z += dz / d * push;
        P.vx += dx / d * 4 + L.vx * 0.3; P.vy += dy / d * 4; P.vz += dz / d * 4 + L.vz * 0.3;
        if (G.tick % 30 === 0) emitFn('leviBump', { x: P.x, y: P.y, z: P.z });
      }
    }
  }
}
export function leviRadius(u) {
  // u: 0 head .. 1 tail
  if (u < 0.08) return 3.2 + u / 0.08 * 2.2;
  if (u < 0.35) return 5.4 + Math.sin((u - 0.08) / 0.27 * Math.PI * 0.5) * 0.8;
  return 6.2 * Math.pow(1 - (u - 0.35) / 0.65, 1.3) + 0.5;
}

// ---- lure anglers: wait in the dark, lunge ----
function updateAnglers(dt, P) {
  for (const a of eco.anglers) {
    a.t -= dt; a.cd -= dt; a.blink += dt;
    let tgt = null;
    for (const f of G.flares) if (dist3(a, f.x, f.y, f.z) < 18) tgt = f;
    if (!tgt && P) {
      const d = dist3(a, P.x, P.y, P.z);
      const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
      const front = ((P.x - a.x) * fx + (P.z - a.z) * fz) / (d || 1);
      if (d < 4.8 || (d < 9 && front > 0.1)) tgt = P;
      if (d < 22 && a.state === 0) {
        const ty = Math.atan2(P.x - a.x, P.z - a.z);
        let dy = ty - a.yaw; while (dy > Math.PI) dy -= 6.283; while (dy < -Math.PI) dy += 6.283;
        a.yaw += dy * dt * 0.6;
      }
    }
    switch (a.state) {
      case 0:
        a.jaw = Math.max(0, a.jaw - dt * 2);
        steerTo(a, a.hx, a.hy, a.hz, 0.8, 1, dt);
        if (tgt && a.cd <= 0) { a.state = 1; a.t = 0.5; a.tgt = tgt; emitFn('anglerOpen', { x: a.x, y: a.y, z: a.z }); }
        // eat crawlers drawn to the lure
        for (const c of eco.crawlers) {
          if (c.alive && Math.hypot(c.x - a.x, c.z - a.z) < 2.0 && Math.abs(c.y - a.y) < 2.5) { c.alive = 0; c.resp = 25; a.jaw = 1; emitFn('eat', { x: a.x, y: a.y, z: a.z }); }
        }
        break;
      case 1: { // wind up, jaw opens
        a.jaw = Math.min(1, a.jaw + dt * 3);
        a.vx *= 0.9; a.vy *= 0.9; a.vz *= 0.9;
        if (a.t <= 0) { a.state = 2; a.t = 0.6; }
        break;
      }
      case 2: { // lunge
        const t = a.tgt;
        if (!t) { a.state = 3; break; }
        const d = steerTo(a, t.x, t.y, t.z, 14, 8, dt);
        const ty = Math.atan2(a.vx, a.vz); let dy = ty - a.yaw; while (dy > Math.PI) dy -= 6.283; while (dy < -Math.PI) dy += 6.283; a.yaw += dy * Math.min(1, dt * 8);
        if (t === P && d < 2.0) { hurtFn(24, 'bite', a.x, a.y, a.z); emitFn('bite', { x: a.x, y: a.y, z: a.z }); a.state = 3; a.t = 3; a.cd = 5; a.jaw = 0.3; }
        else if (a.t <= 0) { a.state = 3; a.t = 3; a.cd = 3.5; }
        break;
      }
      case 3:
        a.jaw = Math.max(0, a.jaw - dt * 2);
        steerTo(a, a.hx, a.hy, a.hz, 2.2, 1.2, dt);
        if (a.t <= 0) a.state = 0;
        break;
      default: break;
    }
    if (a.state !== 2) { const vx = a.vx, vz = a.vz; if (Math.hypot(vx, vz) > 1) { const ty = Math.atan2(vx, vz); let dy = ty - a.yaw; while (dy > Math.PI) dy -= 6.283; while (dy < -Math.PI) dy += 6.283; a.yaw += dy * dt * 2; } }
    avoidRock(a, 0.4, 1.0);
    integrate(a, dt);
  }
}

// ---- ash crawlers: scavenge the floor, shun the lamp, fall for the lure ----
function updateCrawlers(dt, P) {
  for (const c of eco.crawlers) {
    if (!c.alive) { c.resp -= dt; if (c.resp <= 0) spawnCrawler(c); continue; }
    c.t -= dt; c.ph += dt * (2 + c.sp * 6);
    let tsp = 0.45, turn = 0;
    if (c.t <= 0) { c.t = 1 + rng() * 3; c.turn = (rng() - 0.5) * 1.6; }
    turn = c.turn || 0;
    if (P && P.lampOn) {
      const dx = c.x - P.x, dz = c.z - P.z, d = Math.hypot(dx, dz);
      if (d < 10 && Math.abs(P.y - c.y) < 12) {
        const away = Math.atan2(dx, dz);
        let dy = away - c.yaw; while (dy > Math.PI) dy -= 6.283; while (dy < -Math.PI) dy += 6.283;
        turn = dy * 3; tsp = 2.2;
      }
    }
    if (tsp < 1) for (const a of eco.anglers) {
      const dx = a.x - c.x, dz = a.z - c.z, d = Math.hypot(dx, dz);
      if (d < 12 && a.state === 0) { const to = Math.atan2(dx, dz); let dy = to - c.yaw; while (dy > Math.PI) dy -= 6.283; while (dy < -Math.PI) dy += 6.283; turn = dy; tsp = 0.6; }
    }
    c.yaw += turn * dt;
    c.sp += (tsp - c.sp) * dt * 3;
    const nx = c.x + Math.sin(c.yaw) * c.sp * dt, nz = c.z + Math.cos(c.yaw) * c.sp * dt;
    const ny = floorH(nx, nz);
    if (fieldBase(nx, ny + 1.2, nz) < 0.6 || Math.hypot(nx - LANTERN.x, nz - LANTERN.z) > 70) { c.yaw += Math.PI * 0.8; continue; }
    c.x = nx; c.z = nz; c.y = ny;
  }
}

// --------------------------------------------------------------------------
eco.update = function (dt, g) {
  G = g;
  const P = (g.phase === 'play' && g.p) ? g.p : null;
  // ambient current: surge on the shelf, a slow down-trench drift below
  const t = g.time;
  const cur = eco.current;
  cur.x = Math.sin(t * 0.21) * 0.35 + 0.12; cur.y = 0; cur.z = Math.cos(t * 0.17) * 0.25 + 0.1;
  buildThreats(P);
  // far away things think less often
  const px = P ? P.x : g.camPos.x, py = P ? P.y : g.camPos.y, pz = P ? P.z : g.camPos.z;
  const tick = g.tick;
  for (const s of eco.schools) {
    const far = Math.hypot(s.cx - px, s.cy - py, s.cz - pz) > 140;
    if (far) { if ((tick + s.id) % 4 === 0) s.update(dt * 4, P); }
    else s.update(dt, P);
  }
  const shelfNear = py > -130;
  const deepNear = py < -90;
  if (shelfNear || tick % 4 === 0) {
    const k = shelfNear ? 1 : 4;
    updateSpears(dt * k, P); updateEels(dt * k, P); updateSkates(dt * k, P); updatePuffs(dt * k, P);
  }
  if ((py < -60 && py > -230) || tick % 4 === 1) { const k = (py < -60 && py > -230) ? 1 : 4; updateRays(dt * k, P); updateJellies(dt * k, P); }
  if (deepNear || tick % 4 === 2) { const k = deepNear ? 1 : 4; updateLancers(dt * k, P); updateChains(dt * k, P); }
  if (py < -260 || tick % 4 === 3) { const k = py < -260 ? 1 : 4; updateAnglers(dt * k, P); updateCrawlers(dt * k, P); }
  updateLevi(dt, P);
};

const curOut = { x: 0, y: 0, z: 0 };
eco.currentAt = function (x, y, z) {
  const c = eco.current;
  const shelf = y > -60 ? 1 : 0.4;
  curOut.x = c.x * shelf; curOut.y = 0; curOut.z = c.z * shelf;
  // the leviathan's wake drags water along with it
  const L = eco.levi;
  const d = Math.hypot(x - L.x, y - L.y, z - L.z);
  if (d < 60) {
    for (let k = 4; k < 44; k += 6) {
      const dx = x - L.nodes[k * 3], dy = y - L.nodes[k * 3 + 1], dz = z - L.nodes[k * 3 + 2];
      const dd = Math.hypot(dx, dy, dz);
      if (dd < 16) { const w = (1 - dd / 16); curOut.x += L.vx * w * 0.15 + dx / dd * w * 1.2; curOut.y += L.vy * w * 0.15 + dy / dd * w * 1.2; curOut.z += L.vz * w * 0.15 + dz / dd * w * 1.2; }
    }
  }
  return curOut;
};

eco.threatTo = function (P) {
  let t = 0;
  for (const s of eco.spears) if (s.state >= 4) t = Math.max(t, 0.55);
  for (const l of eco.lancers) {
    if (l.state === 0) continue;
    const d = dist3(l, P.x, P.y, P.z);
    if (d < 40) t = Math.max(t, l.state === 3 ? 1 : l.state === 2 ? 0.85 : 0.6);
  }
  for (const a of eco.anglers) if (a.state === 1 || a.state === 2) t = Math.max(t, 1);
  const dl = dist3(eco.levi, P.x, P.y, P.z);
  if (dl < 70) t = Math.max(t, 0.45 * (1 - dl / 70) + 0.2);
  return t;
};

// Visit every scannable creature near a point: cb(speciesIndex, id, x, y, z)
eco.forEachScannable = function (x, y, z, r, cb) {
  const r2 = r * r;
  const near = (ox, oy, oz) => { const dx = ox - x, dy = oy - y, dz = oz - z; return dx * dx + dy * dy + dz * dz < r2; };
  for (let si = 0; si < eco.schools.length; si++) {
    const s = eco.schools[si];
    if (Math.hypot(s.cx - x, s.cy - y, s.cz - z) > r + s.r) continue;
    for (let i = 0; i < s.n; i += 3) {
      if (!s.alive[i]) continue;
      const k = i * 3;
      if (near(s.p[k], s.p[k + 1], s.p[k + 2])) cb(s.sp, si * 1000 + i, s.p[k], s.p[k + 1], s.p[k + 2]);
    }
  }
  eco.spears.forEach((o, i) => { if (near(o.x, o.y, o.z)) cb(SP.spear, i, o.x, o.y, o.z); });
  for (let i = 0; i < eco.eels.length; i += 2) { const e = eco.eels[i]; if (e.ext > 0.5 && near(e.x, e.y, e.z)) cb(SP.ribbon, i, e.x, e.y + e.ext * e.h, e.z); }
  eco.skates.forEach((o, i) => { if (near(o.x, o.y, o.z) && (o.state !== 0 || o.bury < 0.9 || true)) cb(SP.skate, i, o.x, o.y + 0.2, o.z); });
  eco.puffs.forEach((o, i) => { if (near(o.x, o.y, o.z)) cb(SP.puff, i, o.x, o.y, o.z); });
  eco.rays.forEach((o, i) => { if (near(o.x, o.y, o.z)) cb(SP.moon, i, o.x, o.y, o.z); });
  eco.jellies.forEach((o, i) => { if (near(o.x, o.y, o.z)) cb(SP.jelly, i, o.x, o.y, o.z); });
  eco.lancers.forEach((o, i) => { if (near(o.x, o.y, o.z)) cb(SP.lancer, i, o.x, o.y, o.z); });
  eco.chains.forEach((o, i) => { if (near(o.x, o.y, o.z)) cb(SP.chain, i, o.x, o.y, o.z); });
  {
    const L = eco.levi;
    for (let k = 0; k < 44; k += 6) {
      const nx = L.nodes[k * 3], ny = L.nodes[k * 3 + 1], nz = L.nodes[k * 3 + 2];
      if (near(nx, ny, nz)) { cb(SP.levi, k, nx, ny, nz); }
    }
  }
  eco.anglers.forEach((o, i) => { if (near(o.x, o.y, o.z)) cb(SP.angler, i, o.x, o.y + 0.4, o.z); });
  eco.crawlers.forEach((o, i) => { if (o.alive && near(o.x, o.y, o.z)) cb(SP.crawler, i, o.x, o.y + 0.3, o.z); });
};

eco.position = function (sp, id, out) {
  let o = null;
  switch (sp) {
    case SP.glint: case SP.hatch: {
      const s = eco.schools[Math.floor(id / 1000)], i = id % 1000;
      if (!s || !s.alive[i]) return false;
      out.x = s.p[i * 3]; out.y = s.p[i * 3 + 1]; out.z = s.p[i * 3 + 2];
      return true;
    }
    case SP.spear: o = eco.spears[id]; break;
    case SP.ribbon: { const e = eco.eels[id]; if (!e) return false; out.x = e.x; out.y = e.y + e.ext * e.h; out.z = e.z; return e.ext > 0.2; }
    case SP.skate: o = eco.skates[id]; break;
    case SP.puff: o = eco.puffs[id]; break;
    case SP.moon: o = eco.rays[id]; break;
    case SP.jelly: o = eco.jellies[id]; break;
    case SP.lancer: o = eco.lancers[id]; break;
    case SP.chain: o = eco.chains[id]; break;
    case SP.levi: { const L = eco.levi, k = id; out.x = L.nodes[k * 3]; out.y = L.nodes[k * 3 + 1]; out.z = L.nodes[k * 3 + 2]; return true; }
    case SP.angler: o = eco.anglers[id]; break;
    case SP.crawler: o = eco.crawlers[id]; if (o && !o.alive) return false; break;
    default: return false;
  }
  if (!o) return false;
  out.x = o.x; out.y = o.y; out.z = o.z;
  return true;
};

eco.onScanned = function (sp, id) { /* creatures could react to the scan beam later */ };
