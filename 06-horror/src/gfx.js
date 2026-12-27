// Renderer, camera, lights and the per room scene graph with visibility culling.
import * as THREE from 'three';
import { ROOMS, PROPS } from './layout.js';
import { buildRoomMeshes, roomAt, visibleRooms, doors } from './world.js';
import { buildDoorMeshes, updateDoorMeshes } from './doors.js';
import { G } from './state.js';
import { P } from './player.js';
import { H } from './hunter.js';
import { makeMaterials, M, updateMaterialUniforms } from './materials.js';
import { buildProps, propGroups } from './props.js';
import { buildFx, updateFx, fxBeforeRender, fx } from './fx.js';
import { buildHunterMesh, updateHunterMesh } from './creature.js';
import { Post } from './post.js';
import { buildThings, updateThings } from './things.js';

export const gfx = {
  renderer: null, scene: null, camera: null, flash: null, flashTarget: null,
  rooms: [], visible: new Set(), scale: 1, dprCap: 2, phone: false,
  frameMs: 16, slowFrames: 0, fastFrames: 0, post: null, calls: 0, tris: 0,
  w: 1, h: 1,
};

export function initGfx(canvas) {
  const phone = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || Math.min(window.innerWidth, window.innerHeight) < 560;
  gfx.phone = phone;
  gfx.dprCap = phone ? 1.5 : 2;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: true });
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = true;
  renderer.info.autoReset = false;
  gfx.renderer = renderer;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  gfx.scene = scene;
  const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 80);
  camera.rotation.order = 'YXZ';
  gfx.camera = camera;
  scene.add(camera);

  makeMaterials(renderer, phone);

  // flashlight
  const flash = new THREE.SpotLight(0xffd9a8, 30, 24, 0.58, 0.6, 2);
  flash.castShadow = true;
  flash.shadow.mapSize.set(phone ? 512 : 1024, phone ? 512 : 1024);
  flash.shadow.camera.near = 0.15; flash.shadow.camera.far = 22;
  flash.shadow.bias = -0.0006; flash.shadow.normalBias = 0.02;
  flash.shadow.radius = 2.5;
  flash.map = M.cookie;
  const ft = new THREE.Object3D();
  scene.add(flash); scene.add(ft); flash.target = ft;
  gfx.flash = flash; gfx.flashTarget = ft;

  // a faint cold fill so black is never pure
  const hemi = new THREE.HemisphereLight(0x2a3448, 0x0c0b0a, 0.085);
  scene.add(hemi); gfx.hemi = hemi;
  // two emergency bulbs that follow the player once the power is back
  gfx.bulbs = [0, 1].map(() => { const l = new THREE.PointLight(0xff8a3a, 0, 9, 2); scene.add(l); return l; });

  // rooms
  const geos = buildRoomMeshes();
  gfx.rooms = ROOMS.map((r, k) => {
    const group = new THREE.Group(); group.name = r.id;
    for (const key in geos[k]) {
      const mat = M.surface[key] || M.surface.default;
      const mesh = new THREE.Mesh(geos[k][key], mat);
      mesh.receiveShadow = true;
      mesh.castShadow = !key.startsWith('floor') && key !== 'ceiling' && key !== 'runner';
      mesh.name = r.id + ':' + key;
      group.add(mesh);
    }
    scene.add(group);
    return group;
  });
  buildProps(gfx.rooms);
  buildDoorMeshes(scene, M.doorWood, M.doorFront);
  buildFx(scene, camera, phone);
  gfx.hunter = buildHunterMesh(scene);
  buildThings(scene, gfx.hunter);
  gfx.post = new Post(renderer, phone);
  return gfx;
}

export function resize() {
  const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
  gfx.w = w; gfx.h = h;
  const dpr = Math.min(window.devicePixelRatio || 1, gfx.dprCap);
  gfx.renderer.setPixelRatio(dpr);
  gfx.renderer.setSize(w, h, false);
  const aspect = w / h;
  // keep at least ~64 degrees across in portrait, ~74 deg tall-ish in landscape
  let vfov = 68;
  if (aspect < 1) {
    const hf = 62 * Math.PI / 180;
    vfov = 2 * Math.atan(Math.tan(hf / 2) / aspect) * 180 / Math.PI;
    vfov = Math.min(vfov, 92);
  } else if (aspect > 1.9) vfov = 58;
  gfx.camera.fov = vfov; gfx.camera.aspect = aspect; gfx.camera.updateProjectionMatrix();
  gfx.post.setSize(Math.round(w * dpr), Math.round(h * dpr), gfx.scale);
  fx.dust.material.uniforms.uSize.value = 3.2 * (h * dpr * gfx.scale) / 720;
}

