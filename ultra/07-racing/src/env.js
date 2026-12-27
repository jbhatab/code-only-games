// Image based light. A small cube map is rendered from the live sky, a ground
// lit by the same sun and sky, and a ring of far ridges (or a tree line in the
// forest), then prefiltered by three's PMREM. Every physical material in the
// scene takes its ambient light and its reflections from it, so the land, the
// road and the cars all sit in the same light as the sky you see.
import * as THREE from 'three';
import { atmo } from './atmo.js';
import { landColor } from './terrain.js';
import { heightAt, baseHeight, biomeCoord } from './world.js';

const tmp = new THREE.Color(), alb = new THREE.Color(), sky = new THREE.Color(), rock = new THREE.Color(), fill = new THREE.Color(), lit = new THREE.Color(), f2 = new THREE.Color(), grey = new THREE.Color();
const hp = { s: 0, d: 0, roadW: 0 };

export class Env {
  constructor(renderer, skyMesh, q) {
    this.r = renderer;
    this.q = q;
    const size = q.envSize;
    this.rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
    this.cubeCam = new THREE.CubeCamera(0.5, 6000, this.rt);
    this.scene = new THREE.Scene();
    // the same sky material the player sees
    this.sky = new THREE.Mesh(skyMesh.geometry, skyMesh.material);
    this.sky.scale.setScalar(5000);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);
    // ground: a wide disc a little below the eye
    this.groundMat = new THREE.MeshBasicMaterial({ color: 0x404040, fog: false });
    this.ground = new THREE.Mesh(new THREE.CircleGeometry(3000, 48), this.groundMat);
    this.ground.rotation.x = -Math.PI / 2;
    this.scene.add(this.ground);
    // a ring of far ridges, lit on the sun side, so reflections have a horizon
    const N = 160, rp = [], ri = [], rc = [];
    for (let k = 0; k <= N; k++) {
      const a = (k / N) * Math.PI * 2;
      const h = 0.025 + 0.05 * Math.abs(Math.sin(a * 3.0 + 0.6)) * (0.5 + 0.5 * Math.sin(a * 7.0 + 1.1)) + 0.02 * Math.abs(Math.sin(a * 17.0)) + 0.008 * Math.sin(a * 41.0);
      const x = Math.sin(a), z = Math.cos(a);
      rp.push(x, -0.05, z, x, h, z);
      rc.push(1, 1);
      if (k < N) { const b = k * 2; ri.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
    rg.setIndex(ri);
    this.ridgeMat = new THREE.ShaderMaterial({
      uniforms: { uSun: atmo.u.uSunDir, uLit: { value: new THREE.Color() }, uShade: { value: new THREE.Color() }, uTop: { value: new THREE.Color() } },
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform vec3 uSun, uLit, uShade, uTop; varying vec3 vP;
        void main(){ vec2 d = normalize(vP.xz); float k = max(dot(d, normalize(uSun.xz + 1e-4)), 0.0);
        vec3 c = mix(uShade, uLit, k * k); c = mix(c, uTop, smoothstep(0.0, 0.09, vP.y) * 0.6); gl_FragColor = vec4(c, 1.0); }`,
      side: THREE.DoubleSide,
    });
    this.ridge = new THREE.Mesh(rg, this.ridgeMat);
    this.ridge.scale.set(2500, 2500, 2500);
    this.ridge.frustumCulled = false;
    this.scene.add(this.ridge);
    // in the canyon the horizon is two tall walls: the one facing the sun glows, the other stands in blue sky
    // fill; seen from the floor they hide the warm low sky, so the shade is lit from the blue zenith
    {
      const M = 96, wp = [], wi = [];
      for (let k = 0; k <= M; k++) {
        const a = (k / M) * Math.PI * 2;
        const x = Math.sin(a), z = Math.cos(a);
        const h = 0.95 + 0.2 * Math.sin(a * 5.0 + 0.4) + 0.08 * Math.sin(a * 13.0);
        wp.push(x, -0.05, z, x, h, z);
        if (k < M) { const b = k * 2; wi.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
      }
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
      wg.setIndex(wi);
      this.wallMat = new THREE.ShaderMaterial({
        uniforms: { uSun: atmo.u.uSunDir, uLit: { value: new THREE.Color() }, uShade: { value: new THREE.Color() } },
        vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `uniform vec3 uSun, uLit, uShade; varying vec3 vP;
          void main(){ vec2 d = normalize(vP.xz); float k = max(dot(d, -normalize(uSun.xz + 1e-4)), 0.0);
          vec3 c = mix(uShade, uLit, smoothstep(0.1, 0.8, k) * smoothstep(0.0, 0.25, vP.y + 0.05));
          gl_FragColor = vec4(c, 1.0); }`,
        side: THREE.DoubleSide,
      });
      this.walls = new THREE.Mesh(wg, this.wallMat);
      this.walls.scale.set(120, 120, 120);
      this.walls.frustumCulled = false;
      this.walls.visible = false;
      this.scene.add(this.walls);
    }
    this.texture = this.rt.texture;
    this.lastS = -1e9; this.lastT = -1e9; this.lastFlash = 0;
    this.count = 0;
  }

  // ambient sky radiance, roughly the average of the dome
  skyAverage(out) {
    out.copy(atmo.u.uZenith.value).multiplyScalar(0.55).add(tmp.copy(atmo.u.uHorizon.value).multiplyScalar(0.45));
    return out;
  }

  update(camPos, s, time, force) {
    const every = this.q.phone ? 1.5 : 0.35;
    const flash = atmo.flash;
    if (!force && Math.abs(s - this.lastS) < 12 && time - this.lastT < every && Math.abs(flash - this.lastFlash) < 0.15) return false;
    this.lastS = s; this.lastT = time; this.lastFlash = flash;
    // what the ground near here is made of
    const h = heightAt(camPos.x, camPos.z, hp);
    landColor(camPos.x, camPos.z, h, 0.98, 0, 99, alb);
    const sd = atmo.u.uSunDir.value;
    this.skyAverage(sky);
    const sunE = atmo.lightI * Math.max(0.0, atmo.lightDir.y);
    tmp.copy(atmo.lightColor).multiplyScalar(sunE / Math.PI).add(sky);
    this.groundMat.color.copy(alb).multiply(tmp);
    this.groundMat.color.r += flash * 0.05; this.groundMat.color.g += flash * 0.055; this.groundMat.color.b += flash * 0.07;
    // ridges: far land seen through haze
    const fog = atmo.fogColor;
    this.ridgeMat.uniforms.uShade.value.copy(alb).multiply(sky).lerp(fog, 0.55);
    this.ridgeMat.uniforms.uLit.value.copy(alb).multiply(tmp).lerp(fog, 0.45);
    const bc = biomeCoord(baseHeight(camPos.x, camPos.z));
    // in the forest the ring is a dark tree line that stands taller
    const forest = Math.max(0, Math.min(1, (bc - 1.5) * 2)) * (1 - Math.max(0, Math.min(1, (bc - 3.1) * 2)));
    this.ridge.scale.y = 2500 * (1 + forest * 1.6);
    this.ridgeMat.uniforms.uTop.value.copy(fog);
    if (forest > 0) {
      this.ridgeMat.uniforms.uShade.value.lerp(tmp.setRGB(0.012, 0.02, 0.016).multiply(sky).multiplyScalar(8), forest * 0.7);
    }
    // canyon walls in the light
    const canyon = Math.max(0, Math.min(1, (s - 2150) / 300)) * (1 - Math.max(0, Math.min(1, (s - 3800) / 250)));
    this.walls.visible = canyon > 0.02;
    if (canyon > 0.02) {
      rock.setRGB(0.36, 0.17, 0.1);
      // the wall facing the sun takes it on the upper half only (the far rim shades its foot)
      lit.copy(atmo.lightColor).multiplyScalar(atmo.lightI * 0.3 / Math.PI * Math.min(1, Math.max(0, (atmo.sunElev + 1) / 3))).add(atmo.u.uZenith.value).multiply(rock);
      this.wallMat.uniforms.uLit.value.copy(lit).multiplyScalar(canyon).add(fill.copy(this.ridgeMat.uniforms.uShade.value).multiplyScalar(1 - canyon));
      // the shaded wall sees the blue zenith and only a trace of the glowing wall across
      this.wallMat.uniforms.uShade.value.copy(rock).lerp(grey.setRGB(0.22, 0.22, 0.22), 0.5).multiply(fill.copy(atmo.u.uZenith.value).multiplyScalar(1.6)).add(f2.copy(lit).multiplyScalar(0.1)).multiplyScalar(canyon)
        .add(fill.copy(this.ridgeMat.uniforms.uShade.value).multiplyScalar(1 - canyon));
      // the floor between the walls lies in their shadow, lit by the slot of sky
      this.groundMat.color.copy(alb).multiply(fill.copy(atmo.lightColor).multiplyScalar(sunE / Math.PI * (1 - 0.8 * canyon)).add(atmo.u.uZenith.value).add(f2.copy(lit).multiplyScalar(0.1)));
    }
    this.walls.position.set(camPos.x, camPos.y - 3, camPos.z);
    this.sky.position.copy(camPos);
    this.ground.position.set(camPos.x, camPos.y - 1.6, camPos.z);
    this.ridge.position.set(camPos.x, camPos.y - 40, camPos.z);
    this.cubeCam.position.copy(camPos);
    this.cubeCam.update(this.r, this.scene);
    this.rt.texture.needsPMREMUpdate = true;
    this.count++;
    void sd;
    return true;
  }
}
