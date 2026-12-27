// Life in open water: comb jellies whose comb rows run with rainbow light,
// salp chains, siphonophores trailing curtains of glowing tentacles and loose
// shoals of lanternfish with blue photophores. All are drifters, purely for the
// eye: each type lives in a box that wraps around the camera and in its own band
// of depth, so the water column is never empty. Meshes from blender/midwater.py.
import * as THREE from 'three';
import { U, GLSL_COMMON, GLSL_FRAG, Q } from './gfx.js';
import DATA from './gen/midwater_data.js';
import { makeRng } from './util.js';

function bytes(b64) {
  const s = atob(b64);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}
function geometry(d, n, seedFn) {
  const pq = new Int16Array(bytes(d.pos).buffer);
  const pos = new Float32Array(d.count * 3);
  for (let i = 0; i < d.count; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = d.min[k] + (pq[i * 3 + k] + 32768) / 65535 * (d.max[k] - d.min[k]);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bytes(d.nrm).buffer), 3, true));
  g.setAttribute('k', new THREE.BufferAttribute(bytes(d.k), 2, true));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(bytes(d.index).buffer), 1));
  const seeds = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) seedFn(i, seeds, i * 4);
  g.setAttribute('iSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  g.instanceCount = n;
  return g;
}

// shared: where an instance is, how it is turned, how much it shows
const PLACE = /* glsl */`
  attribute vec4 iSeed; attribute vec2 k;
  uniform float uBox; uniform vec4 uBand; // y top fade start, top, bottom, bottom fade end
  uniform float uScale;
  varying vec3 vW; varying vec3 vN; varying vec2 vK; varying float vVis; varying float vSeed; varying vec3 vC;
  mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
  mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
  vec3 centre(vec4 sd) {
    float t = uTime;
    vec3 base = sd.xyz * uBox;
    vec3 drift = vec3(sin(t * 0.05 + sd.w * 20.0) * 3.0, sin(t * 0.07 + sd.w * 9.0) * 1.5, cos(t * 0.04 + sd.w * 13.0) * 3.0) + uCurrent * t * 0.25;
    return mod(base + drift - uCamPos + uBox * 0.5, uBox) - uBox * 0.5 + uCamPos;
  }
  float visible(vec3 c) {
    float band = smoothstep(uBand.x, uBand.y, c.y) * (1.0 - smoothstep(uBand.z, uBand.w, c.y));
    float edge = 1.0 - smoothstep(uBox * 0.3, uBox * 0.48, length(c - uCamPos));
    return band * edge;
  }
`;

function mat(vs, fs, extra = {}, opts = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { ...U, uBox: { value: 90 }, uBand: { value: new THREE.Vector4(-60, -90, -300, -340) }, uScale: { value: 1 }, ...extra },
    vertexShader: GLSL_COMMON + PLACE + vs, fragmentShader: GLSL_FRAG + /* glsl */`
      varying vec3 vW; varying vec3 vN; varying vec2 vK; varying float vVis; varying float vSeed; varying vec3 vC;
      vec3 hue(float h) { return clamp(abs(fract(h + vec3(0.0, 0.667, 0.333)) * 6.0 - 3.0) - 1.0, 0.0, 1.0); }
      vec3 lightHere(vec3 p) {
        float inCone;
        return sunAt(p.y) * 0.6 + skyAmbient(p.y, 1.0) + lampAt(p, normalize(uLampPos.xyz - p), inCone) * 1.4 + pointLights(p, vec3(0.0, 1.0, 0.0));
      }
      vec3 throughWater(vec3 c, vec3 p) { return c * exp(-length(p - uCamPos) * uExt); }
    ` + fs,
    side: THREE.DoubleSide, ...opts,
  });
}

