// The painted look: a brush stroke canvas made at load, shared light uniforms and the shader code
// every surface uses so the whole frame reads as one oil painting.
import * as THREE from 'three';
import { makeRng } from '../core/math.js';

// ---------------------------------------------------------------------------------------------
// Brush strokes. R: long strokes along U. G: short dabs. B: canvas grain. A: broad colour blotches.
export function makeBrushTexture(size = 512) {
  const rng = makeRng(7);
  const chan = (draw) => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const g = cv.getContext('2d');
    g.fillStyle = 'rgb(128,128,128)';
    g.fillRect(0, 0, size, size);
    draw(g);
    return g.getImageData(0, 0, size, size).data;
  };
  const stroke = (g, x, y, len, wid, ang, val, bristles, bend) => {
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const cx = x + ox * size, cy = y + oy * size;
        if (cx < -len || cx > size + len || cy < -len || cy > size + len) continue;
        g.save();
        g.translate(cx, cy);
        g.rotate(ang);
        for (let b = 0; b < bristles; b++) {
          const off = (b / (bristles - 1 || 1) - 0.5) * wid;
          const v = Math.max(0, Math.min(255, val + (rng() - 0.5) * 60));
          g.strokeStyle = `rgba(${v | 0},${v | 0},${v | 0},${0.25 + rng() * 0.45})`;
          g.lineWidth = 1 + rng() * (wid / bristles) * 1.6;
          g.lineCap = 'round';
          const s0 = -len / 2 + rng() * len * 0.15, s1 = len / 2 - rng() * len * 0.2;
          g.beginPath();
          g.moveTo(s0, off);
          g.quadraticCurveTo(0, off + bend, s1, off + bend * 0.3);
          g.stroke();
        }
        g.restore();
      }
    }
  };
  const k = size / 512;
  const R = chan((g) => {
    for (let i = 0; i < 1500; i++) {
      stroke(g, rng() * size, rng() * size, (40 + rng() * 110) * k, (6 + rng() * 12) * k,
        (rng() - 0.5) * 0.22, 60 + rng() * 140, 5 + ((rng() * 4) | 0), (rng() - 0.5) * 8 * k);
    }
  });
  const G = chan((g) => {
    for (let i = 0; i < 2600; i++) {
      stroke(g, rng() * size, rng() * size, (10 + rng() * 26) * k, (4 + rng() * 7) * k,
        rng() * Math.PI, 50 + rng() * 150, 3 + ((rng() * 3) | 0), (rng() - 0.5) * 4 * k);
    }
  });
  const data = new Uint8Array(size * size * 4);
  // value noise blotches for A, fine grain for B
  const blot = new Float32Array(16 * 16);
  for (let i = 0; i < blot.length; i++) blot[i] = rng();
  const bl = (x, y) => {
    const fx = (x / size) * 16, fy = (y / size) * 16;
    const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const a = blot[(iy & 15) * 16 + (ix & 15)], b = blot[(iy & 15) * 16 + ((ix + 1) & 15)];
    const c = blot[((iy + 1) & 15) * 16 + (ix & 15)], d = blot[((iy + 1) & 15) * 16 + ((ix + 1) & 15)];
    return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      data[i] = R[i];
      data[i + 1] = G[i];
      // canvas weave: two crossed sine threads plus grain
      const weave = Math.sin(x * 1.9) * Math.sin(y * 1.9) * 0.5 + 0.5;
      data[i + 2] = Math.max(0, Math.min(255, 128 + (weave - 0.5) * 50 + (rng() - 0.5) * 70));
      data[i + 3] = Math.max(0, Math.min(255, bl(x, y) * 255));
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------------------------
// Shared uniforms: every painted material points at these same objects.
export const MAX_SPH = 14;
export const U = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(-0.72, 0.52, -0.46).normalize() },
  uSunCol: { value: new THREE.Color('#ffe0ae') },
  uSkyTop: { value: new THREE.Color('#41679a') },
  uSkyHor: { value: new THREE.Color('#f6cf9e') },
  uSkyHorCool: { value: new THREE.Color('#b8b6d6') },
  uSkyLow: { value: new THREE.Color('#e9d2c0') },
  uShadowCol: { value: new THREE.Color('#aaa6d6') },
  uBounceCol: { value: new THREE.Color('#d9a68a') },
  uFogDen: { value: 0.0042 },
  uCloudY: { value: -46 },
  uLantern: { value: new THREE.Vector4(0, 0, 0, 1) },
  uLanternCol: { value: new THREE.Color('#ffb347') },
  uBrush: { value: null },
  uSph: { value: Array.from({ length: MAX_SPH }, () => new THREE.Vector4(0, -999, 0, 0.01)) },
  uStorm: { value: 0 },
  uBloom: { value: 0 },
};

