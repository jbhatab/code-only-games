// The walkable world: the broken stair, its landings and the summit court that shatters into shards.
// Every walkable thing is a Platform with a polygon top in its own moving frame.
import * as THREE from 'three';
import { pointInPoly, polyEdgeDist, makeRng, noise1, clamp, lerp, easeInOutCubic, easeOutCubic } from '../core/math.js';
import { worldMaterial, glowMaterial } from '../render/paint.js';
import { foliageMaterial } from '../render/materials.js';
import {
  islandGeometry, stairGeometry, columnGeometry, archGeometry, treeGeometry, rockGeometry, anchorPostGeometry,
  makeRingGeometry, merge, xf, COL,
} from './geo.js';

const ONE = new THREE.Vector3(1, 1, 1);
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _edge = [0, 0];

export const PLAZA_R = 24;

export class Platform {
  constructor(id, kind, poly, opts = {}) {
    this.id = id;
    this.kind = kind;
    this.poly = Float32Array.from(poly);
    this.slope = opts.slope ?? 0;
    this.len = opts.len ?? 0;
    this.edgeStop = opts.edgeStop ?? true;
    this.safe = opts.safe ?? true;
    this.alive = true;
    this.solid = true;
    let b = 0;
    for (let i = 0; i < this.poly.length; i += 2) b = Math.max(b, Math.hypot(this.poly[i], this.poly[i + 1]));
    this.bound = b;
    this.pos = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.matrix = new THREE.Matrix4();
    this.inv = new THREE.Matrix4();
    this.prev = new THREE.Matrix4();
    this.prevInv = new THREE.Matrix4();
    this.obstacles = [];
    this.mesh = null;
    this.home = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
    this.target = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
    this.bob = 0;
    this.seed = id * 1.37;
    this.up = new THREE.Vector3(0, 1, 0);
  }
  updateMatrix() {
    this.matrix.compose(this.pos, this.quat, ONE);
    this.inv.copy(this.matrix).invert();
    this.up.set(0, 1, 0).applyQuaternion(this.quat);
    if (this.mesh) {
      this.mesh.matrix.copy(this.matrix);
      this.mesh.matrixWorldNeedsUpdate = true;
    }
  }
  savePrev() {
    this.prev.copy(this.matrix);
    this.prevInv.copy(this.inv);
  }
  topAt(lx, lz) {
    return this.slope ? this.slope * clamp(lz, 0, this.len) : 0;
  }
}

