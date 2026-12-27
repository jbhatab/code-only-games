// Terrain mesh: a lathe-like grid along the trench profile, snapped onto the
// rock field with Newton steps, with ambient occlusion and sun visibility baked
// from the field itself. Split into chunks so the camera only draws what it sees.
import * as THREE from 'three';
import { U, GLSL_COMMON, GLSL_FRAG, lin } from './gfx.js';
import {
  field, wallR, axisX, axisZ, Z_SCALE, FLOOR_Y, VENTS, LANTERN, shelfH,
} from './field.js';
import { clamp, smoothstep, noise2, noise3, lerp } from './util.js';

function shelfBase(rho) {
  let h = -33 + (rho - 62) * 0.055;
  h -= 7 * smoothstep(84, 62, rho);
  h += Math.min(Math.max(0, rho - 182) * 0.9, 18);
  return h;
}
function smax(a, b, k) { const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1); return a * (1 - h) + b * h + k * h * (1 - h); }
function smin(a, b, k) { const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1); return b * (1 - h) + a * h - k * h * (1 - h); }
function f2(r, y) { return smin(smax(y - shelfBase(r), wallR(y) - r, 6), y - FLOOR_Y, 10); }

// Profile of the trench in (radius, y), from far out on the shelf to the axis on the floor.
function buildProfile(count) {
  const raw = [];
  for (let r = 222; r >= 64; r -= 1) raw.push([r, shelfBase(r)]);
  for (let y = shelfBase(64) - 1; y > FLOOR_Y + 4; y -= 0.5) raw.push([wallR(y), y]);
  for (let r = wallR(FLOOR_Y + 4); r >= 0; r -= 1) raw.push([r, FLOOR_Y]);
  // snap onto the smooth 2D field
  for (const p of raw) {
    for (let it = 0; it < 6; it++) {
      const f = f2(p[0], p[1]);
      const gr = (f2(p[0] + 0.1, p[1]) - f2(p[0] - 0.1, p[1])) / 0.2;
      const gy = (f2(p[0], p[1] + 0.1) - f2(p[0], p[1] - 0.1)) / 0.2;
      const g2 = gr * gr + gy * gy + 1e-6;
      p[0] -= f * gr / g2; p[1] -= f * gy / g2;
    }
    if (p[0] < 0) p[0] = 0;
  }
  // drop points that fold back, then resample by arc length
  const pts = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const a = pts[pts.length - 1], b = raw[i];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d > 0.25) pts.push(b);
  }
  const acc = [0];
  for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = acc[acc.length - 1];
  const out = [];
  let k = 0;
  for (let j = 0; j < count; j++) {
    const s = total * j / (count - 1);
    while (k < acc.length - 2 && acc[k + 1] < s) k++;
    const t = (s - acc[k]) / Math.max(1e-6, acc[k + 1] - acc[k]);
    out.push([lerp(pts[k][0], pts[k + 1][0], t), lerp(pts[k][1], pts[k + 1][1], t)]);
  }
  return out;
}

const SUN = (() => { const l = Math.hypot(0.25, 1, 0.15); return [0.25 / l, 1 / l, 0.15 / l]; })();

const C = {
  sand: lin('#dcd3bb'), sandDark: lin('#b3a88f'), algaeRed: lin('#9a5d50'), algaeGreen: lin('#6f8f58'),
  rock1: lin('#7d776b'), moss: lin('#5f7d4e'), slate: lin('#4f5a6b'), sediment: lin('#8f928c'), ochre: lin('#a07a45'),
  dark: lin('#33363d'), darkSed: lin('#5d6064'), ooze: lin('#7d786c'), basalt: lin('#2a2523'), rust: lin('#94502a'), mat: lin('#d8d6c4'),
};
function mix3(out, a, b, t) { out[0] = a[0] + (b[0] - a[0]) * t; out[1] = a[1] + (b[1] - a[1]) * t; out[2] = a[2] + (b[2] - a[2]) * t; }

