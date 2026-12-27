// Outside the window: an ocean world with ice caps and moving cloud bands, its atmosphere, stars, and the
// silhouettes of the station's own trusses.

import * as THREE from 'three';
import { makePlanet } from './textures.js';
import { KitBuilder, bevelBox } from './kit.js';
import { U } from './shaderlib.js';

export class Sky {
  constructor(view) { this.view = view; this.group = new THREE.Group(); }

  build(kitMat) {
    const tex = makePlanet(this.view.renderer);
    const sunDir = new THREE.Vector3(0.9, 0.3, 0.15).normalize();
    const center = new THREE.Vector3(60, -262, -700);
    const R = 520;
    const pm = new THREE.ShaderMaterial({
      uniforms: { tPlanet: { value: tex }, uSun: { value: sunDir }, uTime: U.uTime, uCenter: { value: center } },
      vertexShader: /* glsl */`
        varying vec3 vN; varying vec3 vW; varying vec2 vUv;
        void main() { vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vUv = uv; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */`
        uniform sampler2D tPlanet; uniform vec3 uSun; uniform float uTime;
        varying vec3 vN; varying vec3 vW; varying vec2 vUv;
        void main() {
          vec3 n = normalize(vN);
          vec3 v = normalize(cameraPosition - vW);
          vec2 uv = vUv + vec2(uTime * 0.0008, 0.0);
          vec4 g = texture2D(tPlanet, uv);
          float clouds = texture2D(tPlanet, uv * vec2(1.0, 1.0) + vec2(uTime * 0.0016, 0.0)).a;
          float shadow = texture2D(tPlanet, uv + vec2(uTime * 0.0016 - 0.004, 0.003)).a;
          float ndl = dot(n, uSun);
          float day = smoothstep(-0.12, 0.25, ndl);
          vec3 surf = g.rgb * (1.0 - shadow * 0.55);
          // ocean glint
          float water = 1.0 - smoothstep(0.1, 0.2, g.g - g.b * 0.6);
          vec3 h = normalize(uSun + v);
          float spec = pow(max(dot(n, h), 0.0), 60.0) * water * 1.6;
          vec3 col = surf * max(ndl, 0.0) * 1.5 + vec3(1.0, 0.92, 0.8) * spec * day * 0.7;
          col = mix(col, vec3(0.9, 0.94, 1.0) * (max(ndl, 0.0) * 1.35 + 0.012), clouds * 0.9);
          // terminator glow and night side
          float term = exp(-pow(ndl * 6.0, 2.0));
          col += vec3(1.0, 0.45, 0.2) * term * 0.12 * (1.0 - clouds * 0.5);
          col += vec3(0.02, 0.05, 0.11) * (1.0 - day);
          // atmosphere toward the limb
          float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
          col = mix(col, vec3(0.25, 0.5, 1.0) * (0.08 + day * 0.9), rim * 0.7);
          gl_FragColor = vec4(col, 1.0);
        }`,
      depthWrite: true,
    });
    const planet = new THREE.Mesh(new THREE.SphereGeometry(R, 96, 64), pm);
    planet.position.copy(center);
    planet.rotation.set(0.35, 0.8, 0.22);
    this.group.add(planet);
    // atmosphere shell
    const am = new THREE.ShaderMaterial({
      uniforms: { uSun: { value: sunDir } },
      vertexShader: /* glsl */`
        varying vec3 vN; varying vec3 vW;
        void main() { vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */`
        uniform vec3 uSun; varying vec3 vN; varying vec3 vW;
        void main() {
          vec3 n = normalize(vN); vec3 v = normalize(cameraPosition - vW);
          float f = dot(n, v);
          float glow = pow(clamp(1.0 + f * 1.0, 0.0, 1.0), 6.0);
          float lit = smoothstep(-0.3, 0.4, dot(-n, uSun) * -1.0);
          vec3 c = mix(vec3(0.12, 0.3, 0.8), vec3(0.5, 0.8, 1.4), lit);
          gl_FragColor = vec4(c * glow * (0.3 + lit * 1.3), 1.0);
        }`,
      side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const atmo = new THREE.Mesh(new THREE.SphereGeometry(R * 1.045, 96, 48), am);
    atmo.position.copy(center);
    this.group.add(atmo);

    // stars
    const n = 1400, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    let s = 7;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < n; i++) {
      const z = rnd() * 2 - 1, a = rnd() * Math.PI * 2, r = Math.sqrt(1 - z * z);
      let dx = r * Math.cos(a), dy = z, dz = r * Math.sin(a);
      if (dz > 0.2) dz = -dz; // keep them on the window side mostly
      pos[i * 3] = dx * 1000; pos[i * 3 + 1] = dy * 1000; pos[i * 3 + 2] = dz * 1000;
      const b = 0.4 + Math.pow(rnd(), 4) * 3.5, warm = rnd();
      col[i * 3] = b * (0.8 + warm * 0.3); col[i * 3 + 1] = b * 0.9; col[i * 3 + 2] = b * (1.1 - warm * 0.3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const stars = new THREE.Points(sg, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, depthWrite: false }));
    stars.renderOrder = -2;
    this.group.add(stars);

    // the station outside: dark trusses against the planet
    const kb = new KitBuilder();
    const beam = bevelBox(1.2, 1.2, 140, 0.1);
    kb.add(beam, 2, { p: [-30, 4, -95], r: [0, 0.9, 0.1] });
    kb.add(beam, 2, { p: [40, 28, -120], r: [0.1, -0.6, 0.0] });
    kb.add(bevelBox(0.6, 60, 0.6, 0.05), 2, { p: [26, 10, -70] });
    kb.add(bevelBox(0.6, 60, 0.6, 0.05), 2, { p: [31, 10, -70] });
    for (let y = -16; y < 40; y += 5) kb.add(bevelBox(5.2, 0.35, 0.35, 0.03), 0, { p: [28.5, y, -70], r: [0, 0, y % 10 === 0 ? 0.7 : -0.7] });
    kb.add(bevelBox(16, 3, 8, 0.2), 0, { p: [-50, -12, -150], r: [0.2, 0.5, 0] });
    const truss = new THREE.Mesh(kb.build(), kitMat);
    this.group.add(truss);
    this.view.scene.add(this.group);
  }
}