const COMB_VS = /* glsl */`
  void main() {
    vec3 c = centre(iSeed);
    float vis = visible(c);
    float s = (0.3 + iSeed.w * 0.5) * uScale * step(0.01, vis);
    vec3 p = position;
    // the tentacles stream and coil
    float tent = step(0.99, k.y) * step(k.x, 0.01);
    p.x += sin(uTime * 1.3 + p.y * 4.0 + iSeed.w * 30.0) * 0.06 * tent * -p.y;
    mat3 R = rotY(iSeed.w * 40.0 + uTime * 0.05) * rotX(sin(uTime * 0.2 + iSeed.w * 7.0) * 0.4);
    vec3 w = c + R * p * s;
    vW = w; vN = R * normal; vK = k; vVis = vis; vSeed = iSeed.w; vC = c;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }`;
const COMB_FS = /* glsl */`
  void main() {
    if (vVis < 0.01) discard;
    vec3 n = normalize(vN);
    vec3 V = normalize(uCamPos - vW);
    float fr = pow(1.0 - abs(dot(n, V)), 2.0);
    vec3 L = lightHere(vC);
    // eight comb rows: beating plates scatter rainbows, a wave running down each row
    float m = vK.x * 32.0 / 4.0;
    float row = smoothstep(0.86, 1.0, 1.0 - abs(fract(m) - 0.5) * 2.0);
    float beat = 0.5 + 0.5 * sin(vK.y * 40.0 - uTime * 7.0 + floor(m) * 1.3);
    vec3 rainbow = hue(fract(vK.y * 1.7 - uTime * 0.9 + dot(n, V) * 1.5 + vSeed));
    float tent = step(0.99, vK.y) * step(vK.x, 0.01);
    vec3 col = vec3(0.55, 0.75, 0.85) * fr * 0.5 * (L * 2.0 + 0.02);
    col += rainbow * row * beat * smoothstep(0.08, 0.2, vK.y) * (1.0 - smoothstep(0.85, 0.95, vK.y)) * (L * 4.0 + 0.04);
    // a cold blue bioluminescent shimmer of its own in the deep
    col += vec3(0.1, 0.45, 1.0) * row * (0.06 + 0.3 * beat) * smoothstep(-90.0, -200.0, vC.y);
    col += vec3(0.6, 0.8, 0.9) * tent * 0.05 * (L + 0.05);
    gl_FragColor = vec4(finalize(throughWater(col, vW) * vVis), 1.0);
  }`;

const SALP_VS = /* glsl */`
  void main() {
    vec3 c = centre(iSeed);
    float vis = visible(c);
    float s = (0.7 + iSeed.w * 0.7) * step(0.01, vis);
    vec3 p = position;
    // each zooid pulses as it pumps water
    p *= 1.0 + 0.06 * sin(uTime * 3.0 + k.x * 25.0);
    p.x += sin(uTime * 0.4 + p.y * 0.8 + iSeed.w * 9.0) * 0.25;
    mat3 R = rotY(iSeed.w * 30.0) * rotX(1.2 + sin(uTime * 0.1 + iSeed.w) * 0.3);
    vec3 w = c + R * p * s;
    vW = w; vN = R * normal; vK = k; vVis = vis; vSeed = iSeed.w; vC = c;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }`;
const SALP_FS = /* glsl */`
  void main() {
    if (vVis < 0.01) discard;
    vec3 n = normalize(vN);
    vec3 V = normalize(uCamPos - vW);
    float fr = pow(1.0 - abs(dot(n, V)), 2.5);
    vec3 L = lightHere(vW);
    // muscle bands round each barrel, a dark gut knot at one end
    float bands = smoothstep(0.75, 1.0, sin(vK.y * 31.4) * 0.5 + 0.5);
    float gut = smoothstep(0.12, 0.0, abs(vK.y - 0.8)) * 0.8;
    vec3 col = vec3(0.6, 0.8, 0.85) * (fr * 0.35 + bands * 0.12) * (L + 0.01);
    col += vec3(0.5, 0.2, 0.08) * gut * (L * 0.5 + 0.005);
    float a = clamp(fr * 0.5 + bands * 0.15 + gut * 0.6, 0.0, 0.9) * vVis;
    gl_FragColor = vec4(finalize(throughWater(col, vW) * vVis), a);
  }`;

