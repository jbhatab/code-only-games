// The hunter's body: the Blender model (src/gen/models.js 'hunter') animated in the vertex shader.
// Groups: 0 body and sheet, 1 head and hood, 2/3 arms, 4/5 legs. Every joint is a rotation about a pivot.
import * as THREE from 'three';
import { H } from './hunter.js';
import { P } from './player.js';
import { G, clamp, angDiff } from './state.js';
import { roomAt } from './world.js';
import { getModel } from './props.js';

const U = {
  uWalk: { value: 0 }, uStride: { value: 0 }, uHeadYaw: { value: 0 }, uHeadRoll: { value: 0 }, uHeadPitch: { value: 0 },
  uReach: { value: 0 }, uTime: { value: 0 }, uLean: { value: 0 }, uSway: { value: 0 },
};

const VERT_PARS = /* glsl */`
attribute float grp;
attribute float gw;
attribute float pm;
varying float vPm;
uniform float uWalk, uStride, uHeadYaw, uHeadRoll, uHeadPitch, uReach, uTime, uLean, uSway;
mat3 rotX(float a){ float c = cos(a), s = sin(a); return mat3(1.0,0.0,0.0, 0.0,c,s, 0.0,-s,c); }
mat3 rotY(float a){ float c = cos(a), s = sin(a); return mat3(c,0.0,-s, 0.0,1.0,0.0, s,0.0,c); }
mat3 rotZ(float a){ float c = cos(a), s = sin(a); return mat3(c,s,0.0, -s,c,0.0, 0.0,0.0,1.0); }
void animate(inout vec3 p, inout vec3 n){
  int g = int(grp + 0.5);
  float s = sin(uWalk), c = cos(uWalk);
  if (g == 4 || g == 5) {
    float side = g == 4 ? 1.0 : -1.0;
    vec3 piv = vec3(side * -0.12, 1.12, 0.0);
    mat3 r = rotX(s * side * 0.5 * uStride);
    p = r * (p - piv) + piv; n = r * n;
    // lift the foot on the forward swing
    p.y += max(0.0, -s * side) * 0.08 * uStride * smoothstep(0.6, 0.1, p.y);
  } else if (g == 2 || g == 3) {
    float side = g == 2 ? 1.0 : -1.0;
    vec3 piv = vec3(side * -0.27, 1.88, 0.168);
    mat3 r = rotX(-s * side * 0.22 * uStride - uReach * 1.25) * rotZ(side * (0.05 + 0.04 * sin(uTime * 0.7 + side)) * (1.0 - uReach));
    p = r * (p - piv) + piv; n = r * n;
  } else if (g == 1) {
    vec3 piv = vec3(0.0, 1.98, 0.2);
    mat3 r = rotY(uHeadYaw * gw) * rotZ(uHeadRoll * gw) * rotX(uHeadPitch * gw);
    p = r * (p - piv) + piv; n = r * n;
  }
  // the wet sheet's hem drags and swings
  if (g <= 1) {
    float hem = smoothstep(1.0, 0.5, p.y);
    p.x += sin(uTime * 2.1 + p.y * 6.0 + p.z * 4.0) * 0.012 * hem * (0.4 + uStride);
    p.z += sin(uTime * 1.7 + p.y * 5.0 + p.x * 6.0) * 0.016 * hem * (0.4 + uStride) - uStride * 0.05 * hem;
    float br = sin(uTime * 1.3) * 0.012 * smoothstep(1.2, 1.5, p.y) * smoothstep(1.9, 1.7, p.y);
    p.xz *= 1.0 + br;
  }
  // stoop forward when it walks or reaches; sway when it stands
  vec3 hip = vec3(0.0, 1.0, 0.0);
  mat3 lean = rotX((uLean + uReach * 0.25) * smoothstep(1.0, 1.7, p.y)) * rotZ(uSway * smoothstep(0.4, 2.0, p.y));
  p = lean * (p - hip) + hip; n = lean * n;
  p.y -= abs(c) * 0.03 * uStride;
}
`;

function patch(shader, depthOnly) {
  Object.assign(shader.uniforms, U);
  let vs = shader.vertexShader;
  vs = vs.replace('#include <common>', '#include <common>\n' + VERT_PARS);
  if (depthOnly) {
    vs = vs.replace('#include <begin_vertex>', 'vec3 transformed = vec3(position); vec3 dn = vec3(0.0, 1.0, 0.0); animate(transformed, dn);');
  } else {
    vs = vs.replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(normal); vec3 animPos = vec3(position); animate(animPos, objectNormal); vPm = pm;');
    vs = vs.replace('#include <begin_vertex>', 'vec3 transformed = animPos;');
  }
  shader.vertexShader = vs;
  if (!depthOnly) {
    let fs = shader.fragmentShader;
    fs = fs.replace('#include <common>', '#include <common>\nvarying float vPm;');
    // wet: the sheet is sodden, the skin has a sheen
    fs = fs.replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vPm < 0.5 ? 0.62 : (vPm > 3.5 && vPm < 4.5 ? 0.3 : 0.5);');
    shader.fragmentShader = fs;
  }
}

