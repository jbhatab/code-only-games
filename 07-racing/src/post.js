// Post processing, kept to a few cheap passes: the scene renders into a half
// float target, a small bloom chain picks out the sun, lamps and sparks, and
// one final pass does exposure, filmic tone mapping, grading, lens rain,
// speed blur, the sun's lens ghosts, vignette and grain.
import * as THREE from 'three';

const fsVert = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const downFrag = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
void main() {
  // 13 tap style box: four bilinear taps around the centre plus the centre
  vec3 a = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
  vec3 b = texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb;
  vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
  vec3 d = texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  vec3 e = texture2D(tSrc, vUv).rgb;
  vec3 col = (a + b + c + d) * 0.125 + e * 0.5;
  if (uThreshold > 0.0) {
    float l = max(col.r, max(col.g, col.b));
    // soft knee, and tame single bright pixels so they do not flicker
    float k = clamp((l - uThreshold) / max(l, 0.0001), 0.0, 1.0);
    col *= k / (1.0 + l * 0.08);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const upFrag = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uScatter;
varying vec2 vUv;
void main() {
  vec3 col = texture2D(tSrc, vUv + uTexel * vec2(-1.0, 0.0)).rgb;
  col += texture2D(tSrc, vUv + uTexel * vec2(1.0, 0.0)).rgb;
  col += texture2D(tSrc, vUv + uTexel * vec2(0.0, -1.0)).rgb;
  col += texture2D(tSrc, vUv + uTexel * vec2(0.0, 1.0)).rgb;
  gl_FragColor = vec4(col * 0.25 * uScatter, 1.0);
}`;

const finalFrag = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D uNoise;
uniform float uExposure, uBloom, uTime, uRain, uSnowLens, uSpeed, uFlash, uVignette, uSat, uContrast, uGrain, uFade, uWipe;
uniform vec3 uLift, uGain;
uniform vec2 uRes;
uniform vec3 uSun; // xy screen position 0..1, z visibility
uniform vec3 uSunCol;
varying vec2 vUv;

vec3 aces(vec3 x) {
  // fitted filmic curve
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }

// Rain on the lens: small round drops that sit, slide and leave trails.
// Returns the refraction offset and a mask.
vec3 lensRain(vec2 uv, float amt) {
  if (amt < 0.01) return vec3(0.0);
  float aspect = uRes.x / uRes.y;
  vec2 offs = vec2(0.0);
  float mask = 0.0;
  for (int layer = 0; layer < 2; layer++) {
    float fl = float(layer);
    float cells = 6.0 + fl * 5.0; // square cells, this many per screen height
    vec2 p = uv * vec2(aspect, 1.0) * cells;
    p.y += uTime * (0.05 + fl * 0.04);
    vec2 id = floor(p);
    vec2 f = fract(p) - 0.5;
    float r = h21(id + fl * 7.13);
    if (r < 1.0 - amt * 0.5) continue;
    float r2 = h21(id * 1.7 + 3.1);
    // most drops sit still, a few slide down their cell
    float slide = step(0.65, r2);
    float t = fract(uTime * (0.2 + r * 0.3) + r * 10.0);
    float y = mix((r2 - 0.5) * 0.5, 0.35 - 0.7 * t, slide);
    vec2 dp = f - vec2((r - 0.5) * 0.6, y);
    float d = length(dp);
    float size = (0.07 + r2 * 0.07) * (1.0 - fl * 0.3);
    float drop = smoothstep(size, size * 0.7, d);
    // a slider leaves a thin wet trail above it
    float trail = slide * smoothstep(0.02, 0.0, abs(dp.x)) * smoothstep(0.0, 0.05, dp.y) * (1.0 - smoothstep(0.05, 0.45, dp.y)) * 0.6;
    // a drop flips the view behind it like a tiny lens
    offs += -dp / size * drop * 0.035 + vec2(0.0, 0.004) * trail;
    mask = max(mask, max(drop, trail * 0.5));
  }
  return vec3(offs, mask);
}

void main() {
  vec2 uv = vUv;
  // lens drops bend the image
  vec3 lr = lensRain(uv, uRain);
  vec2 suv = uv + lr.xy;
  // speed blur: a few taps toward the centre, only at the edges
  vec2 dc = suv - vec2(0.5, 0.55);
  float edge = smoothstep(0.15, 0.7, length(dc * vec2(uRes.x / uRes.y, 1.0)));
  vec3 col = texture2D(tScene, suv).rgb;
  if (uSpeed > 0.01) {
    float amt = uSpeed * edge * 0.035;
    vec3 acc = col;
    acc += texture2D(tScene, suv - dc * amt).rgb;
    acc += texture2D(tScene, suv - dc * amt * 2.0).rgb;
    acc += texture2D(tScene, suv - dc * amt * 3.0).rgb;
    col = acc * 0.25;
  }
  vec3 bloom = texture2D(tBloom, suv).rgb;
  col += bloom * uBloom;
  // drops on the lens glow a little where they catch light
  col += lr.z * (bloom * 0.5 + vec3(0.01));
  // lens ghosts from the sun
  if (uSun.z > 0.01) {
    vec2 sp = uSun.xy;
    vec2 axis = vec2(0.5) - sp;
    vec2 a2 = vec2(uRes.x / uRes.y, 1.0);
    for (int i = 0; i < 4; i++) {
      float fi = float(i);
      float k = 0.45 + fi * 0.42;
      vec2 gp = sp + axis * k * 2.0;
      float r = length((uv - gp) * a2);
      float rad = 0.03 + fi * 0.025;
      float g = smoothstep(rad, rad * 0.6, r) * (0.08 - fi * 0.012);
      col += uSunCol * g * uSun.z * vec3(1.0 - fi * 0.15, 0.85, 0.7 + fi * 0.1);
    }
    // broad halo and a horizontal streak
    float rs = length((uv - sp) * a2);
    col += uSunCol * uSun.z * (exp(-rs * 7.0) * 0.18 + exp(-abs(uv.y - sp.y) * 90.0) * exp(-abs(uv.x - sp.x) * 3.0) * 0.12);
  }
  col *= uExposure;
  col += uFlash * vec3(0.5, 0.55, 0.7) * 0.25;
  col = aces(col);
  // grade: lift and gain, saturation, contrast
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, uSat);
  col = (col - 0.5) * uContrast + 0.5;
  col = col * uGain + uLift * (1.0 - col);
  col = clamp(col, 0.0, 1.0);
  // to display
  col = pow(col, vec3(1.0 / 2.2));
  // vignette
  vec2 vv = (uv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
  col *= 1.0 - uVignette * smoothstep(0.35, 1.05, length(vv));
  // grain
  float gn = h21(uv * uRes + fract(uTime * 13.7) * 100.0) - 0.5;
  col += gn * uGrain;
  // fade to black, and a diagonal wipe for scene changes
  col *= uFade;
  gl_FragColor = vec4(col, 1.0);
}`;

export class Post {
  constructor(renderer, q) {
    this.r = renderer;
    this.q = q;
    this.levels = q.phone ? 4 : 5;
    const hf = THREE.HalfFloatType;
    this.scene = new THREE.WebGLRenderTarget(4, 4, { type: hf, samples: q.phone ? 0 : 4, depthBuffer: true, stencilBuffer: false });
    this.scene.texture.minFilter = THREE.LinearFilter;
    this.mips = [];
    for (let i = 0; i < this.levels; i++) {
      const rt = new THREE.WebGLRenderTarget(4, 4, { type: hf, depthBuffer: false });
      rt.texture.minFilter = THREE.LinearFilter;
      this.mips.push(rt);
    }
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.fsScene = new THREE.Scene();
    this.fsScene.add(this.quad);
    this.down = new THREE.ShaderMaterial({ vertexShader: fsVert, fragmentShader: downFrag, uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 0 } }, depthTest: false, depthWrite: false });
    this.up = new THREE.ShaderMaterial({ vertexShader: fsVert, fragmentShader: upFrag, uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uScatter: { value: 1 } }, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true });
    this.final = new THREE.ShaderMaterial({
      vertexShader: fsVert,
      fragmentShader: finalFrag,
      uniforms: {
        tScene: { value: this.scene.texture }, tBloom: { value: null }, uNoise: { value: null },
        uExposure: { value: 1 }, uBloom: { value: 0.6 }, uTime: { value: 0 }, uRain: { value: 0 }, uSnowLens: { value: 0 },
        uSpeed: { value: 0 }, uFlash: { value: 0 }, uVignette: { value: 0.35 }, uSat: { value: 1.05 }, uContrast: { value: 1.05 },
        uGrain: { value: 0.025 }, uFade: { value: 1 }, uWipe: { value: 0 },
        uLift: { value: new THREE.Vector3(0.01, 0.01, 0.02) }, uGain: { value: new THREE.Vector3(1, 1, 1) },
        uRes: { value: new THREE.Vector2(1, 1) }, uSun: { value: new THREE.Vector3() }, uSunCol: { value: new THREE.Color() },
      },
      depthTest: false, depthWrite: false,
    });
    this.u = this.final.uniforms;
    this.w = 0; this.h = 0;
  }

  setSize(w, h) {
    w = Math.max(4, Math.floor(w)); h = Math.max(4, Math.floor(h));
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    this.scene.setSize(w, h);
    let mw = w, mh = h;
    for (let i = 0; i < this.levels; i++) {
      mw = Math.max(2, Math.floor(mw / 2)); mh = Math.max(2, Math.floor(mh / 2));
      this.mips[i].setSize(mw, mh);
    }
    this.u.uRes.value.set(w, h);
  }

  pass(mat, target) {
    this.quad.material = mat;
    this.r.setRenderTarget(target);
    this.r.render(this.fsScene, this.cam);
  }

  render(scene, camera) {
    const r = this.r;
    r.setRenderTarget(this.scene);
    r.render(scene, camera);
    // bloom: threshold into the first mip, down the chain, then back up
    let src = this.scene.texture, sw = this.w, sh = this.h;
    for (let i = 0; i < this.levels; i++) {
      this.down.uniforms.tSrc.value = src;
      this.down.uniforms.uTexel.value.set(1 / sw, 1 / sh);
      this.down.uniforms.uThreshold.value = i === 0 ? 1.0 : 0;
      this.pass(this.down, this.mips[i]);
      src = this.mips[i].texture; sw = this.mips[i].width; sh = this.mips[i].height;
    }
    r.autoClear = false;
    for (let i = this.levels - 1; i > 0; i--) {
      this.up.uniforms.tSrc.value = this.mips[i].texture;
      this.up.uniforms.uTexel.value.set(1 / this.mips[i].width, 1 / this.mips[i].height);
      this.up.uniforms.uScatter.value = 0.85;
      this.pass(this.up, this.mips[i - 1]);
    }
    r.autoClear = true;
    this.u.tBloom.value = this.mips[0].texture;
    this.pass(this.final, null);
  }
}
