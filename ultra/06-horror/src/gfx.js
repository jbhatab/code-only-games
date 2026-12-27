// Renderer, camera, lights and the per room scene graph with visibility culling.
import * as THREE from 'three';
import { ROOMS, PROPS } from './layout.js';
import { buildRoomMeshes, roomAt, visibleRooms, doors, windows, wetAt, GW, GH, kind, roomOf, idx } from './world.js';
import { PUDDLES } from './layout.js';
import { buildDoorMeshes, updateDoorMeshes } from './doors.js';
import { G } from './state.js';
import { P } from './player.js';
import { H } from './hunter.js';
import { makeMaterials, M, updateMaterialUniforms, U, LIT_CANDLES, flickerCandles } from './materials.js';
import { buildProps, propGroups } from './props.js';
import { buildFx, updateFx, fxBeforeRender, fx } from './fx.js';
import { buildHunterMesh, updateHunterMesh } from './creature.js';
import { Post, EYE } from './post.js';
import { buildThings, updateThings } from './things.js';
import { buildDebris } from './debris.js';
import { buildArch } from './arch.js';
import { buildPrints } from './prints.js';

export const gfx = {
  renderer: null, scene: null, camera: null, flash: null, flashTarget: null,
  rooms: [], visible: new Set(), scale: 1, dprCap: 2, phone: false,
  frameMs: 16, slowFrames: 0, fastFrames: 0, post: null, calls: 0, tris: 0,
  w: 1, h: 1,
};