export const PAINT_COMMON = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uSkyTop;
uniform vec3 uSkyHor;
uniform vec3 uSkyHorCool;
uniform vec3 uSkyLow;
uniform vec3 uShadowCol;
uniform vec3 uBounceCol;
uniform float uFogDen;
uniform float uCloudY;
uniform vec4 uLantern;
uniform vec3 uLanternCol;
uniform sampler2D uBrush;
uniform vec4 uSph[${MAX_SPH}];
uniform float uStorm;

vec3 skyColor(vec3 dir) {
  float y = dir.y;
  // the horizon is gold toward the sun and cools to lavender away from it
  vec2 hz = normalize(dir.xz + 1e-4);
  float toSun = dot(hz, normalize(uSunDir.xz)) * 0.5 + 0.5;
  vec3 hor = mix(uSkyHorCool, uSkyHor, toSun * toSun);
  vec3 c = mix(hor, uSkyTop, smoothstep(0.02, 0.6, y));
  c = mix(c, uSkyLow, smoothstep(0.0, -0.3, y));
  float sd = max(dot(dir, uSunDir), 0.0);
  c += uSunCol * (pow(sd, 5.0) * 0.32 + pow(sd, 48.0) * 0.5);
  return c;
}

vec3 applyFog(vec3 col, vec3 wp) {
  vec3 d = wp - cameraPosition;
  float dist = length(d);
  vec3 dir = d / max(dist, 0.001);
  float f = 1.0 - exp(-dist * uFogDen);
  float under = smoothstep(uCloudY + 8.0, uCloudY - 6.0, wp.y);
  f = max(f, under * 0.92);
  vec3 fc = skyColor(dir);
  fc = mix(fc, vec3(0.96, 0.88, 0.80), under * 0.5);
  return mix(col, fc, clamp(f, 0.0, 1.0));
}

float sphShadow(vec3 ro, vec3 rd, vec4 s) {
  vec3 oc = ro - s.xyz;
  float b = dot(oc, rd);
  float c = dot(oc, oc) - s.w * s.w;
  float h = b * b - c;
  float d = sqrt(max(0.0, s.w * s.w - h)) - s.w;
  float t = -b - sqrt(max(h, 0.0));
  return (t < 0.0) ? 1.0 : smoothstep(0.0, 1.0, 1.6 * d / t);
}

float bigShadow(vec3 p) {
  float s = 1.0;
  for (int i = 0; i < ${MAX_SPH}; i++) s *= sphShadow(p, uSunDir, uSph[i]);
  return s;
}

// brush strokes projected in three planes; on vertical faces they run level, on tops they swirl
float strokesTri(vec3 p, vec3 n, float sc) {
  vec3 an = abs(n);
  vec3 w = an * an * an * an;
  w /= (w.x + w.y + w.z);
  float sx = texture(uBrush, vec2(p.z, p.y * 2.3) * sc).r;
  float sz = texture(uBrush, vec2(p.x, p.y * 2.3) * sc + 0.37).r;
  float a = sin(p.x * 0.05) + cos(p.z * 0.043);
  mat2 r = mat2(cos(a), -sin(a), sin(a), cos(a));
  float sy = texture(uBrush, (r * p.xz) * sc * 0.8 + 0.61).r;
  return sx * w.x + sy * w.y + sz * w.z;
}

