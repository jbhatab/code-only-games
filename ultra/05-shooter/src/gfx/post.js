// Post processing. The scene renders into one HDR target (MSAA on desktop). Bloom is energy conserving: a dual filter
// pyramid of the whole frame (no threshold) mixed in at a few percent, so only truly bright things glow, the way glare
// in a lens works. One composite pass then does exposure, the filmic tone map (ACES fitted RRT and ODT), a grade,
// chromatic fringe, heat and damage overlays and film grain.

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
    this.levels = opts.touch ? 5 : 6;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(g, null); this.quad.frustumCulled = false; this.scene.add(this.quad);
    this.rtScene = null; this.down = []; this.up = [];
    this.mPre = pass(/* glsl */`
      uniform sampler2D tSrc; uniform vec2 uTexel;
      // a half float pixel can overflow to infinity (a mirror sharp highlight on a hot spark): the Karis weight of
      // infinity is zero and zero times infinity is NaN, which the pyramid would grow into a black square. Clamp
      // and drop non numbers on the way in.
      vec3 s(vec2 uv) {
        vec3 c = texture(tSrc, uv).rgb;
        if (any(isnan(c)) || !(c.r == c.r && c.g == c.g && c.b == c.b)) return vec3(0.0);
        return clamp(c, vec3(0.0), vec3(6.0e4));
      }
      void main() {
        vec2 t = uTexel;
        // 13 tap downsample (Jimenez), with a Karis average on the first level to keep sparks from flickering
        vec3 a = s(vUv + t * vec2(-2, -2)), b = s(vUv + t * vec2(0, -2)), c = s(vUv + t * vec2(2, -2));
        vec3 d = s(vUv + t * vec2(-2, 0)), e = s(vUv), f = s(vUv + t * vec2(2, 0));
        vec3 g = s(vUv + t * vec2(-2, 2)), h = s(vUv + t * vec2(0, 2)), i = s(vUv + t * vec2(2, 2));
        vec3 j = s(vUv + t * vec2(-1, -1)), k = s(vUv + t * vec2(1, -1)), l = s(vUv + t * vec2(-1, 1)), m = s(vUv + t * vec2(1, 1));
        #define KW(x) (1.0 / (1.0 + max(x.r, max(x.g, x.b)) * 0.25))
        vec3 g0 = (a + b + d + e) * 0.25, g1 = (b + c + e + f) * 0.25, g2 = (d + e + g + h) * 0.25, g3 = (e + f + h + i) * 0.25, g4 = (j + k + l + m) * 0.25;
        float w0 = KW(g0) * 0.125, w1 = KW(g1) * 0.125, w2 = KW(g2) * 0.125, w3 = KW(g3) * 0.125, w4 = KW(g4) * 0.5;
        vec3 col = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
        o = vec4(col, 1.0);
      }`, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.mDown = pass(/* glsl */`
      uniform sampler2D tSrc; uniform vec2 uTexel;
      vec3 s(vec2 uv) { return texture(tSrc, uv).rgb; }
      void main() {
        vec2 t = uTexel;
        vec3 a = s(vUv + t * vec2(-2, -2)), b = s(vUv + t * vec2(0, -2)), c = s(vUv + t * vec2(2, -2));
        vec3 d = s(vUv + t * vec2(-2, 0)), e = s(vUv), f = s(vUv + t * vec2(2, 0));
        vec3 g = s(vUv + t * vec2(-2, 2)), h = s(vUv + t * vec2(0, 2)), i = s(vUv + t * vec2(2, 2));
        vec3 j = s(vUv + t * vec2(-1, -1)), k = s(vUv + t * vec2(1, -1)), l = s(vUv + t * vec2(-1, 1)), m = s(vUv + t * vec2(1, 1));
        vec3 col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
        o = vec4(col, 1.0);
      }`, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.mUp = pass(/* glsl */`
      uniform sampler2D tSrc; uniform sampler2D tAdd; uniform vec2 uTexel; uniform float uW;
      void main() {
        vec2 t = uTexel;
        vec3 c = texture(tSrc, vUv + t * vec2(-1, -1)).rgb + texture(tSrc, vUv + t * vec2(1, -1)).rgb + texture(tSrc, vUv + t * vec2(-1, 1)).rgb + texture(tSrc, vUv + t * vec2(1, 1)).rgb;
        c += (texture(tSrc, vUv + vec2(-t.x, 0.0)).rgb + texture(tSrc, vUv + vec2(t.x, 0.0)).rgb + texture(tSrc, vUv + vec2(0.0, -t.y)).rgb + texture(tSrc, vUv + vec2(0.0, t.y)).rgb) * 2.0;
        c += texture(tSrc, vUv).rgb * 4.0;
        c /= 16.0;
        o = vec4(c * uW + texture(tAdd, vUv).rgb, 1.0);
      }`, { tSrc: { value: null }, tAdd: { value: null }, uTexel: { value: new THREE.Vector2() }, uW: { value: 1 } });
    this.u = {
      tScene: { value: null }, tBloom: { value: null }, uBloom: { value: 0.07 }, uExposure: { value: 0.8 }, uVig: { value: 0.42 },
      uChroma: { value: 0 }, uHeat: { value: 0 }, uTime: { value: 0 }, uFlash: { value: 0 }, uCold: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) },
      uHurt: { value: 0 }, uShimA: { value: new THREE.Vector4() }, uShimK: { value: 0 }, uSpeed: { value: 0 }, uAim: { value: new THREE.Vector2(0.5, 0.5) }, uFade: { value: 0 }, uLevels: { value: this.levels }, tDebug: { value: null }, uDebug: { value: 0 }, tVol: { value: null }, uVolOn: { value: 0 }, tDepth: { value: null }, uProj: { value: new THREE.Matrix4() }, uVolRes: { value: new THREE.Vector2(1, 1) },
    };
    this.mComp = pass(/* glsl */`
      uniform sampler2D tScene, tBloom, tDebug, tVol, tDepth; uniform float uDebug, uVolOn; uniform mat4 uProj; uniform vec2 uVolRes; uniform float uBloom, uExposure, uVig, uChroma, uHeat, uTime, uFlash, uCold, uHurt, uSpeed, uFade, uLevels;
      uniform vec2 uRes, uAim; uniform vec4 uShimA; uniform float uShimK;
      float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      // ACES fitted (Stephen Hill): sRGB to ACEScg-ish, RRT and ODT fit, back
      vec3 RRTAndODTFit(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
      vec3 aces(vec3 c) {
        const mat3 IN = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
        const mat3 OUT = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
        c = IN * c; c = RRTAndODTFit(c); c = OUT * c; return clamp(c, 0.0, 1.0);
      }
      float lin(float z) { return uProj[3][2] / (z * 2.0 - 1.0 + uProj[2][2]); }
      // joint bilateral upsample of the half resolution air: weight the four nearest texels by how close their depth is
      vec4 volAt(vec2 uv) {
        vec2 f = uv * uVolRes - 0.5; vec2 i0 = floor(f); vec2 fr = f - i0;
        float zc = lin(texture(tDepth, uv).r);
        vec4 s = vec4(0.0); float ws = 0.0;
        for (int k = 0; k < 4; k++) {
          vec2 o = vec2(float(k & 1), float(k >> 1));
          vec2 tuv = (i0 + o + 0.5) / uVolRes;
          float zk = lin(texture(tDepth, tuv).r);
          float bw = (o.x > 0.5 ? fr.x : 1.0 - fr.x) * (o.y > 0.5 ? fr.y : 1.0 - fr.y);
          float w = (bw + 1e-3) / (1e-3 + abs(zk - zc) / max(zc, 0.1));
          s += texture(tVol, tuv) * w; ws += w;
        }
        return s / ws;
      }
      vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
      void main() {
        vec2 uv = vUv;
        vec2 d = uv - uAim;
        float r = length(d * vec2(uRes.x / uRes.y, 1.0));
        if (uShimK > 0.01) {
          // heat off a hot barrel: a rising wobble over its on screen segment, taller above than below
          vec2 pa = uv - uShimA.xy, ba = uShimA.zw - uShimA.xy;
          float hb = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
          vec2 q = (pa - ba * hb) * vec2(uRes.x / uRes.y, 1.0);
          float m = smoothstep(0.08, 0.0, length(q * vec2(1.0, 0.36))) * smoothstep(0.012, 0.045, q.y) * uShimK;
          uv += vec2(sin(uv.y * 230.0 - uTime * 17.0 + sin(uv.x * 150.0) * 2.0), sin(uv.x * 190.0 + uv.y * 80.0 - uTime * 13.0)) * 0.0026 * m;
        }
        if (uHeat > 0.01) uv += vec2(sin(uv.y * 40.0 + uTime * 9.0), cos(uv.x * 35.0 + uTime * 7.0)) * 0.0022 * uHeat * smoothstep(0.2, 0.8, r);
        vec3 col;
        // lateral chromatic aberration grows toward the corners
        vec2 cd = (uv - 0.5) * (0.0016 + uChroma * 0.012) * (0.4 + r);
        if (uSpeed > 0.02) {
          col = vec3(0.0);
          for (int i = 0; i < 6; i++) { float k = float(i) / 5.0 * uSpeed * 0.06; col += texture(tScene, uv - d * k).rgb; }
          col /= 6.0;
        } else {
          col = vec3(texture(tScene, uv - cd).r, texture(tScene, uv).g, texture(tScene, uv + cd).b);
        }
        vec3 bl = texture(tBloom, uv).rgb / uLevels;
        if (any(isnan(bl))) bl = vec3(0.0);
        if (any(isnan(col)) || any(isinf(col))) col = bl;
        col = mix(col, bl, uBloom);
        // the air: light scattered toward the eye, and what it hides
        if (uVolOn > 0.5) { vec4 v = volAt(uv); col = col * v.a + v.rgb; }
        col *= uExposure / 0.6;
        // a slight cold bias in the shadows, warm in the highlights (before the tone map, like a film stock)
        float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col *= mix(vec3(0.94, 0.99, 1.08), vec3(1.0), smoothstep(0.0, 0.25, lum));
        col = aces(col);
        float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(l), col, 1.06);
        // vignette (optical falloff)
        col *= mix(1.0, 0.0, uVig * smoothstep(0.35, 1.35, r) * smoothstep(0.35, 1.35, r) * 1.6);
        float edge = smoothstep(0.55, 1.25, r);
        col = mix(col, vec3(1.0, 0.32, 0.08), clamp(uHeat * edge * 0.7 + uHurt * edge * 0.32, 0.0, 0.8));
        col += vec3(0.6, 0.85, 1.0) * uCold * edge * 0.4;
        col += uFlash;
        col *= 1.0 - uFade;
        col = toSRGB(clamp(col, 0.0, 1.0));
        // film grain, stronger in the mids
        float gr = hash(uv * uRes + fract(uTime * 7.3) * 391.0) + hash(uv * uRes * 1.37 + fract(uTime * 3.1) * 173.0) - 1.0;
        col += gr * (0.012 + 0.018 * l * (1.0 - l));
        if (uDebug > 0.5) { vec4 dv = texture(tDebug, vUv); col = uDebug < 1.5 ? dv.rrr : uDebug < 2.5 ? dv.rgb : vec3(pow(dv.r, 40.0)); }
        o = vec4(col, 1.0);
      }`, this.u);
  }

  setSize(w, h) {
    this.w = w; this.h = h;
    const samples = this.opts.samples || 0;
    if (this.rtScene) this.rtScene.dispose();
    this.rtScene = new THREE.WebGLRenderTarget(w, h, { type: this.type, samples, depthBuffer: true, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
    this.rtScene.resolveDepthBuffer = false;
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
    // bloom pyramid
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
      this.mUp.uniforms.uW.value = 1.0;
      this.run(this.mUp, this.up[i]);
      src = this.up[i];
    }
    this.u.tScene.value = this.rtScene.texture;
    this.u.tBloom.value = src.texture;
    this.run(this.mComp, null);
  }
}