export function initGfx(canvas) {
  const phone = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || Math.min(window.innerWidth, window.innerHeight) < 560;
  gfx.phone = phone;
  gfx.tier = phone ? 'phone' : 'ultra';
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
  flash.shadow.mapSize.set(phone ? 512 : 2048, phone ? 512 : 2048);
  flash.shadow.camera.near = 0.15; flash.shadow.camera.far = 22;
  flash.shadow.bias = -0.0006; flash.shadow.normalBias = 0.02;
  flash.shadow.radius = 2.5;
  flash.map = M.cookie;
  const ft = new THREE.Object3D();
  scene.add(flash); scene.add(ft); flash.target = ft;
  gfx.flash = flash; gfx.flashTarget = ft;

  // the moon: a light that adds nothing by itself; the window patches in the surface shader and the shafts in the air
  // read its shadow map, so whatever stands in the moonlight throws a shadow across the floor
  const moon = new THREE.DirectionalLight(0x000000, 0);
  moon.castShadow = true;
  moon.shadow.mapSize.set(phone ? 1024 : 2048, phone ? 1024 : 2048);
  moon.shadow.bias = -0.0004; moon.shadow.normalBias = 0.035; moon.shadow.radius = 2.2;
  moon.shadow.autoUpdate = false;
  scene.add(moon); scene.add(moon.target);
  gfx.moon = moon; gfx.moonRoom = -2;
  // light that the torch throws back off whatever it hits, and the cold light the moon patches throw back up
  gfx.bounce = new THREE.PointLight(0xffd9a8, 0, 14, 2); scene.add(gfx.bounce);
  // the moon's bounce is lit in the shaders (diffuse only); this light only carries its colour and intensity
  gfx.moonBounce = new THREE.PointLight(0x9fb4d6, 0, 16, 2);

  // a faint cold fill so black is never pure
  const hemi = new THREE.HemisphereLight(0x2a3448, 0x0c0b0a, 0.085);
  scene.add(hemi); gfx.hemi = hemi;
  // two emergency bulbs that follow the player once the power is back
  gfx.bulbs = [0, 1].map(() => { const l = new THREE.PointLight(0xff8a3a, 0, 9, 2); scene.add(l); return l; });
  // and the bulbs themselves: bare glass on a flex from the ceiling, dark until the power comes back
  {
    const n = bulbSpots.length;
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9a4a).multiplyScalar(0) });
    const bulb = new THREE.InstancedMesh(new THREE.SphereGeometry(0.04, 10, 8), glow, n);
    const cord = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.005, 0.005, 1, 5).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0x141210, roughness: 0.7 }), n);
    const m = new THREE.Matrix4();
    bulbSpots.forEach((s, k) => {
      const r = roomAt(s[0], s[2]), top = r >= 0 ? ROOMS[r].h : s[1] + 0.5;
      m.makeTranslation(s[0], s[1], s[2]); m.scale(new THREE.Vector3(1, 1.25, 1)); bulb.setMatrixAt(k, m);
      m.makeTranslation(s[0], s[1] + 0.04, s[2]); m.scale(new THREE.Vector3(1, Math.max(0.05, top - s[1] - 0.04), 1)); cord.setMatrixAt(k, m);
    });
    bulb.visible = cord.visible = false; bulb.frustumCulled = cord.frustumCulled = false;
    scene.add(bulb, cord); gfx.bulbMesh = bulb; gfx.cordMesh = cord;
  }
  // a candle stub somebody left burning on the back of the basin in suite 7's bathroom: its flame sits against the
  // tiles, so its light rakes along them
  {
    const wax = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.06, 10).translate(0, 0.03, 0),
      new THREE.MeshStandardMaterial({ color: 0x8a7f66, roughness: 0.55 }));
    const flame = new THREE.Mesh(new THREE.SphereGeometry(0.006, 8, 6).scale(1, 2.6, 1).translate(0, 0.078, 0),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.55, 0.2).multiplyScalar(30) }));
    const g = new THREE.Group(); g.add(wax, flame);
    g.position.set(CANDLE[0], CANDLE[1], CANDLE[2]);
    scene.add(g); gfx.candle = g; gfx.candleFlame = flame;
  }
  // the candles burning on the ballroom and dining tables: their flames (their light is summed in the shaders)
  {
    const geo = new THREE.SphereGeometry(0.0075, 8, 6).scale(1, 2.8, 1).translate(0, 0.02, 0);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.5, 0.17).multiplyScalar(26) });
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, LIT_CANDLES.length));
    im.count = LIT_CANDLES.length; im.frustumCulled = false; im.name = 'tableFlames';
    scene.add(im); gfx.tableFlames = im;
  }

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
  gfx.arch = buildArch(gfx.rooms, gfx.tier);
  gfx.debris = buildDebris(gfx.rooms, gfx.tier);
  gfx.prints = buildPrints(scene, gfx.tier);
  // shadow passes draw only the rooms that can throw a shadow into them: the moon's map only the room whose windows
  // it shines through (layer 2), the torch's only the rooms in view (layer 3; on phones only the room you stand in).
  // Everything else that casts (doors, the creature, the chain) stays on both.
  moon.shadow.camera.layers.set(2);
  flash.shadow.camera.layers.set(3);
  gfx.roomCasters = gfx.rooms.map((g) => { const out = []; g.traverse((o) => { if (o.isMesh && o.castShadow) out.push(o); }); return out; });
  gfx.castMoon = -1;
  buildDoorMeshes(scene, M.doorWood, M.doorFront);
  buildFx(scene, camera, phone);
  gfx.hunter = buildHunterMesh(scene, gfx.tier);
  buildThings(scene, gfx.hunter, gfx.tier);
  const inRoom = new Set(gfx.roomCasters.flat());
  scene.traverse((o) => { if (o.isMesh && o.castShadow && !inRoom.has(o)) { o.layers.enable(2); o.layers.enable(3); } });
  gfx.post = new Post(renderer, gfx.tier);
  gfx.post.gloss = glossTexture();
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

const _v = new THREE.Vector3(), _r = new THREE.Vector3(), _a = new THREE.Vector3(), _lastCam = new THREE.Vector3(1e5, 0, 0);
const _bounceTint = new THREE.Color(0.62, 0.55, 0.45);
const _corner = new THREE.Vector3();