vec3 paintLight(vec3 alb, vec3 N, vec3 wp, float ao, float strokes, float shadow) {
  vec3 V = normalize(cameraPosition - wp);
  float ndl = dot(N, uSunDir);
  float w = ndl * 0.95 + (strokes - 0.5) * 0.6;
  float lit = smoothstep(-0.1, 0.3, w) * shadow;
  vec3 amb = mix(uBounceCol, uShadowCol, clamp(N.y * 0.6 + 0.5, 0.0, 1.0));
  vec3 shade = alb * amb * (0.9 + strokes * 0.25);
  vec3 light = alb * uSunCol * (0.82 + 0.32 * clamp(ndl, 0.0, 1.0));
  vec3 c = mix(shade, light, lit);
  float fr = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  float back = clamp(dot(-V, uSunDir) * 0.6 + 0.45, 0.0, 1.0);
  c += uSunCol * fr * back * (0.25 + strokes * 0.5) * (0.35 + 0.65 * shadow);
  vec3 Lp = uLantern.xyz - wp;
  float ld = length(Lp);
  float lf = uLantern.w * clamp(dot(N, Lp / max(ld, 0.001)) * 0.7 + 0.3, 0.0, 1.0) / (1.0 + ld * ld * 0.09);
  c += alb * uLanternCol * lf * 1.4;
  c *= mix(0.5, 1.0, ao);
  return c;
}
`;

// ---------------------------------------------------------------------------------------------
// Static painted geometry: per vertex albedo in "acol" and (ao, moss, variation, emissive) in "aprm".
export function worldMaterial(opts = {}) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uScale: { value: opts.scale ?? 0.11 }, uShadowOn: { value: opts.shadow === false ? 0 : 1 } },
    vertexShader: /* glsl */ `
      attribute vec3 acol;
      attribute vec4 aprm;
      varying vec3 vCol;
      varying vec4 vPrm;
      varying vec3 vN;
      varying vec3 vW;
      varying vec3 vO;
      varying vec3 vON;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vO = position;
        vON = normal;
        vN = normalize(mat3(modelMatrix) * normal);
        vCol = acol;
        vPrm = aprm;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${PAINT_COMMON}
      uniform float uScale;
      uniform float uShadowOn;
      varying vec3 vCol;
      varying vec4 vPrm;
      varying vec3 vN;
      varying vec3 vW;
      varying vec3 vO;
      varying vec3 vON;
      void main() {
        vec3 N = normalize(vN);
        float st = strokesTri(vO, normalize(vON), uScale);
        float dab = texture(uBrush, vO.xz * 0.21 + vO.y * 0.05).g;
        vec3 alb = vCol * (0.84 + st * 0.3);
        // moss gathers on tops and in the strokes
        float moss = clamp(vPrm.y * smoothstep(0.25, 0.85, N.y) + (dab - 0.5) * 0.6 * vPrm.y, 0.0, 1.0);
        if (vPrm.z > 0.5) {
          // the court: rings of worn flagstones with moss in the joints and a golden sun inlaid at its heart
          float r = length(vO.xz);
          float a = atan(vO.z, vO.x);
          float ring = r / 2.5;
          float ri = floor(ring);
          float ca = (a + 3.14159) * max(ri, 1.0) * 2.5 / 2.3 + ri * 0.37;
          float fr = fract(ring), fa = fract(ca);
          float grout = smoothstep(0.0, 0.07, fr) * smoothstep(1.0, 0.93, fr) * smoothstep(0.0, 0.05, fa) * smoothstep(1.0, 0.95, fa);
          float tv = fract(sin(dot(vec2(ri, floor(ca)), vec2(12.9898, 78.233))) * 43758.5453);
          alb *= mix(0.6, 1.0, grout) * (0.88 + tv * 0.24);
          moss = max(moss, (1.0 - grout) * 0.7 * smoothstep(-0.2, 0.4, dab - 0.3));
          float inlay = smoothstep(0.18, 0.0, abs(r - 3.2)) + smoothstep(0.12, 0.0, abs(r - 6.0)) * 0.7;
          float rays = smoothstep(0.92, 1.0, abs(sin(a * 6.0))) * step(r, 6.0) * step(3.2, r);
          alb = mix(alb, vec3(0.95, 0.72, 0.32), clamp(inlay + rays, 0.0, 1.0) * 0.8);
        }
        vec3 mossCol = mix(vec3(0.24, 0.33, 0.17), vec3(0.58, 0.66, 0.30), dab);
        alb = mix(alb, mossCol, smoothstep(0.35, 0.6, moss));
        float sh = uShadowOn > 0.5 ? bigShadow(vW) : 1.0;
        vec3 c = paintLight(alb, N, vW, vPrm.x, st, sh);
        c += vCol * vPrm.w * 2.0;
        gl_FragColor = vec4(applyFog(c, vW), 1.0);
      }`,
  });
  return mat;
}

// Helper to attach painted attributes to a geometry: one albedo colour and params for every vertex.
export function paintGeometry(geo, color, ao = 1, moss = 0, emissive = 0) {
  const n = geo.attributes.position.count;
  const c = new Float32Array(n * 3), p = new Float32Array(n * 4);
  const col = color instanceof THREE.Color ? color : new THREE.Color(color);
  for (let i = 0; i < n; i++) {
    c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b;
    p[i * 4] = ao; p[i * 4 + 1] = moss; p[i * 4 + 2] = 0; p[i * 4 + 3] = emissive;
  }
  geo.setAttribute('acol', new THREE.BufferAttribute(c, 3));
  geo.setAttribute('aprm', new THREE.BufferAttribute(p, 4));
  return geo;
}

// Soft additive glow material for sprites and shafts.
export function glowMaterial(color, opts = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uAlpha: { value: opts.alpha ?? 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uAlpha; varying vec2 vUv;
      void main() {
        float d = length(vUv - 0.5) * 2.0;
        float a = pow(max(1.0 - d, 0.0), 2.2) * uAlpha;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}
