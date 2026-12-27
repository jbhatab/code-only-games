// Drawing the athletes and the ball: skinned meshes with the print shader and inked
// outlines, posed from the simulation (or from the replay recording).
import * as THREE from 'three';
import { bodyMaterial, outlineMaterial, COMMON, uni, OUTLINE } from './shaders.js';
import { NB, BI } from './rig.js';
import { BALL_R } from './config.js';
import { hexRgb } from './util.js';

export class AthleteView {
  constructor(scene, ath) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.build(ath);
  }

  build(ath) {
    // clear old
    while (this.group.children.length) this.group.remove(this.group.children[0]);
    this.ath = ath;
    const rig = ath.rig;
    const geo = rig.geometry();
    const bones = rig.makeSkeleton();
    this.bones = bones;
    const mat = bodyMaterial();
    this.mat = mat;
    const c = ath.def.colors;
    const U = mat.uniforms;
    U.uSkin.value.setHex(c.skin); U.uJersey.value.setHex(c.jersey); U.uJersey2.value.setHex(c.jersey2);
    U.uShorts.value.setHex(c.shorts); U.uTrim.value.setHex(c.trim); U.uShoe.value.setHex(c.shoe);
    U.uShoe2.value.setHex(c.shoe2); U.uSock.value.setHex(c.sock); U.uHair.value.setHex(c.hair);
    const h = rig.height / 1.9;
    const style = { ace: 0, flicker: 1, mason: 2, wire: 3 }[rig.key];
    const band = rig.key === 'ace' || rig.key === 'wire' ? 1 : 0;
    U.uP0.value.set(rig.pelvisY, rig.shoulderY, rig.shoulderX, rig.rest[BI.neck].y);
    U.uP1.value.set(rig.headY, rig.data.height / 1.9 * (rig.key === 'flicker' ? 0.93 / 0.93 : 1) * (rig.key === 'ace' ? 1 : 1), style, band);
    // the head scale the shader rules were written for is the build's own h
    U.uP1.value.y = { ace: 1.0, flicker: 0.93, mason: 1.03, wire: 1.08 }[rig.key];
    const kneeY = rig.rest[BI.shinL].y, hipY = rig.rest[BI.thighL].y;
    U.uP2.value.set(kneeY, kneeY + (hipY - kneeY) * 0.2, 0.2 * U.uP1.value.y, rig.hipX);
    U.uP3.value.set(rig.data.eyeY, rig.data.eyeX, rig.data.headZ, ath.def.num);
    const el = rig.rest[BI.foreL], wr = rig.rest[BI.handL];
    U.uP4.value.set(el.x, el.y, wr.x, wr.y);
    const mesh = new THREE.SkinnedMesh(geo, mat);
    mesh.add(bones[0]);
    mesh.updateMatrixWorld(true);
    const skel = new THREE.Skeleton(bones);
    mesh.bind(skel);
    mesh.frustumCulled = false;
    mesh.layers.enable(1);
    this.mesh = mesh;
    this.group.add(mesh);
    const omat = outlineMaterial(2.4);
    this.omat = omat;
    const om = new THREE.SkinnedMesh(geo, omat);
    om.bind(skel, mesh.bindMatrix);
    om.frustumCulled = false;
    this.outline = om;
    this.group.add(om);
  }

  // copy a pose (local quaternions + root) into the bones
  apply(local, root, offset = 0) {
    const b = this.bones;
    for (let i = 0; i < NB; i++) {
      const k = offset + i * 4;
      b[i].quaternion.set(local[k], local[k + 1], local[k + 2], local[k + 3]);
    }
    b[0].position.set(root[0], root[1], root[2]);
  }

  fromSim() {
    const P = this.ath.animator.pose;
    _root[0] = P.root.x; _root[1] = P.root.y; _root[2] = P.root.z;
    this.apply(P.local, _root, 0);
    this.setGlow(this.ath.heated > 0 ? 1 : 0);
  }

  setGlow(g) {
    this.mat.uniforms.uGlow.value = g;
    this.omat.uniforms.uGlowO.value = g * 0.85;
  }
}
const _root = [0, 0, 0];

const BALL_FRAG = /* glsl */`
${COMMON}
varying vec3 vN;
varying vec3 vW;
varying vec3 vP;
void main() {
  vec3 p = normalize(vP);
  float w = 0.045;
  float d = min(abs(p.y), abs(p.z));
  d = min(d, abs(abs(p.x) - 0.7));
  float seam = 1.0 - smoothstep(w * 0.6, w, d);
  float pebble = vnoise(p.xy * 40.0 + p.z * 17.0);
  vec3 base = vec3(0.93, 0.42, 0.14) * (0.92 + 0.12 * pebble);
  base = mix(base, vec3(0.1, 0.06, 0.08), seam);
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vW);
  vec3 col = inkShade(base, n, v, 1.0, 0.9);
  gl_FragColor = vec4(paper(col), 1.0);
}
`;
const BALL_VERT = /* glsl */`
varying vec3 vN;
varying vec3 vW;
varying vec3 vP;
void main() {
  vP = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export class BallView {
  constructor(scene) {
    const g = new THREE.SphereGeometry(BALL_R, 22, 14);
    this.mat = new THREE.ShaderMaterial({ uniforms: uni(), vertexShader: BALL_VERT, fragmentShader: BALL_FRAG });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.layers.enable(1);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    // outline hull (static sphere, shader expands it)
    const og = new THREE.SphereGeometry(BALL_R, 16, 10);
    const om = new THREE.ShaderMaterial({
      uniforms: uni({ uPx: OUTLINE.px, uWidth: { value: 2.0 }, uMis: OUTLINE.mis }),
      vertexShader: `uniform float uPx; uniform float uWidth; uniform vec2 uMis; void main(){ vec4 wp = modelMatrix * vec4(position,1.0); vec3 wn = normalize(mat3(modelMatrix)*normal); float dist = length(cameraPosition - wp.xyz); wp.xyz += wn * uWidth * uPx * dist; gl_Position = projectionMatrix * viewMatrix * wp; gl_Position.xy += uMis * gl_Position.w; }`,
      fragmentShader: `uniform vec3 c_ink; void main(){ gl_FragColor = vec4(c_ink, 1.0); }`,
      side: THREE.BackSide,
    });
    this.outline = new THREE.Mesh(og, om);
    this.outline.frustumCulled = false;
    this.mesh.add(this.outline);
  }
  set(pos, quat) {
    this.mesh.position.copy(pos);
    this.mesh.quaternion.copy(quat);
  }
}
