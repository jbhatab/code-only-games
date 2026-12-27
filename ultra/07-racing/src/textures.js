// Textures made at load time: tileable noise, a soft puff for particles,
// lens drops. All numbers, no image files.
import * as THREE from 'three';
import { rng } from './util.js';

// Periodic gradient noise so the texture tiles seamlessly.
function makePeriodicNoise(period, seed) {
  const r = rng(seed);
  const gx = new Float32Array(period * period), gy = new Float32Array(period * period);
  for (let i = 0; i < period * period; i++) {
    const a = r() * Math.PI * 2;
    gx[i] = Math.cos(a); gy[i] = Math.sin(a);
  }
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const g = (ix, iy, dx, dy) => {
      const k = (((iy % period) + period) % period) * period + (((ix % period) + period) % period);
      return gx[k] * dx + gy[k] * dy;
    };
    const n00 = g(xi, yi, xf, yf), n10 = g(xi + 1, yi, xf - 1, yf);
    const n01 = g(xi, yi + 1, xf, yf - 1), n11 = g(xi + 1, yi + 1, xf - 1, yf - 1);
    const a = n00 + (n10 - n00) * u, b = n01 + (n11 - n01) * u;
    return a + (b - a) * v;
  };
}

// RGBA: r = broad fbm, g = medium fbm, b = fine fbm, a = cellular-ish speckle
export function makeNoiseTexture(size = 256) {
  const data = new Uint8Array(size * size * 4);
  const n1 = makePeriodicNoise(8, 11), n2 = makePeriodicNoise(16, 23), n3 = makePeriodicNoise(32, 37), n4 = makePeriodicNoise(64, 41);
  const fbm = (fn, base, x, y, oct) => {
    let s = 0, a = 0.5, f = 1, norm = 0;
    for (let o = 0; o < oct; o++) { s += a * fn(x * f, y * f); norm += a; a *= 0.5; f *= 2; }
    return s / norm;
  };
  const rr = rng(99);
  const speck = new Float32Array(size * size);
  for (let i = 0; i < size * size * 0.02; i++) {
    const cx = Math.floor(rr() * size), cy = Math.floor(rr() * size);
    const rad = 1 + rr() * 2.5;
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.hypot(dx, dy) / rad;
      if (d < 1) {
        const k = ((cy + dy + size) % size) * size + ((cx + dx + size) % size);
        speck[k] = Math.max(speck[k], 1 - d * d);
      }
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      // each fbm uses a lattice whose period divides the texture exactly
      const a = fbm((px, py) => n1(px, py), 8, u * 8, v * 8, 1) * 0.6 + fbm((px, py) => n2(px, py), 16, u * 16, v * 16, 1) * 0.4;
      const b = n2(u * 16, v * 16) * 0.55 + n3(u * 32, v * 32) * 0.45;
      const c = n3(u * 32, v * 32) * 0.5 + n4(u * 64, v * 64) * 0.5;
      const i = (y * size + x) * 4;
      data[i] = Math.max(0, Math.min(255, 128 + a * 190));
      data[i + 1] = Math.max(0, Math.min(255, 128 + b * 190));
      data[i + 2] = Math.max(0, Math.min(255, 128 + c * 190));
      data[i + 3] = Math.max(0, Math.min(255, speck[y * size + x] * 255));
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// Canvas texture helper for signs, banners and number boards.
export function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
