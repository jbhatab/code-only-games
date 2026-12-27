// Shadow maps written for this hall. Three lights cast:
//   the casting pit: a single pass paraboloid map of the upper hemisphere seen from just above the slag, filtered as
//     a soft area light (PCSS) in the receivers;
//   the turbine shaft: an orthographic map along the star's direction through the fan (crisp);
//   the planet window: an orthographic map along the cold window light (soft).
// Casters are proxies that share the real geometry and instance buffers, drawn with a depth only material.
// Big static casters are tessellated so the curved paraboloid projection stays close to the true shape.

import * as THREE from 'three';
import { U } from './shaderlib.js';

const PARA_VS = /* glsl */`
uniform vec3 uLightPos; uniform float uFar; uniform float uScale;
void main() {
  vec4 wp = modelMatrix *
#ifdef USE_INSTANCING
    instanceMatrix *
#endif
    vec4(position, 1.0);
  vec3 v = wp.xyz - uLightPos;
  float d = length(v);
  vec3 dir = v / max(d, 1e-4);
  vec2 p = dir.xz / (1.0 + max(dir.y, -0.8));
  gl_Position = vec4(p * uScale, clamp(d / uFar, 0.0, 1.0) * 2.0 - 1.0, 1.0);
}`;
const ORTHO_VS = /* glsl */`
void main() {
  vec4 wp = modelMatrix *
#ifdef USE_INSTANCING
    instanceMatrix *
#endif
    vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const FS = /* glsl */`void main() { gl_FragColor = vec4(1.0); }`;

// split every triangle until no edge is longer than maxLen (position only, non indexed)
export function tessellate(geo, maxLen) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const P = g.attributes.position.array;
  const out = [];
  const L2 = maxLen * maxLen;
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const stack = [];
  for (let i = 0; i < P.length; i += 9) stack.push([[P[i], P[i + 1], P[i + 2]], [P[i + 3], P[i + 4], P[i + 5]], [P[i + 6], P[i + 7], P[i + 8]]]);
  let guard = 0;
  while (stack.length && guard++ < 400000) {
    const [a, b, c] = stack.pop();
    const ab = d2(a, b), bc = d2(b, c), ca = d2(c, a);
    const m = Math.max(ab, bc, ca);
    if (m <= L2) { out.push(...a, ...b, ...c); continue; }
    if (m === ab) { const k = mid(a, b); stack.push([a, k, c], [k, b, c]); }
    else if (m === bc) { const k = mid(b, c); stack.push([a, b, k], [a, k, c]); }
    else { const k = mid(c, a); stack.push([a, b, k], [k, b, c]); }
  }
  const ng = new THREE.BufferGeometry();
  ng.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  ng.computeBoundingSphere();
  return ng;
}

function depthRT(size) {
  const dt = new THREE.DepthTexture(size, size, THREE.FloatType);
  dt.minFilter = THREE.NearestFilter; dt.magFilter = THREE.NearestFilter;
  const rt = new THREE.WebGLRenderTarget(size, size, { depthBuffer: true, depthTexture: dt, type: THREE.UnsignedByteType, generateMipmaps: false });
  return rt;
}

// a full screen pass that copies a cached depth map back into the bound depth buffer
const RESTORE_VS = /* glsl */`varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const RESTORE_FS = /* glsl */`uniform sampler2D tDepth; varying vec2 vUv; void main() { gl_FragDepth = texture2D(tDepth, vUv).r; gl_FragColor = vec4(1.0); }`;

