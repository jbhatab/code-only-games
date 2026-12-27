// The lens: the scene renders into a float target, a small blurred copy gives both the macro depth of
// field and the lantern bloom, and one composite pass grades, vignettes and adds film grain.

import * as THREE from 'three';

const VS = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const DOWN = `uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
  void main() {
    vec2 o = uTexel;
    vec3 c = texture2D(tSrc, vUv + vec2(-o.x, -o.y)).rgb + texture2D(tSrc, vUv + vec2(o.x, -o.y)).rgb
           + texture2D(tSrc, vUv + vec2(-o.x, o.y)).rgb + texture2D(tSrc, vUv + vec2(o.x, o.y)).rgb;
    c *= 0.25;
    // keep fireflies from blooming into blocks
    c = c / (1.0 + max(c.r, max(c.g, c.b)) * 0.08);
    gl_FragColor = vec4(c, 1.0);
  }`;

const BLUR = `uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
  void main() {
    vec3 c = texture2D(tSrc, vUv).rgb * 0.2270270270;
    c += texture2D(tSrc, vUv + uDir * 1.3846153846).rgb * 0.3162162162;
    c += texture2D(tSrc, vUv - uDir * 1.3846153846).rgb * 0.3162162162;
    c += texture2D(tSrc, vUv + uDir * 3.2307692308).rgb * 0.0702702703;
    c += texture2D(tSrc, vUv - uDir * 3.2307692308).rgb * 0.0702702703;
    gl_FragColor = vec4(c, 1.0);
  }`;

const COMP = `uniform sampler2D tScene; uniform sampler2D tDepth; uniform sampler2D tBlur; uniform sampler2D tWide;
  uniform vec2 uRes; uniform float uNear; uniform float uFar; uniform float uFocus; uniform float uRange;
  uniform float uTime; uniform float uExposure; uniform float uFlash; uniform float uMood; uniform float uDof; uniform float uBloom;
  uniform float uTitle;
  varying vec2 vUv;
  float linDepth(float d) { float z = d * 2.0 - 1.0; return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear)); }
  float h12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  vec3 filmic(vec3 x) {
    // a gentle filmic curve with a soft shoulder that keeps lantern colours rich
    vec3 a = x * (2.51 * x + 0.03); vec3 b = x * (2.43 * x + 0.59) + 0.14;
    return clamp(a / b, 0.0, 1.0);
  }
  vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
  void main() {
    vec3 sharp = texture2D(tScene, vUv).rgb;
    float d = linDepth(texture2D(tDepth, vUv).r);
    // thin focal slab around the counter: a macro lens on a miniature
    float coc = clamp((abs(d - uFocus) - uRange) / (uFocus * 0.55), 0.0, 1.0) * uDof;
    // the sky behind the market melts most
    float far = smoothstep(uFocus * 1.12, uFocus * 1.9, d) * uDof;
    vec3 blur = texture2D(tBlur, vUv).rgb;
    vec3 wide = texture2D(tWide, vUv).rgb;
    vec3 soft = mix(blur, wide, far);
    vec3 col = mix(sharp, soft, smoothstep(0.0, 1.0, max(coc, far)));
    // bloom from both blur levels
    vec3 bl = max(blur - 0.9, 0.0) * 0.35 + max(wide - 0.5, 0.0) * 0.6;
    col += bl * uBloom;
    col *= uExposure * (1.0 + uFlash * 1.6);
    // cool shadows, warm highlights
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(col, col * vec3(0.86, 0.92, 1.18) + vec3(0.004, 0.006, 0.014), (1.0 - smoothstep(0.0, 0.25, lum)) * 0.7);
    col = mix(col, col * vec3(1.08, 1.0, 0.9), smoothstep(0.3, 1.2, lum) * 0.5);
    col = filmic(col);
    // when the stall is losing, the colour drains a little
    float g = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(col, vec3(g), uMood * 0.35);
    // lens vignette
    vec2 q = vUv - 0.5; q.x *= uRes.x / uRes.y;
    float vig = 1.0 - dot(q, q) * (0.55 + uTitle * 0.3);
    col *= clamp(vig, 0.0, 1.0);
    col = toSRGB(col);
    // fine film grain, a hair of it
    float n = h12(vUv * uRes + fract(uTime * 7.13) * 91.0) - 0.5;
    col += n * 0.028;
    gl_FragColor = vec4(col, 1.0);
  }`;