// Lower the render scale when frames run slow, raise it back slowly.
export function adaptScale(ms) {
  gfx.frameMs = gfx.frameMs * 0.92 + ms * 0.08;
  if (gfx.frameMs > 19.5) { gfx.slowFrames++; gfx.fastFrames = 0; } else if (gfx.frameMs < 14) { gfx.fastFrames++; gfx.slowFrames = 0; }
  let changed = false;
  if (gfx.slowFrames > 40 && gfx.scale > 0.55) { gfx.scale = Math.max(0.55, gfx.scale - 0.1); gfx.slowFrames = 0; changed = true; }
  if (gfx.fastFrames > 240 && gfx.scale < 1) { gfx.scale = Math.min(1, gfx.scale + 0.05); gfx.fastFrames = 0; changed = true; }
  if (changed) resize();
}

const _v = new THREE.Vector3(), _r = new THREE.Vector3(), _a = new THREE.Vector3();
export function render() {
  const { renderer, scene, camera, flash, flashTarget } = gfx;
  renderer.info.reset();

  // camera
  camera.position.set(P.camX, P.camY, P.camZ);
  camera.rotation.set(P.camPitch, P.camYaw, P.roll);
  if (G.shake > 0) {
    const s = G.shake * 0.03;
    camera.position.x += (Math.random() - 0.5) * s; camera.position.y += (Math.random() - 0.5) * s;
    camera.rotation.z += (Math.random() - 0.5) * s * 0.5;
  }
  camera.updateMatrixWorld();

  // flashlight sits low right of the eye and lags the view a touch
  camera.getWorldDirection(_v);
  _r.set(Math.cos(P.yaw), 0, -Math.sin(P.yaw));
  flash.position.copy(camera.position).addScaledVector(_r, 0.16).addScaledVector(_v, 0.1);
  flash.position.y -= 0.2;
  const ay = P.aimYaw ?? P.yaw, ap = P.aimPitch ?? P.pitch;
  _a.set(-Math.sin(ay) * Math.cos(ap), Math.sin(ap), -Math.cos(ay) * Math.cos(ap));
  flashTarget.position.copy(flash.position).addScaledVector(_a, 6);
  flashTarget.updateMatrixWorld();
  const on = P.light && P.battery > 0 && !P.hidden;
  const weak = 0.55 + 0.45 * Math.min(1, P.battery / 0.35);
  flash.intensity = on ? 52 * P.flick * weak : 0;
  flash.color.setRGB(1, 0.86 * (0.85 + 0.15 * weak), 0.66 * (0.7 + 0.3 * weak));
  flash.castShadow = true;

  // emergency bulbs once the power is back
  const pw = G.power ? Math.min(1, (G.time - (G.powerT || 0)) * 0.5) : 0;
  updateBulbs(pw);

  // which rooms to draw
  const room = P.hidden ? P.hidden.roomIndex : roomAt(camera.position.x, camera.position.z);
  visibleRooms(room, gfx.visible);
  for (let k = 0; k < gfx.rooms.length; k++) gfx.rooms[k].visible = gfx.visible.has(k);
  for (let k = 0; k < propGroups.length; k++) if (propGroups[k]) propGroups[k].visible = gfx.visible.has(k);

  updateDoorMeshes(false);
  updateHunterMesh(gfx.hunter, gfx.visible);
  updateThings(gfx.visible, camera, on);
  updateMaterialUniforms(camera);
  updateFx(camera, room);
  fxBeforeRender(renderer, scene, camera);

  gfx.post.render(scene, camera, flash, on ? flash.intensity : 0);
  gfx.calls = renderer.info.render.calls;
  gfx.tris = renderer.info.render.triangles;
}

const bulbSpots = [
  [25, 3.0, 13.5], [12, 2.9, 15.6], [26, 2.9, 15.6], [40, 2.9, 15.6], [50, 2.9, 15.6], [53.6, 2.6, 6], [53.6, 2.6, 18],
  [58.6, 3.0, 12.5], [39, 3.6, 7.5], [29, 5.0, 25], [45, 3.8, 23.5], [5, 2.8, 4.5], [13, 2.6, 4.5], [58.6, 2.7, 23], [58.6, 2.6, 4.5],
];
gfx.bulbSpots = bulbSpots;
function updateBulbs(pw) {
  if (pw <= 0) { gfx.bulbs[0].intensity = 0; gfx.bulbs[1].intensity = 0; return; }
  // two nearest bulbs
  let a = -1, b = -1, da = 1e9, db = 1e9;
  for (let k = 0; k < bulbSpots.length; k++) {
    const s = bulbSpots[k];
    const d = Math.hypot(s[0] - P.x, s[2] - P.z);
    if (d < da) { db = da; b = a; da = d; a = k; } else if (d < db) { db = d; b = k; }
  }
  const fl = 0.85 + 0.15 * Math.sin(G.time * 13.0) * Math.sin(G.time * 3.7);
  [a, b].forEach((k, i) => {
    const l = gfx.bulbs[i]; const s = bulbSpots[k];
    l.position.set(s[0], s[1], s[2]);
    l.intensity = 2.2 * pw * fl;
  });
}

export function stats() { return { calls: gfx.calls, triangles: gfx.tris }; }
