// The diver: a deep suit modelled in Blender (blender/diver.py), one continuous
// skinned mesh on a 27 bone skeleton, shaded with GGX (fabric, paint, metal,
// rubber, glass) and animated procedurally with springs: a flutter kick from the
// hip with fins that whip, sculling arms when hovering, roll into turns.
import * as THREE from 'three';
import { U, GLSL_COMMON, GLSL_FRAG } from './gfx.js';
import DATA from './gen/diver_data.js';

function bytes(b64) {
  const s = atob(b64);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}

function diverGeometry() {
  const n = DATA.count;
  const pq = new Int16Array(bytes(DATA.pos).buffer);
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) pos[i * 3 + k] = DATA.min[k] + (pq[i * 3 + k] + 32768) / 65535 * (DATA.max[k] - DATA.min[k]);
  }
  const nq = new Int8Array(bytes(DATA.nrm).buffer);
  const nrm = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) nrm[i] = nq[i] / 127;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('aCol', new THREE.BufferAttribute(bytes(DATA.col), 4, true));
  g.setAttribute('aMat', new THREE.BufferAttribute(bytes(DATA.mat), 4, true));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(bytes(DATA.skinIndex), 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(bytes(DATA.skinWeight), 4, true));
  const ib = bytes(DATA.index);
  g.setIndex(new THREE.BufferAttribute(DATA.index32 ? new Uint32Array(ib.buffer) : new Uint16Array(ib.buffer), 1));
  g.computeBoundingSphere();
  g.boundingSphere.radius += 1.0;
  return g;
}

