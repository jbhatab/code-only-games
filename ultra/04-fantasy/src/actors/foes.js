// Mosslings: small moss and stone guardians on the stair. They teach the strike, the heavy strike and
// the roll: each one crouches and its eyes flare before it lunges. Shellbacks guard their front.
import * as THREE from 'three';
import { clamp, damp, dampAngle, wrapAngle, makeRng, lerp } from '../core/math.js';
import { worldMaterial, glowMaterial } from '../render/paint.js';
import { roughen, paintBy, xf, merge, COL } from '../world/geo.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _g = new THREE.Vector3();
const rng = makeRng(77);

function mosslingGeometry(shell) {
  const parts = [];
  // a round stone body under a thick cap of moss
  const body = new THREE.IcosahedronGeometry(0.6, 2);
  roughen(body, 0.06, 2.4, shell ? 3 : 1);
  xf(body, 0, 0.64, 0, 0, 0, 0, 1, 0.92, 0.95);
  paintBy(body, (x, y, z, nx, ny, nz, col, prm) => {
    const mossy = y > 0.78 - z * 0.25;
    col.copy(mossy ? COL.moss : COL.stone).multiplyScalar(mossy ? 1.15 : 1.0);
    prm[0] = 0.75 + 0.25 * Math.max(0, ny);
    prm[1] = mossy ? 0.95 : 0.05;
  });
  parts.push(body);
  // a pale carved face plate
  const face = new THREE.CylinderGeometry(0.3, 0.34, 0.12, 10);
  xf(face, 0, 0.72, 0.5, Math.PI / 2 - 0.15, 0, 0);
  paintBy(face, (x, y, z, nx, ny, nz, col, prm) => { col.copy(COL.marble).multiplyScalar(1.05); prm[0] = 0.95; });
  parts.push(face);
  // stubby stone arms
  for (const sx of [-1, 1]) {
    const arm = new THREE.IcosahedronGeometry(0.2, 0);
    xf(arm, sx * 0.62, 0.48, 0.12, 0, 0, 0, 1, 1.25, 1);
    paintBy(arm, (x, y, z, nx, ny, nz, col, prm) => { col.copy(COL.stoneDark).multiplyScalar(1.1); prm[0] = 0.8; });
    parts.push(arm);
  }
  // a leafy crest with one blossom
  for (let i = 0; i < 5; i++) {
    const leaf = new THREE.ConeGeometry(0.12, 0.5, 4);
    xf(leaf, (i - 2) * 0.13, 1.2 - Math.abs(i - 2) * 0.06, -0.12 - Math.abs(i - 2) * 0.04, -0.55, 0, (i - 2) * -0.35);
    paintBy(leaf, (x, y, z, nx, ny, nz, col, prm) => { col.copy(COL.leaf).multiplyScalar(1.2); prm[1] = 0.2; });
    parts.push(leaf);
  }
  const bloom = new THREE.IcosahedronGeometry(0.1, 0);
  xf(bloom, 0.18, 1.3, -0.05);
  paintBy(bloom, (x, y, z, nx, ny, nz, col, prm) => { col.copy(COL.blossom); prm[3] = 0.25; });
  parts.push(bloom);
  // stubby feet
  for (const sx of [-0.26, 0.26]) {
    const f = new THREE.BoxGeometry(0.24, 0.18, 0.32);
    xf(f, sx, 0.09, 0.05);
    paintBy(f, (x, y, z, nx, ny, nz, col, prm) => { col.copy(COL.stoneDark); prm[0] = 0.7; });
    parts.push(f);
  }
  if (shell) {
    // a carved stone shield over its face and front
    const sh = new THREE.SphereGeometry(0.8, 12, 8, -1.15, 2.3, 0.35, 1.95);
    xf(sh, 0, 0.66, 0.08);
    paintBy(sh, (x, y, z, nx, ny, nz, col, prm) => {
      const band = Math.abs(y - 0.66) < 0.08;
      col.copy(band ? COL.gold : COL.marble).multiplyScalar(band ? 0.8 : 0.92);
      prm[0] = 0.9; prm[1] = y > 1.1 ? 0.6 : 0.1; prm[3] = band ? 0.2 : 0;
    });
    parts.push(sh);
  }
  return merge(parts);
}