// Point the moon's shadow camera at the room the eye is in, fitted to the room's box seen along the window light.
function aimMoon(room) {
  if (room === gfx.moonRoom) return;
  gfx.moonRoom = room;
  const moon = gfx.moon;
  const r = room >= 0 ? ROOMS[room] : null;
  gfx.roomWins = []; gfx.roomH = r ? r.h : 3; gfx.roomSky = 0;
  if (!r || !r.windows.length) { moon.shadow.autoUpdate = false; gfx.moonLive = false; U.uMoonRoom.value = -1; return; }
  for (const wi of r.windows.slice(0, 4)) { const w = windows[wi]; gfx.roomWins.push({ A: w.uA, B: w.uB, C: w.uC, R: w.uR, w }); }
  gfx.roomSky = 1;
  const L = windows[r.windows[0]].L;
  const [x0, z0, x1, z1] = r.r;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, cy = r.h / 2;
  moon.target.position.set(cx, cy, cz);
  moon.position.set(cx + L.x * 30, cy + L.y * 30, cz + L.z * 30);
  moon.target.updateMatrixWorld(); moon.updateMatrixWorld();
  const cam = moon.shadow.camera;
  cam.position.copy(moon.position); cam.lookAt(moon.target.position); cam.updateMatrixWorld();
  let mnx = 1e9, mny = 1e9, mnz = 1e9, mxx = -1e9, mxy = -1e9, mxz = -1e9;
  for (const x of [x0 - 0.3, x1 + 0.3]) for (const y of [0, r.h]) for (const z of [z0 - 0.3, z1 + 0.3]) {
    _corner.set(x, y, z).applyMatrix4(cam.matrixWorldInverse);
    mnx = Math.min(mnx, _corner.x); mxx = Math.max(mxx, _corner.x); mny = Math.min(mny, _corner.y); mxy = Math.max(mxy, _corner.y);
    mnz = Math.min(mnz, _corner.z); mxz = Math.max(mxz, _corner.z);
  }
  cam.left = mnx; cam.right = mxx; cam.bottom = mny; cam.top = mxy;
  cam.near = Math.max(0.1, -mxz - 2); cam.far = -mnz + 2;
  cam.updateProjectionMatrix();
  // the moon does not move: its shadow is redrawn every other frame (for the creature and the doors), at once on a
  // new room
  moon.shadow.autoUpdate = false; gfx.moonLive = true; gfx.moonFresh = true;
  U.uMoonRoom.value = room;
  // where the window patches fall on the floor: the moon bounce sits just above them
  let bx = 0, bz = 0, bn = 0;
  for (const { w } of gfx.roomWins) {
    const t = ((w.sill + w.top) / 2) / L.y;
    const mx = w.axis === 2 ? w.mid : w.plane, mz = w.axis === 2 ? w.plane : w.mid;
    bx += mx - L.x * t; bz += mz - L.z * t; bn++;
  }
  gfx.moonBouncePos = [Math.min(x1 - 0.5, Math.max(x0 + 0.5, bx / bn)), Math.min(z1 - 0.5, Math.max(z0 + 0.5, bz / bn))];
  gfx.moonBounceSize = gfx.roomWins.reduce((a, { w }) => a + w.width * (w.top - w.sill) * (w.frosted ? 0.35 : 1), 0);
}

