// The small life and litter of the shelf floor at real size: pebbles, cobbles, broken
// shells, kelp wrack, urchins, sea stars, anemones, tube sponges and sea grass (modelled in
// blender/scatter.py). Thousands of them are placed once on the terrain and on the
// boulders' tops; each frame only those within a few metres of the camera are
// drawn, one instanced draw per kind, shrinking away at the edge of their range.
import * as THREE from 'three';
import { U, GLSL_COMMON, GLSL_FRAG, isPhone } from './gfx.js';
import DATA from './gen/scatter_data.js';
import { makeRng, noise2 } from './util.js';

function bytes(b64) {
  const s = atob(b64);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}
function geometryOf(d) {
  const n = d.count;
  const pq = new Int16Array(bytes(d.pos).buffer);
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) pos[i * 3 + k] = d.min[k] + (pq[i * 3 + k] + 32768) / 65535 * (d.max[k] - d.min[k]);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bytes(d.nrm).buffer), 3, true));
  g.setAttribute('col', new THREE.BufferAttribute(bytes(d.col), 4, true));
  g.setAttribute('sway', new THREE.BufferAttribute(bytes(d.sway), 1, true));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(bytes(d.index).buffer), 1));
  return g;
}

// where each kind lives, how big it is (metres), how far it is drawn, how many at most
const KINDS = [
  { name: 'pebbleA', sand: 0.8, rock: 0.2, size: [0.06, 0.18], R: 9, cap: 170, rough: 0.62 },
  { name: 'pebbleB', sand: 0.3, rock: 0.15, size: [0.1, 0.32], R: 11, cap: 80, rough: 0.55 },
  { name: 'pebbleC', sand: 4.0, rock: 0.8, size: [0.03, 0.09], R: 7, cap: 600, rough: 0.6 },
  { name: 'scallop', sand: 0.7, rock: 0.0, size: [0.07, 0.12], R: 8, cap: 110, rough: 0.4, flip: 0.45 },
  { name: 'cockle', sand: 0.7, rock: 0.0, size: [0.04, 0.075], R: 7, cap: 110, rough: 0.38, flip: 0.5 },
  { name: 'wrack', sand: 0.05, rock: 0.01, size: [0.25, 0.6], R: 14, cap: 36, rough: 0.5, soft: 1 },
  { name: 'urchin', sand: 0.006, rock: 0.12, size: [0.1, 0.15], R: 14, cap: 46, rough: 0.5, onRock: 0.3 },
  { name: 'star', sand: 0.01, rock: 0.03, size: [0.1, 0.15], R: 14, cap: 18, rough: 0.55, onRock: 0.12 },
  { name: 'anemone', sand: 0.0, rock: 0.07, size: [0.16, 0.3], R: 16, cap: 38, rough: 0.45, soft: 1, onRock: 0.4 },
  { name: 'sponge', sand: 0.0, rock: 0.02, size: [0.25, 0.5], R: 20, cap: 16, rough: 0.8, onRock: 0.18 },
  // sea grass grows in meadows with bare sand between them
  { name: 'seagrass', sand: 5.0, rock: 0.0, size: [0.34, 0.62], R: 15, cap: 230, rough: 0.5, soft: 1, meadow: 1 },
  { name: 'cobble', sand: 0.014, rock: 0.05, size: [0.3, 0.85], R: 30, cap: 30, rough: 0.72 },
];
const CELL = 8;

const VS = GLSL_COMMON + /* glsl */`
  attribute vec4 iP; attribute vec4 iQ; attribute vec4 col; attribute float sway;
  varying vec3 vW; varying vec3 vN; varying vec4 vC; varying vec3 vL; varying float vSway;
  vec3 qrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
  void main() {
    vec3 p = position;
    // soft parts move with the surge
    float ph = uTime * 1.25 + iP.x * 0.7 + iP.z * 0.53;
    p.x += sin(ph + p.y * 2.5) * sway * 0.09;
    p.z += cos(ph * 0.83 + p.y * 2.0) * sway * 0.07;
    vec3 w = qrot(iQ, p * iP.w) + iP.xyz;
    vW = w; vN = qrot(iQ, normal); vC = col; vL = position + iP.xyz * 3.1; vSway = sway;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }`;
