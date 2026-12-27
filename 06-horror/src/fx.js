// The storm outside, glass, dust in the beam, and the lightning.
import * as THREE from 'three';
import { G } from './state.js';
import { U } from './materials.js';
import { windows } from './world.js';
import { P } from './player.js';

export const fx = { sky: null, dust: null, glass: null };

const SKY_VERT = `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*p; }`;
const SKY_FRAG = /* glsl */`
precision highp float;
varying vec3 vDir;
uniform float uTime, uLightning;
uniform vec3 uBolt;
uniform sampler2D uNoise;
float n2(vec2 p){ return texture2D(uNoise, p).r; }
void main(){
  vec3 d = normalize(vDir);
  float hor = d.y;
  vec3 col;
  if (hor > -0.02) {
    vec2 p = d.xz / (hor + 0.18) * 0.35;
    float c = n2(p*0.25 + vec2(uTime*0.004, 0.0))*0.6 + n2(p*0.7 - vec2(uTime*0.007, uTime*0.002))*0.4;
    float c2 = n2(p*1.6 + vec2(uTime*0.01, 0.0));
    float dens = smoothstep(0.3, 0.75, c*0.8 + c2*0.3);
    vec3 cloudDark = vec3(0.010, 0.012, 0.018);
    vec3 cloudLit = vec3(0.045, 0.052, 0.07);
    col = mix(cloudLit, cloudDark, dens);
    col += vec3(0.02, 0.024, 0.035) * smoothstep(0.25, 0.0, hor);
    float bolt = max(0.0, dot(d, normalize(uBolt)));
    col += vec3(0.6, 0.68, 0.95) * uLightning * (0.35 + 0.65*(1.0 - dens)) * (0.3 + pow(bolt, 6.0)*2.5);
  } else {
    vec2 p = d.xz / (-hor + 0.02) * 0.6;
    float w = n2(p*0.6 + vec2(0.0, uTime*0.02))*0.6 + n2(p*1.7 - vec2(uTime*0.03, 0.0))*0.4;
    float crest = smoothstep(0.72, 0.9, w) * smoothstep(-0.5, -0.03, hor);
    col = vec3(0.006, 0.008, 0.011) + vec3(0.03, 0.035, 0.04)*crest;
    col += vec3(0.3, 0.35, 0.45) * uLightning * (0.15 + crest*0.6) * smoothstep(-0.6, 0.0, hor);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const DUST_VERT = /* glsl */`
