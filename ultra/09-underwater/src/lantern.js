// The Lantern, modelled in Blender (blender/lantern.py): living tissue lit from
// within. The core shines through a lobed membrane, veins branch through the
// petals and glow with each pulse, light beads climb the tentacles, and the
// whole thing breathes and opens with the game's uBlink and uOpen.
import * as THREE from 'three';
import { U, GLSL_COMMON, GLSL_FRAG } from './gfx.js';
import DATA from './gen/lantern_data.js';

function bytes(b64) {
  const s = atob(b64);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}

const VS = GLSL_COMMON + /* glsl */`
  uniform float uBlink; uniform float uOpen;
  attribute vec4 ax;
  varying vec3 vW; varying vec3 vN; varying vec3 vO; varying vec2 vAux; varying float vPart; varying float vAO; varying float vTh;
  void main() {
    vec3 p = position;
    vec2 aux = vec2(ax.x / 255.0, ax.y / 100.0);
    float along = aux.x;
    if (aux.y >= 1.0) {
      float ph = aux.y * 37.0;
      float w = along * along;
      p.x += (sin(uTime * 0.7 + ph + along * 3.0) * 1.3 + p.x * uOpen * 0.5) * w;
      p.z += (cos(uTime * 0.6 + ph * 1.3 + along * 2.5) * 1.3 + p.z * uOpen * 0.5) * w;
      p.y += sin(uTime * 0.9 + ph) * 0.4 * w - uOpen * w * 2.0;
    } else if (aux.y >= 0.5) {
      float k = along * along;
      vec2 d = normalize(p.xz + vec2(1e-4));
      p.xz += d * k * (uBlink * 0.35 + uOpen * 3.5);
      p.y -= k * uOpen * 2.5;
      p.y += sin(uTime * 0.8 + aux.y * 40.0) * 0.12 * k;
    } else {
      float h = smoothstep(5.0, 7.0, p.y) * (1.0 - smoothstep(9.5, 10.5, p.y));
      p.xz *= 1.0 + h * uBlink * 0.06;
    }
    vec4 w = modelMatrix * vec4(p, 1.0);
    vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vO = p;
    vAux = aux; vPart = floor(ax.z / 32.0); vTh = mod(ax.z, 32.0) / 31.0; vAO = ax.w / 255.0;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

const FS = GLSL_FRAG + /* glsl */`
  uniform float uBlink; uniform float uOpen;
  varying vec3 vW; varying vec3 vN; varying vec3 vO; varying vec2 vAux; varying float vPart; varying float vAO; varying float vTh;
  vec3 bumpN(vec3 n, vec3 p, float h) {
    vec3 dpdx = dFdx(p), dpdy = dFdy(p);
    vec3 r1 = cross(dpdy, n), r2 = cross(n, dpdx);
    float det = dot(dpdx, r1);
    vec3 g = (dFdx(h) * r1 + dFdy(h) * r2) / (abs(det) > 1e-12 ? det : 1e-12);
    return normalize(n - g);
  }
  void main() {
    SHADOW_OUT
    float part = floor(vPart + 0.5);
    vec3 n = normalize(vN);
    if (!gl_FrontFacing) n = -n;
    vec3 V = normalize(uCamPos - vW);
    float ao = vAO;
    float pulse = uBlink;
    // the heart in world space (the Lantern is only ever moved, never turned)
    vec3 heartW = vW - vO + vec3(0.0, 7.4, 0.0);
    vec3 toH = heartW - vW;
    float dh = length(toH);
    vec3 Lh = toH / max(dh, 1e-3);
    vec3 coreCol = vec3(1.0, 0.66, 0.3);
    float coreI = 2.6 + pulse * 4.0 + uOpen * 5.0;
    vec3 coreLight = coreCol * coreI / (1.0 + dh * dh * 0.03) * exp(-dh * LAMP_EXT * 0.5);
    // a heartbeat that climbs the flesh from the heart outward, on top of the game's signal
    float beat = pow(0.5 + 0.5 * sin(uTime * 2.3 - dh * 1.1), 6.0) * (0.4 + pulse);
    // living surface: soft lumps, wrinkles and pores, and veins standing proud
    vec4 nz = texture2D(uNoiseTex, vO.xz * 0.21 + vO.y * 0.13);
    vec4 nz2 = texture2D(uNoiseTex, vO.xy * 0.9 + vO.z * 0.7);
    vec4 nz3 = texture2D(uNoiseTex, vO.zy * 3.1 + vO.x * 1.3);
    vec2 vq = vec2(atan(vO.z, vO.x) * 1.6, vO.y * 0.25 + length(vO.xz) * 0.12);
    vq += (texture2D(uNoiseTex, vq * 0.7).rg - 0.5) * 0.3;
    float rA = 1.0 - abs(texture2D(uNoiseTex, vq).b * 2.0 - 1.0);
    float rB = 1.0 - abs(texture2D(uNoiseTex, vq * 2.3 + 0.37).a * 2.0 - 1.0);
    float vein = smoothstep(0.9, 0.975, rA) + smoothstep(0.93, 0.985, rB) * 0.6;
    float near = 1.0 - smoothstep(14.0, 45.0, length(uCamPos - vW));
    float near2 = 1.0 - smoothstep(6.0, 18.0, length(uCamPos - vW));
    n = bumpN(n, vW, nz.g * 0.035 * near + (nz2.r * 0.02 + vein * 0.008) * near + nz3.g * 0.0015 * near2);
    float NoV = max(dot(n, V), 0.0);
    vec3 alb, emit = vec3(0.0), trans = vec3(0.0);
    float rough = 0.3, wet = 1.0;
    // light that passes through the flesh from the heart toward the eye: deep red
    // where it is thick, golden where it is thin
    float th = vTh;
    vec3 sssCol = mix(vec3(1.0, 0.6, 0.28), vec3(0.95, 0.2, 0.06), th);
    float back = pow(max(dot(V, -Lh), 0.0), 2.0) * 0.75 + 0.25;
    trans = coreLight * sssCol * exp(-th * 1.7) * back * 2.4;
    if (part < 0.5 || part > 5.5) {
      // stalk and roots: pale wet flesh, darker veins that carry the pulse
      alb = mix(vec3(0.42, 0.31, 0.26), vec3(0.52, 0.36, 0.3), nz.r) * (0.75 + 0.35 * nz.g);
      alb = mix(alb, vec3(0.22, 0.07, 0.08), vein * 0.55);
      emit = vec3(1.0, 0.5, 0.2) * vein * (0.02 + 0.22 * pulse + beat * 0.25) * smoothstep(0.0, 6.0, vO.y + 1.0);
      trans *= 0.35;
    } else if (part < 1.5) {
      // the heart's membrane: thin, the core seen through it, veins in shadow
      alb = vec3(0.6, 0.42, 0.3);
      float thin = pow(NoV, 1.3);
      emit = vec3(1.0, 0.52, 0.18) * coreI * 0.6 * (0.3 + 0.7 * thin) * (1.0 - vein * 0.7) * (0.8 + 0.4 * nz2.b) * (0.8 + 0.5 * beat);
      emit += vec3(1.0, 0.45, 0.2) * pow(1.0 - NoV, 3.0) * (0.15 + pulse * 0.5);
      trans *= 0.0;
      rough = 0.18;
    } else if (part < 2.5) {
      // the core: white gold
      emit = coreCol * (5.0 + pulse * 9.0 + uOpen * 12.0) + vec3(0.6) * (1.0 + pulse);
      alb = vec3(0.0);
      wet = 0.0;
    } else if (part < 3.5) {
      // petals: dark red flesh at the base, apricot in the middle, a teal
      // bioluminescent margin at the tip; veins dark against the light through them
      float t = vAux.x;
      // petal veins run from the base out along the petal and fork: ridged noise
      // stretched along it, in the angle round the Lantern and the distance out
      float ang = atan(vO.z, vO.x);
      vec2 pq = vec2(ang * 1.1 + (nz.r - 0.5) * 0.12, t * 0.22 + 0.3);
      float pv1 = 1.0 - abs(texture2D(uNoiseTex, pq).b * 2.0 - 1.0);
      float vw = fwidth(pv1) * 1.5;
      vein = smoothstep(0.972 - vw, 0.992, pv1) * smoothstep(0.05, 0.3, t);
      alb = mix(vec3(0.3, 0.04, 0.035), vec3(0.62, 0.22, 0.13), smoothstep(0.05, 0.6, t));
      alb = mix(alb, vec3(0.4, 0.17, 0.13), smoothstep(0.8, 1.0, t)) * (0.88 + 0.24 * nz.b);
      alb = mix(alb, vec3(0.1, 0.015, 0.02), vein * 0.75);
      // the veins stand dark against the light coming through, the thin margin glows
      trans *= (1.0 - vein * 0.85) * (1.0 - t * 0.7) * (0.8 + 0.3 * nz.g) * 0.7;
      trans += coreLight * vec3(1.0, 0.5, 0.2) * pow(1.0 - NoV, 2.0) * 0.6 * (1.0 - t * 0.6);
      // and the light scattered inside the flesh itself: a deep red glow from within
      trans += coreLight * vec3(0.9, 0.22, 0.08) * (0.25 + 0.15 * nz.g) * (1.0 - vein * 0.8) * (1.0 - t * 0.75);
      emit += vec3(1.0, 0.35, 0.1) * (0.25 + vein) * beat * 0.12 * (1.0 - t);
      // the teal margin lights only when the Lantern opens at the end
      emit += vec3(0.1, 0.8, 1.0) * smoothstep(0.92, 1.0, t) * uOpen * (0.6 + 0.4 * vein);
      emit += vec3(1.0, 0.45, 0.15) * vein * pulse * 0.12 * (1.0 - t);
      rough = 0.26;
    } else if (part < 4.5) {
      // tentacles: translucent, with beads of light climbing toward the tips
      float t = vAux.x;
      alb = vec3(0.22, 0.12, 0.1);
      float beads = pow(0.5 + 0.5 * sin(t * (38.0 + fract(vAux.y * 7.0) * 20.0) - uTime * 3.2 + vAux.y * 20.0), 24.0) * step(0.7, fract(t * 5.0 + vAux.y * 3.0));
      emit = vec3(0.25, 0.9, 1.0) * (beads * 0.5 * (0.3 + pulse) + smoothstep(0.85, 1.0, t) * (0.8 + pulse * 1.5 + uOpen * 2.0));
      // thin: the heart's light comes through them, strongest at their edges
      trans *= (0.7 + 1.2 * pow(1.0 - NoV, 2.0)) * (1.0 - t * 0.7);
      rough = 0.2;
    } else {
      // polyps: little cyan crowns
      alb = vec3(0.3, 0.28, 0.26);
      emit = vec3(0.35, 0.95, 1.0) * smoothstep(0.2, 0.6, vO.y + 0.4 - floor(vO.y + 0.4)) * (0.25 + 0.5 * pulse);
    }
    // no sun reaches the floor of the trench: the faint blue the deep keeps from it would
    // only stain the warm flesh
    vec3 col = shadeAllS(vW, n, V, alb, rough, 0.0, ao, 0.0, 0.0);
    // the heart's light wrapped round soft tissue
    float wrap = max((dot(n, Lh) + 0.8) / 1.8, 0.0);
    col += alb * coreLight * wrap * ao * 0.5;
    col += trans * 0.6;
    // a wet skin: sharp highlights of the heart and the lamp on every lump, and the
    // water round it mirrored in the mucus
    col += brdf(Lh, coreLight * ao, n, V, vec3(0.0), vec3(0.04 * wet), 0.26, 0.0) * 1.8;
    col += envSpec(reflect(-V, n), 0.3, vW.y) * 0.04 * pow(1.0 - NoV, 5.0) * wet;
    vec3 Ll = uLampPos.xyz - vW; float dl = length(Ll);
    col += brdf(Ll / max(dl, 1e-3), vec3(0.92, 0.96, 1.0) * uLampPos.w * 0.12 * exp(-dl * LAMP_EXT) / (1.0 + dl * dl * 0.02), n, V, vec3(0.0), vec3(0.03 * wet), 0.16, 0.0);
    col += emit;
    gl_FragColor = vec4(finalize(water(col, vW)), 1.0);
  }`;

export function buildLanternMesh() {
  const n = DATA.count;
  const pq = new Int16Array(bytes(DATA.pos).buffer);
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = DATA.min[k] + (pq[i * 3 + k] + 32768) / 65535 * (DATA.max[k] - DATA.min[k]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bytes(DATA.nrm).buffer), 3, true));
  g.setAttribute('ax', new THREE.BufferAttribute(bytes(DATA.ax), 4));
  const ib = bytes(DATA.index);
  g.setIndex(new THREE.BufferAttribute(DATA.index32 ? new Uint32Array(ib.buffer) : new Uint16Array(ib.buffer), 1));
  g.computeBoundingSphere();
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uBlink: { value: 0 }, uOpen: { value: 0 } },
    vertexShader: VS, fragmentShader: FS, side: THREE.DoubleSide,
  });
  return new THREE.Mesh(g, mat);
}

// Motes drawn to the Lantern: plankton and specks of silt that spiral in toward the
// heart and brighten as they near it. Pure functions of time, one draw call.
export function buildLanternMotes(n) {
  const g = new THREE.BufferGeometry();
  const seed = new Float32Array(n * 4);
  let s = 99991;
  const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < n * 4; i++) seed[i] = r();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('aS', new THREE.BufferAttribute(seed, 4));
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uBlink: { value: 0 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: GLSL_COMMON + /* glsl */`
      uniform float uBlink;
      attribute vec4 aS;
      varying vec3 vC; varying float vA;
      void main() {
        float f = fract(uTime * (0.02 + aS.x * 0.03) + aS.y);
        float rr = mix(24.0, 0.8, pow(f, 0.7)) * (0.6 + 0.7 * aS.z);
        float a = aS.w * 6.2831853 + f * (2.5 + aS.z * 4.0);
        float y = 7.4 + (aS.z - 0.4) * 20.0 * (1.0 - f) * (1.0 - f) + sin(uTime * 0.7 + aS.y * 30.0) * 0.3;
        vec3 p = vec3(cos(a) * rr, y, sin(a) * rr);
        vec4 w = modelMatrix * vec4(p, 1.0);
        vec4 mv = viewMatrix * w;
        float dh = length(p - vec3(0.0, 7.4, 0.0));
        float lit = (1.2 + uBlink * 3.0) / (1.0 + dh * dh * 0.03);
        vA = smoothstep(0.0, 0.1, f) * (1.0 - smoothstep(0.9, 1.0, f));
        vC = vec3(1.0, 0.62, 0.3) * lit * exp(-length(w.xyz - uCamPos) * uExt);
        float d = -mv.z;
        gl_PointSize = clamp((1.0 + aS.z * 2.2) * 26.0 / max(d, 0.5), 1.0, 7.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: GLSL_FRAG + /* glsl */`
      varying vec3 vC; varying float vA;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        float a = exp(-dot(q, q) * 14.0) * vA;
        gl_FragColor = vec4(finalize(vC) * a, 1.0);
      }`,
  });
  const m = new THREE.Points(g, mat);
  m.frustumCulled = false;
  m.renderOrder = 6;
  return m;
}

