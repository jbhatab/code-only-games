// The camera: frames the open book in any screen shape, turns the book a quarter for an
// upright phone, and maps between screen pixels and the page.
import * as THREE from 'three';
import { clamp, lerp } from './util.js';

const FIT_X = 15.7, FIT_Z = 10.6;

export class View {
  constructor(world) {
    this.world = world;
    this.camera = new THREE.PerspectiveCamera(26, 1, 0.5, 200);
    this.width = 1280; this.height = 720;
    this.insets = { top: 0, bottom: 0, left: 0, right: 0 };
    this.hud = { top: 52, bottom: 84, left: 0, right: 0 };
    this.portrait = false;
    this.fitDist = 50;
    this.target = new THREE.Vector3();
    this.baseTarget = new THREE.Vector3();
    this.zoom = 1;
    this.pan = new THREE.Vector2();
    this.yaw = 0;
    this.pitch = 0.95;
    this.pxPerUnit = 30;
    this.shake = 0;
    this.shakeT = 0;
    this.offY = 0;
    this.offX = 0;
    this.title = false;
    this.titleBlend = 0;
    this._v = new THREE.Vector3();
    this._r = new THREE.Raycaster();
    this._n = new THREE.Vector2();
    this.right = new THREE.Vector3(1, 0, 0);
    this.fwd = new THREE.Vector3(0, 0, -1);
  }

  setHud(h) { Object.assign(this.hud, h); }

  resize(w, h, insets) {
    this.width = Math.max(1, w); this.height = Math.max(1, h);
    if (insets) this.insets = insets;
    this.portrait = h > w * 1.05;
    this.camera.aspect = this.width / this.height;
    this.fit();
  }

  // Safe rectangle in pixels that the battlefield must fit inside.
  safeRect() {
    const I = this.insets, H = this.hud;
    const x0 = I.left + H.left + 6, x1 = this.width - I.right - H.right - 6;
    const y0 = I.top + H.top + 4, y1 = this.height - I.bottom - H.bottom - 4;
    return [x0, y0, Math.max(40, x1), Math.max(40, y1)];
  }

  orient(dist) {
    const cam = this.camera;
    const yaw = this.yaw, pitch = this.pitch;
    const t = this.target;
    cam.position.set(
      t.x + Math.sin(yaw) * Math.cos(pitch) * dist,
      t.y + Math.sin(pitch) * dist,
      t.z + Math.cos(yaw) * Math.cos(pitch) * dist,
    );
    cam.up.set(0, 1, 0);
    cam.lookAt(t);
    cam.updateMatrixWorld(true);
  }

