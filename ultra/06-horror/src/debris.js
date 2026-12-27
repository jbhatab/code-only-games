// What has fallen: plaster chunks and grit against the walls and under the worst of the ceilings, a few big slabs,
// sodden paper and dead leaves blown in under the windows. Generated here (noise displaced rocks, curled sheets),
// one instanced mesh per room and kind so a room's litter costs a draw call or two and hides with its room.
// And what is still falling: strips of wallpaper torn from the top of the walls, hanging and curling away.
import * as THREE from 'three';
import { ROOMS, DOORS } from './layout.js';
import { kind, propBlock, idx, ci, inGrid, GW, GH, skyAt, roomOf } from './world.js';
import { CELL } from './layout.js';
import { M } from './materials.js';
import { HOLES } from './decay.js';
import { getModel, appendModel, newAcc, accToGeometry, propMaterial } from './props.js';
import { windows } from './world.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// a fractured lump from the Blender debris kit (flat broken faces, sharp edges), as plain geometry for instancing
function lumpGeometry(name) {
  const m = getModel(name);
  if (!m) return null;
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(m.pos), b = m.bounds;
  // normalise to about a unit lump so the instance scale is its size
  const s = 1 / Math.max(b[3] - b[0], b[5] - b[2]) * 2;
  for (let i = 0; i < pos.length; i += 3) { pos[i] *= s; pos[i + 1] = (pos[i + 1] - b[1]) * s - 0.1; pos[i + 2] *= s; }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(m.nor), 3));
  const uv = new Float32Array(m.count * 2);
  for (let i = 0; i < m.count; i++) { uv[i * 2] = pos[i * 3] + pos[i * 3 + 1]; uv[i * 2 + 1] = pos[i * 3 + 2]; }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(m.index), 1));
  return g;
}

// a lump of plaster: an icosahedron pushed about by noise and flattened, one face broken flat
function chunkGeometry(seed, detail) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const r = rng(seed);
  const p = g.attributes.position;
  const k = [r() * 6, r() * 6, r() * 6];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 0.75 + 0.25 * Math.sin(x * 3.1 + k[0]) * Math.sin(y * 2.7 + k[1]) * Math.sin(z * 3.3 + k[2]) + 0.12 * Math.sin(x * 9 + y * 7 + k[0]);
    p.setXYZ(i, x * n * 1.2, Math.max(-0.15, y * n * 0.42), z * n);
  }
  g.computeVertexNormals();
  return g;
}

// a sheet of paper gone soft with damp: a bent, slightly crumpled quad
function paperGeometry() {
  const g = new THREE.PlaneGeometry(0.21, 0.29, 4, 5);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    p.setY(i, 0.006 + 0.02 * Math.pow(Math.abs(x) / 0.105, 2) * 0.6 + 0.012 * Math.sin(z * 30 + x * 11) * 0.4);
  }
  g.computeVertexNormals();
  return g;
}

function leafGeometry() {
  const g = new THREE.PlaneGeometry(0.06, 0.09, 2, 3);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const w = 1 - Math.pow(Math.abs(z) / 0.045, 2);
    p.setX(i, x * Math.max(0.05, w));
    p.setY(i, 0.004 + 0.012 * Math.abs(x) / 0.03);
  }
  g.computeVertexNormals();
  return g;
}

function material(color, rough, opts) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, side: opts.double ? THREE.DoubleSide : THREE.FrontSide });
  m.onBeforeCompile = (sh) => M.patch(sh, Object.assign({ scale: [1, 1], grime: 0.5, dust: 0.3, peel: 0, wet: 0, floor: false }, opts));
  m.customProgramCacheKey = () => 'hotel' + (opts.double ? 'D' : '');
  return m;
}

