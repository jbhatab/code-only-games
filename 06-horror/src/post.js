// One full screen pass: ray marched dusty flashlight beam against the depth buffer, filmic tone curve,
// grain, vignette, a little lens fringing, fear and fades.
import * as THREE from 'three';
import { G } from './state.js';
import { P } from './player.js';
import { H } from './hunter.js';
import { solidCell, ci, propBlock, inGrid, idx } from './world.js';
import { U } from './materials.js';

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform sampler2D tNoise;
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
uniform vec3 uCamPos;
uniform vec3 uLightPos;
uniform vec3 uLightDir;
uniform vec3 uLightCol;
uniform float uCosOuter, uCosInner;
uniform float uTime, uFrame;
uniform float uExposure;
uniform float uFade;
uniform float uFear;
uniform float uSteps;
uniform float uLightning;
uniform float uGrain;
uniform float uFlash;
uniform vec2 uRes;
uniform float uHide, uHideAmt, uHideOpen;

float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

vec3 viewPos(vec2 uv, float d){
  vec4 c = vec4(uv*2.0 - 1.0, d*2.0 - 1.0, 1.0);
  vec4 v = uInvProj * c; return v.xyz / v.w;
}
vec3 aces(vec3 x){ const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14; return clamp((x*(a*x + b))/(x*(c*x + d) + e), 0.0, 1.0); }
vec3 toSRGB(vec3 c){ return mix(c*12.92, 1.055*pow(c, vec3(1.0/2.4)) - 0.055, step(0.0031308, c)); }

