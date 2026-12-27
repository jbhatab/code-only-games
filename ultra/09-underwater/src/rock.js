// Boulders modelled in Blender (blender/rocks.py): fractured, weathered shapes
// with baked occlusion and convexity, shaded with the generated rock relief at
// two scales, silt settling on the tops, crusts and fuzz of algae on the shelf.
import * as THREE from 'three';
import { U, GLSL_COMMON, GLSL_FRAG } from './gfx.js';
import DATA from './gen/rock_data.js';

function bytes(b64) {
  const s = atob(b64);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}
export function rockGeometries(list = DATA.rocks) {
  return list.map((d) => {
    const n = d.count;
    const pq = new Int16Array(bytes(d.pos).buffer);
    const pos = new Float32Array(n * 3);
    // centre on x/z, keep the base: normalise to a unit boulder sitting a little sunk
    const cx = (d.min[0] + d.max[0]) / 2, cz = (d.min[2] + d.max[2]) / 2, h = d.max[1] - d.min[1];
    const sc = 2 / Math.max(d.max[0] - d.min[0], d.max[2] - d.min[2]);
    for (let i = 0; i < n; i++) {
      const x = d.min[0] + (pq[i * 3] + 32768) / 65535 * (d.max[0] - d.min[0]);
      const y = d.min[1] + (pq[i * 3 + 1] + 32768) / 65535 * h;
      const z = d.min[2] + (pq[i * 3 + 2] + 32768) / 65535 * (d.max[2] - d.min[2]);
      pos[i * 3] = (x - cx) * sc; pos[i * 3 + 1] = (y - d.min[1] - h * 0.18) * sc; pos[i * 3 + 2] = (z - cz) * sc;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bytes(d.nrm).buffer), 3, true));
    g.setAttribute('ac', new THREE.BufferAttribute(bytes(d.ac), 4, true));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(bytes(d.index).buffer), 1));
    g.computeBoundingSphere();
    return g;
  });
}

export function heroRockGeometries() { return rockGeometries(DATA.heroes); }