// the open doorways near you that look into a lit room: each lights the darker side
function updateDoorLight() {
  const amb = U.uRoomAmb.value, L = U.uDL.value, C = U.uDC.value;
  const cx = gfx.camera.position.x, cz = gfx.camera.position.z;
  const list = [];
  for (const d of doors) {
    if (d.open < 0.05) continue;
    const [p, q] = d.rooms;
    if (p < 0 || q < 0 || (!gfx.visible.has(p) && !gfx.visible.has(q))) continue;
    const dist = Math.hypot(d.x - cx, d.z - cz);
    if (dist > 30) continue;
    for (const [rcv, src, sgn] of [[p, q, -1], [q, p, 1]]) {
      // only a room lit by its own windows sends light out through its doors (not one lit only by what spilled in)
      const a = amb[src].x * amb[src].w - amb[rcv].x * 0.6;
      if (a <= 0.01) continue;
      const nx = d.dir === 'x' ? sgn : 0, nz = d.dir === 'z' ? sgn : 0;
      const open = d.type === 'arch' ? 1 : Math.min(1, d.open * 1.3);
      list.push([dist, d.x, d.h, d.z, rcv, nx, nz, a * d.w * d.h * open * 90, d.w * 0.5 * (d.type === 'arch' ? 1 : Math.min(1, 0.35 + d.open * 0.65))]);
    }
  }
  // the nearest twelve, then grouped by the room they light, so a pixel only looks at its own room's doorways
  list.sort((a, b) => a[0] - b[0]);
  const near = list.slice(0, 12).sort((a, b) => a[4] - b[4]);
  const R = U.uDR.value;
  for (const r of R) r.set(0, 0);
  for (let i = 0; i < 12; i++) {
    const e = near[i];
    if (!e) { L[i].set(0, -99, 0, -9); continue; }
    L[i].set(e[1], e[2], e[3], e[4]); C[i].set(e[5], e[6], e[7], e[8]);
    const r = R[e[4]];
    if (r.y === 0) r.x = i;
    r.y++;
  }
}

function updateMoonBounce(room) {
  const l = gfx.moonBounce;
  if (!gfx.roomWins || !gfx.roomWins.length) { l.intensity = 0; U.uMBCol.value.set(0, 0, 0); return; }
  // the lit patches on the floor throw a broad cold light back up onto the walls and the ceiling
  l.position.set(gfx.moonBouncePos[0], 0.45, gfx.moonBouncePos[1]);
  l.intensity = gfx.moonBounceSize * (U.uMoon.value + G.lightning * 5) * 0.55;
  U.uMB.value.set(l.position.x, l.position.y, l.position.z, 1);
  U.uMBCol.value.set(l.color.r, l.color.g, l.color.b).multiplyScalar(l.intensity);
}