function colorAt(x, y, z, nx, ny, nz, out) {
  const n1 = noise2(x * 0.07 + 3, z * 0.07 - 2) * 0.5 + 0.5;
  const n2 = noise3(x * 0.2, y * 0.2, z * 0.2) * 0.5 + 0.5;
  const flat = smoothstep(0.55, 0.85, ny);
  const tmp = [0, 0, 0];
  let glow = 0;
  if (y > -50) {
    mix3(out, C.sand, C.sandDark, smoothstep(0.35, 0.8, n1));
    const th = Math.atan2((z - axisZ(y)) / Z_SCALE, x - axisX(y));
    // reef side has red algae crusts, kelp side green
    const reef = smoothstep(-0.2, -0.5, th) * smoothstep(-1.4, -0.9, th);
    const kelp = smoothstep(0.2, 0.5, th) * smoothstep(1.4, 0.9, th);
    if (reef > 0) { mix3(tmp, out, C.algaeRed, smoothstep(0.45, 0.7, n2) * 0.7); mix3(out, out, tmp, reef); }
    if (kelp > 0) { mix3(tmp, out, C.algaeGreen, smoothstep(0.4, 0.7, n2) * 0.6); mix3(out, out, tmp, kelp); }
    mix3(tmp, C.rock1, C.moss, smoothstep(0.3, 0.8, ny) * 0.6);
    mix3(out, tmp, out, flat);
  } else if (y > -105) {
    mix3(out, C.rock1, C.moss, smoothstep(0.2, 0.9, ny) * n2 * 0.7);
    mix3(tmp, out, C.slate, smoothstep(-60, -100, y));
    out[0] = tmp[0]; out[1] = tmp[1]; out[2] = tmp[2];
  } else if (y > -195) {
    mix3(out, C.slate, C.sediment, flat * 0.8);
    if (n2 > 0.62) mix3(out, out, C.ochre, smoothstep(0.62, 0.8, n2) * 0.6);
    mix3(tmp, out, C.dark, smoothstep(-150, -195, y));
    out[0] = tmp[0]; out[1] = tmp[1]; out[2] = tmp[2];
  } else if (y > -330) {
    mix3(out, C.dark, C.darkSed, flat * 0.85);
    glow = smoothstep(0.58, 0.78, n2) * (1 - flat * 0.5);
  } else {
    mix3(out, C.dark, C.ooze, flat);
    glow = smoothstep(0.62, 0.8, n2) * (1 - flat) * 0.8;
    for (let i = 0; i < VENTS.length; i++) {
      const v = VENTS[i];
      const d = Math.hypot(x - v.x, z - v.z);
      if (d < 22) {
        const t = smoothstep(22, 6, d);
        mix3(out, out, C.basalt, t);
        if (n2 > 0.5) mix3(out, out, C.rust, t * smoothstep(0.5, 0.75, n2));
        if (d > 6 && d < 13) mix3(out, out, C.mat, smoothstep(13, 8, d) * smoothstep(6, 8, d) * 0.7 * n1);
      }
    }
    const dl = Math.hypot(x - LANTERN.x, z - LANTERN.z);
    if (dl < 16) { mix3(out, out, C.basalt, smoothstep(16, 6, dl) * 0.7); glow = Math.max(glow, smoothstep(16, 4, dl) * n2); }
  }
  return glow;
}