export class Post {
  constructor(view) {
    this.view = view;
    this.r = view.renderer;
    this.phone = view.phone;
    const quad = new THREE.BufferGeometry();
    quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    quad.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.mesh = new THREE.Mesh(quad, null);
    this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.mesh);
    const mk = (fs, u) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms: u, depthTest: false, depthWrite: false });
    this.downM = mk(DOWN, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.blurM = mk(BLUR, { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.compM = mk(COMP, {
      tScene: { value: null }, tDepth: { value: null }, tBlur: { value: null }, tWide: { value: null },
      uRes: { value: new THREE.Vector2(1, 1) }, uNear: { value: 0.3 }, uFar: { value: 80 }, uFocus: { value: 8 }, uRange: { value: 0.6 },
      uTime: { value: 0 }, uExposure: { value: 0.92 }, uFlash: { value: 0 }, uMood: { value: 0 }, uDof: { value: 1 }, uBloom: { value: 1 }, uTitle: { value: 0 },
    });
    const opt = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    this.half = new THREE.WebGLRenderTarget(4, 4, opt);
    this.qa = new THREE.WebGLRenderTarget(4, 4, opt);
    this.qb = new THREE.WebGLRenderTarget(4, 4, opt);
    this.ea = new THREE.WebGLRenderTarget(4, 4, opt);
    this.eb = new THREE.WebGLRenderTarget(4, 4, opt);
    const depth = new THREE.DepthTexture(4, 4);
    depth.type = THREE.UnsignedIntType;
    this.main = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: true, depthTexture: depth, samples: this.phone ? 2 : 4, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.focus = 8;
    this.time = 0;
  }

  resize(w, h, dpr) {
    const W = Math.max(2, Math.round(w * dpr)), H = Math.max(2, Math.round(h * dpr));
    this.W = W; this.H = H;
    this.main.setSize(W, H);
    this.half.setSize(Math.max(1, W >> 1), Math.max(1, H >> 1));
    this.qa.setSize(Math.max(1, W >> 2), Math.max(1, H >> 2));
    this.qb.setSize(Math.max(1, W >> 2), Math.max(1, H >> 2));
    this.ea.setSize(Math.max(1, W >> 3), Math.max(1, H >> 3));
    this.eb.setSize(Math.max(1, W >> 3), Math.max(1, H >> 3));
  }

  pass(mat, target) {
    this.mesh.material = mat;
    this.r.setRenderTarget(target);
    this.r.render(this.scene, this.cam);
  }

  compile() {
    for (const m of [this.downM, this.blurM, this.compM]) { this.mesh.material = m; this.r.compile(this.scene, this.cam); }
  }

  render(dt) {
    const r = this.r, v = this.view, sim = v.sim;
    this.time += dt;
    // focus on the counter's middle, where the hands work
    const cam = v.cam;
    const fx = 0, fy = 1.25, fz = 0.2;
    const fd = Math.hypot(cam.position.x - fx, cam.position.y - fy, cam.position.z - fz);
    const dz = Math.hypot(cam.position.x - 0, cam.position.y - 1.6, cam.position.z + 1.2);
    this.focus = (fd + dz) * 0.5;
    r.setRenderTarget(this.main);
    r.clear();
    r.render(v.scene, cam);
    // blur chain
    this.downM.uniforms.tSrc.value = this.main.texture;
    this.downM.uniforms.uTexel.value.set(0.5 / this.W, 0.5 / this.H);
    this.pass(this.downM, this.half);
    this.downM.uniforms.tSrc.value = this.half.texture;
    this.downM.uniforms.uTexel.value.set(0.5 / this.half.width, 0.5 / this.half.height);
    this.pass(this.downM, this.qa);
    const B = this.blurM.uniforms;
    B.tSrc.value = this.qa.texture; B.uDir.value.set(1 / this.qa.width, 0); this.pass(this.blurM, this.qb);
    B.tSrc.value = this.qb.texture; B.uDir.value.set(0, 1 / this.qa.height); this.pass(this.blurM, this.qa);
    this.downM.uniforms.tSrc.value = this.qa.texture;
    this.downM.uniforms.uTexel.value.set(0.5 / this.qa.width, 0.5 / this.qa.height);
    this.pass(this.downM, this.ea);
    B.tSrc.value = this.ea.texture; B.uDir.value.set(1.5 / this.ea.width, 0); this.pass(this.blurM, this.eb);
    B.tSrc.value = this.eb.texture; B.uDir.value.set(0, 1.5 / this.ea.height); this.pass(this.blurM, this.ea);
    const U = this.compM.uniforms;
    U.tScene.value = this.main.texture; U.tDepth.value = this.main.depthTexture; U.tBlur.value = this.qa.texture; U.tWide.value = this.ea.texture;
    U.uRes.value.set(this.W, this.H);
    U.uNear.value = cam.near; U.uFar.value = cam.far;
    U.uFocus.value = this.focus; U.uRange.value = Math.max(0.5, this.focus * 0.09);
    U.uTime.value = this.time;
    U.uFlash.value = sim.flash || 0;
    U.uMood.value = sim.phase === 'play' ? Math.max(0, (3 - sim.lanterns) / 3) : 0;
    U.uTitle.value = sim.phase === 'title' ? 1 : 0;
    this.pass(this.compM, null);
  }
}