export class World {
  constructor(scene) {
    this.scene = scene;
    this.platforms = [];
    this.anchors = [];
    this.shards = [];
    this.center = null;
    this.mat = worldMaterial({ cut: true });
    this.leafMat = foliageMaterial();
    this.ringMat = glowMaterial('#ffd06a', { alpha: 1, intensity: 3 });
    this.solidRingMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.5, 3.2, 1.3) });
    this.arrangeT = 0;
    this.mode = 'whole';
    this.group = new THREE.Group();
    scene.add(this.group);
  }

  // leaf cards built with a piece of world ride along as a child mesh
  leavesOf(geo, parent) {
    if (!geo.userData.leaves) return null;
    const m = new THREE.Mesh(geo.userData.leaves, this.leafMat);
    m.userData.foliage = true;
    parent.add(m);
    return m;
  }

  add(p, geo) {
    p.mesh = new THREE.Mesh(geo, this.mat);
    this.leavesOf(geo, p.mesh);
    p.mesh.matrixAutoUpdate = false;
    this.group.add(p.mesh);
    p.home.pos.copy(p.pos);
    p.home.quat.copy(p.quat);
    p.target.pos.copy(p.pos);
    p.target.quat.copy(p.quat);
    p.updateMatrix();
    p.savePrev();
    this.platforms.push(p);
    return p;
  }

  // ---------------------------------------------------------------------------------------------
  build() {
    const rng = makeRng(11);
    const disc = (r, n, seed, wob = 0.12) => {
      const out = [];
      const rr = makeRng(seed);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const k = r * (1 + (rr() - 0.5) * wob * 2);
        out.push(Math.cos(a) * k, Math.sin(a) * k);
      }
      return out;
    };
    // landings of the approach
    const landing = (name, x, y, z, r, seed, deco) => {
      const poly = disc(r, 14, seed);
      const p = new Platform(this.platforms.length, 'landing', poly);
      p.name = name;
      p.pos.set(x, y, z);
      const parts = [islandGeometry(poly, { seed, depth: r * 1.6 })];
      if (deco) deco(parts, p);
      this.add(p, merge(parts));
      return p;
    };
    const ramp = (name, from, to, width, seed, opts = {}) => {
      const dx = to[0] - from[0], dz = to[2] - from[2];
      const len = Math.hypot(dx, dz), rise = to[1] - from[1];
      const poly = [-width / 2, -0.8, width / 2, -0.8, width / 2, len + (opts.openTop ? 0 : 0.8), -width / 2, len + (opts.openTop ? 0 : 0.8)];
      const p = new Platform(this.platforms.length, 'stair', poly, { slope: rise / len, len });
      p.name = name;
      p.pos.set(from[0], from[1], from[2]);
      p.quat.setFromAxisAngle(_v.set(0, 1, 0), Math.atan2(dx, dz));
      this.add(p, stairGeometry(width, len, rise, { seed }));
      return p;
    };

    const column = (parts, p, x, z, h, r = 0.75) => {
      const g = columnGeometry(rng, h, r);
      xf(g, x, 0, z, 0, rng() * 6, 0);
      parts.push(g);
      p.obstacles.push({ x, z, r: r + 0.45, h });
    };
    const tree = (parts, p, x, z, s) => {
      const g = treeGeometry(rng, s, true);
      xf(g, x, 0, z);
      parts.push(g);
      p.obstacles.push({ x, z, r: 0.45 * s, h: 4 });
    };
    const rocks = (parts, n, r) => {
      for (let i = 0; i < n; i++) {
        const a = rng() * 6.28, d = r * (0.75 + rng() * 0.2);
        const g = rockGeometry(rng, 0.4 + rng() * 0.7);
        xf(g, Math.cos(a) * d, 0.1, Math.sin(a) * d, 0, 0, 0, 1, 0.6, 1);
        parts.push(g);
      }
    };

    this.start = landing('start', -3, -30, 133, 6.5, 21, (parts, p) => {
      column(parts, p, -4.2, 2.6, 5.5);
      column(parts, p, 4.4, 1.8, 2.4);
      tree(parts, p, -3.2, -3.4, 1.15);
      rocks(parts, 6, 6.5);
    });
    this.stairA = ramp('stairA', [-2.5, -30, 127], [0, -22, 108.5], 5, 31);
    this.p1 = landing('p1', 0, -22, 101, 8, 41, (parts, p) => {
      const a = archGeometry(rng, 6, 6.5);
      xf(a, -5.6, 0, 1, 0, 1.2, 0);
      parts.push(a);
      // the arch was turned by 1.2 rad about y: its two pillars land here
      for (const sx of [-3, 3]) p.obstacles.push({ x: -5.6 + sx * Math.cos(1.2), z: 1 - sx * Math.sin(1.2), r: 1.15, h: 6 });
      tree(parts, p, 5.2, 2.5, 1.3);
      column(parts, p, 4.8, -4.6, 3.2);
      rocks(parts, 7, 8);
    });
    this.stairB = ramp('stairB', [2, -22, 93.5], [8, -15, 76], 4.6, 51, { openTop: true });
    this.stairB.edgeStop = true;
    this.p2 = landing('p2', 12, -13, 57, 10, 61, (parts, p) => {
      column(parts, p, -6.5, 3.5, 7);
      column(parts, p, 6.8, 2.5, 4.5);
      column(parts, p, 6, -5.5, 6);
      tree(parts, p, -5, -5.5, 1.4);
      const post = anchorPostGeometry(4.2);
      xf(post, -1.2, 0, 9.2);
      parts.push(post);
      p.obstacles.push({ x: -1.2, z: 9.2, r: 0.8, h: 4 });
      rocks(parts, 8, 10);
    });
    this.addAnchor(this.p2, new THREE.Vector3(-1.2, 4.9, 9.2), new THREE.Vector3(-1.2, 0, 7.6), 'gap');
    this.stairC = ramp('stairC', [10, -13, 47.5], [2.5, 0, 24.6], 6.5, 71);

    this.buildPlaza(rng);
    this.buildScenery(rng);
  }

  addAnchor(plat, local, land, tag) {
    const ring = new THREE.Mesh(makeRingGeometry(0.95, 0.16), this.solidRingMat);
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(4.5, 4.5), this.ringMat);
    ring.matrixAutoUpdate = false;
    this.group.add(ring);
    const a = {
      kind: 'plat', plat, local: local.clone(), land: land.clone(), pos: new THREE.Vector3(), landPos: new THREE.Vector3(),
      ring, glow, tag, active: true, id: this.anchors.length,
    };
    this.anchors.push(a);
    this.updateAnchor(a);
    return a;
  }

  updateAnchor(a) {
    a.pos.copy(a.local).applyMatrix4(a.plat.matrix);
    a.landPos.copy(a.land).applyMatrix4(a.plat.matrix);
    a.ring.matrix.compose(a.pos, a.plat.quat, ONE);
    a.ring.matrixWorldNeedsUpdate = true;
    a.ring.visible = a.active && a.plat.alive;
  }

  // ---------------------------------------------------------------------------------------------
  // The summit court: one disc cut into a centre stone and six outer shards that share their edges.
  buildPlaza(rng) {
    const R = PLAZA_R, Rin = 8.6;
    const cuts = [];
    const cutAngles = [];
    for (let k = 0; k < 6; k++) cutAngles.push(((k * 60 + 18 + (rng() - 0.5) * 14) * Math.PI) / 180);
    const rIn = (a) => Rin * (1 + 0.08 * Math.sin(a * 3 + 1) + 0.05 * Math.sin(a * 7));
    const rOut = (a) => R * (1 + 0.025 * Math.sin(a * 5 + 2) + 0.015 * Math.sin(a * 11));
    for (let k = 0; k < 6; k++) {
      const a = cutAngles[k];
      const pts = [];
      const n = 5;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const r = lerp(rIn(a), rOut(a), t);
        const j = i === 0 || i === n ? 0 : (rng() - 0.5) * 2.4;
        const aa = a + j / r;
        pts.push(Math.cos(aa) * r, Math.sin(aa) * r);
      }
      cuts.push(pts);
    }
    const arc = (rf, a0, a1, step) => {
      const out = [];
      let d = a1 - a0;
      if (d < 0) d += Math.PI * 2;
      const n = Math.max(1, Math.ceil(d / step));
      for (let i = 1; i < n; i++) {
        const a = a0 + (d * i) / n;
        out.push(Math.cos(a) * rf(a), Math.sin(a) * rf(a));
      }
      return out;
    };
    // centre polygon: inner boundary through every cut start
    const centre = [];
    for (let k = 0; k < 6; k++) {
      const a0 = cutAngles[k], a1 = cutAngles[(k + 1) % 6];
      centre.push(cuts[k][0], cuts[k][1]);
      centre.push(...arc(rIn, a0, a1, 0.18));
    }
    const shards = [];
    // note on orientation: our polygons go counter clockwise in (x, z) when angle grows
    for (let k = 0; k < 6; k++) {
      const a0 = cutAngles[k], a1 = cutAngles[(k + 1) % 6];
      const c0 = cuts[k], c1 = cuts[(k + 1) % 6];
      const poly = [];
      for (let i = 0; i < c0.length; i += 2) poly.push(c0[i], c0[i + 1]);
      poly.push(...arc(rOut, a0, a1, 0.1));
      for (let i = c1.length - 2; i >= 0; i -= 2) poly.push(c1[i], c1[i + 1]);
      const back = arc(rIn, a0, a1, 0.18);
      for (let i = back.length - 2; i >= 0; i -= 2) poly.push(back[i], back[i + 1]);
      shards.push({ poly, mid: (a0 + ((a1 - a0 + Math.PI * 2) % (Math.PI * 2)) / 2) });
    }
    // build platforms
    const mk = (poly, idx, deco) => {
      const p = new Platform(this.platforms.length, 'shard', poly, { edgeStop: false });
      p.name = 'shard' + idx;
      p.shardIndex = idx;
      const parts = [islandGeometry(poly, { seed: 100 + idx, depth: idx === 0 ? 20 : 13, tiles: 1, topColor: COL.marble })];
      if (deco) deco(parts, p);
      this.add(p, merge(parts));
      this.shards.push(p);
      return p;
    };
    this.center = mk(centre, 0, (parts, p) => {
      // two broken columns give cover even when the centre stone is lifted to the Warden's face
      const g1 = columnGeometry(rng, 5.5, 0.85);
      xf(g1, -4.2, 0, -2.4);
      parts.push(g1);
      p.obstacles.push({ x: -4.2, z: -2.4, r: 1.3, h: 5.5 });
      const g2 = columnGeometry(rng, 3.2, 0.85);
      xf(g2, 4.6, 0, 1.6);
      parts.push(g2);
      p.obstacles.push({ x: 4.6, z: 1.6, r: 1.3, h: 3.2 });
    });
    for (let k = 0; k < 6; k++) {
      const s = shards[k];
      mk(s.poly, k + 1, (parts, p) => {
        // columns along the rim
        const nc = 2;
        for (let i = 0; i < nc; i++) {
          const a = s.mid + (i - 0.5) * 0.5 + (rng() - 0.5) * 0.15;
          const r = PLAZA_R - 2.6;
          const x = Math.cos(a) * r, z = Math.sin(a) * r;
          // keep the north rim clear for the Warden's hands
          if (z < -12 && Math.abs(x) < 20) continue;
          const h = 3 + rng() * 7;
          const g = columnGeometry(rng, h, 0.8);
          xf(g, x, 0, z, 0, rng() * 6, 0);
          parts.push(g);
          p.obstacles.push({ x, z, r: 1.25, h });
        }
        if (rng() < 0.6) {
          const a = s.mid + (rng() - 0.5) * 0.4, r = 15 + rng() * 3;
          const x = Math.cos(a) * r, z = Math.sin(a) * r;
          if (!(z < -10)) {
            const g = rockGeometry(rng, 0.9 + rng() * 0.6, COL.stoneDark);
            xf(g, x, 0.2, z, 0, 0, 0, 1.2, 0.7, 1.2);
            parts.push(g);
            p.obstacles.push({ x, z, r: 1.4, h: 1.2 });
          }
        }
      });
      this.shards[k + 1].mid = s.mid;
    }
    this.center.mid = 0;
    // the arrangements the shards take after the court breaks: drift outward, sink or rise, tilt
    const r2 = makeRng(5);
    for (const p of this.shards) {
      const m = p.mid;
      const out = p.shardIndex === 0 ? 0 : 2.4 + r2() * 0.9;
      const dy = p.shardIndex === 0 ? -1.2 : -2.6 + r2() * 3.2;
      p.broken = {
        pos: new THREE.Vector3(Math.cos(m) * out, dy, Math.sin(m) * out),
        quat: new THREE.Quaternion().setFromEuler(_e.set((r2() - 0.5) * 0.08, (r2() - 0.5) * 0.1, (r2() - 0.5) * 0.08)),
      };
    }
    // anchors on shards for phase two: on outer rim columns
  }

  // Far islands and floating rubble that frame the sky. Not walkable.
  buildScenery(rng) {
    const parts = [];
    const place = [
      [-70, -8, -30, 9], [75, 4, -60, 12], [-95, 18, -120, 16], [110, -12, 20, 10], [-60, -30, 70, 8],
      [60, -26, 110, 9], [-130, 10, 30, 14], [140, 24, -140, 20], [30, 30, -170, 18], [-40, -40, 180, 10],
      [90, -50, 160, 12], [-110, -18, -60, 9],
    ];
    for (const [x, y, z, r] of place) {
      const n = 10;
      const poly = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 6.28;
        const k = r * (0.8 + rng() * 0.35);
        poly.push(Math.cos(a) * k, Math.sin(a) * k);
      }
      const g = islandGeometry(poly, { seed: (x * 7 + z) | 0, depth: r * 1.8 });
      xf(g, x, y, z);
      parts.push(g);
      // (its own stream, so the rest of the world keeps its layout)
      const ir = makeRng(((x * 13 + z * 7) | 0) + 991);
      // the top is no table: turf mounds and a crag or two heave it up, so its skyline is broken
      const nm = 2 + Math.floor(ir() * 3);
      for (let i = 0; i < nm; i++) {
        const a = ir() * 6.28, d = r * (0.1 + ir() * 0.5), rr = r * (0.3 + ir() * 0.22);
        const crag = ir() < 0.35;
        const m = rockGeometry(ir, crag ? rr * 0.6 : rr, crag ? COL.rock : COL.stone, 1);
        xf(m, x + Math.cos(a) * d, y - rr * (crag ? 0.1 : 0.14), z + Math.sin(a) * d, 0, ir() * 6, 0, 1, crag ? 1.3 : 0.42, 1);
        parts.push(m);
      }

      // a ruin or two on top
      const nr = 1 + Math.floor(rng() * 3);
      for (let i = 0; i < nr; i++) {
        const a = rng() * 6.28, d = rng() * r * 0.5;
        const c = rng() < 0.5 ? columnGeometry(rng, 4 + rng() * 9, 0.9) : treeGeometry(rng, 1.4 + rng(), rng() < 0.6);
        xf(c, x + Math.cos(a) * d, y, z + Math.sin(a) * d);
        parts.push(c);
      }
    }
    // floating rubble around the court
    for (let i = 0; i < 26; i++) {
      const a = rng() * 6.28, d = 30 + rng() * 45;
      const g = rockGeometry(rng, 0.6 + rng() * 2.2, COL.stone, 1);
      xf(g, Math.cos(a) * d, -14 + rng() * 34, Math.sin(a) * d + 10, rng(), rng(), rng());
      parts.push(g);
    }
    const mesh = new THREE.Mesh(merge(parts), this.mat);
    this.leavesOf(mesh.geometry, mesh);
    this.scenery = mesh;
    this.group.add(mesh);
  }

  // ---------------------------------------------------------------------------------------------
  savePrev() {
    for (const p of this.platforms) p.savePrev();
  }

  // mode: 'whole' (court intact), 'broken' (drifting shards), 'lifted' (centre held by the Warden)
  setMode(mode) {
    this.mode = mode;
    this.arrangeT = 0;
  }

  update(dt, time) {
    if (this.mode === 'broken' || this.mode === 'lifted') {
      this.arrangeT = Math.min(1, this.arrangeT + dt / 2.2);
      const k = easeOutCubic(this.arrangeT);
      for (const p of this.shards) {
        if (p.held) continue;
        const b = p.broken;
        const bob = Math.sin(time * 0.55 + p.seed * 3) * 0.35;
        let sink = 0;
        if (this.mode === 'lifted' && p !== this.center) sink = this.sinkT ? -this.sinkT * 70 : 0;
        p.pos.set(lerp(p.home.pos.x, b.pos.x, k), lerp(p.home.pos.y, b.pos.y, k) + bob * k + sink + p.bob, lerp(p.home.pos.z, b.pos.z, k));
        _q.copy(p.home.quat).slerp(b.quat, k);
        if (p.tilt) _q.multiply(p.tilt);
        p.quat.copy(_q);
        p.updateMatrix();
        if (sink < -60) p.alive = false;
      }
    }
    for (const a of this.anchors) this.updateAnchor(a);
  }

  resetCourt() {
    this.mode = 'whole';
    this.sinkT = 0;
    for (const p of this.shards) {
      p.pos.copy(p.home.pos);
      p.quat.copy(p.home.quat);
      p.alive = true;
      p.held = false;
      p.bob = 0;
      p.tilt = null;
      p.mesh.visible = true;
      p.updateMatrix();
      p.savePrev();
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Find the walkable top under world point p. maxUp: how far above p a top may be (step up),
  // maxDown: how far below. Returns the platform and fills out (world point on the top).
  groundAt(p, maxUp, maxDown, out) {
    let best = null, bestY = -Infinity;
    for (let i = 0; i < this.platforms.length; i++) {
      const pl = this.platforms[i];
      if (!pl.alive || !pl.solid) continue;
      _v.copy(p).applyMatrix4(pl.inv);
      if (_v.x * _v.x + _v.z * _v.z > (pl.bound + 1) * (pl.bound + 1)) continue;
      if (!pointInPoly(pl.poly, _v.x, _v.z)) continue;
      const top = pl.topAt(_v.x, _v.z);
      const dy = _v.y - top;
      if (dy < -maxUp || dy > maxDown) continue;
      _v2.set(_v.x, top, _v.z).applyMatrix4(pl.matrix);
      if (_v2.y > bestY) {
        bestY = _v2.y;
        best = pl;
        if (out) out.copy(_v2);
      }
    }
    return best;
  }

  // Is the point inside the rock of any island (a cone under its top)? For keeping the lens out.
  solidAt(x, y, z, pad = 1) {
    for (let i = 0; i < this.platforms.length; i++) {
      const pl = this.platforms[i];
      if (!pl.alive) continue;
      _v.set(x, y, z).applyMatrix4(pl.inv);
      const r2 = _v.x * _v.x + _v.z * _v.z;
      if (r2 > (pl.bound + pad) * (pl.bound + pad)) continue;
      if (_v.y > pl.topAt(_v.x, _v.z) + pad) continue;
      const depth = pl.bound * 1.4 * (1 - Math.sqrt(r2) / (pl.bound + pad));
      if (_v.y < -depth) continue;
      if (pointInPoly(pl.poly, _v.x, _v.z) || polyEdgeDist(pl.poly, _v.x, _v.z, _edge) < pad) return true;
    }
    return false;
  }

  // Distance from p to the edge of platform pl, measured in its frame.
  edgeDistance(pl, p) {
    _v.copy(p).applyMatrix4(pl.inv);
    if (!pointInPoly(pl.poly, _v.x, _v.z)) return -polyEdgeDist(pl.poly, _v.x, _v.z, _edge);
    return polyEdgeDist(pl.poly, _v.x, _v.z, _edge);
  }

  // Carry point p along with a platform that moved this tick.
  carry(p, pl) {
    p.applyMatrix4(pl.prevInv).applyMatrix4(pl.matrix);
  }

  // Push p out of pillars and trees on any platform close to it. Returns true if it touched one.
  pushOut(p, radius) {
    let hit = false;
    for (const pl of this.platforms) {
      if (!pl.alive || pl.obstacles.length === 0) continue;
      _v.copy(p).applyMatrix4(pl.inv);
      if (_v.x * _v.x + _v.z * _v.z > (pl.bound + 3) * (pl.bound + 3)) continue;
      if (_v.y < -1 || _v.y > 8) continue;
      for (const o of pl.obstacles) {
        if (_v.y > o.h + 0.2) continue;
        const dx = _v.x - o.x, dz = _v.z - o.z;
        const d = Math.hypot(dx, dz), m = o.r + radius;
        if (d < m && d > 1e-5) {
          _v.x = o.x + (dx / d) * m;
          _v.z = o.z + (dz / d) * m;
          hit = true;
        }
      }
      if (hit) {
        p.copy(_v).applyMatrix4(pl.matrix);
        return true;
      }
    }
    return false;
  }

  // Is the straight line a to b blocked by a pillar (for the Warden's breath)?
  blocked(a, b) {
    for (const pl of this.platforms) {
      if (!pl.alive || pl.obstacles.length === 0) continue;
      for (const o of pl.obstacles) {
        if (o.h < 2) continue;
        _v.set(o.x, 0, o.z).applyMatrix4(pl.matrix);
        // closest approach in xz between segment and pillar axis
        const ex = b.x - a.x, ez = b.z - a.z;
        const l2 = ex * ex + ez * ez || 1;
        let t = ((_v.x - a.x) * ex + (_v.z - a.z) * ez) / l2;
        if (t <= 0.02 || t >= 0.98) continue;
        const px = a.x + ex * t, pz = a.z + ez * t, py = a.y + (b.y - a.y) * t;
        if (Math.hypot(px - _v.x, pz - _v.z) < o.r && py < _v.y + o.h && py > _v.y - 0.5) return true;
      }
    }
    return false;
  }
}
