// Draws every noodle strand in one instanced call. Strand points live in a float texture that the
// vertex shader reads to build a little tube around each segment.

import * as THREE from 'three';
import { STRANDS, PTS, PORTIONS } from './noodles.js';

const SIDES = 6;
const TEXW = 16;

export class StrandView {
  constructor(sim) {
    this.sim = sim;
    const rows = PORTIONS * STRANDS;
    this.rows = rows;
    this.data = new Float32Array(TEXW * rows * 4);
    this.tex = new THREE.DataTexture(this.data, TEXW, rows, THREE.RGBAFormat, THREE.FloatType);
    this.tex.minFilter = THREE.NearestFilter; this.tex.magFilter = THREE.NearestFilter;
    this.tex.needsUpdate = true;

    const g = new THREE.InstancedBufferGeometry();
    const nv = PTS * SIDES;
    const seg = new Float32Array(nv), ang = new Float32Array(nv), pos = new Float32Array(nv * 3);
    let v = 0;
    for (let s = 0; s < PTS; s++) for (let a = 0; a < SIDES; a++) { seg[v] = s; ang[v] = (a / SIDES) * Math.PI * 2; v++; }
    const idx = [];
    for (let s = 0; s < PTS - 1; s++) for (let a = 0; a < SIDES; a++) {
      const a2 = (a + 1) % SIDES;
      const i0 = s * SIDES + a, i1 = s * SIDES + a2, i2 = (s + 1) * SIDES + a, i3 = (s + 1) * SIDES + a2;
      idx.push(i0, i2, i1, i1, i2, i3);
    }
    g.setIndex(idx);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeg', new THREE.BufferAttribute(seg, 1));
    g.setAttribute('aAng', new THREE.BufferAttribute(ang, 1));
    g.instanceCount = rows;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 100);

    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.38, metalness: 0 });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uStrands = { value: this.tex };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          uniform highp sampler2D uStrands;
          attribute float aSeg; attribute float aAng;
          varying float vCook; varying float vAlong;
          vec4 sp(int i, int r) { return texelFetch(uStrands, ivec2(i, r), 0); }`)
        .replace('#include <beginnormal_vertex>', `
          int row = gl_InstanceID;
          int si = int(aSeg + 0.5);
          vec4 P = sp(si, row);
          vec3 Pa = sp(max(si - 1, 0), row).xyz;
          vec3 Pb = sp(min(si + 1, ${PTS - 1}), row).xyz;
          vec3 T = Pb - Pa; T = length(T) < 1e-5 ? vec3(1.0, 0.0, 0.0) : normalize(T);
          vec3 rf = abs(T.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
          vec3 N1 = normalize(cross(T, rf));
          vec3 B1 = cross(T, N1);
          float cook = floor(P.w) / 100.0;
          float rad = fract(P.w) * 0.1;
          float tip = (si == 0 || si == ${PTS - 1}) ? 0.75 : 1.0;
          rad *= tip;
          vCook = cook; vAlong = aSeg;
          vec3 objectNormal = cos(aAng) * N1 + sin(aAng) * B1;`)
        .replace('#include <begin_vertex>', `vec3 transformed = P.xyz + objectNormal * rad;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          varying float vCook; varying float vAlong;`)
        .replace('#include <color_fragment>', `
          vec3 raw = vec3(0.93, 0.86, 0.62);
          vec3 done = vec3(1.0, 0.80, 0.38);
          vec3 mush = vec3(0.86, 0.80, 0.64);
          vec3 nc = mix(raw, done, smoothstep(0.1, 0.9, vCook));
          nc = mix(nc, mush, smoothstep(1.5, 2.4, vCook));
          diffuseColor.rgb *= nc * (0.92 + 0.08 * sin(vAlong * 2.7));`)
        .replace('#include <roughnessmap_fragment>', `float roughnessFactor = mix(0.75, 0.3, smoothstep(0.2, 0.9, vCook));`);
    };
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  sync() {
    const N = this.sim.noodles;
    const d = this.data;
    let row = 0;
    for (const q of N.portions) {
      if (!q.active || !q.c) continue;
      const c = q.c;
      const cook = Math.min(2.99, Math.max(0, q.cook));
      const rad = 0.011 + Math.min(1, q.cook) * 0.004 + Math.max(0, q.cook - 1.4) * 0.003;
      const w = Math.floor(cook * 100) + Math.min(0.99, rad * 10);
      for (let s = 0; s < STRANDS; s++) {
        const si = q.id * STRANDS + s;
        if (N.state[si] === 3) continue;
        for (let k = 0; k < PTS; k++) {
          const i3 = (si * PTS + k) * 3;
          const o = (row * TEXW + k) * 4;
          d[o] = N.p[i3] + c.x; d[o + 1] = N.p[i3 + 1] + c.y; d[o + 2] = N.p[i3 + 2] + c.z; d[o + 3] = w;
        }
        row++;
      }
    }
    this.mesh.geometry.instanceCount = row;
    this.mesh.visible = row > 0;
    this.tex.needsUpdate = true;
  }
}