export function buildHunterMesh(scene) {
  const m = getModel('hunter');
  const g = new THREE.BufferGeometry();
  if (m) {
    g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(m.nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(m.col, 3));
    g.setAttribute('pm', new THREE.BufferAttribute(m.mat, 1));
    g.setAttribute('grp', new THREE.BufferAttribute(m.grp, 1));
    g.setAttribute('gw', new THREE.BufferAttribute(m.gw, 1));
    g.setIndex(new THREE.BufferAttribute(m.index, 1));
  } else {
    const c = new THREE.ConeGeometry(0.35, 2.1, 12); c.translate(0, 1.05, 0);
    g.copy(c);
    const n = g.attributes.position.count;
    for (const [k, v] of [['color', 3], ['pm', 1], ['grp', 1], ['gw', 1]]) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n * v).fill(k === 'color' ? 0.4 : 0), v));
  }
  g.computeBoundingSphere();
  g.boundingSphere.radius += 0.6;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0 });
  mat.onBeforeCompile = (sh) => patch(sh, false);
  mat.customProgramCacheKey = () => 'hunterbody';
  const mesh = new THREE.Mesh(g, mat);
  mesh.castShadow = true; mesh.receiveShadow = true;
  const dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  dm.onBeforeCompile = (sh) => patch(sh, true);
  dm.customProgramCacheKey = () => 'hunterdepth';
  mesh.customDepthMaterial = dm;
  const dist = new THREE.MeshDistanceMaterial();
  dist.onBeforeCompile = (sh) => patch(sh, true);
  dist.customProgramCacheKey = () => 'hunterdist';
  mesh.customDistanceMaterial = dist;
  mesh.frustumCulled = true;
  scene.add(mesh);
  return mesh;
}

let roll = 0, pitch = 0, yawH = 0;
export function updateHunterMesh(mesh, visibleSet) {
  mesh.position.set(H.x, 0, H.z);
  mesh.rotation.y = H.yaw + Math.PI;
  mesh.visible = visibleSet.has(roomAt(H.x, H.z)) && G.phase !== 'title';
}

// the body's motion runs with the simulation, every tick
export function animateHunter(dt) {
  const t = G.time;
  U.uTime.value = t;
  U.uWalk.value = H.phase;
  const stride = clamp(H.vel / 1.3, 0, 1.5);
  U.uStride.value += (stride - U.uStride.value) * Math.min(1, dt * 8);
  const leanTo = H.state === 'caught' ? 0.35 : H.rush && H.vel > 0.5 ? 0.22 : 0.06 * stride;
  U.uLean.value += (leanTo - U.uLean.value) * Math.min(1, dt * (H.state === 'caught' ? 2.5 : 4));
  // the head turns toward what it heard and tilts to listen; jerks when it clicks
  const listening = H.state === 'still' || H.state === 'search' || H.state === 'turn';
  let wantYaw = clamp(angDiff(H.yaw, H.headTarget || H.yaw), -1.0, 1.0);
  let wantRoll = listening ? 0.35 * Math.sin(t * 0.37) + 0.2 * Math.sin(t * 1.1) : 0.08 * Math.sin(t * 2.0);
  let wantPitch = listening ? 0.25 + 0.1 * Math.sin(t * 0.5) : 0.1;
  if (H.state === 'found' || H.state === 'caught') {
    wantYaw = clamp(angDiff(H.yaw, Math.atan2(-(P.camX - H.x), -(P.camZ - H.z))), -1.0, 1.0);
    wantRoll = 0.55; wantPitch = 0.35;
  }
  if (H.state === 'waltz') { wantRoll = 0.4 * Math.sin(t * 1.4); wantPitch = 0.2; }
  const jerk = H.twitch > 0.6 ? 1 : Math.min(1, dt * 3);
  yawH += (wantYaw - yawH) * jerk;
  roll += (wantRoll + (H.twitch > 0.6 ? 0.5 * Math.sign(Math.sin(t * 13.0)) : 0) - roll) * jerk;
  pitch += (wantPitch - pitch) * Math.min(1, dt * 3);
  U.uHeadYaw.value = yawH; U.uHeadRoll.value = roll; U.uHeadPitch.value = pitch;
  const reach = H.state === 'found' || H.state === 'caught' ? 1 : 0;
  U.uReach.value += (reach - U.uReach.value) * Math.min(1, dt * (reach ? 6 : 2));
  U.uSway.value = H.state === 'waltz' ? 0.12 * Math.sin(t * 1.4) : 0.025 * Math.sin(t * 0.6) * (1 - stride);
}
