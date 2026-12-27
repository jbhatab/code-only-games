// The sky's occlusion under each car: the ground below a car sees less sky, so it darkens in a soft footprint
// that spreads and fades as the car leaves the ground. One instanced draw, multiplied into the lit scene.
import * as THREE from 'three';
import { groundAt } from './world.js';

const gq = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0 };
const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
const up = new THREE.Vector3(), fw = new THREE.Vector3(), rt = new THREE.Vector3();

function corner(x, y) {
  const ax = x / Math.sqrt(1 + x * x), ay = y / Math.sqrt(1 + y * y);
  return (ax * Math.atan(y / Math.sqrt(1 + x * x)) + ay * Math.atan(x / Math.sqrt(1 + y * y))) / (2 * Math.PI);
}
const skyHidden = (h) => 4 * corner(1 / h, 2 / h);

export function makeContactShadows(scene, n) {
  const geo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: {},
    vertexShader: /* glsl */ `
      varying vec2 vQ;
      varying float vK;
      void main() {
        vQ = position.xz;
        vK = instanceColor.r;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vQ;
      varying float vK;
      void main() {
        // a rounded box, densest under the floor pan, its edge soft
        vec2 a = abs(vQ);
        float d = length(max(a - vec2(0.55, 0.7), 0.0)) / 0.45;
        float o = pow(1.0 - smoothstep(0.0, 1.0, d), 1.6) * (0.75 + 0.25 * (1.0 - smoothstep(0.2, 0.95, a.y)));
        gl_FragColor = vec4(vec3(1.0 - vK * o), 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.ZeroFactor,
    blendDst: THREE.SrcColorFactor,
    fog: false,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
  mesh.frustumCulled = false;
  mesh.castShadow = false; mesh.receiveShadow = false;
  // before the particles, so dust in the air is never darkened
  mesh.renderOrder = -1;
  scene.add(mesh);
  return {
    mesh,
    // vis: the drawn cars ({ x, y, z, car }); camPos: the eye, for a distance fade
    update(vis, camPos) {
      let k = 0;
      for (const v of vis) {
        const c = v.car;
        groundAt(v.x, v.z, c.idx, gq);
        // how far the car rides above where it stands on its wheels (its origin sits 0.49 m up)
        const clear = Math.max(0, v.y - gq.h - 0.49);
        const dist = Math.hypot(v.x - camPos.x, v.z - camPos.z);
        // the share of the sky a 2 by 4 m floor hides from the ground below its middle (the form factor of a
        // rectangle), scaled so a car on its wheels darkens the ground by about two thirds
        let str = 0.68 * skyHidden(0.3 + clear) / skyHidden(0.3);
        str *= 1 - Math.min(1, Math.max(0, (dist - 60) / 60));
        if (str < 0.01) continue;
        up.set(gq.nx, gq.ny, gq.nz).normalize();
        fw.set(c.fx, 0, c.fz);
        rt.crossVectors(up, fw).normalize();
        fw.crossVectors(rt, up).normalize();
        m.makeBasis(rt, up, fw);
        q.setFromRotationMatrix(m);
        p.set(v.x, gq.h + 0.02, v.z);
        s.set(1.02 + clear * 0.8, 1, 2.2 + clear * 0.8);
        m.compose(p, q, s);
        mesh.setMatrixAt(k, m);
        mesh.instanceColor.setX(k, str);
        k++;
      }
      mesh.count = k;
      mesh.visible = k > 0;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
    },
  };
}