const SUIT_VS = GLSL_COMMON + /* glsl */`
  #include <common>
  #include <skinning_pars_vertex>
  attribute vec4 aCol; attribute vec4 aMat;
  varying vec3 vW; varying vec3 vN; varying vec3 vRest; varying vec4 vC; varying vec4 vM;
  void main() {
    #include <skinbase_vertex>
    vec3 objectNormal = normal;
    #include <skinnormal_vertex>
    vec3 transformed = position;
    #include <skinning_vertex>
    vec4 w = modelMatrix * vec4(transformed, 1.0);
    vW = w.xyz;
    vN = normalize(mat3(modelMatrix) * objectNormal);
    vRest = position; vC = aCol; vM = aMat;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

const SUIT_FS = GLSL_FRAG + /* glsl */`
  uniform float uLampOn;
  varying vec3 vW; varying vec3 vN; varying vec3 vRest; varying vec4 vC; varying vec4 vM;
  vec4 tri(vec3 p, vec3 n, float s) {
    vec3 a = abs(n); a /= a.x + a.y + a.z;
    return texture2D(uNoiseTex, p.zy * s) * a.x + texture2D(uNoiseTex, p.xz * s) * a.y + texture2D(uNoiseTex, p.xy * s) * a.z;
  }
  // anti aliased band: 1 inside [a, b] of x
  float band(float x, float a, float b) { float w = fwidth(x) * 0.8 + 1e-5; return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }
  float seamAt(float x, float e, float hw) { float w = fwidth(x) * 0.8 + 1e-5; return 1.0 - smoothstep(hw - w, hw + w, abs(x - e)); }
  // the suit's colour blocking, in its rest pose: orange shell, graphite flanks,
  // yoke, forearms and shins, black gloves and boots, with seams and stitching
  void suitPattern(vec3 r, out float dark, out float rubber, out float seam) {
    float ax = abs(r.x);
    float arm = step(0.215, ax) * step(-0.08, r.y);
    rubber = max(arm * (1.0 - smoothstep(0.1, 0.106, r.y)), 1.0 - smoothstep(-0.885, -0.875, r.y));
    float fore = arm * band(r.y, -1.0, 0.33);
    float shin = band(r.y, -2.0, -0.565);
    float yoke = (1.0 - arm) * band(r.y, 0.585 - 0.08 * smoothstep(0.0, 0.2, ax) * step(r.z, 0.0), 9.0);
    float flank = (1.0 - arm) * band(ax, 0.118, 0.3) * band(r.y, -0.03, 0.6);
    dark = max(max(fore, shin), max(yoke, flank));
    seam = 0.0;
    seam = max(seam, arm * seamAt(r.y, 0.33, 0.0035));
    seam = max(seam, seamAt(r.y, -0.565, 0.0035));
    seam = max(seam, (1.0 - arm) * seamAt(ax, 0.118, 0.0035) * band(r.y, -0.03, 0.6));
    seam = max(seam, (1.0 - arm) * seamAt(r.y, 0.585 - 0.08 * smoothstep(0.0, 0.2, ax) * step(r.z, 0.0), 0.0035));
    // centre zip down the front, seams down the outside of the legs and round the waist
    seam = max(seam, step(0.0, r.z) * seamAt(r.x, 0.0, 0.004) * band(r.y, 0.02, 0.6));
    seam = max(seam, step(r.y, -0.06) * seamAt(ax, 0.172 + r.y * 0.07, 0.003) * (1.0 - arm));
    seam = max(seam, (1.0 - arm) * seamAt(r.y, 0.07, 0.003));
    // stitching beside the seams
    float st = step(0.5, fract((r.x + r.y + r.z) * 90.0));
    seam = max(seam, 0.5 * st * (1.0 - arm) * seamAt(ax, 0.127, 0.0012) * band(r.y, -0.03, 0.6));
    seam = max(seam, 0.5 * st * seamAt(r.y, -0.556, 0.0012));
  }
  // bump a normal by a height field given in metres (surface gradient method)
  vec3 bumpN(vec3 n, vec3 p, float h) {
    vec3 dpdx = dFdx(p), dpdy = dFdy(p);
    vec3 r1 = cross(dpdy, n), r2 = cross(n, dpdx);
    float det = dot(dpdx, r1);
    vec3 g = (dFdx(h) * r1 + dFdy(h) * r2) / (abs(det) > 1e-12 ? det : 1e-12);
    return normalize(n - g);
  }
  // where the suit bunches: across the knees, the elbows, the waist and under the arms
  float creases(vec3 r, vec4 fine) {
    float ax = abs(r.x);
    float arm = step(0.215, ax) * step(-0.08, r.y);
    float knee = (1.0 - arm) * exp(-pow((r.y + 0.5) / 0.08, 2.0));
    float elbow = arm * exp(-pow((r.y - 0.32) / 0.06, 2.0));
    float waist = (1.0 - arm) * exp(-pow((r.y - 0.05) / 0.07, 2.0)) * 0.7;
    float pit = arm * smoothstep(0.42, 0.58, r.y) * 0.6;
    float m = knee + elbow + waist + pit;
    // folds wander: their phase is bent by the noise so no two are parallel
    float ph = r.y * 70.0 + fine.r * 5.0 + r.x * 9.0 + (r.z > 0.0 ? 1.3 : 0.0);
    return m * (0.5 + 0.5 * sin(ph)) * (0.6 + 0.4 * fine.g);
  }
  void main() {
    SHADOW_OUT
    vec3 n = normalize(vN);
    vec3 V = normalize(uCamPos - vW);
    if (dot(n, V) < -0.2) n = -n;
    float kind = floor(vM.w * 255.0 + 0.5);
    vec3 alb = pow(vC.rgb, vec3(2.2));
    float seam = 0.0;
    if (kind < 0.5) {
      float dk, rb;
      suitPattern(vRest, dk, rb, seam);
      // a burnt orange drysuit; real dye reflects a little of everything, so in blue
      // water it dulls toward brown rather than going lime
      alb *= vec3(1.0, 0.6, 0.34);
      alb = mix(alb, vec3(dot(alb, vec3(0.3, 0.59, 0.11))), 0.25) + vec3(0.012, 0.01, 0.01);
      alb = mix(alb, vec3(0.045, 0.05, 0.058), dk);
      alb = mix(alb, vec3(0.022, 0.023, 0.025), rb);
      alb *= 1.0 - seam * 0.55;
      if (rb > 0.5) kind = 4.0;
    }
    float ao = vC.a;
    float rough = vM.x, metal = vM.y;
    // micro detail in the suit's own space so it moves with the body
    vec4 fine = tri(vRest, n, 9.0);
    vec4 micro = tri(vRest * 1.0 + 3.7, n, 31.0);
    vec3 nb = n;
    float wet = 0.0, cr = 0.0;
    if (kind < 1.5 || kind == 7.0) {
      // neoprene and webbing: a fine knit, soft and slightly fuzzy
      float knit = sin(vRest.y * 520.0 + fine.r * 6.0) * 0.5 + 0.5;
      n = normalize(n + (micro.rgb - 0.5) * 0.22 + vec3(0.0, knit - 0.5, 0.0) * 0.05);
      // creases at the joints, fading where they are too small to see
      cr = creases(vRest, fine) * (1.0 - smoothstep(4.0, 9.0, length(uCamPos - vW)));
      n = bumpN(n, vW, cr * 0.012);
      alb *= 1.0 - cr * 0.25;
      rough = clamp(rough + (fine.g - 0.5) * 0.25 + seam * 0.2, 0.3, 0.95);
      // soaked neoprene: a thin film of water over the knit
      wet = 0.75;
      alb *= 0.86 + 0.24 * fine.b;
      // salt and grime collect in the creases
      alb *= mix(vec3(0.7, 0.72, 0.68), vec3(1.0), smoothstep(0.35, 0.85, ao));
    } else if (kind == 2.0 || kind == 9.0 || kind == 6.0) {
      wet = 0.5;
      // a deep safety orange: under blue green light it goes to brown, not lime
      alb *= vec3(1.0, 0.64, 0.38);
      // painted shell: orange peel, scuffs on the exposed curves, chips showing primer
      n = normalize(n + (micro.rgb - 0.5) * 0.04);
      float scuff = smoothstep(0.62, 0.78, fine.a * 0.7 + micro.g * 0.45) * smoothstep(0.55, 0.95, ao);
      alb = mix(alb, vec3(0.55, 0.55, 0.52), scuff * 0.6);
      rough = mix(rough, 0.6, scuff) + (micro.b - 0.5) * 0.08;
      alb *= 0.9 + 0.15 * fine.r;
    } else if (kind == 3.0) {
      // brushed metal with tarnish in the creases
      rough = clamp(rough + (micro.r - 0.5) * 0.2 + (1.0 - ao) * 0.3, 0.12, 0.8);
      alb *= mix(vec3(0.55, 0.5, 0.42), vec3(1.0), ao);
    } else if (kind == 4.0 || kind == 11.0) {
      rough = clamp(rough + (fine.r - 0.5) * 0.3, 0.3, 0.9);
      n = normalize(n + (micro.rgb - 0.5) * 0.1);
    }
    vec3 col = shadeAll(vW, n, V, alb, rough, metal, ao, 1.0);
    // the water film: a sharp, weak clear coat over everything soaked, catching the
    // window above, the sun's net and the lamp
    if (wet > 0.0) {
      vec3 nc = normalize(mix(nb, n, 0.35));
      float NoVc = max(dot(nc, V), 0.0);
      float Fc = (0.02 + 0.98 * pow(1.0 - NoVc, 5.0)) * wet;
      col += envSpec(reflect(-V, nc), 0.12, vW.y) * Fc * ao;
      vec3 sunC = sunAt(vW.y) * causticLight(vW, nc, 1.0) * sunShadow(vW, nc);
      col += brdf(SUN_DIR, sunC, nc, V, vec3(0.0), vec3(0.02 * wet), 0.16, 0.0);
      vec3 Ll = uLampPos.xyz - vW; float dl = length(Ll);
      col += brdf(Ll / max(dl, 1e-3), vec3(0.92, 0.96, 1.0) * uLampPos.w * 0.08 / (1.0 + dl * dl), nc, V, vec3(0.0), vec3(0.02 * wet), 0.2, 0.0);
    }
    // a soft sheen on fabric at grazing angles
    if (kind < 1.5) col += pow(1.0 - max(dot(nb, V), 0.0), 4.0) * (skyAmbient(vW.y, nb.y) + sunAt(vW.y) * 0.15) * 0.35 * ao;
    if (kind == 5.0) {
      // the visor: thick tinted glass with the inside barely visible, sharp reflections
      vec3 R = reflect(-V, n);
      float NoV = max(dot(n, V), 0.0);
      float F = 0.04 + 0.96 * pow(1.0 - NoV, 5.0);
      // behind the glass: the dark of the helmet and the faint shape of a face
      vec2 fq = vec2(vRest.x / 0.07, (vRest.y - 0.86) / 0.06);
      float face = exp(-dot(fq, fq) * 0.6);
      vec3 inside = (vec3(0.004, 0.012, 0.016) + vec3(0.012, 0.009, 0.008) * face * (0.4 + uLampOn)) * (1.0 + 2.0 * uLampOn);
      // a thin rim of water beads and a scratch or two on the glass
      vec4 gs = texture2D(uNoiseTex, vRest.xy * 7.0 + 0.3);
      float beads = smoothstep(0.78, 0.86, gs.a) * 0.4;
      col = mix(inside, envSpec(R, 0.02 + beads * 0.2, vW.y) * 2.0, clamp(F * 2.2 + 0.22 + beads, 0.0, 1.0));
      col += brdf(SUN_DIR, sunAt(vW.y) * sunShadow(vW, n), n, V, vec3(0.0), vec3(0.06), 0.06, 0.0);
    }
    if (kind == 8.0) col += vec3(0.95, 0.97, 1.0) * 6.0 * uLampOn;
    if (kind == 10.0) {
      // retroreflective tape: bright when the light comes from behind the eye
      vec3 Ll = normalize(uLampPos.xyz - vW);
      col += vec3(0.9) * pow(max(dot(Ll, V), 0.0), 12.0) * uLampPos.w * 0.15;
    }
    gl_FragColor = vec4(finalize(water(col, vW)), 1.0);
  }`;

export function buildDiver() {
  const root = new THREE.Group();
  const lean = new THREE.Group(); root.add(lean);
  const body = new THREE.Group(); body.position.y = -0.35; lean.add(body);
  const geo = diverGeometry();
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uLampOn: { value: 1 } },
    vertexShader: SUIT_VS, fragmentShader: SUIT_FS,
  });
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.frustumCulled = false;
  // bones from the Blender skeleton (heads in body space)
  const bones = DATA.bones.map((b) => { const o = new THREE.Bone(); o.name = b.name; return o; });
  DATA.bones.forEach((b, i) => {
    const o = bones[i];
    if (b.parent >= 0) {
      const p = DATA.bones[b.parent].head;
      o.position.set(b.head[0] - p[0], b.head[1] - p[1], b.head[2] - p[2]);
      bones[b.parent].add(o);
    } else { o.position.set(b.head[0], b.head[1], b.head[2]); mesh.add(o); }
  });
  body.add(mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  const B = Object.fromEntries(bones.map((b) => [b.name, b]));
  root.userData = { lean, body, mesh, mat, B, sp: { lean: 0.3, swim: 0, kickAmp: 0.14, turn: 0, scull: 0, look: 0 } };
  return root;
}

const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

// Pose from the player's state. t is game time.
export function poseDiver(root, p, t, dt) {
  const u = root.userData, B = u.B, S = u.sp;
  dt = Math.min(dt || 1 / 60, 0.1);
  const swimT = Math.min(1, p.speed / 4.5);
  S.swim = damp(S.swim, swimT, 3.5, dt);
  const swim = S.swim;
  root.position.set(p.x, p.y, p.z);
  root.rotation.set(0, p.bodyYaw + Math.PI, 0, 'YXZ');
  // lean: upright when treading water, flat when swimming, plus dive pitch (springy)
  const leanT = 0.3 + swim * 1.2 - p.bodyPitch * (0.4 + swim * 0.6);
  S.lean = damp(S.lean, leanT, 4, dt);
  S.turn = damp(S.turn, p.roll, 3, dt);
  u.lean.rotation.set(S.lean, 0, S.turn * (0.35 + swim * 0.6) + Math.sin(t * 0.7) * 0.04, 'XYZ');
  u.lean.position.y = Math.sin(t * 1.3) * 0.04 * (1 - swim);
  const k = p.kick * 0.72; // a slower, longer stroke than the sim's counter
  const ampT = 0.12 + swim * 0.2 + p.thrusting * 0.06;
  S.kickAmp = damp(S.kickAmp, ampT, 3, dt);
  const amp = S.kickAmp;
  // flutter kick from the hip: thigh leads, knee bends on the down stroke, the fin whips last
  for (const [side, ph] of [['L', 0], ['R', Math.PI]]) {
    const s = Math.sin(k + ph), c = Math.cos(k + ph);
    B['thigh' + side].rotation.set(s * amp * 0.68 - 0.12 * swim - S.turn * 0.15 * (side === 'L' ? 1 : -1), 0, (side === 'L' ? 1 : -1) * (0.04 + 0.03 * (1 - swim)), 'XYZ');
    B['shin' + side].rotation.set(0.1 + Math.max(0, Math.sin(k + ph - 1.0)) * amp * 1.0 + (1 - swim) * 0.25, 0, 0);
    B['foot' + side].rotation.set(-0.1 * (1 - swim) - c * amp * 0.35, 0, 0);
    B['fin1' + side].rotation.set(-c * amp * 0.42, 0, 0);
    B['fin2' + side].rotation.set(-Math.cos(k + ph - 0.5) * amp * 0.55, 0, 0);
  }
  // the hips and spine answer the kick a little; breathing lifts the chest
  B.pelvis.rotation.set(0, Math.sin(k) * 0.04 * swim, Math.sin(k) * 0.03 * swim);
  B.spine.rotation.set(-0.06 * swim + Math.sin(t * 1.6) * 0.01, -Math.sin(k) * 0.03 * swim, -Math.sin(k) * 0.02 * swim);
  B.chest.rotation.set(-0.04 * swim + Math.sin(t * 1.6 + 0.4) * 0.015, -S.turn * 0.15, 0);
  // the head looks where the diver is going
  S.look = damp(S.look, -0.55 * swim + p.pitch * 0.25, 4, dt);
  B.neck.rotation.set(S.look * 0.5, -S.turn * 0.2, 0);
  B.head.rotation.set(S.look * 0.5, 0, 0);
  // arms: sculling when slow, trailing along the body when fast
  const scull = (1 - swim);
  const sc = Math.sin(t * 2.4), sc2 = Math.sin(t * 2.4 + 1.3);
  const scan = p.scanArm;
  for (const side of ['L', 'R']) {
    const sg = side === 'R' ? 1 : -1;
    // swimming: arms back along the flanks, elbows soft; hovering: forearms forward, hands sculling
    let sx = (-0.35 + sc * 0.25) * scull + 0.28 * swim;
    let sz = sg * (-0.12 * swim + (0.05 + sc2 * 0.12) * scull);
    let ex = (-0.7 + sc2 * 0.2) * scull - 0.25 * swim;
    let hz = sg * sc * 0.35 * scull;
    if (side === 'L') { sx -= p.reachT * 1.9; ex -= p.reachT * 0.2; }
    if (side === 'R') {
      sx = sx * (1 - scan) - 1.5 * scan;
      sz = sz * (1 - scan) + 0.06 * scan;
      ex = ex * (1 - scan) - 0.15 * scan;
      hz *= 1 - scan;
    }
    B['clav' + side].rotation.set(0, 0, sg * 0.05 * scull);
    B['upperArm' + side].rotation.set(sx, sg * 0.15 * swim, sz, 'XYZ');
    B['foreArm' + side].rotation.set(ex, 0, 0);
    B['hand' + side].rotation.set(-0.2 * swim, 0, hz);
  }
  // hurt jolt
  if (p.hurtT > 0) { root.position.x += (Math.random() - 0.5) * p.hurtT * 0.1; root.position.y += (Math.random() - 0.5) * p.hurtT * 0.1; }
  u.mat.uniforms.uLampOn.value = p.lampOn ? 1 : 0;
}

// World position of the scanner tip and the head lamp (for beams).
export function scannerTip(root, out) {
  out.set(0.015, -0.27, 0.08);
  root.userData.B.handR.localToWorld(out);
  return out;
}
export function lampPoint(root, out) {
  out.set(0, 0.28, 0.13);
  root.userData.B.head.localToWorld(out);
  return out;
}