const FS = GLSL_FRAG + /* glsl */`
  uniform float uRough; uniform float uSoft;
  varying vec3 vW; varying vec3 vN; varying vec4 vC; varying vec3 vL; varying float vSway;
  void main() {
    SHADOW_OUT
    vec3 n = normalize(vN);
    vec3 V = normalize(uCamPos - vW);
    if (dot(n, V) < 0.0) n = -n;
    vec3 alb = pow(vC.rgb, vec3(2.2));
    vec4 tz = texture2D(uNoiseTex, vL.xz * 1.7 + vL.y * 0.9);
    alb *= 0.78 + 0.44 * tz.r;
    // a dusting of silt on whatever faces up
    alb = mix(alb, vec3(0.34, 0.32, 0.27), smoothstep(0.55, 0.95, n.y) * 0.3 * (1.0 - uSoft));
    float rough = clamp(uRough + (tz.g - 0.5) * 0.2, 0.2, 0.95);
    vec3 col = shadeAll(vW, n, V, alb, rough, 0.0, vC.a, 1.0);
    // the anemone's tentacles and the wrack are thin: light comes through them
    col += alb * (sunAt(vW.y) * 0.18 + skyAmbient(vW.y, 1.0) * 0.4) * vSway * uSoft;
    gl_FragColor = vec4(finalize(water(col, vW)), 1.0);
  }`;

export const scatter = { kinds: [], ready: false };

// placements: per kind, flat arrays of position+scale and rotation
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _n = new THREE.Vector3(), _v = new THREE.Vector3(), _m = new THREE.Matrix4(), _s = new THREE.Vector3();

