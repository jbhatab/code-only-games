// One full screen pass turns the rendered frame into paint: edges wobble with the brush, the frame
// is graded warm in the lights and cool in the shadows, and canvas weave shows through.
import * as THREE from 'three';
import { U } from './paint.js';

export class Post {
  constructor(renderer, quality) {
    this.r = renderer;
    this.q = quality;
    this.rt = new THREE.WebGLRenderTarget(4, 4, {
      samples: quality.phone ? 0 : 4,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.u = {
      tScene: { value: this.rt.texture },
      uBrush: U.uBrush,
      uRes: { value: new THREE.Vector2(4, 4) },
      uTime: U.uTime,
      uFlash: { value: new THREE.Vector4(1, 0.9, 0.7, 0) },
      uHurt: { value: 0 },
      uDesat: { value: 0 },
      uFade: { value: 0 },
      uStorm: U.uStorm,
      uSmear: { value: quality.phone ? 0 : 1 },
      uLetter: { value: 0 },
      uWarm: { value: 0 },
    };
    this.mat = new THREE.ShaderMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tScene; uniform sampler2D uBrush; uniform vec2 uRes; uniform float uTime;
        uniform vec4 uFlash; uniform float uHurt; uniform float uDesat; uniform float uFade; uniform float uStorm;
        uniform float uSmear; uniform float uLetter; uniform float uWarm;
        varying vec2 vUv;
        float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
        void main() {
          vec2 px = 1.0 / uRes;
          // brush wobble: the image is sampled through slowly drifting stroke noise so edges break up like paint
          vec2 bq = vUv * uRes / 380.0;
          vec4 b = texture(uBrush, bq + vec2(uTime * 0.003, 0.0));
          vec2 off = (b.rg - 0.5) * px * 2.6;
          vec3 c = texture(tScene, vUv + off).rgb;
          if (uSmear > 0.5) {
            // smear along the local edge direction: a short brush drag
            float l0 = luma(texture(tScene, vUv + vec2(px.x, 0.0)).rgb) - luma(texture(tScene, vUv - vec2(px.x, 0.0)).rgb);
            float l1 = luma(texture(tScene, vUv + vec2(0.0, px.y)).rgb) - luma(texture(tScene, vUv - vec2(0.0, px.y)).rgb);
            vec2 g = vec2(l0, l1);
            vec2 t = length(g) > 0.003 ? normalize(vec2(-g.y, g.x)) : vec2(0.7, 0.7);
            vec3 s = c;
            s += texture(tScene, vUv + off + t * px * 1.6).rgb;
            s += texture(tScene, vUv + off - t * px * 1.6).rgb;
            s += texture(tScene, vUv + off + t * px * 3.2).rgb;
            c = s * 0.25;
          }
          // grade: warm lights, cool shadows, a gentle filmic shoulder
          float L = luma(c);
          c = mix(c, c * vec3(0.92, 0.95, 1.08), smoothstep(0.5, 0.0, L) * 0.35);
          c = mix(c, c * vec3(1.06, 1.0, 0.9), smoothstep(0.45, 1.0, L) * 0.35);
          c = c / (1.0 + max(c - 0.85, 0.0) * 1.2);
          c = mix(vec3(L), c, 1.08 + uWarm * 0.1);
          // canvas weave and paper grain
          float weave = (b.b - 0.5);
          c *= 1.0 + weave * 0.07;
          // vignette, warm umber at the corners
          vec2 q = vUv - 0.5;
          float v = smoothstep(0.85, 0.25, length(q * vec2(1.0, 0.85)));
          c = mix(c * vec3(0.55, 0.42, 0.38), c, 0.35 + v * 0.65);
          // feedback overlays
          c = mix(c, uFlash.rgb, uFlash.a);
          float hurtEdge = smoothstep(0.25, 0.75, length(q * vec2(1.0, 0.8)));
          c = mix(c, vec3(0.6, 0.08, 0.05), uHurt * hurtEdge * 0.7);
          c = mix(c, vec3(luma(c)) * vec3(0.9, 0.85, 0.85), uDesat);
          c = mix(c, vec3(0.04, 0.03, 0.05), uFade);
          // letterbox for cinematics
          float lb = uLetter * 0.11;
          if (vUv.y < lb || vUv.y > 1.0 - lb) c = vec3(0.03, 0.025, 0.035);
          gl_FragColor = vec4(c, 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.quad);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  setSize(w, h) {
    this.rt.setSize(Math.max(4, Math.floor(w)), Math.max(4, Math.floor(h)));
    this.u.uRes.value.set(Math.max(4, Math.floor(w)), Math.max(4, Math.floor(h)));
  }

  render(scene, camera) {
    const r = this.r;
    r.setRenderTarget(this.rt);
    r.clear();
    r.render(scene, camera);
    r.setRenderTarget(null);
    r.render(this.scene, this.cam);
  }
}