  fit() {
    const cam = this.camera;
    this.yaw = this.portrait ? -Math.PI / 2 : 0;
    this.pitch = this.portrait ? 1.02 : 0.96;
    const [x0, y0, x1, y1] = this.safeRect();
    const sw = x1 - x0, sh = y1 - y0;
    // centre the projection on the safe rectangle
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    this.offX = cx - this.width / 2; this.offY = cy - this.height / 2;
    cam.setViewOffset(this.width, this.height, -this.offX, -this.offY, this.width, this.height);
    cam.updateProjectionMatrix();
    this.target.set(0, 0, 0);
    let dist = 60;
    const pts = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const y of [0, 0.6]) pts.push(new THREE.Vector3(sx * FIT_X, y, sz * FIT_Z));
    const v = this._v;
    for (let it = 0; it < 24; it++) {
      this.orient(dist);
      let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
      for (const p of pts) {
        v.copy(p).project(cam);
        const px = (v.x * 0.5 + 0.5) * this.width, py = (-v.y * 0.5 + 0.5) * this.height;
        minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); maxY = Math.max(maxY, py);
      }
      const k = Math.max((maxX - minX) / sw, (maxY - minY) / sh);
      dist *= Math.pow(k, 0.85);
      // shift the target so the box sits in the middle of the safe rect
      const ex = (minX + maxX) / 2 - cx, ey = (minY + maxY) / 2 - cy;
      const ppu = this.unitPx();
      this.camRight(this.right); this.camFwd(this.fwd);
      this.target.addScaledVector(this.right, (ex / ppu) * 0.8);
      this.target.addScaledVector(this.fwd, (-ey / ppu) * 0.8 / Math.sin(this.pitch));
    }
    this.fitDist = dist;
    this.baseTarget.copy(this.target);
    this.apply();
  }

  camRight(out) {
    out.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    return out;
  }
  camFwd(out) {
    // ground direction that is "up" on screen
    out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    return out;
  }

  unitPx() {
    const cam = this.camera, v = this._v;
    v.copy(this.target).project(cam);
    const ax = v.x, ay = v.y;
    this.camRight(this.right);
    v.copy(this.target).add(this.right).project(cam);
    return Math.max(1e-3, Math.hypot((v.x - ax) * 0.5 * this.width, (v.y - ay) * 0.5 * this.height));
  }

  // Apply zoom, pan and shake for this frame.
  apply(dt = 0) {
    const z = this.zoom;
    // keep the pan inside the book
    const lim = (1 - 1 / z);
    this.pan.x = clamp(this.pan.x, -FIT_X * lim, FIT_X * lim);
    this.pan.y = clamp(this.pan.y, -FIT_Z * lim, FIT_Z * lim);
    this.target.set(this.baseTarget.x + this.pan.x, this.baseTarget.y, this.baseTarget.z + this.pan.y);
    let dist = this.fitDist / z;
    if (this.titleBlend > 0) {
      // the title view leans in closer over the left page
      const b = this.titleBlend;
      this.target.x = lerp(this.target.x, this.portrait ? -2 : -3.2, b);
      this.target.z = lerp(this.target.z, this.portrait ? 0 : 1.0, b);
      dist = lerp(dist, this.fitDist * (this.portrait ? 0.78 : 0.7), b);
    }
    this.orient(dist);
    if (this.shake > 0.001) {
      this.shakeT += dt * 60;
      const s = this.shake;
      this.camera.position.x += Math.sin(this.shakeT * 1.7) * s * 0.12;
      this.camera.position.y += Math.sin(this.shakeT * 2.3 + 1) * s * 0.1;
      this.camera.position.z += Math.cos(this.shakeT * 1.9) * s * 0.12;
      this.camera.updateMatrixWorld(true);
      this.shake *= Math.max(0, 1 - dt * 6);
    }
    this.pxPerUnit = this.unitPx();
  }

  // Back to the whole spread (a new game, a new folio).
  reset() {
    this.zoom = 1;
    this.pan.set(0, 0);
    this.shake = 0;
  }

  // Point the camera where the next frame will, without drawing (the bot aims through it).
  follow(game) {
    this.titleBlend = game.phase === 'title' ? 1 : Math.min(1, Math.max(0, 1 - game.time * 1.1));
    this.apply(0);
  }

  addShake(s) { this.shake = Math.min(1.2, this.shake + s); }

  zoomAt(factor, sx, sy) {
    const before = [0, 0];
    const ok = this.toWorld(sx, sy, before);
    this.zoom = clamp(this.zoom * factor, 1, 3.2);
    this.apply();
    const after = [0, 0];
    if (ok && this.toWorld(sx, sy, after)) {
      this.pan.x += before[0] - after[0];
      this.pan.y += before[1] - after[1];
      this.apply();
    }
  }

  panBy(dx, dy) {
    const ppu = Math.max(1, this.pxPerUnit);
    this.camRight(this.right); this.camFwd(this.fwd);
    const wx = -(dx / ppu) * this.right.x + (dy / ppu) * this.fwd.x * 1.15;
    const wz = -(dx / ppu) * this.right.z + (dy / ppu) * this.fwd.z * 1.15;
    this.pan.x += wx; this.pan.y += wz;
    this.apply();
  }

  // Screen pixel to page point. Returns false if the ray misses.
  toWorld(sx, sy, out) {
    const n = this._n;
    n.set((sx / this.width) * 2 - 1, -(sy / this.height) * 2 + 1);
    this._r.setFromCamera(n, this.camera);
    const o = this._r.ray.origin, d = this._r.ray.direction;
    if (d.y > -1e-4) return false;
    let h = 0.05;
    let x = 0, z = 0;
    for (let k = 0; k < 3; k++) {
      const t = (h - o.y) / d.y;
      x = o.x + d.x * t; z = o.z + d.z * t;
      h = this.world.height(x, z);
    }
    out[0] = x; out[1] = z;
    return true;
  }

  toScreen(x, y, z, out) {
    const v = this._v.set(x, y, z).project(this.camera);
    out[0] = (v.x * 0.5 + 0.5) * this.width;
    out[1] = (-v.y * 0.5 + 0.5) * this.height;
    return v.z < 1;
  }
}
