// Generic lit material for static and instanced props: vertex colour with an
// emissive channel, water lighting, optional sway driven by aux.x (height).
import * as THREE from 'three';
import { U, GLSL_COMMON, GLSL_FRAG } from './gfx.js';

export function litMaterial(opt = {}) {
  const deform = opt.deform || '';
  return new THREE.ShaderMaterial({
    uniforms: { ...U, ...(opt.uniforms || {}), uSilver: { value: opt.silver || 0 }, uRim: { value: opt.rim ?? 0.15 }, uGlowK: { value: opt.glow ?? 1 }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uEmis: { value: new THREE.Vector3(...(opt.emisCol || [1, 1, 1])) } },
    vertexShader: GLSL_COMMON + (opt.decl || '') + /* glsl */`
      attribute vec4 color;
      attribute vec2 aux;
      varying vec3 vW; varying vec3 vN; varying vec4 vC; varying vec2 vAux;
      void main() {
        vec3 p = position; vec3 n = normal;
        mat4 m = modelMatrix;
        #ifdef USE_INSTANCING
          m = m * instanceMatrix;
        #endif
        vec3 ipos = vec3(m[3][0], m[3][1], m[3][2]);
        float iph = fract(sin(dot(ipos.xz, vec2(12.9898, 78.233))) * 43758.5453) * 6.2831;
        ${deform}
        vec4 w = m * vec4(p, 1.0);
        vW = w.xyz;
        vN = normalize(mat3(m) * n);
        vC = color; vAux = aux;
        #ifdef USE_INSTANCING_COLOR
          vC.rgb *= instanceColor;
        #endif
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: GLSL_FRAG + (opt.decl || '') + /* glsl */`
      uniform float uSilver; uniform float uRim; uniform float uGlowK; uniform vec3 uTint; uniform vec3 uEmis;
      varying vec3 vW; varying vec3 vN; varying vec4 vC; varying vec2 vAux;
      void main() {
        SHADOW_OUT
        ${opt.nearFade ? `{
          // fade out plants right in front of the camera so they never hide the diver
          float cd = length(vW - uCamPos);
          if (cd < ${opt.nearFade.toFixed(1)} && hash12(gl_FragCoord.xy) > (cd - 0.8) / (${opt.nearFade.toFixed(1)} - 0.8)) discard;
        }` : ''}
        vec3 n = normalize(vN);
        if (!gl_FrontFacing) n = -n;
        vec3 V = normalize(uCamPos - vW);
        vec3 alb = vC.rgb * uTint;
        vec3 sd = normalize(vec3(0.25, 1.0, 0.15));
        vec3 s = sunAt(vW.y);
        float shd = sunShadow(vW, n);
        vec3 light = s * (max(dot(n, sd), 0.0) * 0.85 * shd + 0.12 * (0.4 + 0.6 * shd)) + skyAmbient(vW.y, n.y) * 1.15;
        float inCone;
        light += lampAt(vW, n, inCone) * 1.2 + pointLights(vW, n);
        vec3 col = alb * light;
        float fres = pow(1.0 - max(dot(n, V), 0.0), 3.0);
        vec3 R = reflect(-V, n);
        col += fogColor(R) * (0.5 + max(R.y, 0.0) * 2.0) * uSilver * (0.2 + fres);
        col += fogColor(-V) * fres * uRim + vec3(0.02, 0.05, 0.075) * fres * uRim;
        col += alb * uEmis * vC.a * uGlowK * 2.0;
        ${opt.extra || ''}
        gl_FragColor = vec4(finalize(water(col, vW)), 1.0);
      }`,
    side: opt.side ?? THREE.FrontSide,
  });
}

// Sway for plants: aux.x is height (0 root .. 1 tip).
export const SWAY = /* glsl */`
  float hh = aux.x;
  float sw = sin(uTime * 0.9 + iph + ipos.y * 0.1) * 0.6 + sin(uTime * 2.1 + iph * 1.7) * 0.15;
  p.x += (sw * 0.35 + uCurrent.x * 0.6) * hh * hh * SWAYAMP;
  p.z += (cos(uTime * 0.7 + iph) * 0.25 + uCurrent.z * 0.6) * hh * hh * SWAYAMP;
`;
