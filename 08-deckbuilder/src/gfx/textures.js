// Texture caches: card faces, panes, enemy parts, map art, labels, noise and the window's light.

import * as THREE from 'three';
import { makePane, makeFaceBase, composeFace, PANE_W, PANE_H } from '../art/cardart.js';
import { cardStats } from '../data/cards.js';
import { makeEnemyParts } from '../art/enemyart.js';
import { noiseAt, makeCanvas } from '../art/glass.js';
import { hashStr } from '../util/rng.js';

export function dataTex(glass, opts = {}) {
  const t = new THREE.DataTexture(glass.data, glass.w, glass.h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = opts.mips === false ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = opts.mips !== false;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = 2;
  t.needsUpdate = true;
  return t;
}

// UV rect for a pixel box inside a w x h image whose first data row is the image top.
export function uvRectFor(x, y, w, h, W, H, out) {
  out.set(x / W, (y + h) / H, (x + w) / W, y / H);
  return out;
}

export class TexCache {
  constructor(renderer) {
    this.renderer = renderer;
    this.panes = new Map();
    this.paneGlass = new Map();
    this.paneCanvases = new Map();
    this.faceBases = new Map();
    this.faces = new Map();
    this.faceOrder = [];
    this.enemies = new Map();
    this.misc = new Map();
    this.noise = this.makeNoise();
  }

  makeNoise() {
    const S = 256;
    const data = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const v = noiseAt(x * 0.5, y * 0.5);
      const i = (y * S + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = Math.max(0, Math.min(255, (v - 0.15) * 1.4 * 255));
      data[i + 3] = 255;
    }
    const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  }

  paneGlassOf(id) {
    let g = this.paneGlass.get(id);
    if (!g) { g = makePane(id); this.paneGlass.set(id, g); }
    return g;
  }
  pane(id) {
    let t = this.panes.get(id);
    if (!t) { t = dataTex(this.paneGlassOf(id)); this.panes.set(id, t); }
    return t;
  }
  // a small canvas copy of a pane, for painting the window's light
  paneCanvas(id) {
    let c = this.paneCanvases.get(id);
    if (c) return c;
    const g = this.paneGlassOf(id);
    const W = 32, H = 56;
    c = makeCanvas(W, H);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(W, H);
    const sx = g.w / W, sy = g.h / H;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let r = 0, gg = 0, b = 0, n = 0;
      for (let k = 0; k < 4; k++) {
        const px = Math.min(g.w - 1, Math.floor((x + (k & 1) * 0.5 + 0.25) * sx));
        const py = Math.min(g.h - 1, Math.floor((y + (k >> 1) * 0.5 + 0.25) * sy));
        const i = (py * g.w + px) * 4;
        const lead = g.data[i + 3] < 60 ? 0.15 : 1;
        r += g.data[i] * lead; gg += g.data[i + 1] * lead; b += g.data[i + 2] * lead; n++;
      }
      const o = (y * W + x) * 4;
      img.data[o] = r / n; img.data[o + 1] = gg / n; img.data[o + 2] = b / n; img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    this.paneCanvases.set(id, c);
    return c;
  }

  faceBase(id) {
    let b = this.faceBases.get(id);
    if (!b) { b = makeFaceBase(id); this.faceBases.set(id, b); }
    return b;
  }
  face(inst, nums, opts) {
    const key = inst.id + (inst.up ? '+' : '') + '|' + (nums ? nums.map((n) => n.v + ':' + n.base).join(',') : '') + (opts && opts.costColor ? '|c' : '');
    let t = this.faces.get(key);
    if (t) return t;
    const glass = composeFace(this.faceBase(inst.id), inst, nums || this.defaultNums(inst), opts || {});
    t = dataTex(glass);
    this.faces.set(key, t);
    this.faceOrder.push(key);
    if (this.faceOrder.length > 70) {
      const old = this.faceOrder.shift();
      const ot = this.faces.get(old);
      if (ot) ot.dispose();
      this.faces.delete(old);
    }
    return t;
  }
  defaultNums(inst) {
    return cardStats(inst).n.map(([k, v]) => ({ v, base: v, kind: k }));
  }

  enemy(id, variant = 0) {
    const key = id + ':' + variant;
    let e = this.enemies.get(key);
    if (!e) {
      e = makeEnemyParts(id, variant).map(({ part, glass }) => ({ part, tex: dataTex(glass), glass }));
      this.enemies.set(key, e);
    }
    return e;
  }

  get(key, maker) {
    let t = this.misc.get(key);
    if (!t) { t = maker(); this.misc.set(key, t); }
    return t;
  }
}

// The window's light: five panes painted side by side; mipmapped so the floor pools blur softly.
export class LightCanvas {
  constructor() {
    this.W = 160; this.H = 64;
    this.canvas = makeCanvas(this.W, this.H);
    this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.generateMipmaps = true;
    this.tex.minFilter = THREE.LinearMipmapLinearFilter;
    this.tex.magFilter = THREE.LinearFilter;
    this.key = '';
    this.draw([], 1);
  }
  draw(panes, sun, getCanvas, flash = 0, colors) {
    const key = panes.map((p) => (p ? p.id + ':' + (p.a || 1).toFixed(2) : '-')).join(',') + '|' + sun.toFixed(2) + '|' + flash.toFixed(2);
    if (key === this.key) return;
    this.key = key;
    const g = this.ctx;
    const W = this.W, H = this.H;
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    const sw = W / 5;
    for (let i = 0; i < 5; i++) {
      const p = panes[i];
      const x = i * sw + 3, w = sw - 6;
      g.save();
      g.beginPath();
      g.moveTo(x, H);
      g.lineTo(x, H * 0.35);
      g.quadraticCurveTo(x, 2, x + w / 2, 1);
      g.quadraticCurveTo(x + w, 2, x + w, H * 0.35);
      g.lineTo(x + w, H);
      g.closePath();
      g.clip();
      if (p && getCanvas) {
        g.globalAlpha = Math.min(1, p.a === undefined ? 1 : p.a);
        g.drawImage(getCanvas(p.id), x, 0, w, H);
        g.globalAlpha = 1;
      } else {
        // empty opening: a little pale dawn light
        g.fillStyle = `rgba(120,110,130,${0.22 * sun})`;
        g.fillRect(x, 0, w, H);
      }
      g.restore();
    }
    if (flash > 0) {
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = `rgba(255,240,200,${Math.min(1, flash)})`;
      g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'source-over';
    }
    this.tex.needsUpdate = true;
  }
}

// A canvas texture on a quad, redrawn only when its key changes.
export class Label {
  constructor(mat) {
    this.canvas = makeCanvas(4, 4);
    this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.minFilter = THREE.LinearFilter;
    this.tex.generateMipmaps = false;
    this.key = null;
    this.w = 0; this.h = 0;
    this.mat = mat(this.tex);
    this.mesh = new THREE.Mesh(Label.geo || (Label.geo = new THREE.PlaneGeometry(1, 1)), this.mat);
    this.mesh.frustumCulled = false;
  }
  set(key, w, h, dpr, draw) {
    w = Math.ceil(w); h = Math.ceil(h);
    if (key === this.key && w === this.w && h === this.h && dpr === this.dpr) return;
    this.key = key;
    const cw = Math.ceil(w * dpr), ch = Math.ceil(h * dpr);
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw; this.canvas.height = ch;
      this.tex.dispose();
      this.tex = new THREE.CanvasTexture(this.canvas);
      this.tex.minFilter = THREE.LinearFilter;
      this.tex.generateMipmaps = false;
      this.mat.uniforms.map.value = this.tex;
    }
    this.w = w; this.h = h; this.dpr = dpr;
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cw, ch);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw(g, w, h);
    this.tex.needsUpdate = true;
  }
}

export function seedOf(s) { return (hashStr(s) % 1000) / 100; }
export { PANE_W, PANE_H };
