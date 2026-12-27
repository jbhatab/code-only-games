// Paper pieces: flat cut shapes with real thickness and an inked outline on their faces.
// Every face triangle carries its distance to the outline (aEdge) so the shader can ink
// the cut edges at a steady pixel width at any distance.
import * as THREE from 'three';

const BIG = 1000;

// A growable bag of non-indexed triangles with all our attributes.
export class PaperBuilder {
  constructor() {
    this.pos = []; this.nor = []; this.col = []; this.edge = [];
    this.part = []; this.pivot = []; this.paint = []; this.uv = [];
  }

  // one triangle; e = [dist to edge opposite a, opposite b, opposite c] already handled by caller
  tri(a, b, c, n, color, edgeFlags, meta) {
    // edgeFlags: [bc is outline, ca is outline, ab is outline]
    const ha = heightTo(a, b, c), hb = heightTo(b, c, a), hc = heightTo(c, a, b);
    const ea = [edgeFlags[0] ? ha : 0, 0, 0];
    const eb = [0, edgeFlags[1] ? hb : 0, 0];
    const ec = [0, 0, edgeFlags[2] ? hc : 0];
    // components for edges that are not outlines are pushed far away
    for (let k = 0; k < 3; k++) {
      if (!edgeFlags[k]) { ea[k] += BIG; eb[k] += BIG; ec[k] += BIG; }
    }
    this.push(a, n, color, ea, meta);
    this.push(b, n, color, eb, meta);
    this.push(c, n, color, ec, meta);
  }

  push(p, n, color, e, meta) {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.col.push(color[0], color[1], color[2]);
    this.edge.push(e[0], e[1], e[2]);
    this.part.push(meta.part || 0);
    this.pivot.push(meta.pivot ? meta.pivot[0] : 0, meta.pivot ? meta.pivot[1] : 0);
    this.paint.push(meta.kind || 0, meta.shade ?? 1, meta.gold || 0);
    this.uv.push(meta.u !== undefined ? meta.u : p[0], meta.v !== undefined ? meta.v : p[2]);
  }