// one torn strip: top edge stuck to the wall, the rest hanging and curling out, a twist and a roll at the bottom
function addFlap(acc, room, sky, wx, wz, tx, tz, nx, nz, w, y0, len, curl, rnd) {
  const NU = 3, NV = 10, base = acc.pos.length / 3;
  const tw = (rnd() - 0.5) * 0.5, roll = 0.03 + rnd() * 0.08, sag = (rnd() - 0.5) * 0.12;
  for (let j = 0; j <= NV; j++) {
    const v = j / NV;
    for (let i = 0; i <= NU; i++) {
      const u = i / NU;
      const rag = j === NV ? (rnd() - 0.5) * 0.08 : 0;
      // the long edges are torn too, not cut: each row's edge vertex wanders a little in and out
      const edgeRag = (i === 0 || i === NU) ? (rnd() - 0.5) * 0.035 * (0.3 + v) : 0;
      const y = y0 - v * len * (1 + rag) ;
      const out = 0.006 + curl * v * v + roll * Math.max(0, v - 0.75) * 4 * (1 - Math.cos((u - 0.5) * 2.2)) + tw * v * v * (u - 0.5);
      const along = (u - 0.5) * w * (1 - 0.15 * v * v) + sag * v * v + edgeRag;
      acc.pos.push(wx + tx * along + nx * out, y, wz + tz * along + nz * out);
      acc.uv.push((tx !== 0 ? wx : wz) + along, y + v * len * 0.02);
      const ao = 0.45 + 0.55 * Math.min(1, out / 0.08);
      acc.col.push(ao, ao, ao, sky);
      acc.info.push(room, sky);
    }
  }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
    const a = base + j * (NU + 1) + i, b = a + 1, c = a + NU + 1, d = c + 1;
    acc.idx.push(a, c, b, b, c, d);
  }
}

function flapMaterial(tex) {
  const m = new THREE.MeshStandardMaterial({ map: tex.map, normalMap: tex.normal, vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    M.patch(sh, { scale: [1, 1], grime: 0.9, dust: 0, peel: 0, wet: 0, floor: false });
    // the back of the paper: pale, stained with old paste
    // the back of the paper: yellowed and brown with old paste, crumbs of plaster stuck to it, spotted with mould
    sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', `
      if (!gl_FrontFacing) {
        vec2 bq = vec2(vWPos.x + vWPos.z, vWPos.y);
        vec4 ga = texture2D(uGrime, bq * 1.3 + 0.2), gb = texture2D(uGrime, bq * 4.1 + 0.7);
        vec3 back = vec3(0.27, 0.24, 0.175) * (0.8 + 0.35 * ga.g);
        back = mix(back, vec3(0.17, 0.12, 0.065), smoothstep(0.5, 0.68, ga.r) * 0.75);
        back = mix(back, vec3(0.33, 0.31, 0.27), smoothstep(0.7, 0.76, gb.b) * 0.7);
        back = mix(back, vec3(0.04, 0.05, 0.035), smoothstep(0.72, 0.8, gb.r) * 0.6);
        diffuseColor.rgb = back * vColor.rgb;
      }
      #include <roughnessmap_fragment>`);
  };
  m.customProgramCacheKey = () => 'hotelflap';
  return m;
}

function buildFlaps(roomGroups, tier) {
  const phone = tier === 'phone';
  const mats = {};
  let total = 0;
  ROOMS.forEach((room, k) => {
    if (room.wall !== 'damask' && room.wall !== 'stripe') return;
    const tex = M.tex && M.tex[room.wall];
    if (!tex) return;
    const r = rng(5000 + k * 31);
    const [x0, z0, x1, z1] = room.r;
    const acc = { pos: [], uv: [], col: [], info: [], idx: [] };
    const sides = [
      { a0: x0, a1: x1, fixed: z0, n: [0, 1], t: [1, 0], out: (a) => [ci(a), Math.round(z0 / CELL) - 1] },
      { a0: x0, a1: x1, fixed: z1, n: [0, -1], t: [-1, 0], out: (a) => [ci(a), Math.round(z1 / CELL)] },
      { a0: z0, a1: z1, fixed: x0, n: [1, 0], t: [0, -1], out: (a) => [Math.round(x0 / CELL) - 1, ci(a)] },
      { a0: z0, a1: z1, fixed: x1, n: [-1, 0], t: [0, 1], out: (a) => [Math.round(x1 / CELL), ci(a)] },
    ];
    const solid = (sd, a) => { const [i, j] = sd.out(a); return !inGrid(i, j) || kind[idx(i, j)] === 0; };
    const per = room.h > 4 ? (phone ? 2.2 : 1.1) : (phone ? 4 : 2.4);
    for (const sd of sides) {
      const n = Math.floor((sd.a1 - sd.a0) / per);
      for (let q = 0; q < n; q++) {
        const a = sd.a0 + (q + 0.2 + r() * 0.6) * per;
        const w = 0.14 + r() * 0.4;
        if (!solid(sd, a - w / 2) || !solid(sd, a + w / 2) || !solid(sd, a)) continue;
        const top = room.h - 0.3;
        const y0 = top - Math.pow(r(), 1.6) * Math.max(0.2, top - 2.0);
        const len = Math.min(y0 - (room.wains || 0.3) - 0.1, 0.35 + Math.pow(r(), 1.5) * 1.6);
        if (len < 0.25) continue;
        const wx = sd.n[0] !== 0 ? sd.fixed : a, wz = sd.n[0] !== 0 ? a : sd.fixed;
        const sky = skyAt(wx + sd.n[0] * 0.3, wz + sd.n[1] * 0.3, k);
        addFlap(acc, k, sky, wx, wz, sd.t[0], sd.t[1], sd.n[0], sd.n[1], w, y0, len, 0.06 + r() * 0.3, r);
        total++;
      }
    }
    if (!acc.idx.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 4));
    g.setAttribute('info', new THREE.Float32BufferAttribute(acc.info, 2));
    g.setIndex(acc.idx);
    g.computeVertexNormals();
    const mat = mats[room.wall] || (mats[room.wall] = flapMaterial(tex));
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.name = room.id + ':flaps';
    roomGroups[k].add(mesh);
  });
  return total;
}

