// A tileable 256x256 noise texture made at start up, shared by every ink shader.
//   R: soft fbm (edges, washes)      G: paper fibres
//   B: bristle streaks (fast across, slow along)   A: cellular blotches (pooling ink)

import * as THREE from 'three';
import { Rng } from '../util.js';

const N = 256;

function lattice(fx, fy, rng) {
  const a = new Float32Array(fx * fy);
  for (let i = 0; i < a.length; i++) a[i] = rng.next();
  return a;
}

function valueNoise(out, fx, fy, amp, rng) {
  const L = lattice(fx, fy, rng);
  for (let y = 0; y < N; y++) {
    const gy = (y / N) * fy;
    const iy = Math.floor(gy), ty = gy - iy;
    const sy = ty * ty * (3 - 2 * ty);
    const y0 = (iy % fy) * fx, y1 = ((iy + 1) % fy) * fx;
    for (let x = 0; x < N; x++) {
      const gx = (x / N) * fx;
      const ix = Math.floor(gx), tx = gx - ix;
      const sx = tx * tx * (3 - 2 * tx);
      const x0 = ix % fx, x1 = (ix + 1) % fx;
      const a = L[y0 + x0], b = L[y0 + x1], c = L[y1 + x0], d = L[y1 + x1];
      out[y * N + x] += amp * ((a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy);
    }
  }
}

function normalize(a) {
  let lo = 1e9, hi = -1e9;
  for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const s = 1 / (hi - lo || 1);
  for (let i = 0; i < a.length; i++) a[i] = (a[i] - lo) * s;
}

export function makeNoiseTexture() {
  const rng = new Rng(4242);
  const R = new Float32Array(N * N), G = new Float32Array(N * N), B = new Float32Array(N * N), A = new Float32Array(N * N);
  // R: fbm
  let amp = 1;
  for (const f of [4, 8, 16, 32, 64]) { valueNoise(R, f, f, amp, rng); amp *= 0.5; }
  normalize(R);
  // B: streaks, many lines across, slow change along
  valueNoise(B, 64, 4, 1, rng);
  valueNoise(B, 128, 8, 0.5, rng);
  valueNoise(B, 32, 2, 0.6, rng);
  normalize(B);
  for (let i = 0; i < B.length; i++) { const v = B[i]; B[i] = v * v * (3 - 2 * v); }
  // G: paper fibres, short random strands
  valueNoise(G, 64, 64, 0.35, rng);
  valueNoise(G, 128, 128, 0.25, rng);
  for (let k = 0; k < 1400; k++) {
    const x0 = rng.next() * N, y0 = rng.next() * N;
    const ang = rng.next() * Math.PI;
    const len = 4 + rng.next() * 18;
    const w = 0.15 + rng.next() * 0.35;
    const dx = Math.cos(ang), dy = Math.sin(ang);
    for (let s = 0; s < len; s += 0.5) {
      const x = Math.floor(x0 + dx * s + N) % N, y = Math.floor(y0 + dy * s + N) % N;
      G[y * N + x] += w * (1 - Math.abs(s / len - 0.5) * 1.6);
    }
  }
  normalize(G);
  // A: cellular blotches (distance to nearest of a set of points, wrapping)
  const pts = [];
  for (let i = 0; i < 40; i++) pts.push([rng.next() * N, rng.next() * N]);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let d1 = 1e9;
      for (const [px, py] of pts) {
        let dx = Math.abs(x - px), dy = Math.abs(y - py);
        if (dx > N / 2) dx = N - dx;
        if (dy > N / 2) dy = N - dy;
        const d = dx * dx + dy * dy;
        if (d < d1) d1 = d;
      }
      A[y * N + x] = Math.sqrt(d1);
    }
  }
  normalize(A);
  valueNoise(A, 32, 32, 0.25, rng);
  normalize(A);

  const data = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    data[i * 4] = R[i] * 255;
    data[i * 4 + 1] = G[i] * 255;
    data[i * 4 + 2] = B[i] * 255;
    data[i * 4 + 3] = A[i] * 255;
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}