  // A flat polygon in a plane given by origin o and axes ax, ay (each a 3 vector), with thickness t
  // along the plane normal. pts are 2D [x,y] pairs, counter clockwise. Sides take sideColor.
  slab(pts, o, ax, ay, t, color, sideColor, meta = {}, opts = {}) {
    const nz = cross(ax, ay);
    normalize(nz);
    const flat = [];
    for (const p of pts) flat.push(new THREE.Vector2(p[0], p[1]));
    if (THREE.ShapeUtils.isClockWise(flat)) flat.reverse();
    const P = flat.map((v) => [v.x, v.y]);
    const tris = THREE.ShapeUtils.triangulateShape(flat, []);
    const n = P.length;
    const to3 = (p, h) => [
      o[0] + ax[0] * p[0] + ay[0] * p[1] + nz[0] * h,
      o[1] + ax[1] * p[0] + ay[1] * p[1] + nz[1] * h,
      o[2] + ax[2] * p[0] + ay[2] * p[1] + nz[2] * h,
    ];
    const isOut = (i, j) => Math.abs(i - j) === 1 || Math.abs(i - j) === n - 1;
    const h = t / 2;
    const front = opts.noFront ? null : P.map((p) => to3(p, h));
    const back = opts.noBack ? null : P.map((p) => to3(p, -h));
    const nb = [-nz[0], -nz[1], -nz[2]];
    const area2 = (i, j, k) => (P[j][0] - P[i][0]) * (P[k][1] - P[i][1]) - (P[k][0] - P[i][0]) * (P[j][1] - P[i][1]);
    for (let [i, j, k] of tris) {
      if (area2(i, j, k) < 0) { const t = j; j = k; k = t; }
      if (front) this.tri(front[i], front[j], front[k], nz, color, [isOut(j, k), isOut(k, i), isOut(i, j)], uvMeta(meta, P[i], P[j], P[k], 0));
      if (back) this.tri(back[i], back[k], back[j], nb, opts.backColor || color, [isOut(k, j), isOut(j, i), isOut(i, k)], uvMeta(meta, P[i], P[k], P[j], 1));
    }
    if (t > 0 && !opts.noSides) {
      const sm = Object.assign({}, meta, { kind: 0, gold: 0, shade: 1 });
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a = to3(P[i], h), b = to3(P[j], h), c = to3(P[j], -h), d = to3(P[i], -h);
        const ex = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const sn = cross(ex, nz);
        normalize(sn);
        // keep sides facing out of the shape
        this.tri(a, d, c, sn, sideColor, [false, false, false], sm);
        this.tri(a, c, b, sn, sideColor, [false, false, false], sm);
      }
    }
  }

  // A planar quad or polygon face given directly in 3D (for pop up buildings), inked on its outline.
  face(pts3, color, meta = {}) {
    // project to the face's own 2D frame for triangulation
    const o = pts3[0];
    const e1 = sub(pts3[1], o); normalize(e1);
    let nrm = [0, 0, 0];
    for (let i = 0; i < pts3.length; i++) {
      const a = pts3[i], b = pts3[(i + 1) % pts3.length];
      nrm[0] += (a[1] - b[1]) * (a[2] + b[2]);
      nrm[1] += (a[2] - b[2]) * (a[0] + b[0]);
      nrm[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    normalize(nrm);
    // optionally turn the face so it looks away from a point inside the solid
    if (meta.inside) {
      let cx = 0, cy = 0, cz = 0;
      for (const p of pts3) { cx += p[0]; cy += p[1]; cz += p[2]; }
      const k = 1 / pts3.length;
      const out = [cx * k - meta.inside[0], cy * k - meta.inside[1], cz * k - meta.inside[2]];
      if (dot(out, nrm) < 0) {
        const m2 = Object.assign({}, meta); delete m2.inside;
        return this.face(pts3.slice().reverse(), color, m2);
      }
    }
    const e2 = cross(nrm, e1);
    const P = pts3.map((p) => { const d = sub(p, o); return new THREE.Vector2(dot(d, e1), dot(d, e2)); });
    const tris = THREE.ShapeUtils.triangulateShape(P, []);
    const n = pts3.length;
    const isOut = (i, j) => Math.abs(i - j) === 1 || Math.abs(i - j) === n - 1;
    for (let [i, j, k] of tris) {
      const ar = (P[j].x - P[i].x) * (P[k].y - P[i].y) - (P[k].x - P[i].x) * (P[j].y - P[i].y);
      if (ar < 0) { const t = j; j = k; k = t; }
      const m = Object.assign({}, meta); delete m.inside;
      this.tri(pts3[i], pts3[j], pts3[k], nrm, color, [isOut(j, k), isOut(k, i), isOut(i, j)], m);
    }
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aEdge', new THREE.Float32BufferAttribute(this.edge, 3));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(this.part, 1));
    g.setAttribute('aPivot', new THREE.Float32BufferAttribute(this.pivot, 2));
    g.setAttribute('aPaint', new THREE.Float32BufferAttribute(this.paint, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeBoundingSphere();
    return g;
  }
}

function uvMeta(meta, a, b, c, side) { return meta; }

function heightTo(a, b, c) {
  // distance from a to the line through b and c
  const bc = sub(c, b), ba = sub(a, b);
  const cr = cross(bc, ba);
  const l = Math.hypot(bc[0], bc[1], bc[2]) || 1e-6;
  return Math.hypot(cr[0], cr[1], cr[2]) / l;
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function normalize(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; v[0] /= l; v[1] /= l; v[2] /= l; return v; }

export function rgb(hex, mul = 1) {
  const c = new THREE.Color(hex);
  return [c.r * mul, c.g * mul, c.b * mul];
}

// GLSL shared by every paper material: ink outline and a faint paper grain.
export const INK_GLSL = /* glsl */`
  varying vec3 vEdge;
  varying vec3 vPaint;
  uniform vec3 uInk;
  uniform float uInkW;
  uniform float uInkAmt;
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float inkLine() {
    float d = min(min(vEdge.x, vEdge.y), vEdge.z);
    float w = fwidth(d);
    float line = max(uInkW, w * 0.9);
    return 1.0 - smoothstep(line - w * 0.5, line + w * 0.75, d);
  }
`;

// Patch a MeshStandardMaterial so it reads our vertex colours, paint kinds, gold and ink edges.
// extraVertex / extraFragment let callers add their own animation or tint.
export function paperMaterial(opts = {}) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: opts.roughness ?? 0.86,
    metalness: 0,
    side: opts.side ?? THREE.FrontSide,
    transparent: !!opts.transparent,
  });
  const uniforms = Object.assign({
    uInk: { value: new THREE.Color(opts.ink || '#2b1e14') },
    uInkW: { value: opts.inkW ?? 0.012 },
    uInkAmt: { value: opts.inkAmt ?? 0.85 },
  }, opts.uniforms || {});
  mat.userData.uniforms = uniforms;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aEdge;
        attribute vec3 aPaint;
        varying vec3 vEdge;
        varying vec3 vPaint;
        ${opts.vertexHead || ''}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        ${opts.normalBody || ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vEdge = aEdge; vPaint = aPaint;
        ${opts.vertexBody || ''}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        ${INK_GLSL}
        ${opts.fragmentHead || ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 paperCol = diffuseColor.rgb;
        ${opts.colorBody || ''}
        float grain = hash12(floor(gl_FragCoord.xy * 0.5)) * 0.05 - 0.025;
        paperCol *= 1.0 + grain;
        paperCol = mix(paperCol, uInk, inkLine() * uInkAmt);
        diffuseColor.rgb = paperCol;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.3, vPaint.z);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 1.0, vPaint.z);`);
    if (opts.patch) opts.patch(sh);
  };
  mat.customProgramCacheKey = () => 'paper-' + (opts.key || 'base');
  return mat;
}
