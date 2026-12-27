// Cascaded sun shadows. Cascade 1 is a wide map over the whole fight (the Warden, the court, the ruins);
// cascade 0 is a tight, sharp map that follows the knight and holds him, the mosslings and the stone near
// them. Maps are snapped to their texel grid so shadows do not crawl as the camera moves.
import * as THREE from 'three';
import { U } from './look.js';

export const LAYER_SH0 = 2;
export const LAYER_SH1 = 3;

const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _c = new THREE.Vector3();
const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

function makeMap(size) {
  const dt = new THREE.DepthTexture(size, size);
  dt.type = THREE.UnsignedIntType;
  dt.compareFunction = THREE.LessEqualCompare;
  dt.minFilter = THREE.LinearFilter;
  dt.magFilter = THREE.LinearFilter;
  const rt = new THREE.WebGLRenderTarget(size, size, { depthTexture: dt, depthBuffer: true, stencilBuffer: false, type: THREE.UnsignedByteType, generateMipmaps: false });
  return rt;
}

export class Shadows {
  constructor(renderer, q) {
    this.r = renderer;
    this.q = q;
    this.on = true;
    const s1 = q.phone ? 2048 : 3072;
    this.c1 = { rt: makeMap(s1), cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 900), half: 120, size: s1, dist: 420, layer: LAYER_SH1 };
    this.c1.cam.layers.set(LAYER_SH1);
    if (!q.phone) {
      this.c0 = { rt: makeMap(2048), cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 200), half: 9, size: 2048, dist: 90, layer: LAYER_SH0 };
      this.c0.cam.layers.set(LAYER_SH0);
    }
    this.depthMat = new THREE.MeshDepthMaterial();
    this.depthMat.side = THREE.DoubleSide;
    this.casters = [];
    U.uSh1.value = this.c1.rt.depthTexture;
    U.uSh0.value = this.c0 ? this.c0.rt.depthTexture : this.c1.rt.depthTexture;
    U.uShOn.value = this.c0 ? 2 : 1;
  }

  // obj casts into cascade 0 (near the knight), 1 (wide) or both; depthMat for cut out cards
  add(obj, near, far, depthMat) {
    obj.traverse((o) => {
      if (!o.isMesh) return;
      if (near && this.c0) o.layers.enable(LAYER_SH0);
      if (far || (near && !this.c0)) o.layers.enable(LAYER_SH1);
      if (depthMat) o.userData.depthMat = depthMat;
      // (a mesh listed twice would be swapped to its depth material twice, and the second save would
      // keep the depth material on it for the main pass: leaf crowns drawn flat white)
      if (!this.casters.includes(o)) this.casters.push(o);
    });
  }

  fit(c, center) {
    const dir = U.uSunDir.value;
    const cam = c.cam;
    const half = c.half;
    // light basis
    _y.set(0, 1, 0);
    _x.crossVectors(_y, dir).normalize();
    _y.crossVectors(dir, _x).normalize();
    const texel = (2 * half) / c.size;
    const px = Math.round(center.dot(_x) / texel) * texel;
    const py = Math.round(center.dot(_y) / texel) * texel;
    const pz = center.dot(dir);
    _c.copy(_x).multiplyScalar(px).addScaledVector(_y, py).addScaledVector(dir, pz);
    cam.left = -half; cam.right = half; cam.top = half; cam.bottom = -half;
    cam.near = 1; cam.far = c.dist * 2;
    cam.position.copy(_c).addScaledVector(dir, c.dist);
    cam.up.copy(_y);
    cam.lookAt(_c);
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();
    c.matrix = c.matrix || new THREE.Matrix4();
    c.matrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).premultiply(BIAS);
    c.texel = texel;
  }

  render(scene, nearCenter, farCenter, simTime = 0) {
    if (!this.on) return;
    const r = this.r;
    const saved = [];
    for (const o of this.casters) {
      saved.push(o.material);
      o.material = o.userData.depthMat || this.depthMat;
    }
    const bg = scene.background;
    scene.background = null;
    const ac = r.autoClear;
    r.autoClear = false;
    // the wide map changes slowly (the giant's sway, the court): it is redrawn every other frame, the
    // sharp one round the knight every frame
    this.frame = (this.frame || 0) + 1;
    for (const c of [this.c1, this.c0]) {
      if (!c) continue;
      if (c === this.c1 && this.c0 && this.c1.matrix && (this.frame & 1)) {
        // skip only between two consecutive sixtieths of play; a jump in time or place redraws it
        const dt = simTime - this.c1.t;
        if (dt >= 0 && dt < 0.034 && this.c1.at.distanceToSquared(farCenter) < 1) continue;
      }
      if (c === this.c1) { this.c1.t = simTime; (this.c1.at = this.c1.at || new THREE.Vector3()).copy(farCenter); }
      this.fit(c, c === this.c0 ? nearCenter : farCenter);
      r.setRenderTarget(c.rt);
      r.clear(false, true, false);
      r.render(scene, c.cam);
    }
    r.autoClear = ac;
    r.setRenderTarget(null);
    scene.background = bg;
    for (let i = 0; i < this.casters.length; i++) this.casters[i].material = saved[i];
    U.uShM1.value.copy(this.c1.matrix);
    U.uShInfo.value.y = 1 / this.c1.size;
    U.uShInfo.value.w = this.c1.texel;
    U.uShDZ.value.y = 1 / (this.c1.cam.far - this.c1.cam.near);
    if (this.c0) {
      U.uShM0.value.copy(this.c0.matrix);
      U.uShInfo.value.x = 1 / this.c0.size;
      U.uShInfo.value.z = this.c0.texel;
      U.uShDZ.value.x = 1 / (this.c0.cam.far - this.c0.cam.near);
    }
  }
}