// Floor reflectivity over the whole plan (0.25 m cells): r how mirror like, g how blurred, b puddle.
function glossTexture() {
  const data = new Uint8Array(GW * GH * 4);
  const FL = { marble: [0.42, 0.08], tile: [0.3, 0.12], parquet: [0.22, 0.3], wood: [0.12, 0.4], concrete: [0.03, 0.6], carpet: [0, 1] };
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    const n = idx(i, j);
    const k = roomOf[n];
    const x = (i + 0.5) * 0.25, z = (j + 0.5) * 0.25;
    let g = 0, ro = 1;
    if (k >= 0) {
      const room = ROOMS[k];
      [g, ro] = FL[room.floor] || [0, 1];
      if (room.runner && Math.abs(z - (room.r[1] + room.r[3]) / 2) < 0.75) { g = 0; ro = 1; }
    }
    const w = wetAt(x, z);
    const wet = Math.min(1, w * 1.8);
    g = g + (0.85 - g) * wet; ro = ro * (1 - wet);
    data[n * 4] = Math.round(g * 255); data[n * 4 + 1] = Math.round(ro * 255); data[n * 4 + 2] = Math.round(wet * 255); data[n * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, GW, GH, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}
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
  flash.intensity = on ? 58 * P.flick * weak : 0;
  flash.color.setRGB(1, 0.86 * (0.85 + 0.15 * weak), 0.66 * (0.7 + 0.3 * weak));
  flash.castShadow = true;

  // emergency bulbs once the power is back
  const pw = G.power ? Math.min(1, (G.time - (G.powerT || 0)) * 0.5) : 0;

  // which rooms to draw
  const room = P.hidden ? P.hidden.roomIndex : roomAt(camera.position.x, camera.position.z);
  updateBulbs(pw, room);
  aimMoon(room);
  // the torch's bounce: a soft warm source a little in front of where the beam lands
  if (on) {
    const d = Math.max(0.5, (EYE.d || 4) - 0.35);
    gfx.bounce.position.copy(flash.position).addScaledVector(_a, d);
    gfx.bounce.intensity = flash.intensity * 0.12 * Math.min(1, d / 1.2);
    gfx.bounce.color.copy(flash.color).multiply(_bounceTint);
    // the bathroom mirror throws the beam straight back into the room
    const hx = flash.position.x + _a.x * (EYE.d || 4), hy = flash.position.y + _a.y * (EYE.d || 4), hz = flash.position.z + _a.z * (EYE.d || 4);
    if (Math.abs(hx - 20.19) < 0.3 && Math.abs(hy - 1.56) < 0.5 && Math.abs(hz - 27.6) < 0.45 && _a.x > 0.3) {
      // the beam comes back past your shoulder: it lights what stands behind you, not the wall round the glass
      gfx.bounce.position.copy(flash.position).addScaledVector(_a, -0.45);
      gfx.bounce.position.y += 0.15;
      gfx.bounce.intensity = flash.intensity * (G.time - (G.mirrorGhost ?? -99) < 0.8 ? 0.5 : 0.25);
      gfx.bounce.color.copy(flash.color).multiplyScalar(0.8);
    }
  } else gfx.bounce.intensity = 0;
  updateMoonBounce(room);
  visibleRooms(room, gfx.visible);
  gfx.candle.visible = gfx.visible.has(BATH7);
  updateDoorLight();
  flickerCandles(U.uTime.value);
  for (let k = 0; k < gfx.rooms.length; k++) gfx.rooms[k].visible = gfx.visible.has(k);
  for (let k = 0; k < gfx.roomCasters.length; k++) {
    const m = k === room, t = gfx.phone ? (k === room || room < 0) : gfx.visible.has(k);
    for (const o of gfx.roomCasters[k]) {
      if (m) o.layers.enable(2); else o.layers.disable(2);
      // the joinery and the rubble only throw torch shadows in the room you are in: next door they are too far to show
      const tt = t && (m || !o.userData.nearOnly);
      if (tt) o.layers.enable(3); else o.layers.disable(3);
    }
  }
  for (let k = 0; k < propGroups.length; k++) if (propGroups[k]) propGroups[k].visible = gfx.visible.has(k);

  updateDoorMeshes(false);
  updateHunterMesh(gfx.hunter, gfx.visible, camera);
  updateThings(gfx.visible, camera, on, flash);
  updateMaterialUniforms(camera);
  updateFx(camera, room);
  fxBeforeRender(renderer, scene, camera, gfx.roomWins);

  // a cut: the camera jumped, so there is no last frame to blur against
  // motion blur is for one frame of movement: after a jump, or many ticks without a frame, start fresh
  if (_lastCam.distanceTo(camera.position) > 1.5 || Math.abs(G.time - (gfx.lastT ?? -9)) > 0.05) gfx.post.cut();
  _lastCam.copy(camera.position); gfx.lastT = G.time;
  renderer.shadowMap.needsUpdate = true;
  if (gfx.moonLive) { gfx.moonTick = ((gfx.moonTick || 0) + 1) & 1; gfx.moon.shadow.needsUpdate = gfx.moonTick === 0 || gfx.moonFresh; gfx.moonFresh = false; }
  // dark adapted eyes are dazzled by lightning: the gain falls away while the room is lit
  const exposure = (1.0 + P.adapt * (P.hidden ? 2.6 : 1.6)) * EYE.k / (1 + U.uLightning.value * P.adapt * 2.5);
  gfx.post.render(scene, camera, {
    flash, flashOn: on, moon: gfx.moon, moonOn: !!gfx.moonLive, wins: gfx.roomWins, roomH: gfx.roomH, sky: gfx.roomSky,
    exposure, focus: gfx.focus ?? EYE.focus ?? 3, aperture: gfx.aperture ?? 0, mb: gfx.mb, fog: gfx.fog,
  });
  gfx.calls = renderer.info.render.calls;
  gfx.tris = renderer.info.render.triangles;
}