// Static casters (the hall) are drawn once into a cached map per light. Each frame the cache is copied back and only
// the live casters (movers, the fan, the machines) are drawn on top: standard cached shadow maps.
export class Shadows {
  constructor(view, opts) {
    this.view = view; this.opts = opts;
    this.pitScene = new THREE.Scene(); this.pitScene.matrixWorldAutoUpdate = false;
    this.orthoScene = new THREE.Scene(); this.orthoScene.matrixWorldAutoUpdate = false;
    this.staticPit = new THREE.Scene(); this.staticPit.matrixWorldAutoUpdate = false;
    this.staticOrtho = new THREE.Scene(); this.staticOrtho.matrixWorldAutoUpdate = false;
    this.links = []; // {proxy, src}
    const ps = opts.pitSize, fs = opts.fanSize, ws = opts.winSize, ts = opts.topSize || 1024;
    this.maps = [];
    this.paraMat = new THREE.ShaderMaterial({
      vertexShader: PARA_VS, fragmentShader: FS, side: THREE.DoubleSide, colorWrite: false,
      uniforms: { uLightPos: U.uPitPos, uFar: U.uPitFar, uScale: U.uPitScale },
    });
    this.orthoMat = new THREE.ShaderMaterial({ vertexShader: ORTHO_VS, fragmentShader: FS, side: THREE.DoubleSide, colorWrite: false });
    this.restoreMat = new THREE.ShaderMaterial({
      vertexShader: RESTORE_VS, fragmentShader: RESTORE_FS, uniforms: { tDepth: { value: null } },
      depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth, colorWrite: false,
    });
    this.restoreScene = new THREE.Scene();
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.restoreMat);
    quad.frustumCulled = false;
    this.restoreScene.add(quad);
    this.dummyCam = new THREE.Camera();
    // the turbine shaft: the star shines down the shaft through the fan
    const fanDir = U.uFanDir.value;
    this.fanCam = new THREE.OrthographicCamera(-9.5, 9.5, 9.5, -9.5, 0.5, 60);
    const axisAt = (y) => new THREE.Vector3(U.uFanPos.value.x + fanDir.x / fanDir.y * (y - U.uFanPos.value.y), y, U.uFanPos.value.z + fanDir.z / fanDir.y * (y - U.uFanPos.value.y));
    const c = axisAt(3.0);
    this.fanCam.position.copy(c).addScaledVector(fanDir, -30);
    this.fanCam.up.set(0, 0, 1);
    this.fanCam.lookAt(c);
    // the window: cold light from the north, covering the hall
    const wd = U.uWinDir.value;
    this.winCam = new THREE.OrthographicCamera(-24, 24, 13, -13, 1, 90);
    const wc = new THREE.Vector3(0, 6, 2);
    this.winCam.position.copy(wc).addScaledVector(wd, -40);
    this.winCam.up.set(0, 1, 0);
    this.winCam.lookAt(wc);
    // overhead: a top down map that shadows the high bay lamps and the sky fill (soft, sized by height above the blocker)
    this.topCam = new THREE.OrthographicCamera(-23, 23, 23, -23, 0.1, 24);
    this.topCam.position.set(0, 14.2, 0);
    this.topCam.up.set(0, 0, -1);
    this.topCam.lookAt(0, 0, 0);
    const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    const mk = (size, cam, M, para) => {
      if (cam) { cam.updateMatrixWorld(true); cam.updateProjectionMatrix(); if (M) M.copy(bias).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse); }
      const m = { rt: depthRT(size), cache: depthRT(size), cam: cam || this.dummyCam, para };
      this.maps.push(m);
      return m;
    };
    this.pit = mk(ps, null, null, true);
    this.fan = mk(fs, this.fanCam, U.uFanShadowM.value, false);
    this.win = ws ? mk(ws, this.winCam, U.uWinShadowM.value, false) : null;
    this.top = mk(ts, this.topCam, U.uTopShadowM.value, false);
    this.pitRT = this.pit.rt; this.fanRT = this.fan.rt; this.winRT = this.win && this.win.rt; this.topRT = this.top.rt;
    U.tPitShadow.value = this.pitRT.depthTexture;
    U.tFanShadow.value = this.fanRT.depthTexture;
    U.tWinShadow.value = this.winRT ? this.winRT.depthTexture : this.fanRT.depthTexture;
    U.tTopShadow.value = this.topRT.depthTexture;
    U.uPitShadowTexel.value = 1 / ps;
    U.uFanShadowTexel.value = 1 / fs;
    U.uWinShadowTexel.value = 1 / (ws || fs);
    U.uTopShadowTexel.value = 1 / ts;
    U.uShadowsOn.value = 1;
    this.dirty = true;
  }

  // a static caster (world space geometry, never moves): tessellated for the paraboloid, plain for the others
  addStatic(geo, maxLen = 1.6) {
    const t = tessellate(geo, maxLen);
    const a = new THREE.Mesh(t, this.paraMat);
    const b = new THREE.Mesh(geo, this.orthoMat);
    for (const m of [a, b]) { m.matrixAutoUpdate = false; m.frustumCulled = false; }
    this.staticPit.add(a); this.staticOrtho.add(b);
    this.dirty = true;
  }

  // proxies for a live mesh: share geometry (and instance matrices); follow its transform, count and visibility
  addLive(src, geo, maxLen, pitOnly = false) {
    const pg = maxLen ? tessellate(src.geometry, maxLen) : (geo || src.geometry);
    const og = geo || src.geometry;
    const targets = pitOnly ? [[pg, this.pitScene]] : [[pg, this.pitScene], [og, this.orthoScene]];
    for (const [g, sc] of targets) {
      let proxy;
      if (src.isInstancedMesh) {
        proxy = new THREE.InstancedMesh(g, this.paraMat, src.instanceMatrix.count);
        proxy.instanceMatrix = src.instanceMatrix;
        proxy.count = src.count;
      } else proxy = new THREE.Mesh(g, this.paraMat);
      proxy.matrixAutoUpdate = false; proxy.frustumCulled = false;
      sc.add(proxy);
      this.links.push({ proxy, src });
    }
  }

  sync() {
    for (const L of this.links) {
      const s = L.src, p = L.proxy;
      let vis = s.visible;
      for (let o = s.parent; o && vis; o = o.parent) vis = o.visible;
      p.visible = vis;
      if (!vis) continue;
      if (s.isInstancedMesh) p.count = s.count;
      L.tris = (p.geometry.index ? p.geometry.index.count : p.geometry.attributes.position.count) / 3 * (p.isInstancedMesh ? p.count : 1);
      s.updateWorldMatrix(true, false);
      p.matrixWorld.copy(s.matrixWorld);
    }
  }

  render(r) {
    const prevT = r.getRenderTarget();
    if (this.dirty) {
      // bake the hall into the caches once
      for (const m of this.maps) {
        const sc = m.para ? this.staticPit : this.staticOrtho;
        sc.overrideMaterial = m.para ? this.paraMat : this.orthoMat;
        r.setRenderTarget(m.cache);
        r.clear(false, true, false);
        r.render(sc, m.cam);
        sc.overrideMaterial = null;
      }
      this.dirty = false;
    }
    this.sync();
    const gl = r.getContext();
    for (const m of this.maps) {
      // copy the cached hall into this frame's map (a GPU depth blit), then draw what moves
      r.setRenderTarget(m.rt);
      const src = r.properties.get(m.cache).__webglFramebuffer, dst = r.properties.get(m.rt).__webglFramebuffer;
      r.state.bindFramebuffer(gl.READ_FRAMEBUFFER, src);
      r.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst);
      gl.blitFramebuffer(0, 0, m.rt.width, m.rt.height, 0, 0, m.rt.width, m.rt.height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
      r.state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      r.setRenderTarget(m.rt);
      const sc = m.para ? this.pitScene : this.orthoScene;
      sc.overrideMaterial = m.para ? this.paraMat : this.orthoMat;
      const t0 = r.info.render.triangles;
      r.render(sc, m.cam);
      m.tris = r.info.render.triangles - t0;
      sc.overrideMaterial = null;
    }
    r.setRenderTarget(prevT);
  }
}
