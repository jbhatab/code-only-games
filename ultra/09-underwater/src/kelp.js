// Giant kelp: plants modelled in Blender (blender/kelp.py), two variants with a
// near and a far level of detail. Every frame the plants in view are sorted by
// distance: the near ones get every ruffled blade, the far ones a light copy with
// the same blades, and the shadow map always takes the light copy. Blades are thin
// and translucent: lit from behind they glow amber, like the real forest.
import * as THREE from 'three';
import { U, GLSL_COMMON, GLSL_FRAG, Q, isPhone } from './gfx.js';
import { W } from './world.js';
import DATA from './gen/kelp_data.js';

function bytes(b64) {
  const s = atob(b64);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}
function geometry(d) {
  const n = d.count;
  const pq = new Int16Array(bytes(d.pos).buffer);
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = d.min[k] + (pq[i * 3 + k] + 32768) / 65535 * (d.max[k] - d.min[k]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bytes(d.nrm).buffer), 3, true));
  g.setAttribute('kd', new THREE.BufferAttribute(bytes(d.kd), 4, true));
  const bl = new Int16Array(bytes(d.bl).buffer), blf = new Float32Array(bl.length);
  for (let i = 0; i < bl.length; i++) blf[i] = bl[i] / 1000;
  g.setAttribute('bl', new THREE.BufferAttribute(blf, 2));
  g.setAttribute('color', new THREE.BufferAttribute(bytes(d.col), 3, true));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(bytes(d.index).buffer), 1));
  return g;
}

