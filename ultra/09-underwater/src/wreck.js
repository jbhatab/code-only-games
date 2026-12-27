// The wreck, modelled in Blender (blender/wreck.py): one mesh with a part id and
// baked occlusion per vertex. Painted steel with panel seams, rivets, chipped
// paint, rust streaks running down from every seam, an algal film, coralline
// crusts and silt on top; a cracked acrylic dome with the dim red of an emergency
// lamp still glowing inside. Holes rusted through the hull open onto its dark
// inside; the sun and the diver's lamp reach in through them.
import * as THREE from 'three';
import { U, GLSL_COMMON, GLSL_FRAG } from './gfx.js';
import DATA from './gen/wreck_data.js';

function bytes(b64) {
  const s = atob(b64);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}

const VS = GLSL_COMMON + /* glsl */`
  attribute vec2 ma;
  varying vec3 vW; varying vec3 vN; varying vec3 vO; varying vec3 vON; varying float vPart; varying float vAO;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vO = position; vON = normal;
    vPart = ma.x; vAO = ma.y / 255.0;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

export const HOLES = DATA.holes || [];
const f1 = (v) => Number(v).toFixed(3);
const FS = GLSL_FRAG + /* glsl */`
  varying vec3 vW; varying vec3 vN; varying vec3 vO; varying vec3 vON; varying float vPart; varying float vAO;
  float lineAA(float x, float w) { float f = abs(fract(x) - 0.5); float d = fwidth(x); return 1.0 - smoothstep(w - d, w + d, 0.5 - f); }
  // distance to the nearest hole in hole radii, on the hull unrolled, with a ragged edge
  float holeField(vec3 o) {
    float ang = atan(o.y / 1.03, o.x);
    vec2 uw = vec2(ang * 1.75, o.z);
    float hd = 9.0;
    ${HOLES.map(([a, z, r]) => `hd = min(hd, length(vec2((mod(ang - ${f1(a)} + 3.14159, 6.28318) - 3.14159) * 1.75, o.z - ${f1(z)})) / ${f1(r)});`).join(' ')}
    float rg = (texture2D(uNoiseTex, uw * 0.23 + 0.17).r - 0.5) * 0.6 + (texture2D(uNoiseTex, uw * 0.9 + 0.61).g - 0.5) * 0.34 + (texture2D(uNoiseTex, uw * 3.1 + 0.3).b - 0.5) * 0.16;
    return hd + rg;
  }
  void main() {
    float part = floor(vPart + 0.5);
    // the hull's skin and what is on it, its inner face, and how near a hole
    float hd = 9.0, inner = 0.0;
    float onSkin = (part < 0.5 || (part > 6.5 && part < 7.5)) && length(vO.xy) < 1.95 && vO.z < 4.0 ? 1.0 : 0.0;
#ifndef NOHOLES
    if (onSkin > 0.5) {
      inner = part < 0.5 ? step(dot(vON.xy, vO.xy), 0.0) : 0.0;
      if (vO.z > -3.9) {
        hd = holeField(vO);
        // the inner skin stops a little short of the outer: the plate's torn edge
        if (hd < 1.0 - inner * 0.1) discard;
      }
    }
#endif
    SHADOW_OUT
    vec3 n0 = normalize(vN);
    vec3 n = n0;
    vec3 V = normalize(uCamPos - vW);
    float ao = vAO;
    vec3 alb = vec3(0.5);
    float rough = 0.55, metal = 0.0;
    vec3 emit = vec3(0.0);
    float caustK = 1.0;
    vec3 aw = abs(normalize(vON)); aw = aw * aw; aw /= dot(aw, vec3(1.0));
    vec4 big = texture2D(uNoiseTex, vO.zy * 0.13) * aw.x + texture2D(uNoiseTex, vO.xz * 0.13) * aw.y + texture2D(uNoiseTex, vO.xy * 0.13) * aw.z;
    vec4 med = texture2D(uNoiseTex, vO.zy * 0.41 + 0.5) * aw.x + texture2D(uNoiseTex, vO.xz * 0.41 + 0.5) * aw.y + texture2D(uNoiseTex, vO.xy * 0.41 + 0.5) * aw.z;
    vec4 r1;
    // world space planes to match the world normal's weights (object space planes on
    // a rotated hull stretched the relief into long lines along it)
    vec3 nd = triDetail(uRockTex, vW, n0, 0.9, 1.0, r1);
    float upF = smoothstep(0.35, 0.9, n0.y);
    float side = 1.0 - smoothstep(0.55, 0.85, abs(n0.y));
    if (inner > 0.5) {
      // the inside of the hull: dark rusted steel, lit only through the holes and the tear
      float lip = 1.0 - smoothstep(0.9, 1.15, hd);
      alb = mix(vec3(0.05, 0.028, 0.015), vec3(0.3, 0.13, 0.04), lip) * (0.7 + 0.6 * med.g);
      rough = 0.9;
      ao *= 0.05 + 0.6 * lip;
      caustK = lip;
      n = normalize(mix(n, nd, 0.5));
    } else if (part > 9.5) {
      // the frames, deck and pipes inside
      alb = mix(vec3(0.07, 0.035, 0.018), vec3(0.2, 0.09, 0.035), med.b) * (0.7 + 0.5 * big.r);
      rough = 0.85; ao *= 0.08; caustK = 0.0;
      n = normalize(mix(n, nd, 0.5));
    } else if (part > 8.5) {
      // crust: coralline lumps, encrusting sponge and chalky worm tubes
      // colour by lump: noise in the wreck's own frame at a lump's scale, three planes
      vec4 cz = texture2D(uNoiseTex, vO.zy * 1.9 + 0.3) * aw.x + texture2D(uNoiseTex, vO.xz * 1.9 + 0.6) * aw.y + texture2D(uNoiseTex, vO.xy * 1.9) * aw.z;
      vec3 cA = mix(vec3(0.34, 0.26, 0.15), vec3(0.52, 0.23, 0.07), smoothstep(0.4, 0.62, cz.r));
      cA = mix(cA, vec3(0.48, 0.46, 0.4), smoothstep(0.62, 0.78, cz.g));
      cA = mix(cA, vec3(0.24, 0.24, 0.11), smoothstep(0.6, 0.8, cz.a) * 0.8);
      cA = mix(cA, vec3(0.3, 0.1, 0.08), smoothstep(0.68, 0.85, cz.b) * 0.7);
      // pores and pits: sponge oscula and the openings of tiny barnacles
      vec4 pz = texture2D(uNoiseTex, vO.zy * 9.0) * aw.x + texture2D(uNoiseTex, vO.xz * 9.0) * aw.y + texture2D(uNoiseTex, vO.xy * 9.0) * aw.z;
      float pore = smoothstep(0.74, 0.8, pz.r);
      alb = cA * (0.75 + 0.5 * r1.b) * (1.0 - pore * 0.75);
      ao *= 1.0 - pore * 0.6;
      rough = 0.9;
      n = normalize(mix(n, nd, 0.75));
    } else if (part < 2.5) {
      // painted steel
      vec3 paint = part < 0.5 ? vec3(0.34, 0.33, 0.3) : part < 1.5 ? vec3(0.7, 0.24, 0.035) : vec3(0.07, 0.075, 0.08);
      float ang = atan(vO.y, vO.x);
      float onHull = part < 0.5 ? step(length(vO.xy), 1.9) * step(-4.6, vO.z) : 0.0;
      if (onHull > 0.5 && vO.y > 1.18 && abs(vO.x) < 1.25) paint = vec3(0.78, 0.26, 0.035);
      // panels: seams around the hull and along it, rivets along every seam
      float seam = 0.0, rivet = 0.0;
      if (onHull > 0.5) {
        float u = ang * 1.75 / 1.15, v = vO.z / 0.8;
        float su = lineAA(u, 0.012), sv = lineAA(v, 0.008);
        seam = max(su, sv);
        vec2 rc = vec2(fract(u * 8.0) - 0.5, fract(v) - 0.5);
        float nearSeamU = 1.0 - smoothstep(0.03, 0.05, abs(fract(u) - 0.5) - 0.44);
        vec2 rp = vec2(fract(ang * 1.75 / 0.11) - 0.5, (fract(v + 0.5) - 0.5) * 0.8 / 0.11);
        float rv = 1.0 - smoothstep(0.18, 0.3, length(rp));
        rivet = rv * (1.0 - smoothstep(0.0, 0.07, abs(fract(v + 0.5) - 0.5) * 0.8 - 0.05));
      }
      // weathering: chipped paint shows primer and rust, worst on exposed curves
      float chipN = big.r * 0.55 + med.g * 0.35 + med.a * 0.3;
      float chips = smoothstep(0.66, 0.72, chipN + (1.0 - ao) * -0.2 + seam * 0.25);
      float rustN = smoothstep(0.5, 0.82, big.b * 0.6 + med.r * 0.5 + seam * 0.4 + rivet * 0.5);
      vec3 primer = vec3(0.32, 0.3, 0.27);
      vec3 rust = mix(vec3(0.24, 0.085, 0.025), vec3(0.42, 0.2, 0.06), med.b);
      alb = paint;
      alb = mix(alb, primer, chips * 0.8);
      alb = mix(alb, rust, max(rustN * 0.85, chips * smoothstep(0.5, 0.8, med.a)));
      // rust bleeding down the sides from seams and rivets
      // rust bleeding down the sides from every seam, rivet and fitting: long thin runs
      // that start sharp under their source and fade as they go down
      vec4 st = texture2D(uNoiseTex, vec2(vO.z * 1.1 + vO.x * 0.8, vW.y * 0.04));
      vec4 st2 = texture2D(uNoiseTex, vec2(vO.z * 2.3 - vO.x * 1.7 + 0.3, vW.y * 0.07 + 0.5));
      float streak = smoothstep(0.66, 0.86, st.r * 0.75 + st2.g * 0.4) * side * (0.4 + 0.6 * smoothstep(0.3, 0.8, big.g));
      alb = mix(alb, rust * 0.75, streak * 0.8);
      // and darker water stains between them
      float stain = smoothstep(0.62, 0.85, st2.b) * side;
      alb *= 1.0 - stain * 0.35;
      alb *= 1.0 - seam * 0.45;
      alb = mix(alb, alb * 0.6, rivet * 0.6);
      rough = mix(0.45, 0.8, max(chips, rustN));
      n = normalize(mix(n, nd, 0.12 + 0.45 * max(rustN, chips)));
      // round every hole a bloom of rust, tide marked, and a lip eaten to black flakes
      float bloom = (1.0 - smoothstep(1.0, 2.9, hd + (med.r - 0.5) * 1.1)) * onSkin;
      float rimK = (1.0 - smoothstep(1.0, 1.3, hd)) * onSkin;
      vec3 bloomC = mix(vec3(0.5, 0.21, 0.05), vec3(0.22, 0.08, 0.025), smoothstep(0.3, 0.9, bloom)) * (0.85 + 0.15 * sin(hd * 14.0 + med.g * 4.0));
      alb = mix(alb, bloomC, bloom * 0.9);
      alb = mix(alb, vec3(0.05, 0.03, 0.02), rimK * 0.85);
      rough = mix(rough, 0.9, bloom);
      n = normalize(mix(n, nd, max(bloom * 0.6, rimK)));
    } else if (part < 3.5) {
      // the acrylic dome: thick, scratched, cracked, dark inside but for a red lamp
      float F = 0.04 + 0.96 * pow(1.0 - max(dot(n0, V), 0.0), 5.0);
      vec4 cr = texture2D(uRockTex, vO.xy * 0.35 + 0.2);
      float crack = smoothstep(0.55, 0.85, cr.a) * step(0.0, vO.x + 0.3);
      vec3 R = reflect(-V, n0);
      vec3 env = envSpec(R, 0.05 + crack * 0.4, vW.y) * 1.4;
      float blink = 0.55 + 0.45 * sin(uTime * 1.7);
      vec3 inside = vec3(0.006, 0.01, 0.012) + vec3(0.5, 0.04, 0.02) * 0.08 * blink * smoothstep(-0.3, 0.6, -vO.y + 0.4);
      vec3 col = mix(inside, env, clamp(F * 1.5 + 0.06 + crack * 0.5, 0.0, 1.0));
      col += brdf(SUN_DIR, sunAt(vW.y) * sunShadow(vW, n0), n0, V, vec3(0.0), vec3(0.05), 0.05, 0.0);
      gl_FragColor = vec4(finalize(water(col, vW)), 1.0);
      return;
    } else if (part < 4.5) {
      // bare steel and fittings: galvanised grey gone to rust
      float rustN = smoothstep(0.35, 0.75, big.b * 0.6 + med.r * 0.5);
      alb = mix(vec3(0.36, 0.36, 0.35), mix(vec3(0.22, 0.08, 0.025), vec3(0.4, 0.19, 0.06), med.b), rustN);
      metal = 1.0 - rustN; rough = mix(0.35, 0.85, rustN);
      n = normalize(mix(n, nd, 0.5));
    } else if (part < 5.5) {
      alb = vec3(0.03); rough = 0.6;
    } else if (part < 6.5) {
      // lamp glass, long dead
      alb = vec3(0.05, 0.06, 0.06); rough = 0.1;
    } else if (part < 7.5) {
      // barnacles: chalky plates
      alb = vec3(0.34, 0.33, 0.29) * (0.7 + 0.4 * med.g); rough = 0.85;
      n = normalize(mix(n, nd, 0.6));
    } else {
      alb = vec3(0.012, 0.013, 0.014); rough = 0.9;
    }
    // what the sea has added: an algal film, pink coralline crust low down, silt on top
    if (part < 7.5 && inner < 0.5) {
      float film = smoothstep(0.2, 0.6, big.a * 0.8 + upF * 0.3);
      alb = mix(alb, alb * vec3(0.5, 0.6, 0.38) + vec3(0.025, 0.035, 0.012), film * 0.8);
      float cor = smoothstep(0.62, 0.72, med.b * 0.7 + big.g * 0.4) * smoothstep(0.0, -1.5, vO.y) * (1.0 - upF);
      alb = mix(alb, vec3(0.34, 0.16, 0.13) * (0.8 + 0.4 * med.r), cor * 0.6);
      float silt = upF * smoothstep(0.35, 0.7, big.r * 0.6 + med.g * 0.5);
      alb = mix(alb, vec3(0.3, 0.29, 0.26), silt * 0.75);
      // thick growth on everything facing up: a shaggy turf of red and brown algae
      // with hydroids, thinning down the flanks
      float turf = smoothstep(0.15, 0.65, n0.y + (big.a - 0.5) * 0.6) * smoothstep(0.25, 0.5, med.a + upF * 0.35);
      vec3 turfC = mix(vec3(0.16, 0.12, 0.05), vec3(0.2, 0.08, 0.06), med.r) * (0.7 + 0.6 * r1.b);
      alb = mix(alb, turfC, turf * 0.9);
      silt *= 1.0 - turf * 0.6;
      rough = mix(rough, 0.95, max(max(silt, cor), turf));
      metal *= 1.0 - max(max(silt, film * 0.6), turf);
      n = normalize(mix(n, nd, turf * 0.6));
    }
    float shd = sunShadow(vW, n0);
    vec3 col;
    if (inner > 0.5 || part > 9.5) {
      // inside: only what comes in through the holes and the tear (the sun's shadow
      // knows the hull; the wreck's own floodlight outside does not reach in)
      float inC;
      col = brdf(SUN_DIR, sunAt(vW.y) * causticLight(vW, n, caustK) * shd, n, V, alb, vec3(0.04), rough, 0.0);
      col += lampAt(vW, n, inC) * alb;
      col += skyAmbient(vW.y, n.y) * alb * ao;
    } else {
      col = shadeAllS(vW, n, V, alb, rough, metal, ao, caustK, shd) + emit;
    }
    // the turf is a fuzz of fine filaments: it catches light at grazing angles
    if (part < 7.5 && inner < 0.5) {
      float turfS = smoothstep(0.15, 0.65, n0.y + (big.a - 0.5) * 0.6) * smoothstep(0.25, 0.5, med.a + upF * 0.35);
      float graze = pow(1.0 - max(dot(n0, V), 0.0), 2.0);
      col += (sunAt(vW.y) * shd * 0.25 + skyAmbient(vW.y, 1.0) * 0.6) * vec3(0.5, 0.42, 0.3) * graze * turfS * 0.6;
    }
    gl_FragColor = vec4(finalize(water(col, vW)), 1.0);
  }`;

function geometryOf(D) {
  const n = D.count;
  const pq = new Int16Array(bytes(D.pos).buffer);
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = D.min[k] + (pq[i * 3 + k] + 32768) / 65535 * (D.max[k] - D.min[k]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bytes(D.nrm).buffer), 3, true));
  g.setAttribute('ma', new THREE.BufferAttribute(bytes(D.ma), 2));
  const ib = bytes(D.index);
  g.setIndex(new THREE.BufferAttribute(D.index32 ? new Uint32Array(ib.buffer) : new Uint16Array(ib.buffer), 1));
  g.computeBoundingSphere();
  return g;
}
const wreckMats = {};
// the debris pieces share the look but not the hull's holes
export function wreckMaterial(holes = true) {
  const k = holes ? 'hull' : 'debris';
  if (!wreckMats[k]) wreckMats[k] = new THREE.ShaderMaterial({ uniforms: { ...U }, vertexShader: VS, fragmentShader: FS, defines: holes ? {} : { NOHOLES: 1 } });
  return wreckMats[k];
}
// the hull's radius along it (as blender/wreck.py lathes it, before dents)
const RH = 1.75;
export function hullR(z) {
  const t = (4.6 - z) / 9.2;
  if (t < 0.16) return RH * Math.sin(Math.max(0.06, t / 0.16) * Math.PI / 2);
  if (t > 0.86) return RH * (0.78 + 0.22 * Math.sin(Math.max(0, (1 - t) / 0.14) * Math.PI / 2));
  return RH;
}
// a point on the hull's skin at angle a round it and z along it, with its outward normal,
// in the wreck's own frame
export function hullPoint(a, z) {
  const r = hullR(z);
  return { p: new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r * 1.03, z), n: new THREE.Vector3(Math.cos(a), Math.sin(a), 0).normalize() };
}
// a test for things that grow on the wreck: never inside the hull, never over a hole
export function wreckKeep(mesh) {
  const inv = mesh.matrixWorld.clone().invert();
  const q = new THREE.Vector3(), m = new THREE.Vector3();
  return (p, n) => {
    q.copy(p).applyMatrix4(inv);
    if (q.z < -4.6 || q.z > 4.0) return true;
    const r = Math.hypot(q.x, q.y / 1.03);
    if (r > hullR(q.z) + 0.3) return true;
    m.copy(n).transformDirection(inv);
    if (r < hullR(q.z) - 0.06 || m.x * q.x + m.y * q.y < 0) return false;
    const a = Math.atan2(q.y / 1.03, q.x);
    for (const [ha, hz, hr] of HOLES) {
      const da = Math.atan2(Math.sin(a - ha), Math.cos(a - ha)) * RH;
      if (Math.hypot(da, q.z - hz) < hr + 0.2) return false;
    }
    return true;
  };
}
export function buildWreckMesh() {
  return new THREE.Mesh(geometryOf(DATA), wreckMaterial());
}
// the pieces of the debris field, each resting on y = 0 in its own frame
export function debrisGeometries() { return (DATA.debris || []).map(geometryOf); }
