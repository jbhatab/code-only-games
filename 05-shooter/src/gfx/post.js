// Post processing kept to a few cheap passes: the scene renders into one HDR target (MSAA where it is cheap),
// bloom is a short dual filter chain at quarter resolution and below, and one composite pass does exposure,
// tone mapping, a cold shadows / warm highlights grade, chromatic fringe, heat and damage overlays and grain.

import * as THREE from 'three';

const VS = `in vec3 position; out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

function pass(fs, uniforms) {
  return new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: 'precision highp float;\nin vec2 vUv; out vec4 o;\n' + fs, uniforms, depthTest: false, depthWrite: false });
}

export class Post {
  constructor(renderer, opts) {
    this.r = renderer; this.opts = opts;
    const ext = renderer.extensions;
    this.hdr = ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float');
    this.type = this.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.levels = opts.touch ? 4 : 5;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(g, null); this.quad.frustumCulled = false; this.scene.add(this.quad);
    this.rtScene = null; this.down = []; this.up = [];
    const texel = { value: new THREE.Vector2() };
    this.mPre = pass(/* glsl */`
      uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uThresh;
      vec3 s(vec2 uv) { return texture(tSrc, uv).rgb; }
      void main() {
        vec2 t = uTexel;
        vec3 a = s(vUv + t * vec2(-1, -1)) + s(vUv + t * vec2(1, -1)) + s(vUv + t * vec2(-1, 1)) + s(vUv + t * vec2(1, 1));
        vec3 c = a * 0.25;
        float l = max(c.r, max(c.g, c.b));
        float k = max(l - uThresh, 0.0) / max(l, 1e-4);
        c *= k;
        c = c / (1.0 + max(c.r, max(c.g, c.b)) * 0.15); // tame fireflies
        o = vec4(c, 1.0);
      }`, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThresh: { value: 1.1 } });
    this.mDown = pass(/* glsl */`
      uniform sampler2D tSrc; uniform vec2 uTexel;
      void main() {
        vec2 t = uTexel;
        vec3 c = texture(tSrc, vUv).rgb * 4.0;
        c += texture(tSrc, vUv + t * vec2(-1, -1)).rgb + texture(tSrc, vUv + t * vec2(1, -1)).rgb + texture(tSrc, vUv + t * vec2(-1, 1)).rgb + texture(tSrc, vUv + t * vec2(1, 1)).rgb;
        o = vec4(c / 8.0, 1.0);
      }`, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.mUp = pass(/* glsl */`
      uniform sampler2D tSrc; uniform sampler2D tAdd; uniform vec2 uTexel; uniform float uW;
      void main() {
        vec2 t = uTexel;
        vec3 c = texture(tSrc, vUv + vec2(-t.x * 2.0, 0.0)).rgb + texture(tSrc, vUv + vec2(t.x * 2.0, 0.0)).rgb
          + texture(tSrc, vUv + vec2(0.0, -t.y * 2.0)).rgb + texture(tSrc, vUv + vec2(0.0, t.y * 2.0)).rgb;
        c += (texture(tSrc, vUv + t * vec2(-1, -1)).rgb + texture(tSrc, vUv + t * vec2(1, -1)).rgb + texture(tSrc, vUv + t * vec2(-1, 1)).rgb + texture(tSrc, vUv + t * vec2(1, 1)).rgb) * 2.0;
        c /= 12.0;
        o = vec4(c * uW + texture(tAdd, vUv).rgb, 1.0);
      }`, { tSrc: { value: null }, tAdd: { value: null }, uTexel: { value: new THREE.Vector2() }, uW: { value: 1 } });
    this.u = {
      tScene: { value: null }, tBloom: { value: null }, uBloom: { value: 0.6 }, uExposure: { value: 1.15 }, uVig: { value: 0.55 },
      uChroma: { value: 0 }, uHeat: { value: 0 }, uTime: { value: 0 }, uFlash: { value: 0 }, uCold: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) },
      uHurt: { value: 0 }, uSpeed: { value: 0 }, uAim: { value: new THREE.Vector2(0.5, 0.5) }, uFade: { value: 0 },
    };
    this.mComp = pass(/* glsl */`
      uniform sampler2D tScene, tBloom; uniform float uBloom, uExposure, uVig, uChroma, uHeat, uTime, uFlash, uCold, uHurt, uSpeed, uFade;
      uniform vec2 uRes, uAim;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      vec3 aces(vec3 x) { const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14; return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0); }
      vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
      void main() {
        vec2 uv = vUv;
        vec2 d = uv - uAim;
        float r = length(d * vec2(uRes.x / uRes.y, 1.0));
        // heat shimmer when the suit is hot
        if (uHeat > 0.01) uv += vec2(sin(uv.y * 40.0 + uTime * 9.0), cos(uv.x * 35.0 + uTime * 7.0)) * 0.0022 * uHeat * smoothstep(0.2, 0.8, r);
        // speed: radial blur on dash
        vec3 col;
        float ca = 0.0012 + uChroma * 0.012;
        vec2 cd = (uv - 0.5) * ca * 2.0;
        if (uSpeed > 0.02) {
          col = vec3(0.0);
          for (int i = 0; i < 5; i++) { float k = float(i) / 4.0 * uSpeed * 0.06; col += texture(tScene, uv - d * k).rgb; }
          col *= 0.2;
        } else {
          col = vec3(texture(tScene, uv - cd).r, texture(tScene, uv).g, texture(tScene, uv + cd).b);
        }
        col += texture(tBloom, uv).rgb * uBloom;
        col *= uExposure;
        col = aces(col);
        float l = dot(col, vec3(0.299, 0.587, 0.114));
        col = mix(col, col * vec3(0.82, 0.94, 1.14), (1.0 - l) * 0.45);
        col = mix(col, col * vec3(1.08, 1.0, 0.88), l * l * 0.4);
        col = mix(vec3(l), col, 1.08);
        // vignette
        col *= 1.0 - uVig * smoothstep(0.45, 1.25, r);
        // hurt and heat: burning edges
        float edge = smoothstep(0.55, 1.25, r);
        col = mix(col, vec3(1.0, 0.32, 0.08), clamp(uHeat * edge * 0.7 + uHurt * edge * 0.32, 0.0, 0.8));
        col += vec3(0.6, 0.85, 1.0) * uCold * edge * 0.4;
        col += uFlash;
        col *= 1.0 - uFade;
        col += (hash(uv * uRes + fract(uTime) * 100.0) - 0.5) * (0.006 + 0.012 * sqrt(max(l, 0.0)));
        o = vec4(toSRGB(clamp(col, 0.0, 1.0)), 1.0);
      }`, this.u);
  }

  setSize(w, h) {
    this.w = w; this.h = h;
    const samples = this.opts.samples || 0;
    if (this.rtScene) this.rtScene.dispose();
    this.rtScene = new THREE.WebGLRenderTarget(w, h, { type: this.type, samples, depthBuffer: true, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
    for (const t of this.down) t.dispose();
    for (const t of this.up) t.dispose();
    this.down = []; this.up = [];
    let bw = Math.max(1, w >> 1), bh = Math.max(1, h >> 1);
    for (let i = 0; i < this.levels; i++) {
      this.down.push(new THREE.WebGLRenderTarget(bw, bh, { type: this.type, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false }));
      if (i < this.levels - 1) this.up.push(new THREE.WebGLRenderTarget(bw, bh, { type: this.type, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false }));
      bw = Math.max(1, bw >> 1); bh = Math.max(1, bh >> 1);
    }
    this.u.uRes.value.set(w, h);
  }

  run(mat, target) { this.quad.material = mat; this.r.setRenderTarget(target); this.r.render(this.scene, this.cam); }

  finish() {
    const r = this.r;
    // bloom chain
    this.mPre.uniforms.tSrc.value = this.rtScene.texture;
    this.mPre.uniforms.uTexel.value.set(1 / this.w, 1 / this.h);
    this.run(this.mPre, this.down[0]);
    for (let i = 1; i < this.levels; i++) {
      const src = this.down[i - 1];
      this.mDown.uniforms.tSrc.value = src.texture;
      this.mDown.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
      this.run(this.mDown, this.down[i]);
    }
    let src = this.down[this.levels - 1];
    for (let i = this.levels - 2; i >= 0; i--) {
      this.mUp.uniforms.tSrc.value = src.texture;
      this.mUp.uniforms.tAdd.value = this.down[i].texture;
      this.mUp.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
      this.mUp.uniforms.uW.value = 0.9;
      this.run(this.mUp, this.up[i]);
      src = this.up[i];
    }
    this.u.tScene.value = this.rtScene.texture;
    this.u.tBloom.value = src.texture;
    this.run(this.mComp, null);
  }
}
