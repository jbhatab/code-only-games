// The diver's arms. The gloves are modelled on each gun's grips (blender/viewmodels.py); here the left glove travels
// during reloads and both sleeves reach from shoulder anchors below the camera to the wrists with two bone IK.

import * as THREE from 'three';
import { ik2, segQuat } from '../sim/rig.js';
import { clamp, smooth } from '../core/util.js';
import { partGeo } from './viewmodel.js';

const T6 = [0, 0, 0, 0, 0, 0];
const QA = new Float32Array(4);
const L1 = 0.3, L2 = 0.28;

export class Hands {
  constructor(T, mat) {
    this.T = T; this.mat = mat; this.arms = [];
    this.tmp = new THREE.Vector3(); this.tmp2 = new THREE.Vector3(); this.eu = new THREE.Euler(); this.q = new THREE.Quaternion();
  }

  build(root) {
    this.root = root;
    for (const side of [1, -1]) {
      const ua = new THREE.Mesh(partGeo('upperarm'), this.mat);
      const fa = new THREE.Mesh(partGeo('forearm'), this.mat);
      root.add(ua); root.add(fa);
      this.arms.push({ side, ua, fa, shoulder: new THREE.Vector3(side * 0.2, -0.4, 0.0), wrist: new THREE.Vector3() });
    }
  }

  // move the left glove through the reload choreography (offsets from its grip, in gun space)
  leftPose(vm, gun) {
    const h = gun.handL, home = gun.wristL;
    let ox = 0, oy = 0, oz = 0, rx = 0, ry = 0, rz = 0;
    const ph = vm.leftPhase || 0;
    if (vm.leftGrip === 'mag' && gun.mag) {
      // to the hopper, pull it down, away for a fresh one, back in
      const toMag = smooth(clamp((ph - 0.1) / 0.1, 0, 1));
      const away = ph > 0.28 && ph < 0.46 ? Math.sin((ph - 0.28) / 0.18 * Math.PI) : 0;
      const back = 1 - smooth(clamp((ph - 0.55) / 0.08, 0, 1));
      const k = toMag * back;
      ox = (0.03 - away * 0.08) * k; oy = (-0.06 - vm.magOut * 0.16 - away * 0.22) * k; oz = (0.15 + away * 0.06) * k;
      rx = 0.5 * k; rz = -0.6 * k;
    } else if (vm.leftGrip === 'handle') {
      const k = Math.sin(clamp((ph - 0.62) / 0.22, 0, 1) * Math.PI);
      ox = 0.07 * k; oy = 0.11 * k; oz = (0.27 + vm.handle * 0.05) * k; rz = -1.2 * k; rx = 0.4 * k;
    } else if (vm.leftGrip === 'shell') {
      const k = Math.sin(clamp(ph, 0, 1) * Math.PI);
      const dip = 1 - k;
      ox = 0.01; oy = -0.04 - dip * 0.12; oz = 0.28 + dip * 0.04; rx = 0.6; rz = -0.3;
    } else if (vm.leftGrip === 'vent') {
      const k = Math.sin(clamp(ph, 0, 1) * Math.PI);
      ox = 0.02 * k; oy = 0.14 * k; oz = 0.2 * k; rz = -1.6 * k; rx = 0.3 * k;
    } else if (gun.pump) {
      oz = vm.pump * 0.08;
    }
    h.position.set(home.x + ox, home.y + oy, home.z + oz);
    h.rotation.set(rx, ry, rz);
  }

  apply(vm, gun, game) {
    const g = gun.group;
    // on tall screens the shoulders sit lower and wider so the sleeves stay at the edges
    const lo = vm.layout.y < 0 ? 1 : 0;
    this.arms[0].shoulder.set(0.2 + lo * 0.04, -0.4 - lo * 0.12, 0);
    // (the left one drops well below the screen so its sleeve rises steeply instead of crossing the thumbs)
    this.arms[1].shoulder.set(-0.2 + lo * 0.04, -0.4 - lo * 0.3, 0);
    g.updateMatrix();
    this.leftPose(vm, gun);
    gun.handL.updateMatrix(); gun.handR.updateMatrix();
    // wrists in camera space
    this.arms[0].wrist.set(0, 0, 0).applyMatrix4(gun.handR.matrix).applyMatrix4(g.matrix);
    this.arms[1].wrist.set(0, 0, 0).applyMatrix4(gun.handL.matrix).applyMatrix4(g.matrix);
    for (const A of this.arms) this.solve(A);
  }

  solve(A) {
    const s = A.shoulder, w = A.wrist;
    const d = s.distanceTo(w);
    // stretch a little when the wrist is beyond reach so the sleeve always meets the glove
    const k = Math.max(1, d / (L1 + L2) * 1.02);
    ik2(s.x, s.y, s.z, w.x, w.y, w.z, L1 * k, L2 * k, A.side * 0.9, -0.8, 0.3, T6);
    const ex = T6[0], ey = T6[1], ez = T6[2];
    A.ua.position.copy(s);
    segQuat(s.x, s.y, s.z, ex, ey, ez, 0, 1, 0, QA, 0); A.ua.quaternion.set(QA[0], QA[1], QA[2], QA[3]);
    A.ua.scale.set(1, 1, k);
    A.fa.position.set(ex, ey, ez);
    const fl = Math.hypot(w.x - ex, w.y - ey, w.z - ez);
    segQuat(ex, ey, ez, w.x, w.y, w.z, 0, 1, 0, QA, 0); A.fa.quaternion.set(QA[0], QA[1], QA[2], QA[3]);
    A.fa.scale.set(1, 1, fl / L2);
  }
}