export function rockMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...U },
    vertexShader: GLSL_COMMON + /* glsl */`
      attribute vec4 ac;
      varying vec3 vW; varying vec3 vN; varying vec4 vAC; varying vec3 vO;
      void main() {
        mat4 m = modelMatrix * instanceMatrix;
        vec4 w = m * vec4(position, 1.0);
        vW = w.xyz; vN = normalize(mat3(m) * normal); vAC = ac;
        vO = position + vec3(m[3][0], m[3][1], m[3][2]) * 0.37;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: GLSL_FRAG + /* glsl */`
      varying vec3 vW; varying vec3 vN; varying vec4 vAC; varying vec3 vO;
      void main() {
        SHADOW_OUT
        vec3 n0 = normalize(vN);
        float camD = length(vW - uCamPos);
        float near = 1.0 - smoothstep(30.0, 90.0, camD);
        vec4 r1, r2;
        vec3 n = triDetail(uRockTex, vW, n0, 0.35, 0.85, r1);
        n = triDetail(uRockTex, vW * 1.0 + 7.1, n, 1.3, 0.6 * near, r2);
        float ao = vAC.x, conv = vAC.y;
        float hgt = r1.b * 0.6 + r2.b * 0.4;
        float crack = max(r1.a, r2.a * near);
        float y = vW.y;
        // rock tone by depth: warm grey sandstone on the shelf, slate, then dark basalt
        vec3 alb = mix(vec3(0.20, 0.18, 0.15), vec3(0.11, 0.12, 0.13), smoothstep(-60.0, -150.0, y));
        alb = mix(alb, vec3(0.05, 0.045, 0.045), smoothstep(-200.0, -300.0, y));
        vec4 big = texture2D(uNoiseTex, vO.xz * 0.11 + vO.y * 0.05);
        alb *= 0.75 + 0.5 * big.r;
        alb *= (0.7 + 0.5 * hgt) * (1.0 - crack * 0.6);
        // worn edges paler, hollows darker
        alb *= 0.8 + 0.45 * conv;
        // bedding: each layer its own tone and grain, thin dark partings between them
        float sc = vAC.z * 21.0 - 10.5 + (r1.b - 0.5) * 0.25;
        float li = floor(sc), lf = fract(sc);
        float lh = fract(sin(li * 12.9898) * 43758.5453);
        alb *= mix(vec3(0.7, 0.76, 0.84), vec3(1.25, 1.1, 0.9), lh) * (0.8 + 0.4 * fract(lh * 7.3));
        float wpart = fwidth(sc) * 1.5 + 0.03;
        float parting = 1.0 - smoothstep(0.0, wpart, min(lf, 1.0 - lf));
        alb *= 1.0 - parting * 0.6 * near;
        // cracks: dark, damp, and full of silt at the bottom
        float crk = smoothstep(0.08, 0.45, vAC.w);
        alb *= 1.0 - crk * 0.7;
        // what grows and settles on top
        float up = smoothstep(0.35, 0.85, n0.y + (big.g - 0.5) * 0.5);
        if (y > -75.0) {
          // shelf: pink coralline crust and green turf algae, more on the tops
          // (dull and patchy: the camera's white balance on the shelf lifts reds)
          float cor = smoothstep(0.52, 0.64, big.b + (r2.b - 0.5) * 0.4) * (1.0 - up * 0.6);
          alb = mix(alb, vec3(0.32, 0.19, 0.19) * (0.8 + 0.4 * r2.b), cor * 0.6);
          float turf = up * smoothstep(0.35, 0.55, big.a + (r1.b - 0.5) * 0.5);
          alb = mix(alb, vec3(0.13, 0.14, 0.07) * (0.7 + 0.6 * r2.b), turf * 0.85 * (1.0 - crk));
          // encrusting sponge, orange and lemon, in patches on the shaded flanks
          vec4 e4 = texture2D(uNoiseTex, vO.xz * 1.3 + vO.y * 0.9 + 0.5);
          float spg = smoothstep(0.7, 0.76, e4.r * 0.7 + r2.b * 0.3) * (1.0 - up) * (1.0 - crk);
          alb = mix(alb, mix(vec3(0.55, 0.22, 0.05), vec3(0.6, 0.45, 0.1), e4.g), spg * 0.8);
          // white bryozoan lace and barnacle scatter on the ledges
          float lace = smoothstep(0.55, 0.62, r2.a + e4.b * 0.3) * smoothstep(0.2, 0.6, conv) * (1.0 - spg) * (1.0 - crk);
          alb = mix(alb, vec3(0.6, 0.6, 0.56), lace * 0.45 * near);
          // thicker growth on top: turf thickens toward the crown
          alb = mix(alb, vec3(0.1, 0.11, 0.05), up * smoothstep(0.6, 0.95, n0.y) * 0.4 * (1.0 - crk));
          // and a film of fine silt caught in the turf on the flattest tops
          float silt = smoothstep(0.8, 0.97, n0.y) * smoothstep(0.35, 0.65, hgt + big.r * 0.5);
          alb = mix(alb, vec3(0.3, 0.28, 0.24), silt * 0.55);
          alb *= 1.0 - crk * 0.5;
        } else {
          // deeper: a pale dust of silt on every upward face
          float silt = up * smoothstep(0.3, 0.6, hgt + big.a * 0.4);
          alb = mix(alb, vec3(0.25, 0.25, 0.23), silt * 0.8);
        }
        vec3 V = normalize(uCamPos - vW);
        float shd = sunShadow(vW, n0);
        vec3 col = shadeAllS(vW, n, V, alb, 0.75, 0.0, ao * (0.6 + 0.4 * hgt) * (1.0 - crk * 0.6), 1.0, shd);
        gl_FragColor = vec4(finalize(water(col, vW)), 1.0);
      }`,
  });
}
