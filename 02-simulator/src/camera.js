// The camera that frames the stall for any screen shape. Input uses this same camera to turn
// screen points into counter points, so a touch always lands where it looks like it lands.

import * as THREE from 'three';
import * as L from './layout.js';
import { clamp, lerp } from './util.js';

const _v = new THREE.Vector3();

export class CameraRig {
  constructor() {
    this.cam = new THREE.PerspectiveCamera(30, 1, 0.3, 60);
    this.target = new THREE.Vector3(0, 1.3, 0.4);
    this.w = 1; this.h = 1;
    this.margins = { top: 120, bottom: 12, left: 8, right: 8 };
    this.pitch = 0.6; this.dist = 10;
    this.points = [];
    const sx = L.SEATS_X[L.SEATS_X.length - 1] + 0.18;
    // customers and the front of the counter must always be in frame
    this.points.push([-sx, 2.2, L.SEAT_Z], [sx, 2.2, L.SEAT_Z], [-sx, 1.3, L.SEAT_Z], [sx, 1.3, L.SEAT_Z]);
    this.points.push([L.COUNTER.x0 + 0.1, L.WS, L.COUNTER.z1 - 0.08], [L.COUNTER.x1 - 0.1, L.WS, L.COUNTER.z1 - 0.08]);
    this.title = false;
  }

  resize(w, h, margins) {
    this.w = w; this.h = h;
    if (margins) Object.assign(this.margins, margins);
    this.fit();
  }

  place(pitch, d, target) {
    const c = this.cam;
    c.position.set(target.x, target.y + Math.sin(pitch) * d, target.z + Math.cos(pitch) * d);
    c.lookAt(target);
    c.updateMatrixWorld(true);
    c.updateProjectionMatrix();
  }

  fit() {
    const aspect = this.w / this.h;
    const c = this.cam;
    c.aspect = aspect;
    const t = clamp((1.7 - aspect) / (1.7 - 0.5), 0, 1);
    this.pitch = lerp(0.6, 0.78, t);
    c.fov = lerp(30, 32, t);
    if (aspect > 1.9) { this.pitch = 0.56; c.fov = 30; }
    const m = this.margins;
    const rx0 = -1 + 2 * m.left / this.w, rx1 = 1 - 2 * m.right / this.w;
    const ry0 = -1 + 2 * m.bottom / this.h, ry1 = 1 - 2 * m.top / this.h;
    const target = this.target.set(0, 1.25, 0.35);
    let d = 10;
    for (let it = 0; it < 6; it++) {
      let lo = 2, hi = 80;
      for (let k = 0; k < 28; k++) {
        const mid = (lo + hi) / 2;
        this.place(this.pitch, mid, target);
        const b = this.bounds();
        if (b[2] - b[0] <= rx1 - rx0 && b[3] - b[1] <= ry1 - ry0) hi = mid; else lo = mid;
      }
      d = hi;
      this.place(this.pitch, d, target);
      const b = this.bounds();
      const cx = (b[0] + b[2]) / 2 - (rx0 + rx1) / 2;
      const cy = (b[1] + b[3]) / 2 - (ry0 + ry1) / 2;
      const th = Math.tan(c.fov * Math.PI / 360) * d;
      // pan the target in the camera plane
      const right = _v.set(1, 0, 0);
      target.addScaledVector(right, cx * th * aspect);
      const up = new THREE.Vector3(0, Math.cos(this.pitch), -Math.sin(this.pitch));
      target.addScaledVector(up, cy * th);
    }
    this.dist = d;
    this.place(this.pitch, d, target);
    this.base = { pos: c.position.clone(), quat: c.quaternion.clone(), fov: c.fov };
  }

  bounds() {
    let x0 = 9, y0 = 9, x1 = -9, y1 = -9;
    for (const p of this.points) {
      _v.set(p[0], p[1], p[2]).project(this.cam);
      if (_v.x < x0) x0 = _v.x; if (_v.x > x1) x1 = _v.x;
      if (_v.y < y0) y0 = _v.y; if (_v.y > y1) y1 = _v.y;
    }
    return [x0, y0, x1, y1];
  }

  // world -> CSS pixels
  project(x, y, z, out) {
    _v.set(x, y, z).project(this.cam);
    out[0] = (_v.x * 0.5 + 0.5) * this.w;
    out[1] = (-_v.y * 0.5 + 0.5) * this.h;
    out[2] = _v.z;
    return out;
  }

  // CSS pixels -> point on the horizontal plane y = py
  unproject(sx, sy, py, out) {
    const c = this.cam;
    _v.set(sx / this.w * 2 - 1, -(sy / this.h * 2 - 1), 0.5).unproject(c);
    const ox = c.position.x, oy = c.position.y, oz = c.position.z;
    let dx = _v.x - ox, dy = _v.y - oy, dz = _v.z - oz;
    const t = Math.abs(dy) < 1e-6 ? 0 : (py - oy) / dy;
    out[0] = ox + dx * t; out[1] = py; out[2] = oz + dz * t;
    return out;
  }

  // how many pixels a world radius r covers at a point
  pixelRadius(x, y, z, r) {
    const dist = Math.hypot(x - this.cam.position.x, y - this.cam.position.y, z - this.cam.position.z);
    const f = this.h / (2 * Math.tan(this.cam.fov * Math.PI / 360));
    return r * f / dist;
  }
}