const SIPH_VS = /* glsl */`
  void main() {
    vec3 c = centre(iSeed);
    float vis = visible(c);
    float s = (1.3 + iSeed.w * 0.8) * step(0.01, vis);
    vec3 p = position;
    float along = k.x;
    // the stem sways like a hung rope; tentacles stream with the current
    p.x += sin(uTime * 0.3 + along * 5.0 + iSeed.w * 10.0) * along * 0.8;
    p.z += cos(uTime * 0.25 + along * 4.0 + iSeed.w * 7.0) * along * 0.6;
    float tent = step(0.9, k.y);
    p.x += sin(uTime * 0.8 + p.y * 2.0) * 0.15 * tent;
    mat3 R = rotY(iSeed.w * 50.0);
    vec3 w = c + R * p * s;
    vW = w; vN = R * normal; vK = k; vVis = vis; vSeed = iSeed.w; vC = c;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }`;
const SIPH_FS = /* glsl */`
  void main() {
    if (vVis < 0.01) discard;
    vec3 n = normalize(vN);
    vec3 V = normalize(uCamPos - vW);
    float fr = pow(1.0 - abs(dot(n, V)), 2.0);
    vec3 L = lightHere(vW);
    float kind = vK.y;
    // pulses of light running down the colony
    float pulse = pow(0.5 + 0.5 * sin(vK.x * 30.0 - uTime * 2.2 + vSeed * 20.0), 8.0);
    vec3 glowC = mix(vec3(0.2, 0.6, 1.0), vec3(1.0, 0.35, 0.25), step(0.5, fract(vSeed * 3.7)));
    vec3 col = vec3(0.55, 0.7, 0.8) * fr * 0.3 * (L + 0.01);
    col += glowC * (step(0.5, kind) * step(kind, 0.8) * (0.5 + pulse * 2.0) + step(0.9, kind) * (0.08 + pulse * 0.5));
    col += vec3(0.7, 0.85, 0.95) * step(0.2, kind) * step(kind, 0.4) * fr * 0.5 * (L + 0.02);
    gl_FragColor = vec4(finalize(throughWater(col, vW) * vVis), 1.0);
  }`;

const FISH_VS = /* glsl */`
  void main() {
    // shoals: every 24 fish share a centre and a heading
    float shoal = floor(iSeed.w * 10.0);
    vec4 sd = vec4(fract(vec3(0.13, 0.71, 0.37) * (shoal + 1.0) * 7.31), fract(shoal * 0.618));
    vec3 c = centre(sd);
    float vis = visible(c);
    float hd = sd.w * 6.283 + sin(uTime * 0.07 + shoal) * 0.8;
    vec3 fwd = vec3(sin(hd), 0.0, cos(hd));
    vec3 off = (iSeed.xyz - 0.5) * vec3(7.0, 2.5, 7.0);
    off += vec3(sin(uTime * 0.6 + iSeed.x * 20.0), sin(uTime * 0.5 + iSeed.y * 17.0) * 0.5, cos(uTime * 0.55 + iSeed.z * 23.0)) * 0.6;
    c += off + fwd * mod(uTime * 0.8, 40.0) * 0.0;
    float s = (0.8 + fract(iSeed.w * 13.0) * 0.5) * step(0.01, vis);
    vec3 p = position;
    // swimming: a wave down the body to the tail
    float tw = k.x;
    p.x += sin(uTime * 9.0 + iSeed.x * 40.0 - tw * 4.0) * 0.012 * tw * tw * 3.0;
    mat3 R = rotY(hd + sin(uTime * 0.8 + iSeed.y * 30.0) * 0.25);
    vec3 w = c + R * p * s;
    vW = w; vN = R * normal; vK = k; vVis = vis; vSeed = iSeed.w; vC = c;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }`;
