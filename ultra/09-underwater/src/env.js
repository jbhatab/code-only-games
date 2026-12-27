// The water itself: background volume and surface, sun shafts, marine snow,
// and the per-frame depth grading (fog, extinction, exposure).
import * as THREE from 'three';
import { U, GLSL_COMMON, GLSL_FRAG, waterColorAt, isPhone, Q } from './gfx.js';
import { clamp, smoothstep, makeRng } from './util.js';
import { LANTERN } from './field.js';

const SUNDIR = 'normalize(vec3(0.25, 1.0, 0.15))';

export function makeDome() {
  const geo = new THREE.SphereGeometry(600, 32, 20);
  const mat = new THREE.ShaderMaterial({
    uniforms: U,
    defines: Q.tier === 'ultra' ? { DOME_SS: 1 } : {},
    side: THREE.BackSide, depthWrite: false, depthTest: false,
    vertexShader: /* glsl */`
      varying vec3 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: GLSL_FRAG + /* glsl */`
      varying vec3 vW;
      // the sky above the water, in air
      vec3 skyAir(vec3 rd) {
        float y = max(rd.y, 0.0);
        vec3 sky = mix(vec3(0.95, 0.97, 1.0), vec3(0.30, 0.52, 0.92), pow(y, 0.55));
        vec2 cu = rd.xz / (rd.y + 0.2) * 0.18 + uTime * vec2(0.0015, 0.0008);
        float cl = smoothstep(0.5, 0.85, texture2D(uNoiseTex, cu).b * 0.65 + texture2D(uNoiseTex, cu * 2.3 + 0.4).a * 0.35);
        sky = mix(sky, vec3(1.1), cl * 0.7 * smoothstep(0.0, 0.35, y));
        // the sun as it stands in the air: refraction tilts it further from the zenith
        vec3 sa = vec3(SUN_DIR.x * 1.333, 0.0, SUN_DIR.z * 1.333);
        sa.y = sqrt(max(1.0 - dot(sa.xz, sa.xz), 0.0));
        float s = max(dot(rd, sa), 0.0);
        sky += vec3(1.0, 0.95, 0.85) * (pow(s, 2500.0) * 90.0 + pow(s, 120.0) * 4.0 + pow(s, 8.0) * 0.5);
        return sky;
      }
      // value noise with its analytic gradient: (value, d/dx, d/dy)
      vec3 vnoised(vec2 x) {
        vec2 i = floor(x), f = fract(x);
        vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
        float a = hash12(i), b = hash12(i + vec2(1.0, 0.0)), c = hash12(i + vec2(0.0, 1.0)), d = hash12(i + vec2(1.0, 1.0));
        float k1 = b - a, k2 = c - a, k4 = a - b - c + d;
        return vec3(a + k1 * u.x + k2 * u.y + k4 * u.x * u.y, du * (vec2(k1, k2) + k4 * u.yx));
      }
      // the sea's surface: two long swells under a wind chop of drifting noise, so the
      // underside reads as an irregular moving skin and never as a woven lattice.
      // returns the slope in xy
      vec2 waveSlope(vec2 q, float fp) {
        vec2 s = vec2(0.0);
        // swells
        vec2 d0 = vec2(0.96, 0.29), d1 = vec2(-0.37, 0.93);
        float k0 = 6.2831 / 15.0, k1 = 6.2831 / 8.5;
        s += d0 * 0.05 * cos(dot(d0, q) * k0 - uTime * sqrt(9.8 * k0) * 0.55);
        s += d1 * 0.035 * cos(dot(d1, q) * k1 - uTime * sqrt(9.8 * k1) * 0.55 + 1.3);
        // chop: each octave turned and drifting its own way; gradients turned back
        mat2 M = mat2(1.0, 0.0, 0.0, 1.0);
        mat2 R = mat2(0.8, 0.6, -0.6, 0.8);
        float amp = 0.12, freq = 0.3;
#ifdef DOME_SS
        for (int i = 0; i < 5; i++) {
#else
        for (int i = 0; i < 3; i++) {
#endif
          float fi = float(i);
          float aa = clamp(1.3 - fp * freq * 3.0, 0.0, 1.0);
          vec2 p = M * q * freq;
          vec2 dr = uTime * vec2(0.32, 0.18) * (1.0 + fi * 0.35) * freq * 2.0;
          vec3 n1 = vnoised(p + dr);
          vec3 n2 = vnoised(p * 1.41 - dr * 0.7 + 17.3);
          vec2 g = (n1.yz + n2.yz * 1.41 * 0.6) * freq * amp * aa;
          s += vec2(dot(M[0], g), dot(M[1], g));
          M = R * M; freq *= 2.07; amp *= 0.5;
        }
        return s;
      }
      // what one ray sees of the surface: the refracted sky inside Snell's window, the
      // mirrored deep outside it. aaW softens the critical angle over about a pixel.
      vec3 surfAt(vec3 dir, float aaW, out float kOut) {
        float t = max(-uCamPos.y, 0.0) / dir.y;
        vec3 sp = uCamPos + dir * t;
        vec2 sl = waveSlope(sp.xz, t * 0.0016 / max(dir.y, 0.2));
        vec3 n = normalize(vec3(-sl.x, 1.0, -sl.y));
        // the waves focus the light passing them into a shimmering net
        float focus = 0.7 + dot(caustics(vec3(sp.x * 0.6, 0.0, sp.z * 0.6)), vec3(0.2));
        // refraction out of the water by hand, so the critical angle can be blended
        float eta = 1.333;
        float ci = dot(dir, n);
        float k = 1.0 - eta * eta * (1.0 - ci * ci);
        kOut = k;
        float win = smoothstep(-aaW, aaW, k);
        float cosT = sqrt(max(k, 0.0));
        vec3 rd = normalize(eta * dir + (cosT - eta * ci) * n);
        float F = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);
        // past the window the surface is a mirror of the dark water below
        vec3 mirror = fogColor(reflect(dir, -n)) * 0.28;
        vec3 sky = skyAir(rd) * 2.6 * uSunK * focus;
        return mix(mirror, sky * (1.0 - F) + mirror * F, win);
      }
      void main() {
        vec3 dir = normalize(vW - uCamPos);
        vec3 col = fogColor(dir);
        if (dir.y > 0.02) {
          float t = max(-uCamPos.y, 0.0) / dir.y;
          float kc;
          vec3 c0 = surfAt(dir, 1e-3, kc);
          float aaW = max(fwidth(kc) * 0.8, 2e-4);
          bool rim = abs(kc) < aaW * 6.0 + 0.02;
#ifdef DOME_SS
          // near the window's rim the edge between sky and mirror is sharp: there, four
          // more rotated grid samples per pixel keep it smooth instead of stepping
          vec3 dx = dFdx(dir), dy = dFdy(dir);
          vec3 surf = c0;
          if (rim) {
            float kk;
            surf = (surfAt(dir, aaW, kk) + surfAt(normalize(dir + dx * 0.125 + dy * 0.375), aaW, kk)
                       + surfAt(normalize(dir - dx * 0.375 + dy * 0.125), aaW, kk)
                       + surfAt(normalize(dir + dx * 0.375 - dy * 0.125), aaW, kk)
                       + surfAt(normalize(dir - dx * 0.125 - dy * 0.375), aaW, kk)) * 0.2;
          }
#else
          vec3 surf = rim ? surfAt(dir, aaW, kc) : c0;
#endif
          // light from above loses less on its way down than a sideways view does
          vec3 T = exp(-t * uExt * 0.62);
          float Ts = exp(-t * dot(uExt, vec3(0.1, 0.6, 0.3)) * 0.62);
          col = surf * T + col * (1.0 - Ts);
        }
        gl_FragColor = vec4(finalize(col), 1.0);
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}

// Sun shafts: vertical soft planes on a world-snapped grid around the camera.
export function makeShafts() {
  const N = isPhone ? 18 : 30;
  const base = new THREE.PlaneGeometry(1, 1, 1, 8);
  base.translate(0, -0.5, 0); // top at 0, hanging down
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.attributes.position);
  geo.setAttribute('uv', base.attributes.uv);
  const seed = new Float32Array(N * 4);
  const rng = makeRng(9);
  for (let i = 0; i < N; i++) {
    seed[i * 4] = rng(); seed[i * 4 + 1] = rng(); seed[i * 4 + 2] = rng(); seed[i * 4 + 3] = rng();
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  geo.instanceCount = N;
  const side = Math.ceil(Math.sqrt(N));
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uGrid: { value: 20 }, uSide: { value: side } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      uniform float uTime; uniform vec3 uCamPos; uniform float uGrid; uniform float uSide;
      attribute vec4 aSeed;
      varying vec2 vUv; varying float vFade; varying vec3 vW; varying float vSeed;
      void main() {
        float id = float(gl_InstanceID);
        vec2 cell = vec2(mod(id, uSide), floor(id / uSide)) - floor(uSide * 0.5);
        vec2 camCell = floor(uCamPos.xz / uGrid);
        vec2 c = (camCell + cell) * uGrid;
        // stable random per world cell
        vec2 wc = camCell + cell;
        float h1 = fract(sin(dot(wc, vec2(12.9898, 78.233))) * 43758.5453);
        float h2 = fract(sin(dot(wc, vec2(39.3468, 11.135))) * 24634.6345);
        float h3 = fract(sin(dot(wc, vec2(73.156, 52.235))) * 13758.937);
        vec3 root = vec3(c.x + h1 * uGrid, 0.0, c.y + h2 * uGrid);
        float width = 2.0 + h3 * 7.0;
        float len = 70.0 + h1 * 60.0;
        // face the camera around the vertical axis
        vec3 toCam = uCamPos - root; toCam.y = 0.0;
        vec3 side = normalize(vec3(-toCam.z, 0.0, toCam.x) + 1e-4);
        vec3 slant = vec3(-0.25, -1.0, -0.15);
        vec3 p = root + side * position.x * width * (1.0 + (-position.y) * 0.6) + slant * (-position.y) * len;
        vUv = vec2(position.x + 0.5, -position.y);
        vW = p;
        vSeed = h3 + h2;
        float d = length(uCamPos.xz - p.xz);
        vFade = smoothstep(3.0, 14.0, d) * (1.0 - smoothstep(60.0, 110.0, d)) * step(0.35, h2 + h1 * 0.5);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uSunK; uniform vec3 uCamPos; uniform sampler2D uNoiseTex;
      varying vec2 vUv; varying float vFade; varying vec3 vW; varying float vSeed;
      void main() {
        float edge = sin(vUv.x * 3.14159);
        edge *= edge;
        float down = vUv.y;
        float fall = exp(-down * 2.4) * smoothstep(0.0, 0.06, down);
        float fl = texture2D(uNoiseTex, vec2(vUv.x * 0.5 + vSeed, uTime * 0.02 + vSeed)).r;
        float a = edge * fall * vFade * (0.35 + fl * 0.9) * uSunK;
        float camDepth = max(-uCamPos.y, 0.0);
        a *= exp(-camDepth * 0.012);
        gl_FragColor = vec4(vec3(0.55, 0.85, 0.82) * a * 0.22, 1.0);
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}

// Marine snow: points wrapped in a box around the camera, lit by the lamp.
export function makeSnow() {
  const N = isPhone ? 1100 : 4200;
  const B = 44;
  const pos = new Float32Array(N * 3);
  const rnd = new Float32Array(N);
  const rng = makeRng(4);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = rng() * B; pos[i * 3 + 1] = rng() * B; pos[i * 3 + 2] = rng() * B;
    rnd[i] = rng();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aR', new THREE.BufferAttribute(rnd, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uBox: { value: B }, uPx: { value: 1 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: GLSL_COMMON + /* glsl */`
      uniform float uBox; uniform float uPx;
      attribute float aR;
      varying float vA; varying vec3 vC;
      void main() {
        vec3 drift = vec3(sin(uTime * 0.13 + aR * 40.0) * 0.6, -uTime * (0.18 + aR * 0.25), cos(uTime * 0.11 + aR * 30.0) * 0.6) + uCurrent * uTime * 0.6;
        vec3 p = mod(position + drift - uCamPos + uBox * 0.5, uBox) - uBox * 0.5 + uCamPos;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        float d = -mv.z;
        float edge = 1.0 - smoothstep(uBox * 0.32, uBox * 0.5, length(p - uCamPos));
        float inCone;
        vec3 lamp = lampAt(p, normalize(uLampPos.xyz - p), inCone);
        vec3 amb = skyAmbient(p.y, 1.0) * 0.9 + sunAt(p.y) * 0.25;
        vC = amb + lamp * 2.2 + pointLights(p, vec3(0.0, 1.0, 0.0)) * 0.6;
        // below the light, stray plankton blinks in the dark
        float deep = smoothstep(-130.0, -200.0, p.y);
        float bio = deep * pow(max(0.0, sin(uTime * (0.35 + aR * 0.5) + aR * 91.0)), 90.0) * step(0.55, aR);
        vC = water(vC, p) + vec3(0.12, 0.75, 1.0) * bio * 2.2 * exp(-d * 0.02);
        vA = edge * (0.35 + aR * 0.65) + bio;
        gl_PointSize = clamp((1.2 + aR * 1.8 + bio * 1.6) * uPx * 26.0 / max(d, 0.5), 1.0, 11.0 * uPx);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: GLSL_FRAG + /* glsl */`
      varying float vA; varying vec3 vC;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        float r = dot(q, q) * 4.0;
        float a = (1.0 - r);
        if (a <= 0.0) discard;
        a = a * a * vA;
        gl_FragColor = vec4(finalize(vC) * a * 0.8, 1.0);
      }`,
  });
  const m = new THREE.Points(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = 6;
  return m;
}

// Motes in the lamp beam: a dense box of fine particles that wraps around the lamp
// and only shows where the beam catches it. Real dive footage reads the beam through
// the particles it lights, so near the diver the beam sparkles and streams.
export function makeMotes() {
  const N = isPhone ? 1800 : 6000;
  const B = 16;
  const pos = new Float32Array(N * 3);
  const rnd = new Float32Array(N);
  const rng = makeRng(31);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = rng() * B; pos[i * 3 + 1] = rng() * B; pos[i * 3 + 2] = rng() * B;
    rnd[i] = rng();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aR', new THREE.BufferAttribute(rnd, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uBox: { value: B }, uPx: { value: 1 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: GLSL_COMMON + /* glsl */`
      uniform float uBox; uniform float uPx;
      attribute float aR;
      varying float vA; varying vec3 vC;
      void main() {
        vec3 drift = vec3(sin(uTime * 0.3 + aR * 50.0) * 0.25, -uTime * (0.05 + aR * 0.12), cos(uTime * 0.27 + aR * 70.0) * 0.25) + uCurrent * uTime * 0.5;
        vec3 c = uLampPos.xyz + uLampDir.xyz * uBox * 0.42;
        vec3 p = mod(position + drift - c + uBox * 0.5, uBox) - uBox * 0.5 + c;
        float inCone;
        vec3 lamp = lampAt(p, normalize(uLampPos.xyz - p), inCone);
        vec4 mv = viewMatrix * vec4(p, 1.0);
        float d = -mv.z;
        float edge = 1.0 - smoothstep(uBox * 0.3, uBox * 0.5, length(p - c));
        // tiny particles glint as they tumble
        float tw = 0.55 + 0.45 * sin(uTime * (2.0 + aR * 5.0) + aR * 300.0);
        vC = water(lamp * (1.6 + aR * 1.2) * tw, p);
        vA = edge * step(0.002, inCone);
        gl_PointSize = clamp((0.7 + aR * 1.1) * uPx * 18.0 / max(d, 0.4), 0.0, 6.0 * uPx) * vA;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: GLSL_FRAG + /* glsl */`
      varying float vA; varying vec3 vC;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        float r = dot(q, q) * 4.0;
        float a = 1.0 - r;
        if (a <= 0.0 || vA <= 0.0) discard;
        gl_FragColor = vec4(finalize(vC) * a * a * 0.5, 1.0);
      }`,
  });
  const m = new THREE.Points(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = 6;
  return m;
}

// Particulate right at the lens: specks of detritus drifting within a few metres of
// the camera, far out of focus, so each one is a soft disc with a faint bright rim
// (the bokeh of a dome port). Lit by the water around them, the sun and the lamp's
// spill: on the shelf they are pale motes, in the dark only what the lamp touches.
export function makeBokeh() {
  // three populations, each in its own wrapping box around the lens: many fine specks
  // near the focus plane, a few mid discs, and a rare big soft blob right at the port
  const KINDS = isPhone ? [[110, 10, 0], [14, 6, 1], [8, 3, 2]] : [[300, 10, 0], [40, 6, 1], [24, 3, 2]];
  let N = 0; for (const k of KINDS) N += k[0];
  const pos = new Float32Array(N * 3);
  const rnd = new Float32Array(N * 4);
  const rng = makeRng(57);
  let i = 0;
  for (const [n, box, kind] of KINDS) {
    for (let j = 0; j < n; j++, i++) {
      pos[i * 3] = rng() * box; pos[i * 3 + 1] = rng() * box; pos[i * 3 + 2] = rng() * box;
      rnd[i * 4] = rng(); rnd[i * 4 + 1] = kind; rnd[i * 4 + 2] = box; rnd[i * 4 + 3] = rng();
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aR', new THREE.BufferAttribute(rnd, 4));
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uPx: { value: 1 }, uVH: { value: 1080 }, uFocus: { value: 5 }, uGain: { value: 1 } },
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    vertexShader: GLSL_COMMON + /* glsl */`
      uniform float uPx; uniform float uVH; uniform float uFocus;
      attribute vec4 aR;
      varying float vA; varying vec3 vC; varying float vSoft; varying vec2 vSide;
      void main() {
        float r = aR.x, kind = aR.y, box = aR.z, h = aR.w;
        vec3 drift = vec3(sin(uTime * 0.21 + r * 31.0) * 0.3, -uTime * (0.02 + r * 0.05), cos(uTime * 0.17 + r * 17.0) * 0.3) + uCurrent * uTime * 0.35;
        vec3 p = mod(position + drift - uCamPos + box * 0.5, box) - box * 0.5 + uCamPos;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        float d = -mv.z;
        // where each population may sit: specks near the focus plane, blobs at the port
        vec2 win = kind < 0.5 ? vec2(0.9, 5.5) : (kind < 1.5 ? vec2(0.55, 2.8) : vec2(0.22, 1.5));
        float show = smoothstep(win.x, win.x + 0.25, d) * (1.0 - smoothstep(win.y - 0.6, win.y, d));
        float inCone;
        vec3 lamp = lampAt(p, normalize(uLampPos.xyz - p), inCone);
        float beam = clamp(inCone / max(uLampPos.w, 1e-3), 0.0, 1.0);
        // clear shallow water carries little; deep water and the lamp's beam carry more
        float depth = -uCamPos.y;
        float dens = mix(0.22, 0.5, smoothstep(30.0, 200.0, depth)) + beam * 0.9;
        float keep = step(h, dens);
        // lit from the light's side: lamp light scattered forward, a little sun from above
        vec3 lit = skyAmbient(p.y, 1.0) * 0.12 + sunAt(p.y) * 0.16 + lamp * 3.0 + pointLights(p, vec3(0.0, 1.0, 0.0)) * 0.5;
        // the blur disc of a thin lens focused on the subject
        float coc = abs(1.0 / d - 1.0 / uFocus) * 0.05 * uVH;
        float size = kind < 0.5 ? clamp(1.4 + coc * 0.18 * (0.5 + r), 1.4, 6.0)
                   : (kind < 1.5 ? clamp(coc * (0.35 + r * 0.4), 5.0, 34.0) : clamp(coc * (0.5 + r * 0.6), 18.0, 150.0));
        // brightness varies a lot: most are faint, a few catch the light hard
        float bri = 0.12 + pow(fract(h * 7.31 + r), 3.0) * 1.6;
        // the same light spread over a bigger disc is dimmer per pixel
        float spread = kind < 0.5 ? 1.0 : 3.0 / (1.0 + size * 0.11);
        vA = show * keep * bri * spread * (kind > 1.5 ? 0.45 : 1.0);
        vC = lit;
        vSoft = kind < 0.5 ? 0.0 : (kind < 1.5 ? 0.45 : 1.0);
        // which side of the disc faces the light, in screen space
        vec3 Ls = normalize((viewMatrix * vec4(uLampPos.xyz, 1.0)).xyz - mv.xyz);
        vSide = normalize(Ls.xy + vec2(0.0, 0.6) + 1e-4) * vSoft;
        gl_PointSize = vA > 0.0005 ? size * uPx : 0.0;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: GLSL_FRAG + /* glsl */`
      uniform float uGain;
      varying float vA; varying vec3 vC; varying float vSoft; varying vec2 vSide;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0; q.y = -q.y;
        float r2 = dot(q, q);
        if (r2 > 1.0 || vA <= 0.0) discard;
        // specks are a tight gaussian; discs a soft plateau with no hard rim
        float speck = exp(-r2 * 5.0);
        float disc = (1.0 - smoothstep(0.35, 1.0, sqrt(r2))) * (0.85 + 0.3 * dot(q, vSide));
        float a = mix(speck, disc * 0.6, vSoft) * vA;
        gl_FragColor = vec4(finalize(vC) * a * 1.4 * uGain, 1.0);
      }`,
  });
  const m = new THREE.Points(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = 11;
  return m;
}

// Plankton that lights up where the diver swims, only in the dark below.
export function makeSparks() {
  const N = isPhone ? 700 : 1300;
  const B = 14;
  const pos = new Float32Array(N * 3);
  const rnd = new Float32Array(N);
  const rng = makeRng(9);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = rng() * B; pos[i * 3 + 1] = rng() * B; pos[i * 3 + 2] = rng() * B;
    rnd[i] = rng();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aR', new THREE.BufferAttribute(rnd, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uBox: { value: B }, uPx: { value: 1 }, uTrail: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 999, 0, 0)) } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: GLSL_COMMON + /* glsl */`
      uniform float uBox; uniform float uPx; uniform vec4 uTrail[8];
      attribute float aR;
      varying float vA;
      void main() {
        vec3 drift = vec3(sin(uTime * 0.2 + aR * 40.0) * 0.3, -uTime * 0.05, cos(uTime * 0.17 + aR * 30.0) * 0.3);
        vec3 p = mod(position + drift - uCamPos + uBox * 0.5, uBox) - uBox * 0.5 + uCamPos;
        float w = 0.0;
        for (int i = 0; i < 8; i++) {
          vec3 dv = p - uTrail[i].xyz;
          w += uTrail[i].w * exp(-dot(dv, dv) * 0.4);
        }
        w = min(w, 1.2) * smoothstep(-120.0, -170.0, p.y);
        // each spark flickers as it fades
        w *= 0.6 + 0.4 * sin(uTime * (9.0 + aR * 8.0) + aR * 50.0);
        vec4 mv = viewMatrix * vec4(p, 1.0);
        vA = w;
        gl_PointSize = w < 0.02 ? 0.0 : clamp((1.3 + aR * 1.4) * uPx * 40.0 / max(-mv.z, 0.5), 1.5, 12.0 * uPx);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: GLSL_FRAG + /* glsl */`
      varying float vA;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        float a = 1.0 - dot(q, q) * 4.0;
        if (a <= 0.0) discard;
        gl_FragColor = vec4(vec3(0.2, 0.9, 1.0) * a * a * vA * 2.6, 1.0);
      }`,
  });
  const m = new THREE.Points(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = 7;
  return m;
}

// Per-frame water grading from the camera's depth.
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3();
export const envState = { fogFar: 140, depth: 0 };
export function updateEnv(cam, extraExposure = 0) {
  const depth = Math.max(0, -cam.position.y);
  envState.depth = depth;
  U.uCamPos.value.copy(cam.position);
  waterColorAt(depth, tmpA);
  waterColorAt(Math.max(0, depth - 60), tmpB).multiplyScalar(1.25);
  waterColorAt(depth + 150, tmpC).multiplyScalar(0.45);
  U.uFogHoriz.value.copy(tmpA);
  U.uFogUp.value.copy(tmpB);
  U.uFogDown.value.copy(tmpC);
  // clearer water on the shelf, murkier and darker below
  const k = smoothstep(20, 220, depth);
  // water takes red first and the haze takes the contrast out of anything more than a
  // dozen metres away; on the shelf the camera's red channel is graded back up (as a
  // dive camera's white balance does), so near sand keeps its grey beige and only
  // distance turns it blue. The open ocean far below is the clearest water there is,
  // so the lights down there keep their warmth close by
  const kd = smoothstep(220, 330, depth);
  U.uExt.value.set(0.09 + k * 0.15 - kd * 0.1, 0.036 + k * 0.02 - kd * 0.012, 0.028 + k * 0.017 - kd * 0.01);
  // round the Lantern the water is the clearest of all (nothing lives in its glow to
  // cloud it), so its warmth carries across the basin to the camera
  const lk = 1 - smoothstep(30, 70, Math.hypot(cam.position.x - LANTERN.x, (cam.position.y - LANTERN.y) * 0.6, cam.position.z - LANTERN.z));
  U.uExt.value.x -= 0.06 * lk;
  U.uSunK.value = 1;
  const ex = 1.0 + smoothstep(60, 220, depth) * 0.65 + smoothstep(220, 340, depth) * 0.15 + extraExposure;
  U.uExposure.value = ex;
  envState.fogFar = depth < 90 ? 150 : depth < 190 ? 120 : 95;
}