export function buildTerrain(quality) {
  const NI = quality === 'low' ? 192 : 280; // around
  const NJ = quality === 'low' ? 236 : 318; // along the profile
  const prof = buildProfile(NJ);
  const W = NI + 1;
  const nv = W * NJ;
  const pos = new Float32Array(nv * 3);
  const nrm = new Float32Array(nv * 3);
  const col = new Float32Array(nv * 3);
  const mat = new Float32Array(nv * 3);
  const g = { x: 0, y: 0, z: 0 };
  const e = 0.3;
  for (let j = 0; j < NJ; j++) {
    const r = prof[j][0], y0 = prof[j][1];
    for (let i = 0; i < W; i++) {
      const th = (i % NI) / NI * Math.PI * 2;
      let x = axisX(y0) + Math.cos(th) * r;
      let y = y0;
      let z = axisZ(y0) + Math.sin(th) * r * Z_SCALE;
      let gx = 0, gy = 1, gz = 0, gl = 1;
      for (let it = 0; it < 8; it++) {
        const f = field(x, y, z);
        gx = field(x + e, y, z) - f; gy = field(x, y + e, z) - f; gz = field(x, y, z + e) - f;
        const g2 = (gx * gx + gy * gy + gz * gz) / (e * e) + 1e-6;
        let sx = f * gx / e / g2, sy = f * gy / e / g2, sz = f * gz / e / g2;
        const sl = Math.hypot(sx, sy, sz);
        if (sl > 3) { sx *= 3 / sl; sy *= 3 / sl; sz *= 3 / sl; }
        x -= sx; y -= sy; z -= sz;
        if (Math.abs(f) < 0.02) break;
      }
      // final normal from the field gradient
      gx = field(x + e, y, z) - field(x - e, y, z);
      gy = field(x, y + e, z) - field(x, y - e, z);
      gz = field(x, y, z + e) - field(x, y, z - e);
      gl = Math.hypot(gx, gy, gz) || 1;
      const k = (j * W + i) * 3;
      pos[k] = x; pos[k + 1] = y; pos[k + 2] = z;
      nrm[k] = gx / gl; nrm[k + 1] = gy / gl; nrm[k + 2] = gz / gl;
    }
  }
  // smooth normals a touch with grid neighbours to soften the noise facets
  // and bake occlusion, sun visibility and colour
  const slope = 1; // field is close to a distance near the surface
  const tc = [0, 0, 0];
  for (let v = 0; v < nv; v++) {
    const k = v * 3;
    const x = pos[k], y = pos[k + 1], z = pos[k + 2];
    const nx = nrm[k], ny = nrm[k + 1], nz = nrm[k + 2];
    let occ = 0;
    const steps = [1.2, 3, 6.5, 12];
    const wts = [0.4, 0.3, 0.2, 0.12];
    for (let s = 0; s < 4; s++) {
      const d = steps[s];
      const f = field(x + nx * d, y + ny * d, z + nz * d) / slope;
      occ += Math.max(0, d - Math.max(f, 0)) / d * wts[s];
    }
    const ao = clamp(1 - occ * 1.25, 0.12, 1);
    let sky = 1;
    if (y > -190) {
      let t = 2;
      for (let s = 0; s < 6; s++) {
        const f = field(x + SUN[0] * t + nx, y + SUN[1] * t + ny, z + SUN[2] * t + nz);
        sky = Math.min(sky, clamp(f / (t * 0.22) + 0.15, 0, 1));
        t *= 1.75;
      }
    } else sky = 0.3;
    const glow = colorAt(x, y, z, nx, ny, nz, tc);
    col[k] = tc[0]; col[k + 1] = tc[1]; col[k + 2] = tc[2];
    mat[k] = ao; mat[k + 1] = sky; mat[k + 2] = glow;
  }

  // chunks
  const SECT = 6, BANDS = 9;
  const group = new THREE.Group();
  group.name = 'terrain';
  const material = makeTerrainMaterial();
  const chunks = [];
  for (let b = 0; b < BANDS; b++) {
    const j0 = Math.floor(b * (NJ - 1) / BANDS), j1 = Math.floor((b + 1) * (NJ - 1) / BANDS);
    for (let s = 0; s < SECT; s++) {
      const i0 = Math.floor(s * NI / SECT), i1 = Math.floor((s + 1) * NI / SECT);
      const cw = i1 - i0 + 1, ch = j1 - j0 + 1;
      const cp = new Float32Array(cw * ch * 3), cn = new Float32Array(cw * ch * 3), cc = new Float32Array(cw * ch * 3), cm = new Float32Array(cw * ch * 3);
      let q = 0;
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const k = (j * W + i) * 3;
          for (let c = 0; c < 3; c++) { cp[q + c] = pos[k + c]; cn[q + c] = nrm[k + c]; cc[q + c] = col[k + c]; cm[q + c] = mat[k + c]; }
          q += 3;
        }
      }
      const idx = new Uint32Array((cw - 1) * (ch - 1) * 6);
      let t = 0;
      for (let j = 0; j < ch - 1; j++) {
        for (let i = 0; i < cw - 1; i++) {
          const a = j * cw + i, bb = a + 1, c = a + cw, d = c + 1;
          idx[t++] = a; idx[t++] = c; idx[t++] = bb;
          idx[t++] = bb; idx[t++] = c; idx[t++] = d;
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(cp, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(cn, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(cc, 3));
      geo.setAttribute('aMat', new THREE.BufferAttribute(cm, 3));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      geo.computeBoundingSphere();
      // make sure winding faces the water: check one triangle against its normal
      const mesh = new THREE.Mesh(geo, material);
      mesh.matrixAutoUpdate = false;
      chunks.push(mesh);
      group.add(mesh);
    }
  }
  // fix winding globally: test the first chunk with a sample
  {
    const geo = chunks[0].geometry;
    const p = geo.attributes.position.array, n = geo.attributes.normal.array, ix = geo.index.array;
    const a = ix[0] * 3, b = ix[1] * 3, c = ix[2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * n[a] + cy * n[a + 1] + cz * n[a + 2] < 0) {
      for (const m of chunks) {
        const arr = m.geometry.index.array;
        for (let i = 0; i < arr.length; i += 3) { const tt = arr[i + 1]; arr[i + 1] = arr[i + 2]; arr[i + 2] = tt; }
      }
    }
  }
  return { group, chunks, material, triangles: (NI) * (NJ - 1) * 2 };
}

export function makeTerrainMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: U,
    vertexShader: /* glsl */`
      attribute vec3 aMat;
      attribute vec3 color;
      varying vec3 vPos; varying vec3 vN; varying vec3 vCol; varying vec3 vMat;
      void main() {
        vPos = position; vN = normal; vCol = color; vMat = aMat;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: GLSL_FRAG + /* glsl */`
      varying vec3 vPos; varying vec3 vN; varying vec3 vCol; varying vec3 vMat;
      void main() {
        vec3 n = normalize(vN);
        vec3 an = abs(n); an /= (an.x + an.y + an.z);
        vec4 tx = texture2D(uNoiseTex, vPos.zy * 0.09);
        vec4 ty = texture2D(uNoiseTex, vPos.xz * 0.09);
        vec4 tz = texture2D(uNoiseTex, vPos.xy * 0.09);
        vec4 t = tx * an.x + ty * an.y + tz * an.z;
        vec4 fx = texture2D(uNoiseTex, vPos.zy * 0.5);
        vec4 fy = texture2D(uNoiseTex, vPos.xz * 0.5);
        vec4 fz = texture2D(uNoiseTex, vPos.xy * 0.5);
        vec4 f = fx * an.x + fy * an.y + fz * an.z;
        vec3 alb = vCol * (0.62 + 0.55 * t.g) * (0.8 + 0.4 * f.b);
        // sand ripples on flat shelf sand
        float flatS = smoothstep(0.75, 0.95, n.y) * step(-55.0, vPos.y);
        float rip = sin(dot(vPos.xz, vec2(0.9, 0.45)) * 1.6 + t.r * 9.0);
        alb *= 1.0 + flatS * rip * 0.08;
        // rock strata on walls
        alb *= 1.0 - (1.0 - an.y) * 0.12 * sin(vPos.y * 2.3 + t.b * 6.0);
        float ao = vMat.x, sky = vMat.y, glow = vMat.z;
        vec3 sunDir = normalize(vec3(0.25, 1.0, 0.15));
        vec3 s = sunAt(vPos.y);
        vec3 light = s * max(dot(n, sunDir), 0.0) * sky * 0.85;
        light += caustics(vPos) * s * smoothstep(0.1, 0.9, n.y) * sky * 1.1;
        light += skyAmbient(vPos.y, n.y) * (ao * 0.85 + 0.15);
        float inCone;
        light += lampAt(vPos, n, inCone) * (0.6 + 0.4 * ao);
        light += pointLights(vPos, n) * (0.5 + 0.5 * ao);
        vec3 col = alb * light;
        // in the dark below, a faint blue sheen on rock edges keeps the walls readable
        float deepK = smoothstep(-140.0, -220.0, vPos.y);
        float edgeF = pow(1.0 - abs(dot(n, normalize(uCamPos - vPos))), 3.0);
        col += vec3(0.02, 0.075, 0.11) * edgeF * deepK * (0.6 + glow) * (0.7 + 0.6 * t.g);
        // living specks on deep rock: small, sparse, twinkling, and only near
        vec4 g4 = texture2D(uNoiseTex, (vPos.xz + vPos.y * 0.7) * 0.9);
        float spk0 = smoothstep(0.86, 0.95, g4.a * f.a + g4.r * 0.25) * glow;
        float camD = length(vPos - uCamPos);
        float spk = spk0 * (1.0 - smoothstep(25.0, 60.0, camD));
        col += spk * vec3(0.1, 0.8, 0.9) * (0.4 + 0.6 * sin(uTime * 1.3 + g4.b * 40.0));
        // the hadal floor: luminous mats, and the Lantern's pulse running over them
        float deepF = smoothstep(-322.0, -342.0, vPos.y);
        if (deepF > 0.0) {
          vec4 m4 = texture2D(uNoiseTex, vPos.xz * 0.021 + 0.3);
          float matm = smoothstep(0.5, 0.72, m4.g * 0.7 + t.r * 0.3) * smoothstep(0.3, 0.8, n.y);
          vec3 matc = mix(vec3(0.05, 0.22, 0.32), vec3(0.2, 0.1, 0.38), m4.b);
          col += matc * matm * deepF * (0.55 + 0.45 * f.r) * (0.75 + 0.25 * sin(uTime * 0.5 + m4.r * 12.0)) * 0.55;
          float dl = length(vPos.xz - uPulse.xz);
          float ring = exp(-abs(dl - uPulse.w) * 0.3) * (1.0 - smoothstep(20.0, 120.0, uPulse.w));
          col += vec3(1.0, 0.78, 0.45) * ring * deepF * (0.12 + matm * 0.5 + glow * 0.4);
        }
        if (uWave.w > 0.0) {
          float wdS = length(vPos - uWave.xyz) - uWave.w;
          float inside = 1.0 - smoothstep(-30.0, 0.0, wdS);
          col += vec3(0.25, 0.75, 0.9) * exp(-abs(wdS) * 0.2) * (0.2 + glow * 1.6);
          col += vec3(0.12, 0.55, 0.7) * inside * (glow * 0.08 + spk0 * 2.5 + 0.015);
        }
        gl_FragColor = vec4(finalize(water(col, vPos)), 1.0);
      }`,
  });
}

// Show only chunks the fog does not swallow.
export function cullTerrain(terrain, cam, far) {
  for (const m of terrain.chunks) {
    const bs = m.geometry.boundingSphere;
    const d = cam.distanceTo(bs.center) - bs.radius;
    m.visible = d < far;
  }
}