const FISH_FS = /* glsl */`
  void main() {
    if (vVis < 0.01) discard;
    SHADOW_OUT
    vec3 n = normalize(vN);
    if (!gl_FrontFacing) n = -n;
    vec3 V = normalize(uCamPos - vW);
    vec3 col = shadeAll(vW, n, V, vec3(0.03, 0.035, 0.04), 0.3, 0.5, 1.0, 0.0);
    float tw = 0.5 + 0.5 * sin(uTime * 1.7 + vSeed * 60.0);
    col += vec3(0.15, 0.55, 1.0) * vK.y * (0.35 + 0.65 * tw) * 1.6;
    gl_FragColor = vec4(finalize(water(col, vW)), 1.0);
  }`;

export const midwater = { meshes: [] };
export function buildMidwater(scene) {
  const rng = makeRng(77);
  const few = Q.tier === 'low';
  const rand = (i, a, o) => { a[o] = rng(); a[o + 1] = rng(); a[o + 2] = rng(); a[o + 3] = rng(); };
  const add = (key, n, material, box, band) => {
    const g = geometry(DATA[key], n, rand);
    material.uniforms.uBox.value = box;
    material.uniforms.uBand.value.set(...band);
    const m = new THREE.Mesh(g, material);
    m.frustumCulled = false;
    m.userData.box = box; m.userData.band = band;
    scene.add(m);
    midwater.meshes.push(m);
    return m;
  };
  const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
  add('comb', few ? 40 : 90, mat(COMB_VS, COMB_FS, {}, additive), 56, [-55, -85, -310, -345]).renderOrder = 6;
  add('salp', few ? 6 : 14, mat(SALP_VS, SALP_FS, {}, { transparent: true, depthWrite: false }), 80, [-25, -45, -190, -230]).renderOrder = 6;
  add('siph', few ? 4 : 8, mat(SIPH_VS, SIPH_FS, {}, additive), 90, [-110, -140, -330, -360]).renderOrder = 6;
  add('fish', few ? 120 : 240, mat(FISH_VS, FISH_FS), 70, [-80, -110, -300, -330]);
  return midwater;
}

// Hide a kind entirely while the camera is out of reach of its depth band, so it
// costs no triangles on the shelf or in the trench.
export function updateMidwater(camY) {
  for (const m of midwater.meshes) {
    const b = m.userData.band, h = m.userData.box * 0.48;
    // the box must reach past the middle of the band's fade before any animal can show
    m.visible = camY - h < (b[0] + b[1]) * 0.5 && camY + h > (b[2] + b[3]) * 0.5;
  }
}

// Where drifter i of a kind sits for a camera at cam (x, y, z) at time t: the same
// wrap as the vertex shaders, so a framed shot can find a real animal to look at.
export function drifterAt(kind, i, t, cam) {
  const m = midwater.meshes[['comb', 'salp', 'siph', 'fish'].indexOf(kind)];
  const sd = m.geometry.attributes.iSeed.array, B = m.userData.box, k = i * 4;
  if (k + 3 >= sd.length) return null;
  const cur = U.uCurrent.value;
  const base = [sd[k] * B, sd[k + 1] * B, sd[k + 2] * B];
  const drift = [Math.sin(t * 0.05 + sd[k + 3] * 20) * 3 + cur.x * t * 0.25, Math.sin(t * 0.07 + sd[k + 3] * 9) * 1.5 + cur.y * t * 0.25, Math.cos(t * 0.04 + sd[k + 3] * 13) * 3 + cur.z * t * 0.25];
  const c = [cam.x, cam.y, cam.z];
  const md = (a, b) => a - b * Math.floor(a / b);
  return c.map((cv, j) => md(base[j] + drift[j] - cv + B * 0.5, B) - B * 0.5 + cv);
}