export function buildDebris(roomGroups, tier) {
  buildFlaps(roomGroups, tier);
  const phone = tier === 'phone';
  const chunkG = lumpGeometry('k_lump_a') || chunkGeometry(7, phone ? 0 : 1), paperG = paperGeometry(), leafG = leafGeometry();
  buildRubble(roomGroups, tier);
  const mats = {
    chunk: material(0x7a7366, 0.95, {}),
    paper: material(0x938a74, 0.85, { double: true }),
    leaf: material(0x6a4a2a, 0.8, { double: true }),
  };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();
  let total = 0;
  ROOMS.forEach((room, k) => {
    const r = rng(1000 + k * 77);
    const [x0, z0, x1, z1] = room.r;
    const area = (x1 - x0) * (z1 - z0);
    const free = (x, z) => {
      const i = ci(x), j = ci(z);
      return inGrid(i, j) && kind[idx(i, j)] === 1 && !propBlock[idx(i, j)] && roomOf[idx(i, j)] === k;
    };
    const lists = { chunk: [], paper: [], leaf: [] };
    // grit and lumps along every wall
    const perim = 2 * ((x1 - x0) + (z1 - z0));
    const nEdge = Math.round(perim * (phone ? 1.6 : 4.5));
    for (let n = 0; n < nEdge; n++) {
      let t = r() * perim, x, z;
      const off = 0.04 + Math.pow(r(), 2.2) * 0.7;
      if (t < x1 - x0) { x = x0 + t; z = z0 + off; }
      else if ((t -= x1 - x0) < z1 - z0) { x = x1 - off; z = z0 + t; }
      else if ((t -= z1 - z0) < x1 - x0) { x = x0 + t; z = z1 - off; }
      else { t -= x1 - x0; x = x0 + off; z = z0 + t; }
      if (!free(x, z)) continue;
      const sz = 0.012 + Math.pow(r(), 3) * 0.09;
      lists.chunk.push([x, z, sz, r() * 6.28]);
    }
    // a few heaps where the ceiling came down
    const heaps = 0;
    for (let h = 0; h < heaps; h++) {
      const hx = x0 + 0.8 + r() * (x1 - x0 - 1.6), hz = z0 + 0.8 + r() * (z1 - z0 - 1.6);
      const cnt = phone ? 10 : 30;
      for (let n = 0; n < cnt; n++) {
        const a = r() * 6.28, d = Math.pow(r(), 1.5) * 0.9;
        const x = hx + Math.cos(a) * d, z = hz + Math.sin(a) * d;
        if (!free(x, z)) continue;
        const sz = n < 3 ? 0.12 + r() * 0.16 : 0.015 + Math.pow(r(), 2) * 0.07;
        lists.chunk.push([x, z, sz, r() * 6.28]);
      }
    }
    // paper: guests' letters, the register, menus
    const nPaper = Math.round(area / (phone ? 30 : 14));
    for (let n = 0; n < nPaper; n++) {
      const x = x0 + 0.3 + r() * (x1 - x0 - 0.6), z = z0 + 0.3 + r() * (z1 - z0 - 0.6);
      if (!free(x, z)) continue;
      lists.paper.push([x, z, 0.8 + r() * 0.5, r() * 6.28]);
    }
    // leaves blown in under the windows
    const nLeaf = room.windows && room.windows.length ? Math.round((phone ? 10 : 26) * room.windows.length) : 0;
    for (let n = 0; n < nLeaf; n++) {
      const x = x0 + 0.2 + r() * (x1 - x0 - 0.4), z = z0 + 0.2 + r() * (z1 - z0 - 0.4);
      if (!free(x, z) || skyAt(x, z, k) < 0.25) continue;
      lists.leaf.push([x, z, 0.7 + r() * 0.6, r() * 6.28]);
    }
    for (const kindName of ['chunk', 'paper', 'leaf']) {
      const L = lists[kindName];
      if (!L.length) continue;
      const geo = kindName === 'chunk' ? chunkG : kindName === 'paper' ? paperG : leafG;
      const mesh = new THREE.InstancedMesh(geo, mats[kindName], L.length);
      const info = new Float32Array(L.length * 2), col = new Float32Array(L.length * 3);
      L.forEach(([x, z, sz, a], i) => {
        if (kindName === 'chunk') {
          e.set((r() - 0.5) * 0.4, a, (r() - 0.5) * 0.4);
          s.set(sz, sz, sz * (0.6 + r() * 0.8));
          v.set(x, sz * 0.18, z);
        } else {
          e.set((r() - 0.5) * 0.12, a, (r() - 0.5) * 0.12);
          s.set(sz, 1, sz);
          v.set(x, 0.0, z);
        }
        q.setFromEuler(e);
        m4.compose(v, q, s);
        mesh.setMatrixAt(i, m4);
        info[i * 2] = k; info[i * 2 + 1] = skyAt(x, z, k);
        const tone = kindName === 'leaf' ? 0.6 + r() * 0.6 : 0.7 + r() * 0.4;
        col[i * 3] = tone; col[i * 3 + 1] = tone * (kindName === 'leaf' ? 0.85 + r() * 0.2 : 0.98); col[i * 3 + 2] = tone * (kindName === 'leaf' ? 0.7 : 0.94);
      });
      mesh.geometry = geo.clone();
      mesh.geometry.setAttribute('info', new THREE.InstancedBufferAttribute(info, 2));
      mesh.instanceColor = new THREE.InstancedBufferAttribute(col, 3);
      mesh.castShadow = false; mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      mesh.name = room.id + ':' + kindName;
      roomGroups[k].add(mesh);
      total += L.length;
    }
  });
  return total;
}