export class Foes {
  constructor(game, scene) {
    this.g = game;
    this.list = [];
    this.mat = worldMaterial({ shadow: false });
    this.geo = [mosslingGeometry(false), mosslingGeometry(true)];
    this.eyeMat = glowMaterial('#fff0a0', { alpha: 1, intensity: 6 });
    this.eyeGeo = new THREE.PlaneGeometry(0.32, 0.32);
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    // a small pool, reused every run
    for (let i = 0; i < 6; i++) {
      const root = new THREE.Group();
      const body = new THREE.Mesh(this.geo[0], this.mat);
      root.add(body);
      const eyes = [];
      for (const sx of [-0.2, 0.2]) {
        const e = new THREE.Mesh(this.eyeGeo, this.eyeMat);
        e.position.set(sx * 0.62, 0.76, 0.6);
        root.add(e);
        eyes.push(e);
      }
      root.visible = false;
      this.group.add(root);
      this.list.push({
        root, body, eyes, alive: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), yaw: 0, plat: null,
        state: 'idle', t: 0, hp: 3, shell: false, squash: 0, hitT: 0, lungeDir: new THREE.Vector3(), awake: false,
        wakeRadius: 9, hopT: 0, id: i, strafe: 1,
      });
    }
  }

  reset() {
    for (const f of this.list) { f.alive = false; f.root.visible = false; }
    this.slain = 0;
  }

  spawn(plat, lx, lz, shell = false) {
    const f = this.list.find((x) => !x.alive);
    if (!f) return null;
    f.alive = true;
    f.root.visible = true;
    f.body.geometry = this.geo[shell ? 1 : 0];
    f.shell = shell;
    f.hp = shell ? 5 : 3;
    f.maxHp = f.hp;
    f.plat = plat;
    f.pos.set(lx, 0, lz).applyMatrix4(plat.matrix);
    f.vel.set(0, 0, 0);
    f.state = 'idle';
    f.t = rng() * 2;
    f.awake = false;
    f.squash = 0;
    f.hitT = 0;
    f.yaw = Math.atan2(-lx, -lz);
    f.strafe = rng() < 0.5 ? 1 : -1;
    return f;
  }

  count() {
    let n = 0;
    for (const f of this.list) if (f.alive) n++;
    return n;
  }

  nearest(p, range, yaw, arc) {
    let best = null, bd = range;
    for (const f of this.list) {
      if (!f.alive || f.state === 'dead') continue;
      const dx = f.pos.x - p.x, dz = f.pos.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > bd || Math.abs(f.pos.y - p.y) > 2.5) continue;
      const a = Math.abs(wrapAngle(Math.atan2(dx, dz) - yaw));
      if (a > arc) continue;
      bd = d;
      best = f;
    }
    return best;
  }

  // The knight swings: returns how many foes were struck.
  strike(kind, dmg, p, yaw, reach, arc, charge = 0) {
    let n = 0;
    const g = this.g;
    for (const f of this.list) {
      if (!f.alive || f.state === 'dead') continue;
      const dx = f.pos.x - p.x, dz = f.pos.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > reach + 0.6 || Math.abs(f.pos.y - p.y) > 1.8) continue;
      const a = Math.abs(wrapAngle(Math.atan2(dx, dz) - yaw));
      if (a > arc / 2 && d > 1.0) continue;
      n++;
      _v.set(f.pos.x, f.pos.y + 0.7, f.pos.z);
      // shellbacks turn light blows aside unless struck from behind
      const front = Math.abs(wrapAngle(Math.atan2(-dx, -dz) - f.yaw)) < 1.1;
      if (f.shell && kind === 'light' && front && f.state !== 'recover' && f.state !== 'hit') {
        g.onFoeBlock(_v, f);
        f.squash = 0.4;
        f.vel.set(dx / d, 0, dz / d).multiplyScalar(2.5);
        continue;
      }
      f.hp -= dmg;
      f.hitT = 0.25;
      f.squash = 1;
      const kb = kind === 'heavy' ? 9 + charge * 4 : 4.5;
      f.vel.set((dx / (d || 1)) * kb, 0, (dz / (d || 1)) * kb);
      g.onFoeHit(_v, f, kind, f.hp <= 0);
      if (f.hp <= 0) {
        f.state = 'dead';
        f.t = 0;
        this.slain++;
      } else {
        f.state = 'hit';
        f.t = 0;
      }
    }
    return n;
  }

  update(dt) {
    const g = this.g, hero = g.hero, w = g.world;
    for (const f of this.list) {
      if (!f.alive) continue;
      f.t += dt;
      f.hitT = Math.max(0, f.hitT - dt);
      f.squash = damp(f.squash, 0, 8, dt);
      if (f.plat) w.carry(f.pos, f.plat);
      const dx = hero.pos.x - f.pos.x, dz = hero.pos.z - f.pos.z;
      const d = Math.hypot(dx, dz);
      const sameLevel = Math.abs(hero.pos.y - f.pos.y) < 2.5 && hero.mode === 'ground';
      const toHero = Math.atan2(dx, dz);
      let ax = 0, az = 0, sp = 0;
      switch (f.state) {
        case 'idle':
          if (sameLevel && d < f.wakeRadius) { f.state = 'notice'; f.t = 0; g.onFoeNotice(f); }
          break;
        case 'notice':
          f.yaw = dampAngle(f.yaw, toHero, 8, dt);
          if (f.t > 0.5) { f.state = 'chase'; f.t = 0; }
          break;
        case 'chase':
          f.yaw = dampAngle(f.yaw, toHero, 6, dt);
          if (d > 3.4) { sp = 3.4; ax = dx / d; az = dz / d; }
          else {
            // circle at striking distance, then wind up
            ax = (-dz / d) * f.strafe; az = (dx / d) * f.strafe; sp = 1.6;
          }
          if (!sameLevel && f.t > 3) { f.state = 'idle'; }
          if (d < 4.2 && f.t > 0.9 + f.id * 0.35 && hero.alive()) { f.state = 'windup'; f.t = 0; g.onFoeWindup(f); }
          break;
        case 'windup':
          f.yaw = dampAngle(f.yaw, toHero, 10, dt);
          if (f.t > 0.62) {
            f.state = 'lunge';
            f.t = 0;
            f.lungeDir.set(dx, 0, dz).normalize();
            f.hitDone = false;
          }
          break;
        case 'lunge': {
          const k = 1 - f.t / 0.36;
          sp = 0;
          f.vel.set(f.lungeDir.x * 11 * Math.max(0, k), 0, f.lungeDir.z * 11 * Math.max(0, k));
          if (!f.hitDone && d < 1.15 && Math.abs(hero.pos.y - f.pos.y) < 1.5) {
            f.hitDone = true;
            const r = hero.hurt(f.shell ? 14 : 11, f.lungeDir.x, f.lungeDir.z, 1, 'foe');
            if (r === 'hit') g.onFoeLanded(f);
          }
          if (f.t > 0.36) { f.state = 'recover'; f.t = 0; f.vel.multiplyScalar(0.3); }
          break;
        }
        case 'recover':
          if (f.t > 0.8) { f.state = 'chase'; f.t = 0; f.strafe = -f.strafe; }
          break;
        case 'hit':
          if (f.t > 0.4) { f.state = 'chase'; f.t = 0.3; }
          break;
        case 'dead':
          if (f.t > 0.01 && !f.burst) {
            f.burst = true;
            g.onFoeDeath(f);
          }
          if (f.t > 0.25) { f.alive = false; f.root.visible = false; f.burst = false; }
          break;
      }
      if (sp > 0) {
        f.vel.x = damp(f.vel.x, ax * sp, 6, dt);
        f.vel.z = damp(f.vel.z, az * sp, 6, dt);
        f.hopT += dt * (2.5 + sp);
      } else if (f.state !== 'lunge') {
        f.vel.x = damp(f.vel.x, 0, 5, dt);
        f.vel.z = damp(f.vel.z, 0, 5, dt);
      }
      // keep apart from each other and from the knight
      for (const o of this.list) {
        if (o === f || !o.alive) continue;
        const ox = f.pos.x - o.pos.x, oz = f.pos.z - o.pos.z;
        const od = Math.hypot(ox, oz);
        if (od < 1.3 && od > 1e-3) { f.pos.x += (ox / od) * (1.3 - od) * 0.5; f.pos.z += (oz / od) * (1.3 - od) * 0.5; }
      }
      if (d < 0.9 && d > 1e-3 && f.state !== 'lunge' && hero.mode === 'ground') {
        f.pos.x -= (dx / d) * (0.9 - d);
        f.pos.z -= (dz / d) * (0.9 - d);
      }
      _v.set(f.pos.x + f.vel.x * dt, f.pos.y, f.pos.z + f.vel.z * dt);
      w.pushOut(_v, 0.5);
      const p = w.groundAt(_v, 0.8, 1.0, _g);
      if (p) {
        f.pos.set(_v.x, _g.y, _v.z);
        f.plat = p;
      } else if (f.state === 'hit' || f.state === 'dead') {
        // knocked into the void
        f.pos.copy(_v);
        f.pos.y -= 9 * dt;
        f.plat = null;
        if (f.state !== 'dead') { f.state = 'dead'; f.t = 0; this.slain++; }
      } else {
        f.vel.set(0, 0, 0);
      }
    }
  }

  // visuals: squash and stretch, hops, flaring eyes
  sync(camera, time) {
    for (const f of this.list) {
      if (!f.alive) continue;
      const r = f.root;
      let sy = 1, sxz = 1, lift = 0, tilt = 0;
      if (f.state === 'windup') {
        const k = Math.min(1, f.t / 0.62);
        sy = 1 - 0.32 * k + Math.sin(f.t * 60) * 0.03 * k;
        sxz = 1 + 0.2 * k;
      } else if (f.state === 'lunge') {
        sy = 1.25; sxz = 0.85; lift = Math.sin(Math.min(1, f.t / 0.36) * Math.PI) * 0.9; tilt = 0.4;
      } else if (f.state === 'chase' || f.state === 'notice') {
        const h = Math.abs(Math.sin(f.hopT * Math.PI));
        lift = h * 0.22;
        sy = 0.92 + h * 0.14;
        sxz = 1.04 - h * 0.06;
      } else if (f.state === 'idle') {
        sy = 1 + Math.sin(time * 2 + f.id) * 0.03;
      } else if (f.state === 'dead') {
        sy = 1 + f.t * 3; sxz = 1 + f.t * 3;
      }
      sy -= f.squash * 0.25;
      sxz += f.squash * 0.18;
      r.position.set(f.pos.x, f.pos.y + lift, f.pos.z);
      r.rotation.set(tilt, f.yaw, 0);
      r.scale.set(sxz, sy, sxz);
      const flare = f.state === 'windup' ? 1.8 + Math.sin(f.t * 40) * 0.4 : f.state === 'lunge' ? 2 : f.hitT > 0 ? 0.3 : 1;
      for (const e of f.eyes) {
        e.quaternion.copy(camera.quaternion);
        e.parent.updateMatrixWorld();
        // keep the eye cards facing the camera in world space
        e.quaternion.premultiply(_q.copy(r.quaternion).invert());
        e.scale.setScalar(flare);
      }
    }
  }
}

const _q = new THREE.Quaternion();