export function buildScatter(scene, grid, rocks, rockGeos, heroes = [], heroGeos = [], surfaces = []) {
  const rng = makeRng(4242);
  const scale = isPhone ? 0.35 : 1;
  const lists = KINDS.map(() => []);
  function put(k, x, y, z, nx, ny, nz, tiltK) {
    const K = KINDS[k];
    const s = K.size[0] + (K.size[1] - K.size[0]) * rng();
    _n.set(nx * tiltK, 1 - (1 - ny) * tiltK, nz * tiltK).normalize();
    _q.setFromUnitVectors(_up, _n);
    _q2.setFromAxisAngle(_up, rng() * 6.283);
    _q.multiply(_q2);
    if (K.flip && rng() < K.flip) { _q2.setFromAxisAngle(_v.set(1, 0, 0), Math.PI); _q.multiply(_q2); }
    // rest it on its lowest point, bedded in a little
    const lift = -DATA[K.name].min[1] * s * 0.8 - s * 0.03;
    lists[k].push(x + _n.x * lift, y + _n.y * lift, z + _n.z * lift, s, _q.x, _q.y, _q.z, _q.w);
  }
  // 1) the terrain: random points over each upward facing quad of the shelf
  const { pos, nrm, NI, NJ, W } = grid;
  for (let j = 0; j < NJ - 1; j++) {
    for (let i = 0; i < NI; i++) {
      const a = (j * W + i) * 3, b = (j * W + i + 1) * 3, c = ((j + 1) * W + i) * 3, d = ((j + 1) * W + i + 1) * 3;
      const cy = (pos[a + 1] + pos[d + 1]) * 0.5;
      if (cy > -6 || cy < -96) continue;
      const ny = (nrm[a + 1] + nrm[b + 1] + nrm[c + 1] + nrm[d + 1]) * 0.25;
      if (ny < 0.35) continue;
      // quad area from its diagonals
      const ux = pos[d] - pos[a], uy = pos[d + 1] - pos[a + 1], uz = pos[d + 2] - pos[a + 2];
      const vx = pos[c] - pos[b], vy = pos[c + 1] - pos[b + 1], vz = pos[c + 2] - pos[b + 2];
      const area = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      const sandy = ny > 0.84 ? 1 : ny > 0.72 ? (ny - 0.72) / 0.12 : 0;
      const cx = (pos[a] + pos[d]) * 0.5, czz = (pos[a + 2] + pos[d + 2]) * 0.5;
      // things gather in beds and drifts rather than evenly
      const bed = 0.3 + 0.9 * Math.max(0, noise2(cx * 0.07 + 3.3, czz * 0.07 - 1.1) * 0.8 + noise2(cx * 0.23, czz * 0.23) * 0.4 + 0.35);
      for (let k = 0; k < KINDS.length; k++) {
        const K = KINDS[k];
        let dens = (K.sand * sandy + K.rock * (1 - sandy)) * (k < 5 ? bed * bed : bed) * scale;
        if (K.meadow) dens *= Math.min(1.4, Math.max(0, (noise2(cx * 0.045 + 11.3, czz * 0.045 - 7.1) + noise2(cx * 0.13 - 2.1, czz * 0.13 + 5.7) * 0.35) * 2.2 - 0.25));
        let cnt = area * dens;
        while (cnt > 0) {
          if (cnt < 1 && rng() > cnt) break;
          cnt -= 1;
          const u = rng(), v = rng();
          const w00 = (1 - u) * (1 - v), w10 = u * (1 - v), w01 = (1 - u) * v, w11 = u * v;
          const x = pos[a] * w00 + pos[b] * w10 + pos[c] * w01 + pos[d] * w11;
          const y = pos[a + 1] * w00 + pos[b + 1] * w10 + pos[c + 1] * w01 + pos[d + 1] * w11;
          const z = pos[a + 2] * w00 + pos[b + 2] * w10 + pos[c + 2] * w01 + pos[d + 2] * w11;
          const nx = nrm[a] * w00 + nrm[b] * w10 + nrm[c] * w01 + nrm[d] * w11;
          const nyy = nrm[a + 1] * w00 + nrm[b + 1] * w10 + nrm[c + 1] * w01 + nrm[d + 1] * w11;
          const nz = nrm[a + 2] * w00 + nrm[b + 2] * w10 + nrm[c + 2] * w01 + nrm[d + 2] * w11;
          put(k, x, y, z, nx, nyy, nz, 0.9);
        }
      }
    }
  }
  // 2) the boulders: growth on their tops and shoulders
  const topsOf = (g) => {
    const P = g.attributes.position.array, N = g.attributes.normal.array, ix = g.index.array, out = [];
    const nscale = N instanceof Int8Array ? 1 / 127 : 1;
    for (let t = 0; t < ix.length; t += 3) {
      const i0 = ix[t] * 3, i1 = ix[t + 1] * 3, i2 = ix[t + 2] * 3;
      const ny = (N[i0 + 1] + N[i1 + 1] + N[i2 + 1]) * nscale / 3;
      if (ny < 0.5) continue;
      out.push([(P[i0] + P[i1] + P[i2]) / 3, (P[i0 + 1] + P[i1 + 1] + P[i2 + 1]) / 3, (P[i0 + 2] + P[i1 + 2] + P[i2 + 2]) / 3,
        (N[i0] + N[i1] + N[i2]) * nscale / 3, ny, (N[i0 + 2] + N[i1 + 2] + N[i2 + 2]) * nscale / 3]);
    }
    return out;
  };
  const tops = rockGeos.map(topsOf), heroTops = heroGeos.map(topsOf);
  const rq = new THREE.Quaternion(), rs = new THREE.Quaternion(), rn = new THREE.Vector3(), rp = new THREE.Vector3(), rnn = new THREE.Vector3();
  const all = rocks.map((r, ri) => [r, tops[ri % tops.length]]).concat(heroes.map((r) => [r, heroTops[r.geo]]));
  all.forEach(([r, top]) => {
    if (r.y > -6 || r.y < -96) return;
    if (!top.length) return;
    // the same transform props.js gives the boulder
    rn.set(r.nx * 0.7, 1 - (1 - r.ny) * 0.7, r.nz * 0.7).normalize();
    rq.setFromUnitVectors(_up, rn);
    rs.setFromAxisAngle(_up, r.rot); rq.multiply(rs);
    _m.compose(rp.set(r.x, r.y - r.s * 0.12, r.z), rq, _s.set(r.s, r.s * 0.95, r.s));
    const n = Math.round(r.s * r.s * 2.2 * scale + 1);
    for (let i = 0; i < n; i++) {
      const t = top[Math.floor(rng() * top.length)];
      _v.set(t[0], t[1], t[2]).applyMatrix4(_m);
      rnn.set(t[3], t[4], t[5]).applyQuaternion(rq).normalize();
      // pick a kind by its share of rock tops
      let pick = rng() * 1.0, k = 0;
      for (k = 0; k < KINDS.length; k++) { pick -= KINDS[k].onRock || 0; if (pick <= 0) break; }
      if (k >= KINDS.length) k = 0;
      put(k, _v.x, _v.y, _v.z, rnn.x, rnn.y, rnn.z, 0.85);
    }
  });
  // 3) other surfaces (the wreck): growth on whatever faces up
  for (const sf of surfaces) {
    const g = sf.geo, M = sf.matrix;
    const P = g.attributes.position.array, ix = g.index.array;
    const nm = new THREE.Matrix3().getNormalMatrix(M);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), nn = new THREE.Vector3();
    const cand = [];
    for (let t = 0; t < ix.length; t += 3) {
      a.fromArray(P, ix[t] * 3).applyMatrix4(M); b.fromArray(P, ix[t + 1] * 3).applyMatrix4(M); c.fromArray(P, ix[t + 2] * 3).applyMatrix4(M);
      nn.subVectors(b, a).cross(_v.subVectors(c, a));
      const area = nn.length() * 0.5;
      if (area < 1e-4) continue;
      nn.normalize();
      if (nn.y < 0) nn.negate();
      if (nn.y < 0.7) continue;
      if (sf.keep && !sf.keep(_v.set((a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, (a.z + b.z + c.z) / 3), nn)) continue;
      cand.push([(a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, (a.z + b.z + c.z) / 3, nn.x, nn.y, nn.z, area]);
    }
    let total = 0;
    for (const q of cand) total += q[6];
    for (let i = 0; i < sf.n && cand.length; i++) {
      // area weighted pick
      let pick = rng() * total, j = 0;
      while (j < cand.length - 1 && (pick -= cand[j][6]) > 0) j++;
      const q = cand[j];
      let kp = rng(), k = 0;
      for (k = 0; k < KINDS.length; k++) { kp -= KINDS[k].onRock || 0; if (kp <= 0) break; }
      if (k >= KINDS.length) k = 0;
      put(k, q[0], q[1], q[2], q[3], q[4], q[5], 0.9);
    }
  }
  // spatial buckets per kind
  scatter.kinds = KINDS.map((K, k) => {
    const data = new Float32Array(lists[k]);
    const count = data.length / 8;
    const cells = new Map();
    for (let i = 0; i < count; i++) {
      const key = Math.floor(data[i * 8] / CELL) + ',' + Math.floor(data[i * 8 + 2] / CELL);
      let c = cells.get(key);
      if (!c) { c = []; cells.set(key, c); }
      c.push(i);
    }
    const cap = Math.max(1, Math.round(K.cap * (isPhone ? 0.4 : 1)));
    const g = geometryOf(DATA[K.name]);
    const iP = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    const iQ = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    iP.setUsage(THREE.DynamicDrawUsage); iQ.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iP', iP); g.setAttribute('iQ', iQ);
    g.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...U, uRough: { value: K.rough }, uSoft: { value: K.soft ? 1 : 0 } },
      vertexShader: VS, fragmentShader: FS, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    mesh.name = 'scatter_' + K.name;
    // too small to matter in the sun's shadow map: drawn by the main camera only
    mesh.layers.set(2);
    scene.add(mesh);
    const R = K.R * (isPhone ? 0.6 : 1);
    // the cells round the camera's own, nearest first, so the cap drops the far ones
    const rc = Math.ceil(R / CELL) + 1, offs = [];
    for (let x = -rc; x <= rc; x++) for (let z = -rc; z <= rc; z++) offs.push([x, z, x * x + z * z]);
    offs.sort((a, b) => a[2] - b[2]);
    return { K, data, count, cells, cap, g, iP, iQ, mesh, R, offs };
  });
  scatter.ready = true;
  scatter.total = scatter.kinds.reduce((s, k) => s + k.count, 0);
}