// The holes in the ceilings (their torn rims, lath, joists and what hangs from them) and everything that came down:
// slabs of ceiling with their lath, broken lumps, splintered boards, a heap of plaster dust under each hole, dust
// drifted into the corners, glass under the broken panes. Merged per room with the furniture's material.
function buildRubble(roomGroups, tier) {
  const phone = tier === 'phone';
  const accs = ROOMS.map(() => newAcc());
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();
  const put = (k, name, x, y, z, ry, sx, sy, sz, tilt = 0.08, r = Math.random) => {
    const m = getModel(name);
    if (!m) return;
    e.set((r() - 0.5) * tilt, ry, (r() - 0.5) * tilt);
    q.setFromEuler(e);
    m4.compose(v.set(x, y, z), q, s.set(sx, sy, sz));
    appendModel(accs[k], m, m4, k, (wx, wz) => skyAt(wx, wz, k));
  };
  const free = (k, x, z) => {
    const i = ci(x), j = ci(z);
    return inGrid(i, j) && kind[idx(i, j)] === 1 && !propBlock[idx(i, j)] && roomOf[idx(i, j)] === k;
  };
  // each fall is its own: what the ceiling was made of, how much came down and how long ago differ hole to hole
  const tint = (k, i0, c) => {
    const col = accs[k].col;
    for (let i = i0; i < col.length; i += 3) { col[i] *= c[0]; col[i + 1] *= c[1]; col[i + 2] *= c[2]; }
  };
  HOLES.forEach((h, n) => {
    const r = rng(7000 + n * 31);
    const room = ROOMS[h.k];
    const hy = room.h - h.sag;
    const sc = h.r / 0.5;
    put(h.k, ['k_hole_a', 'k_hole_b', 'k_hole_c'][h.v], h.x, hy, h.z, r() * 6.28, sc, 1, sc, 0, r);
    const i0 = accs[h.k].col.length;
    // four kinds of fall: big slabs that came down whole; a crumbled heap; a tangle of lath; an old fall settled
    // and kicked about. The heap sits off to one side where the ceiling went first.
    const kindF = Math.floor(r() * 4);
    const da = r() * 6.28, dd = h.r * (0.15 + r() * 0.35);
    const cx = h.x + Math.cos(da) * dd, cz = h.z + Math.sin(da) * dd;
    const P = (spread, pow = 1) => {
      const a = r() * 6.28, d = Math.pow(r(), pow) * h.r * spread;
      return [cx + Math.cos(a) * d, cz + Math.sin(a) * d];
    };
    const slab = (x, z, big, edge) => {
      const nm = big ? 'k_slab_c' : ['k_slab_a', 'k_slab_b'][Math.floor(r() * 2)];
      const flip = r() < 0.45;
      // painted face up or lath up, tipped on the heap, or stood on its edge against it
      e.set(edge ? (r() < 0.5 ? 1 : -1) * (0.7 + r() * 0.5) : flip ? Math.PI + (r() - 0.5) * 0.3 : (r() - 0.5) * 0.35, r() * 6.28, (r() - 0.5) * 0.35);
      q.setFromEuler(e);
      const k0 = big ? 1.0 + r() * 0.5 : 0.7 + r() * 0.6;
      m4.compose(v.set(x, (edge ? 0.12 : 0.03 + r() * 0.06 + (flip ? 0.03 : 0)) * k0, z), q, s.set(k0, 1, k0));
      appendModel(accs[h.k], getModel(nm), m4, h.k, (wx, wz) => skyAt(wx, wz, h.k));
    };
    const lump = (x, z, big) => {
      const nm = big ? ['k_lump_a', 'k_lump_c'][Math.floor(r() * 2)] : ['k_lump_b', 'k_lump_d', 'k_lump_a'][Math.floor(r() * 3)];
      const k0 = big ? 1.0 + r() * 1.2 : 0.5 + r() * 0.9;
      put(h.k, nm, x, 0.005, z, r() * 6.28, k0, k0, k0, 0.6, r);
    };
    const many = (nDesk, nPhone) => (phone ? nPhone : nDesk);
    if (kindF === 0) {
      // slabs: the ceiling came down in sheets, a thin dust under them, a few lumps where they broke
      put(h.k, 'k_dust_b', cx, -0.014, cz, r() * 6.28, h.r * 1.1, 0.5 + r() * 0.3, h.r * 0.9, 0, r);
      for (let i = 0; i < many(3 + Math.floor(r() * 2), 2); i++) { const [x, z] = P(1.2, 0.7); if (free(h.k, x, z)) slab(x, z, i < 2, i === 2 && r() < 0.6); }
      for (let i = 0; i < many(8, 4); i++) { const [x, z] = P(1.6); if (free(h.k, x, z)) lump(x, z, r() < 0.3); }
      if (!phone && room.h > 3.3 && r() < 0.7) { const [x, z] = P(0.8); if (free(h.k, x, z)) {
        e.set(0, r() * 6.28, 0.2 + r() * 0.15); q.setFromEuler(e);
        m4.compose(v.set(x, 0.02, z), q, s.set(1, 1, 1));
        appendModel(accs[h.k], getModel('k_joist_a'), m4, h.k, (wx, wz) => skyAt(wx, wz, h.k)); } }
    } else if (kindF === 1) {
      // crumbled: a real heap with broken pieces sunk in it, and lumps rolled off its sides
      if (free(h.k, cx, cz)) put(h.k, r() < 0.5 ? 'k_mound_a' : 'k_mound_b', cx, -0.01, cz, r() * 6.28, h.r * (0.9 + r() * 0.4), 0.9 + r() * 0.8, h.r * (0.8 + r() * 0.4), 0, r);
      for (let i = 0; i < many(16 + Math.floor(r() * 10), 6); i++) { const [x, z] = P(2.0, 0.6); if (free(h.k, x, z)) lump(x, z, r() < 0.2); }
      if (r() < 0.5) { const [x, z] = P(1.4); if (free(h.k, x, z)) slab(x, z, false, false); }
    } else if (kindF === 2) {
      // lath: the plaster fell away and the lath came after it in a tangle, splinters and a slab propped on edge
      put(h.k, 'k_dust_a', cx, -0.012, cz, r() * 6.28, h.r * 0.7, 0.9 + r() * 0.5, h.r * 0.6, 0, r);
      for (let i = 0; i < many(2, 1); i++) { const [x, z] = P(0.6); if (free(h.k, x, z)) { const k0 = 0.9 + r() * 0.5; put(h.k, i ? 'k_lath_b' : 'k_lath_a', x, 0.01, z, r() * 6.28, k0, 1, k0, 0.2, r); } }
      for (let i = 0; i < many(4, 1); i++) { const [x, z] = P(1.5); if (free(h.k, x, z)) put(h.k, r() < 0.5 ? 'k_splinter_a' : 'k_splinter_b', x, 0.02 + r() * 0.04, z, r() * 6.28, 0.8 + r() * 0.6, 0.6, 0.5, 0.5, r); }
      for (let i = 0; i < many(2, 1); i++) { const [x, z] = P(1.0); if (free(h.k, x, z)) slab(x, z, false, r() < 0.7); }
      for (let i = 0; i < many(9, 3); i++) { const [x, z] = P(1.6); if (free(h.k, x, z)) lump(x, z, false); }
    } else {
      // old: it came down years ago and has been walked through: flattened dust spread wide, pieces kicked about
      put(h.k, r() < 0.5 ? 'k_dust_a' : 'k_dust_b', cx, -0.016, cz, r() * 6.28, h.r * 1.4, 0.35 + r() * 0.25, h.r * 1.2, 0, r);
      for (let i = 0; i < many(3, 1); i++) { const [x, z] = P(2.6, 0.5); if (free(h.k, x, z)) slab(x, z, false, false); }
      for (let i = 0; i < many(12, 4); i++) { const [x, z] = P(3.2, 0.5); if (free(h.k, x, z)) lump(x, z, false); }
      if (!phone && r() < 0.6) { const [x, z] = P(2.0); if (free(h.k, x, z)) put(h.k, 'k_cornice_a', x, 0.0, z, r() * 6.28, 0.8 + r() * 0.5, 1, 1, 0.05, r); }
    }
    // and its colour: fresh white plaster, grey and dusty, or yellowed and damp, a little warmer or cooler
    const t0 = 0.8 + r() * 0.35;
    const warm = (r() - 0.5) * 0.12;
    tint(h.k, i0, kindF === 3 ? [t0 * 0.86 * (1 + warm), t0 * 0.85, t0 * 0.82 * (1 - warm)] : [t0 * (1 + warm), t0, t0 * (1 - warm * 1.5)]);
  });
  // dust drifted into the corners and along the skirting
  ROOMS.forEach((room, k) => {
    const r = rng(8100 + k * 17);
    const [x0, z0, x1, z1] = room.r;
    for (const [cx, cz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) {
      if (r() < 0.35) continue;
      const x = cx + (cx === x0 ? 0.22 : -0.22), z = cz + (cz === z0 ? 0.22 : -0.22);
      if (!free(k, x, z)) continue;
      put(k, r() < 0.5 ? 'k_dust_a' : 'k_dust_b', x, 0, z, r() * 6.28, 0.3 + r() * 0.3, 0.4 + r() * 0.5, 0.3 + r() * 0.3, 0, r);
    }
    if (phone) return;
    // a broken board or two
    if (r() < 0.5) {
      const x = x0 + 0.5 + r() * (x1 - x0 - 1), z = z0 + 0.5 + r() * (z1 - z0 - 1);
      if (free(k, x, z)) put(k, r() < 0.5 ? 'k_splinter_a' : 'k_splinter_b', x, 0.0, z, r() * 6.28, 1, 1, 1, 0.1, r);
    }
  });
  // glass under the broken panes
  windows.forEach((w, n) => {
    const r = rng(9100 + n * 13);
    if (w.frosted || r() < 0.45) return;
    const N = w.axis === 2 ? [0, w.inward] : [w.inward, 0];
    const cnt = phone ? 4 : 8 + Math.floor(r() * 10);
    for (let i = 0; i < cnt; i++) {
      const along = w.from + 0.1 + r() * (w.width - 0.2), out = 0.1 + Math.pow(r(), 1.5) * 1.3;
      const x = w.axis === 2 ? along : w.plane + N[0] * out, z = w.axis === 2 ? w.plane + N[1] * out : along;
      if (!free(w.room, x, z)) continue;
      const nm = ['k_shard_a', 'k_shard_b', 'k_shard_c'][Math.floor(r() * 3)];
      const k0 = 0.6 + r() * 1.0;
      put(w.room, nm, x, 0.002, z, r() * 6.28, k0, 1, k0, 0.15, r);
    }
  });
  accs.forEach((acc, k) => {
    if (!acc.pos.length) return;
    const mesh = new THREE.Mesh(accToGeometry(acc), propMaterial);
    mesh.castShadow = !phone; mesh.receiveShadow = true; mesh.userData.nearOnly = true;
    mesh.name = ROOMS[k].id + ':rubble';
    roomGroups[k].add(mesh);
  });
}