uniform float uTime, uSize;
uniform vec3 uCam, uLightPos, uLightDir, uLightCol;
uniform float uCosOuter, uFlash, uLightning;
attribute float seed;
varying float vB;
void main(){
  vec3 p = position;
  p += vec3(sin(uTime*0.13 + seed*31.0), sin(uTime*0.07 + seed*17.0)*0.6 - uTime*0.01, cos(uTime*0.11 + seed*13.0))*0.4;
  vec3 box = vec3(7.0, 3.2, 7.0);
  vec3 rel = mod(p - uCam + box*0.5, box) - box*0.5;
  vec3 w = uCam + rel;
  vec3 d = w - uLightPos; float dl = length(d);
  float cone = smoothstep(uCosOuter, uCosOuter + 0.06, dot(d/dl, uLightDir));
  vB = cone * uFlash / (1.0 + dl*dl*0.25) * 1.6 + uLightning*0.08;
  vB *= smoothstep(0.0, 0.6, w.y) * (0.6 + 0.4*fract(seed*91.7));
  vec4 mv = viewMatrix * vec4(w, 1.0);
  gl_Position = projectionMatrix * mv;
  float z = max(0.2, -mv.z);
  vB *= smoothstep(0.3, 0.9, z);
  gl_PointSize = max(1.2, uSize * (0.5 + fract(seed*13.1)) / z);
}`;
const DUST_FRAG = /* glsl */`
precision highp float;
varying float vB;
uniform vec3 uLightCol;
void main(){
  vec2 c = gl_PointCoord - 0.5; float r = length(c);
  float a = smoothstep(0.5, 0.0, r);
  gl_FragColor = vec4(uLightCol * vB * a * 0.8, 1.0);
}`;

// Window glass: dirty, beaded with rain that runs, catches the lightning
const GLASS_VERT = `attribute float frost; varying float vFrost; varying vec2 vUv; varying vec3 vW; void main(){ vFrost = frost; vUv = uv; vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`;
const GLASS_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv; varying vec3 vW; varying float vFrost;
uniform float uTime, uLightning, uMoon, uFrost;
uniform sampler2D uNoise;
uniform vec3 uLightPos, uLightCol; uniform float uFlash;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)))*43758.5453); }
void main(){
  vec2 p = vec2(vW.x + vW.z, vW.y);
  // static beads
  vec2 g = p*vec2(14.0, 10.0); vec2 id = floor(g); vec2 f = fract(g) - 0.5;
  float rnd = h(id);
  vec2 o = vec2(h(id + 1.3), h(id + 7.1)) - 0.5;
  float bead = smoothstep(0.18, 0.08, length(f - o*0.5)) * step(0.45, rnd);
  // running drops
  vec2 g2 = p*vec2(6.0, 1.0); vec2 id2 = floor(g2);
  float sp = 0.25 + h(vec2(id2.x, 3.0))*0.5;
  float y = fract(g2.y*0.35 + uTime*sp*0.18 + h(vec2(id2.x, 9.0)));
  float x = fract(g2.x) - 0.5 + sin(g2.y*3.0 + id2.x)*0.06;
  float run = smoothstep(0.06, 0.0, abs(x)) * smoothstep(0.0, 0.05, y) * smoothstep(0.12, 0.05, y);
  float trail = smoothstep(0.03, 0.0, abs(x)) * smoothstep(0.05, 0.6, y) * 0.35;
  float dirt = texture2D(uNoise, p*0.3).g;
  float wet = max(bead, max(run, trail));
  vec3 storm = vec3(0.6, 0.7, 0.95);
  vec3 col = storm * (uMoon*0.35 + uLightning*1.4) * (0.15 + wet*1.4 + dirt*0.2);
  // flashlight glare on the glass
  float dl = length(vW - uLightPos);
  col += uLightCol * uFlash * (0.012 + wet*0.06) / (1.0 + dl*dl*0.3);
  float a = clamp(0.1 + dirt*0.18 + wet*0.35 + vFrost*0.7, 0.0, 0.92);
  col += vec3(0.02, 0.022, 0.025)*vFrost;
  gl_FragColor = vec4(col, a);
}`;

export function buildFx(scene, camera, phone) {
  // sky
  const skyMat = new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false,
    uniforms: { uTime: U.uTime, uLightning: U.uLightning, uBolt: { value: new THREE.Vector3(0.3, 0.5, 1) }, uNoise: { value: U.uGrime.value } } });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(60, 24, 12), skyMat);
  sky.renderOrder = -10; sky.frustumCulled = false;
  scene.add(sky); fx.sky = sky;

  // glass panes for every window, merged
  const gl = [];
  for (const w of windows) {
    const g = new THREE.PlaneGeometry(w.width, w.top - w.sill);
    const outer = w.plane - w.inward * 0.18;
    if (w.axis === 2) { if (w.inward < 0) g.rotateY(Math.PI); g.translate(w.mid, (w.sill + w.top) / 2, outer); }
    else { g.rotateY(w.inward > 0 ? Math.PI / 2 : -Math.PI / 2); g.translate(outer, (w.sill + w.top) / 2, w.mid); }
    const n = g.attributes.position.count;
    const fr = new Float32Array(n).fill(w.frosted ? 1 : 0);
    g.setAttribute('frost', new THREE.BufferAttribute(fr, 1));
    gl.push(g);
  }
  const glassMat = new THREE.ShaderMaterial({ vertexShader: GLASS_VERT, fragmentShader: GLASS_FRAG, transparent: true, depthWrite: false,
    uniforms: { uTime: U.uTime, uLightning: U.uLightning, uMoon: U.uMoon, uFrost: { value: 0 }, uNoise: { value: U.uGrime.value },
      uLightPos: { value: new THREE.Vector3() }, uLightCol: { value: new THREE.Color() }, uFlash: { value: 0 } } });
  fx.glassMat = glassMat;
  for (const g of gl) { const m = new THREE.Mesh(g, glassMat); m.renderOrder = 5; scene.add(m); }

  // dust
  const N = phone ? 380 : 800;
  const pos = new Float32Array(N * 3), seed = new Float32Array(N);
  for (let i = 0; i < N; i++) { pos[i * 3] = Math.random() * 7; pos[i * 3 + 1] = Math.random() * 3.2; pos[i * 3 + 2] = Math.random() * 7; seed[i] = Math.random(); }
  const dg = new THREE.BufferGeometry();
  dg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  dg.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const dustMat = new THREE.ShaderMaterial({ vertexShader: DUST_VERT, fragmentShader: DUST_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: U.uTime, uSize: { value: 4 }, uCam: { value: new THREE.Vector3() }, uLightPos: { value: new THREE.Vector3() },
      uLightDir: { value: new THREE.Vector3() }, uLightCol: { value: new THREE.Color() }, uCosOuter: { value: 0.86 }, uFlash: { value: 0 }, uLightning: U.uLightning } });
  const dust = new THREE.Points(dg, dustMat);
  dust.frustumCulled = false; dust.renderOrder = 6;
  scene.add(dust); fx.dust = dust;
}

const _d = new THREE.Vector3();
export function updateFx(camera, room) {
  fx.sky.position.copy(camera.position);
}

export function fxBeforeRender(renderer, scene, camera) {
  const flash = fx.flash || (fx.flash = scene.children.find(o => o.isSpotLight));
  const du = fx.dust.material.uniforms;
  du.uCam.value.copy(camera.position);
  du.uLightPos.value.copy(flash.position);
  du.uLightDir.value.copy(flash.target.position).sub(flash.position).normalize();
  du.uLightCol.value.copy(flash.color);
  du.uCosOuter.value = Math.cos(flash.angle);
  du.uFlash.value = flash.intensity / 30;
  const gu = fx.glassMat.uniforms;
  gu.uLightPos.value.copy(flash.position); gu.uLightCol.value.copy(flash.color); gu.uFlash.value = flash.intensity / 30;
}
