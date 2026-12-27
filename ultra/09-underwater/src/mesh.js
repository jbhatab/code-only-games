// Procedural geometry builder: lathed bodies, fins, blobs and merged primitives,
// with per-vertex colour (rgb + emissive strength) and an auxiliary channel
// (usually "how far along the body", which the shaders use to animate).
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

export class Builder {
  constructor() {
    this.p = []; this.n = []; this.c = []; this.a = []; this.i = [];
  }
  get count() { return this.p.length / 3; }
  vert(x, y, z, nx, ny, nz, col, aux = 0, aux2 = 0) {
    this.p.push(x, y, z);
    const l = Math.hypot(nx, ny, nz) || 1;
    this.n.push(nx / l, ny / l, nz / l);
    this.c.push(col[0], col[1], col[2], col[3] || 0);
    this.a.push(aux, aux2);
    return this.p.length / 3 - 1;
  }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }

  // Body lathed along z. rings: [{z, rx, ry, ox = 0, oy = 0}] from head (+z) to tail (-z).
  // colorFn(ringIndex, angle, ring) -> [r,g,b,e]. auxFn(ring) -> value.
  lathe(rings, seg, colorFn, auxFn, capHead = true, capTail = true) {
    const start = this.count;
    const nr = rings.length;
    for (let k = 0; k < nr; k++) {
      const R = rings[k];
      const prev = rings[Math.max(0, k - 1)], next = rings[Math.min(nr - 1, k + 1)];
      const dz = prev.z - next.z || 1e-3;
      const drx = (next.rx - prev.rx) / dz, dry = (next.ry - prev.ry) / dz;
      for (let s = 0; s <= seg; s++) {
        const ang = s / seg * Math.PI * 2;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const x = (R.ox || 0) + ca * R.rx, y = (R.oy || 0) + sa * R.ry;
        // normal of an elliptical section, tilted by the radius change along z
        let nx = ca / Math.max(R.rx, 1e-3), ny = sa / Math.max(R.ry, 1e-3);
        const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
        const nz = -(drx * ca * ca + dry * sa * sa) * -1;
        this.vert(x, y, R.z, nx, ny, nz, colorFn(k, ang, R), auxFn ? auxFn(R, k) : 0, ang);
      }
    }
    const W = seg + 1;
    for (let k = 0; k < nr - 1; k++) {
      for (let s = 0; s < seg; s++) {
        const a = start + k * W + s, b = a + 1, c = a + W, d = c + 1;
        this.tri(a, c, b); this.tri(b, c, d);
      }
    }
    if (capHead) {
      const R = rings[0];
      const ci = this.vert(R.ox || 0, R.oy || 0, R.z + Math.min(R.rx, R.ry) * 0.3, 0, 0, 1, colorFn(0, 0, R), auxFn ? auxFn(R, 0) : 0);
      for (let s = 0; s < seg; s++) this.tri(ci, start + s, start + s + 1);
    }
    if (capTail) {
      const R = rings[nr - 1];
      const base = start + (nr - 1) * W;
      const ci = this.vert(R.ox || 0, R.oy || 0, R.z - Math.min(R.rx, R.ry) * 0.3, 0, 0, -1, colorFn(nr - 1, 0, R), auxFn ? auxFn(R, nr - 1) : 0);
      for (let s = 0; s < seg; s++) this.tri(ci, base + s + 1, base + s);
    }
    return this;
  }

  // Flat double-sided fin from a fan of points (first point is the root).
  fin(pts, col, auxFn, normal, aux2Fn) {
    const nrm = normal || (() => {
      const a = pts[0], b = pts[1], c = pts[2];
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    })();
    const s1 = this.count;
    for (const p of pts) this.vert(p[0], p[1], p[2], nrm[0], nrm[1], nrm[2], typeof col === 'function' ? col(p) : col, auxFn ? auxFn(p) : 0, aux2Fn ? aux2Fn(p) : 0);
    for (let k = 1; k < pts.length - 1; k++) this.tri(s1, s1 + k, s1 + k + 1);
    const s2 = this.count;
    for (const p of pts) this.vert(p[0], p[1], p[2], -nrm[0], -nrm[1], -nrm[2], typeof col === 'function' ? col(p) : col, auxFn ? auxFn(p) : 0, aux2Fn ? aux2Fn(p) : 0);
    for (let k = 1; k < pts.length - 1; k++) this.tri(s2, s2 + k + 1, s2 + k);
    return this;
  }

  // Ribbon strip from a list of [x,y,z] centre points with half-width vectors.
  strip(centers, halfW, col, auxFn) {
    const s1 = this.count;
    for (let k = 0; k < centers.length; k++) {
      const c = centers[k], w = halfW[k];
      const c0 = centers[Math.max(0, k - 1)], c1 = centers[Math.min(centers.length - 1, k + 1)];
      const tx = c1[0] - c0[0], ty = c1[1] - c0[1], tz = c1[2] - c0[2];
      let nx = ty * w[2] - tz * w[1], ny = tz * w[0] - tx * w[2], nz = tx * w[1] - ty * w[0];
      const nl = Math.hypot(nx, ny, nz) || 1;
      const nn = nl > 1e-6 ? [nx / nl, ny / nl, nz / nl] : [0, 0, 1];
      this.vert(c[0] - w[0], c[1] - w[1], c[2] - w[2], nn[0], nn[1], nn[2], typeof col === 'function' ? col(k, 0) : col, auxFn ? auxFn(k, 0) : 0);
      this.vert(c[0] + w[0], c[1] + w[1], c[2] + w[2], nn[0], nn[1], nn[2], typeof col === 'function' ? col(k, 1) : col, auxFn ? auxFn(k, 1) : 0);
    }
    for (let k = 0; k < centers.length - 1; k++) {
      const a = s1 + k * 2;
      this.tri(a, a + 1, a + 2); this.tri(a + 1, a + 3, a + 2);
    }
    return this;
  }

  // Add a three.js geometry transformed by a matrix, with a colour (or colour function).
  geo(g, matrix, col, auxFn) {
    const gg = g.index ? g.toNonIndexed() : g.clone();
    if (matrix) gg.applyMatrix4(matrix);
    const P = gg.attributes.position.array, N = gg.attributes.normal.array;
    const s = this.count;
    for (let k = 0; k < P.length; k += 3) {
      const cc = typeof col === 'function' ? col(P[k], P[k + 1], P[k + 2], N[k], N[k + 1], N[k + 2]) : col;
      this.vert(P[k], P[k + 1], P[k + 2], N[k], N[k + 1], N[k + 2], cc, auxFn ? auxFn(P[k], P[k + 1], P[k + 2]) : 0);
    }
    for (let k = 0; k < P.length / 3; k += 3) this.tri(s + k, s + k + 1, s + k + 2);
    gg.dispose();
    return this;
  }

  // Displaced blob (rock, coral head, nodule) from an icosphere.
  blob(cx, cy, cz, r, detail, dispFn, colFn, sx = 1, sy = 1, sz = 1) {
    let g = new THREE.IcosahedronGeometry(1, detail);
    g.deleteAttribute('normal'); g.deleteAttribute('uv');
    g = mergeVertices(g, 1e-4);
    const pos = g.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      let x = pos.getX(k), y = pos.getY(k), z = pos.getZ(k);
      const d = dispFn ? dispFn(x, y, z) : 1;
      pos.setXYZ(k, cx + x * r * d * sx, cy + y * r * d * sy, cz + z * r * d * sz);
    }
    g.computeVertexNormals();
    const P = pos.array, N = g.attributes.normal.array;
    const s = this.count;
    for (let k = 0; k < P.length; k += 3) {
      const cc = colFn ? colFn(P[k], P[k + 1], P[k + 2], N[k], N[k + 1], N[k + 2]) : [1, 1, 1, 0];
      this.vert(P[k], P[k + 1], P[k + 2], N[k], N[k + 1], N[k + 2], cc, 0);
    }
    const ix = g.index.array;
    for (let k = 0; k < ix.length; k += 3) this.tri(s + ix[k], s + ix[k + 1], s + ix[k + 2]);
    g.dispose();
    return this;
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 4));
    g.setAttribute('aux', new THREE.Float32BufferAttribute(this.a, 2));
    const n = this.count;
    g.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere();
    return g;
  }
}

// Turn a plain geometry into an instanced one sharing its attributes.
export function instanced(base, capacity, attrs) {
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  for (const k in base.attributes) g.setAttribute(k, base.attributes[k]);
  const out = {};
  for (const [name, size] of attrs) {
    const arr = new Float32Array(capacity * size);
    const at = new THREE.InstancedBufferAttribute(arr, size);
    at.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute(name, at);
    out[name] = at;
  }
  g.instanceCount = 0;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return { geo: g, attrs: out };
}

export const rgb = (hex, e = 0) => {
  const c = new THREE.Color(hex);
  return [Math.pow(c.r, 2.2), Math.pow(c.g, 2.2), Math.pow(c.b, 2.2), e];
};
export const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, (a[3] || 0) + ((b[3] || 0) - (a[3] || 0)) * t];