const bulbSpots = [
  [25, 3.0, 13.5], [12, 2.9, 15.6], [26, 2.9, 15.6], [40, 2.9, 15.6], [50, 2.9, 15.6], [53.6, 2.6, 6], [53.6, 2.6, 18],
  [58.6, 3.0, 12.5], [39, 3.6, 7.5], [29, 5.0, 25], [45, 3.8, 23.5], [5, 2.8, 4.5], [13, 2.6, 4.5], [58.6, 2.7, 23], [58.6, 2.6, 4.5],
];
gfx.bulbSpots = bulbSpots;
const CANDLE = [20.13, 0.885, 27.22];
const BATH7 = ROOMS.findIndex((r) => r.id === 'bath7');
const _fm = new THREE.Matrix4();
function updateBulbs(pw, room) {
  if (gfx.tableFlames) {
    const t = G.time, m = _fm;
    LIT_CANDLES.forEach(([x, y, z], k) => {
      const fl = 0.86 + 0.09 * Math.sin(t * 11 + x * 7) + 0.05 * Math.sin(t * 23 + z * 3);
      m.makeScale(1, 0.75 + 0.35 * fl, 1).setPosition(x + 0.003 * Math.sin(t * 5.3 + k), y, z);
      gfx.tableFlames.setMatrixAt(k, m);
    });
    gfx.tableFlames.instanceMatrix.needsUpdate = true;
  }
  gfx.bulbMesh.visible = gfx.cordMesh.visible = pw > 0;
  // the candle borrows a bulb's light while you are in its bathroom and the bulbs are dark
  const near = room === BATH7;
  if (pw <= 0) {
    gfx.bulbs[1].intensity = 0;
    if (near && room === BATH7) {
      const fl = 0.8 + 0.12 * Math.sin(G.time * 11.0) + 0.08 * Math.sin(G.time * 23.0 + 1.3);
      gfx.bulbs[0].position.set(CANDLE[0] - 0.02, CANDLE[1] + 0.085, CANDLE[2]);
      gfx.bulbs[0].color.setRGB(1.0, 0.62, 0.3);
      gfx.bulbs[0].intensity = 2.6 * fl;
      gfx.candleFlame.scale.set(1, 0.9 + 0.2 * fl, 1);
    } else gfx.bulbs[0].intensity = 0;
    return;
  }
  gfx.bulbs[0].color.set(0xff8a3a);
  gfx.bulbMesh.material.color.setRGB(1, 0.6, 0.29).multiplyScalar(14 * pw * (0.85 + 0.15 * Math.sin(G.time * 13.0) * Math.sin(G.time * 3.7)));
  // the two nearest bulbs, the ones ahead of you counted nearer: what you look down is lit, not what is behind you
  let a = -1, b = -1, da = 1e9, db = 1e9;
  const vx = -Math.sin(P.yaw), vz = -Math.cos(P.yaw);
  for (let k = 0; k < bulbSpots.length; k++) {
    const s = bulbSpots[k];
    const dx = s[0] - P.x, dz = s[2] - P.z, dd = Math.hypot(dx, dz) || 1, f = (dx * vx + dz * vz) / dd;
    const d = dd - 5 * Math.max(0, f) + 4 * Math.max(0, -f);
    if (d < da) { db = da; b = a; da = d; a = k; } else if (d < db) { db = d; b = k; }
  }
  const fl = 0.85 + 0.15 * Math.sin(G.time * 13.0) * Math.sin(G.time * 3.7);
  [a, b].forEach((k, i) => {
    const l = gfx.bulbs[i]; const s = bulbSpots[k];
    l.position.set(s[0], s[1], s[2]);
    l.intensity = 7.0 * pw * fl;
  });
}

export function stats() { return { calls: gfx.calls, triangles: gfx.tris }; }