void main(){
  vec2 uv = vUv;
  // a hair of chromatic fringe toward the corners
  vec2 cc = uv - 0.5;
  float r2 = dot(cc, cc);
  vec2 off = cc * r2 * 0.012;
  vec3 col;
  col.r = texture2D(tColor, uv - off).r;
  col.g = texture2D(tColor, uv).g;
  col.b = texture2D(tColor, uv + off).b;

  // volumetric flashlight
  float depth = texture2D(tDepth, uv).r;
  vec3 vp = viewPos(uv, depth);
  vec3 wp = (uCamWorld * vec4(vp, 1.0)).xyz;
  vec3 ray = wp - uCamPos;
  float dist = min(length(ray), 16.0);
  vec3 rd = normalize(ray);
  float scat = 0.0;
  if (uFlash > 0.001) {
    float jitter = ign(gl_FragCoord.xy + uFrame*7.0);
    float stepLen = dist / uSteps;
    for (int i = 0; i < 16; i++){
      if (float(i) >= uSteps) break;
      float t = (float(i) + jitter) * stepLen;
      vec3 p = uCamPos + rd*t;
      vec3 d = p - uLightPos;
      float dl = length(d);
      float ca = dot(d/dl, uLightDir);
      float cone = smoothstep(uCosOuter, uCosInner, ca);
      float dust = texture2D(tNoise, p.xz*0.35 + vec2(p.y*0.23, uTime*0.012)).g;
      dust = 0.12 + dust*dust*dust*2.6;
      scat += cone * dust * smoothstep(0.25, 1.6, t) / (1.0 + dl*dl*0.22) * stepLen;
    }
  }
  col += uLightCol * scat * 0.011 * uFlash;

  // depth haze: the dark eats far things
  float haze = 1.0 - exp(-dist*0.025);
  col = mix(col, vec3(0.006, 0.007, 0.01), haze*0.5);

  col *= uExposure;

  // hiding: the world through a crack in a wardrobe, a fold of curtain, a slit under a bed
  if (uHideAmt > 0.001) {
    vec2 q = (uv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
    float view = 1.0;
    vec3 near = vec3(0.0);
    if (uHide < 1.5) {
      float w = 0.035 + uHideOpen * 0.05;
      float edge = abs(q.x + 0.02 * sin(q.y * 3.0));
      view = smoothstep(w, w * 0.45, edge);
      // the door faces: dark grain, a little spill on the inner edges
      float grain = texture2D(tNoise, vec2(q.x * 0.6, q.y * 0.05) + 0.3).g;
      float spill = exp(-max(edge - w, 0.0) * 30.0);
      near = vec3(0.016, 0.010, 0.006) * (0.4 + grain) + vec3(0.06, 0.045, 0.03) * spill * (0.3 + uExposure * 0.1);
      // louvre slits up top
      float sl = step(0.28, q.y) * step(q.y, 0.46) * step(0.5, fract(q.y * 26.0));
      view = max(view, sl * 0.55 * smoothstep(0.42, 0.3, abs(q.x)));
    } else if (uHide < 2.5) {
      float fold = sin(q.x * 22.0 + sin(q.y * 2.0) * 0.8) * 0.5 + 0.5;
      // two heavy panels; you look out between them
      float x = uv.x + 0.012 * sin(uv.y * 9.0);
      float l = 0.26 - uHideOpen * 0.08, r = 0.84 + uHideOpen * 0.06;
      view = smoothstep(l - 0.03, l + 0.025, x) * smoothstep(r + 0.03, r - 0.025, x);
      near = vec3(0.03, 0.012, 0.012) * (0.3 + fold * 0.9) * (0.6 + 0.4 * smoothstep(-0.5, 0.5, q.y));
    } else {
      float top = 0.06 + uHideOpen * 0.05, bot = -0.16;
      view = smoothstep(top + 0.02, top - 0.03, q.y) * smoothstep(bot - 0.03, bot + 0.02, q.y);
      float slat = step(0.5, fract(q.x * 5.0));
      near = q.y > 0.0 ? vec3(0.02, 0.018, 0.016) * (0.6 + slat * 0.3) : vec3(0.012, 0.009, 0.007);
    }
    col = mix(col, mix(near, col, view), uHideAmt);
  }
  // fear drains colour and closes the edges
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(l), uFear*0.45);
  col = aces(col);
  float vig = smoothstep(0.95, 0.25, length(cc*vec2(1.0, 0.82)) * (1.0 + uFear*0.35));
  col *= mix(0.35, 1.0, vig);
  col = toSRGB(col);
  // grain, stronger in the dark like real film
  float g = fract(sin(dot(gl_FragCoord.xy + fract(uTime*7.31)*vec2(113.1, 71.7), vec2(12.9898, 78.233)))*43758.5453);
  float gl = 1.0 - smoothstep(0.0, 0.6, dot(col, vec3(0.33)));
  col += (g - 0.5) * uGrain * (0.35 + 0.65*gl);
  col *= 1.0 - uFade;
  gl_FragColor = vec4(col, 1.0);
}`;

// The eye stops down when the torch is a hand away from something. Ticked with the simulation:
// march the beam through the floor plan, the floor, the ceiling and the hunter, and ease toward
// an exposure that keeps a close hotspot from burning out.
export const EYE = { k: 1, d: 8 };
const _o = { x: 0, y: 0, z: 0 }, _d = { x: 0, y: 0, z: 0 };
function beamDistance(o, dir) {
  let best = 8;
  if (dir.y < -0.02) best = Math.min(best, o.y / -dir.y);
  if (dir.y > 0.02) best = Math.min(best, (3.3 - o.y) / dir.y);
  // it stoops and reaches: when it lunges its head and hands are a metre nearer than its feet
  const reach = H.state === 'found' || H.state === 'caught' ? 1.0 : 0.35;
  const hx = H.x - Math.sin(H.yaw) * reach - o.x, hz = H.z - Math.cos(H.yaw) * reach - o.z;
  const t = hx * dir.x + hz * dir.z;
  if (t > 0 && t < best) {
    const px = hx - dir.x * t, pz = hz - dir.z * t, y = o.y + dir.y * t;
    if (px * px + pz * pz < 0.2 && y > 0 && y < 2.4) best = t;
  }
  if (Math.hypot(dir.x, dir.z) > 0.05) {
    for (let s = 0.15; s < best; s += 0.12) {
      const x = o.x + dir.x * s, z = o.z + dir.z * s, y = o.y + dir.y * s;
      const i = ci(x), j = ci(z);
      if (!inGrid(i, j)) { best = s; break; }
      if (propBlock[idx(i, j)] ? y < 1.0 : solidCell(i, j, false)) { best = s; break; }
    }
  }
  return best;
}
export function eyeTick(dt) {
  const on = P.light && P.battery > 0 && !P.hidden;
  let want = 1;
  if (on) {
    const ay = P.aimYaw ?? P.yaw, ap = P.aimPitch ?? P.pitch;
    _o.x = P.camX; _o.y = P.camY - 0.2; _o.z = P.camZ;
    _d.x = -Math.sin(ay) * Math.cos(ap); _d.y = Math.sin(ap); _d.z = -Math.cos(ay) * Math.cos(ap);
    EYE.d = beamDistance(_o, _d);
    want = Math.min(1, Math.max(0.3, Math.pow(EYE.d / 3.2, 1.35)));
  }
  EYE.k += (want - EYE.k) * (1 - Math.exp(-dt * (want < EYE.k ? 7 : 2.5)));
}

export class Post {
  constructor(renderer, phone) {
    this.renderer = renderer;
    this.phone = phone;
    const gl = renderer.getContext();
    const half = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
    this.type = half ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.rt = null;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false,
      uniforms: {
        tColor: { value: null }, tDepth: { value: null }, tNoise: { value: U.uGrime.value },
        uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() },
        uLightPos: { value: new THREE.Vector3() }, uLightDir: { value: new THREE.Vector3(0, 0, -1) }, uLightCol: { value: new THREE.Color() },
        uCosOuter: { value: 0.86 }, uCosInner: { value: 0.97 }, uTime: { value: 0 }, uFrame: { value: 0 }, uExposure: { value: 1.0 },
        uFade: { value: 0 }, uFear: { value: 0 }, uSteps: { value: phone ? 6 : 10 }, uLightning: { value: 0 }, uGrain: { value: 0.05 },
        uFlash: { value: 1 }, uRes: { value: new THREE.Vector2(1, 1) },
        uHide: { value: 0 }, uHideAmt: { value: 0 }, uHideOpen: { value: 0 },
      },
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.scene.add(quad);
    this.frame = 0;
  }
  setSize(w, h, scale) {
    const rw = Math.max(16, Math.round(w * scale)), rh = Math.max(16, Math.round(h * scale));
    if (this.rt) { this.rt.dispose(); this.rt.depthTexture.dispose(); }
    const depth = new THREE.DepthTexture(rw, rh);
    depth.type = THREE.UnsignedIntType;
    this.rt = new THREE.WebGLRenderTarget(rw, rh, { type: this.type, depthBuffer: true, depthTexture: depth, samples: 0,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.mat.uniforms.tColor.value = this.rt.texture;
    this.mat.uniforms.tDepth.value = depth;
    this.mat.uniforms.uRes.value.set(rw, rh);
  }
  render(scene, camera, flash, flashIntensity) {
    const r = this.renderer;
    const u = this.mat.uniforms;
    r.setRenderTarget(this.rt);
    r.clear();
    r.render(scene, camera);
    r.setRenderTarget(null);
    u.uInvProj.value.copy(camera.projectionMatrixInverse);
    u.uCamWorld.value.copy(camera.matrixWorld);
    u.uCamPos.value.setFromMatrixPosition(camera.matrixWorld);
    u.uLightPos.value.copy(flash.position);
    u.uLightDir.value.copy(flash.target.position).sub(flash.position).normalize();
    u.uLightCol.value.copy(flash.color);
    u.uCosOuter.value = Math.cos(flash.angle);
    u.uCosInner.value = Math.cos(flash.angle * (1 - flash.penumbra));
    u.uFlash.value = flashIntensity / 30;
    u.uTime.value = G.time;
    u.uFrame.value = (this.frame++) % 64;
    u.uFade.value = G.fade;
    u.uFear.value = P.fear;
    u.uLightning.value = G.lightning;
    u.uExposure.value = (1.0 + P.adapt * (P.hidden ? 4.5 : 2.4)) * EYE.k;
    const h = P.hidden;
    u.uHideAmt.value = h ? Math.min(1, P.hideT * 1.4) : 0;
    u.uHide.value = h ? (h.low ? 3 : h.curtain ? 2 : 1) : 0;
    u.uHideOpen.value = P.peek || 0;
    r.render(this.scene, this.cam);
  }
}