const VS = GLSL_COMMON + /* glsl */`
  attribute vec4 kd; attribute vec2 bl; attribute vec3 color;
  varying vec3 vW; varying vec3 vN; varying vec4 vK; varying vec2 vB; varying vec3 vC;
  void main() {
    mat4 m = modelMatrix * instanceMatrix;
    vec3 ipos = vec3(m[3][0], m[3][1], m[3][2]);
    float iph = fract(sin(dot(ipos.xz, vec2(12.9898, 78.233))) * 43758.5453) * 6.2831;
    float sc = length(vec3(m[0][0], m[0][1], m[0][2]));
    vec3 p = position;
    float part = kd.w;
    float u = kd.y;
    // blades flutter: a wave running out along each blade, bigger toward the tip
    float isBlade = step(0.75, part);
    float wave = sin(uTime * 2.6 - bl.x * 9.0 + iph * 3.0) * 0.06 + sin(uTime * 1.4 + bl.x * 3.1 + p.y * 0.3) * 0.05;
    p += normal * wave * u * u * isBlade;
    vec4 w = m * vec4(p, 1.0);
    // the whole column sways with the surge and leans with the current
    float hh = kd.x;
    float H = 16.0 * sc;
    vec2 sw = vec2(sin(uTime * 0.42 + iph + hh * 1.3) * 0.9 + sin(uTime * 1.05 + iph * 2.0 + hh * 2.0) * 0.22,
                   cos(uTime * 0.35 + iph * 1.3 + hh * 0.9) * 0.6 + sin(uTime * 0.9 + iph) * 0.15);
    vec2 d = (sw * 0.9 + uCurrent.xz * 2.2) * hh * hh * H * 0.11;
    w.xz += d;
    w.y -= dot(d, d) * 0.5 / max(H * hh + 0.5, 0.5) * hh;
    vW = w.xyz;
    vN = normalize(mat3(m) * normal);
    vK = kd; vB = bl; vC = color;
    #ifdef USE_INSTANCING_COLOR
      vC *= instanceColor;
    #endif
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

const FS = GLSL_FRAG + /* glsl */`
  varying vec3 vW; varying vec3 vN; varying vec4 vK; varying vec2 vB; varying vec3 vC;
  void main() {
    float part = vK.w;
    float isBlade = step(0.75, part);
    float u = vK.y, v = vK.z * 2.0 - 1.0;
    // the blade margin: small irregular teeth cut out of the outline
    if (isBlade > 0.5) {
      float teeth = 0.93 - 0.07 * pow(abs(sin(vB.x * 95.0)), 3.0) - 0.04 * sin(vB.x * 23.0);
      // only where the teeth are bigger than a pixel: smaller ones would just sparkle
      float tpx = fwidth(vB.x * 95.0) + fwidth(v) * 12.0;
      if (abs(v) > teeth && u > 0.03 && tpx < 2.0) discard;
    }
    SHADOW_OUT
    {
      float cd = length(vW - uCamPos);
      #ifdef SOFT_FADE
      // with depth of field the dither melts into a soft veil
      if (cd < 2.6 && hash12(gl_FragCoord.xy) > (cd - 0.9) / 1.7) discard;
      #else
      // no blur to hide a dither: blades this close to the lens are simply not drawn
      if (cd < 1.6) discard;
      #endif
    }
    vec3 n = normalize(vN);
    if (!gl_FrontFacing) n = -n;
    vec3 V = normalize(uCamPos - vW);
    vec3 alb = vC * vC * 1.15; // stored in a gamma ramp
    if (part < 0.25) alb = vec3(0.13, 0.095, 0.04) * (vC.g / 0.2);
    else if (part < 0.75) alb = vec3(0.3, 0.22, 0.07) * (vC.g / 0.48);
    float rough = 0.5, thin = 0.0;
    if (isBlade > 0.5) {
      // blade surface: blistered (bullate) and corrugated along its length
      vec3 dpx = dFdx(vW), dpy = dFdy(vW);
      vec2 dux = dFdx(vB), duy = dFdy(vB);
      vec3 T = dpx * duy.y - dpy * dux.y;
      T = normalize(T - n * dot(n, T) + 1e-6);
      vec3 B = cross(n, T);
      vec4 b1 = texture2D(uNoiseTex, vB * vec2(1.7, 9.0));
      vec4 b2 = texture2D(uNoiseTex, vB * vec2(0.35, 22.0) + 0.5);
      n = normalize(n + (T * (b1.r - 0.5) + B * (b1.g - 0.5)) * 0.6 + B * (b2.b - 0.5) * 0.35);
      // the margins ruffle: a quick wave along each edge, tilting the blade back and forth
      float ruf = sin(vB.x * 31.0 + b1.b * 2.0) * smoothstep(0.35, 0.95, abs(v));
      n = normalize(n + T * ruf * 0.9);
      // colour: darker and browner at the base, golden at the young tip, paler margins,
      // a long streaky grain and here and there a white crust of bryozoans on old blades
      float grain = texture2D(uNoiseTex, vB * vec2(0.25, 14.0)).r;
      alb = vec3(0.13, 0.1, 0.03) * (vC.g / 0.3) * (0.7 + 0.6 * grain);
      alb *= mix(vec3(0.75, 0.8, 0.65), vec3(1.0, 1.0, 0.85), smoothstep(0.0, 0.6, u));
      alb = mix(alb, alb * vec3(1.25, 1.2, 0.9), smoothstep(0.6, 0.95, abs(v)));
      float crust = smoothstep(0.72, 0.8, texture2D(uNoiseTex, vB * vec2(0.9, 5.0) + 0.21).a) * step(0.35, fract(vB.x * 0.37)) * smoothstep(0.5, 0.1, u);
      alb = mix(alb, vec3(0.42, 0.42, 0.36), crust * 0.85);
      rough = mix(0.55, 0.8, crust);
      // thicker along the midrib and in patches: the light through it is uneven
      thin = (1.0 - crust * 0.8) * (0.55 + 0.7 * grain) * (0.6 + 0.4 * smoothstep(0.0, 0.7, abs(v)));
    } else if (part > 0.25) {
      // gas bladders: glossy, olive gold, the light coming through their thin wall
      alb = vec3(0.2, 0.17, 0.05);
      rough = 0.2; thin = 0.9;
    }
    vec3 nS = dot(n, SUN_DIR) < 0.0 ? -n : n;
    float shd = sunShadow(vW, nS);
    vec3 col = shadeAllS(vW, n, V, alb, rough, 0.0, 1.0, 0.75, shd);
    // light through the blade: from the sun behind it, the water overhead, and the lamp
    vec3 S = sunAt(vW.y);
    // backlit kelp is olive gold, not orange
    vec3 tr = vec3(0.7, 0.6, 0.16) * sqrt(alb) * 0.62;
    float back = max(dot(-n, SUN_DIR), 0.0);
    float fwd = pow(max(dot(-V, SUN_DIR), 0.0), 3.0);
    col += S * shd * tr * (back * 0.8 + fwd * 1.2) * thin;
    col += skyAmbient(vW.y, -n.y) * tr * 0.5 * thin * max(-n.y, 0.0);
    vec3 Ll = uLampPos.xyz - vW; float dl = length(Ll);
    float lb = max(dot(-n, Ll / max(dl, 1e-3)), 0.0) * pow(max(dot(-V, Ll / max(dl, 1e-3)), 0.0), 2.0);
    col += vec3(1.0, 0.9, 0.75) * tr * lb * uLampPos.w / (1.0 + dl * dl * 0.03) * thin * 0.8;
    gl_FragColor = vec4(finalize(water(col, vW)), 1.0);
  }`;

const kelp = { meshes: [], plants: [], mat: null };
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _e = new THREE.Euler(), _c = new THREE.Color();
const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), sph = new THREE.Sphere();

export function buildKelp(scene) {
  const mat = new THREE.ShaderMaterial({ uniforms: { ...U }, vertexShader: VS, fragmentShader: FS, side: THREE.DoubleSide, defines: Q.dof ? { SOFT_FADE: 1 } : {} });
  kelp.mat = mat;
  // the forest, and the few young plants that have rooted on the wreck
  const all = W.kelp.concat(W.wreckKelp || []);
  const n = all.length;
  // each plant: matrix, colour, variant, bounding sphere
  all.forEach((k, i) => {
    const s = (k.h / DATA.height) * (0.9 + 0.2 * k.s);
    _e.set((Math.sin(k.ph * 3.1) * 0.06), k.ph, (Math.cos(k.ph * 2.3) * 0.06));
    _q.setFromEuler(_e);
    _m.compose(_p.set(k.x, k.y - 0.15, k.z), _q, _s.set(s, s, s));
    const tone = 0.85 + 0.3 * ((Math.sin(k.ph * 7.3) + 1) / 2);
    _c.setRGB(tone * (1.0 + 0.08 * Math.sin(k.ph * 4.1)), tone, tone * (0.9 + 0.1 * Math.cos(k.ph * 5.3)));
    kelp.plants.push({ m: _m.clone(), c: _c.clone(), v: i % DATA.variants.length, x: k.x, y: k.y + k.h * 0.5, z: k.z, r: k.h * 0.6 + 2 });
  });
  // per variant: near (hi), far (lo), and a shadow caster (lo, shadow layer only)
  DATA.variants.forEach((vd, vi) => {
    const hiG = geometry(vd.hi), loG = geometry(vd.lo), shG = geometry(vd.sh);
    const mk = (g, layer) => {
      const m = new THREE.InstancedMesh(g, mat, n);
      m.count = 0; m.frustumCulled = false;
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      m.layers.set(layer);
      scene.add(m);
      return m;
    };
    const set = { hi: mk(hiG, 0), lo: mk(loG, 0), far: mk(shG, 0), sh: mk(shG, 1) };
    kelp.meshes.push(set);
  });
  return kelp;
}

// Choose what each plant draws this frame. near: distance for the full plant.
export function updateKelp(camera, far, shadowFocus, shadowR) {
  pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(pv);
  const near = Q.tier === 'low' ? 0 : isPhone ? 9 : 10, mid = Q.tier === 'low' ? 22 : 46;
  const cp = camera.position;
  for (const set of kelp.meshes) { set.hi.count = 0; set.lo.count = 0; set.far.count = 0; set.sh.count = 0; }
  for (const pl of kelp.plants) {
    const set = kelp.meshes[pl.v];
    const dx = pl.x - cp.x, dy = pl.y - cp.y, dz = pl.z - cp.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) - pl.r;
    const dh = Math.sqrt(dx * dx + dz * dz);
    if (shadowFocus && Math.abs(pl.x - shadowFocus.x) < shadowR && Math.abs(pl.z - shadowFocus.z) < shadowR) {
      const k = set.sh.count++;
      pl.m.toArray(set.sh.instanceMatrix.array, k * 16);
    }
    if (d > far) continue;
    sph.center.set(pl.x, pl.y, pl.z); sph.radius = pl.r;
    if (!frustum.intersectsSphere(sph)) continue;
    const mesh = dh < near ? set.hi : dh < mid ? set.lo : set.far;
    const k = mesh.count++;
    pl.m.toArray(mesh.instanceMatrix.array, k * 16);
    pl.c.toArray(mesh.instanceColor.array, k * 3);
  }
  for (const set of kelp.meshes) for (const m of [set.hi, set.lo, set.far, set.sh]) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
}
export { kelp };