let lx = 1e9, ly = 1e9, lz = 1e9;
export function updateScatter(cam, force = false) {
  if (!scatter.ready || scatter.lock) return;
  const cx = cam.x, cy = cam.y, cz = cam.z;
  // nothing of it shows below the shelf
  const on = cy > -130;
  for (const s of scatter.kinds) s.mesh.visible = on;
  if (!on) return;
  if (!force && Math.abs(cx - lx) + Math.abs(cy - ly) + Math.abs(cz - lz) < 0.6) return;
  lx = cx; ly = cy; lz = cz;
  for (const s of scatter.kinds) {
    const R = s.R, R2 = R * R;
    const P = s.iP.array, Qa = s.iQ.array, D = s.data;
    let n = 0;
    const kx = Math.floor(cx / CELL), kz = Math.floor(cz / CELL);
    outer: for (const o of s.offs) {
      {
        const cell = s.cells.get((kx + o[0]) + ',' + (kz + o[1]));
        if (!cell) continue;
        for (const i of cell) {
          const o = i * 8;
          const dx = D[o] - cx, dy = D[o + 1] - cy, dz = D[o + 2] - cz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > R2) continue;
          const d = Math.sqrt(d2);
          const f = d < R * 0.78 ? 1 : 1 - (d - R * 0.78) / (R * 0.22);
          P[n * 4] = D[o]; P[n * 4 + 1] = D[o + 1]; P[n * 4 + 2] = D[o + 2]; P[n * 4 + 3] = D[o + 3] * f * f * (3 - 2 * f);
          Qa[n * 4] = D[o + 4]; Qa[n * 4 + 1] = D[o + 5]; Qa[n * 4 + 2] = D[o + 6]; Qa[n * 4 + 3] = D[o + 7];
          n++;
          if (n >= s.cap) break outer;
        }
      }
    }
    s.g.instanceCount = n;
    s.mesh.visible = n > 0;
    s.iP.clearUpdateRanges(); s.iP.addUpdateRange(0, n * 4); s.iP.needsUpdate = true;
    s.iQ.clearUpdateRanges(); s.iQ.addUpdateRange(0, n * 4); s.iQ.needsUpdate = true;
  }
}
scatter.near = (p, r = 7) => scatter.kinds.map((s) => {
  let n = 0, best = 1e9;
  for (let i = 0; i < s.count; i++) {
    const d = Math.hypot(s.data[i * 8] - p.x, s.data[i * 8 + 1] - p.y, s.data[i * 8 + 2] - p.z);
    if (d < r) n++;
    if (d < best) best = d;
  }
  return s.K.name + ' ' + n + ' ' + best.toFixed(1) + ' drawn ' + s.g.instanceCount;
});
// a lineup of one of each kind, for looking at them (updates pause until unlocked)
scatter.lineup = (x, y, z, s = 1, gap = 0.35) => {
  scatter.lock = true;
  scatter.kinds.forEach((k, i) => {
    const P = k.iP.array, Qa = k.iQ.array;
    P[0] = x + (i - scatter.kinds.length / 2) * gap; P[1] = y - DATA[k.K.name].min[1] * s; P[2] = z; P[3] = s;
    Qa[0] = 0; Qa[1] = 0; Qa[2] = 0; Qa[3] = 1;
    k.iP.clearUpdateRanges(); k.iQ.clearUpdateRanges(); k.iP.needsUpdate = true; k.iQ.needsUpdate = true;
    k.g.instanceCount = 1; k.mesh.visible = true;
  });
};
