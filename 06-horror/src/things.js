// The things that change while you play: keys and batteries you take, the four stopped clock faces
// (drawn for this night's hours), the safe door, the record, the mirror, the falling ceiling,
// and the tall shape in the lounge window.
import * as THREE from 'three';
import { ITEMS, ROOMS } from './layout.js';
import { G } from './state.js';
import { P } from './player.js';
import { getModel, appendModel, accToGeometry, newAcc, propMaterial } from './props.js';
import { roomAt, skyAt } from './world.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const T = { chain: null, chainT: -1, items: [], faces: null, faceKey: '', safeDoor: null, safeA: 0, record: null, mirror: null, debris: null, shape: null, canvas: null, tex: null };
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _y = new THREE.Vector3(0, 1, 0);

function modelMesh(name, room, wx, wz, scale) {
  const model = getModel(name);
  if (!model) return null;
  const acc = newAcc();
  _q.identity(); _m4.compose(_v.set(0, 0, 0), _q, _s.set(scale || 1, scale || 1, scale || 1));
  const sky = skyAt(wx, wz, room);
  appendModel(acc, model, _m4, room, () => sky);
  const mesh = new THREE.Mesh(accToGeometry(acc), propMaterial);
  mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}

// ---------------------------------------------------------------- clock faces, drawn on a canvas
const FACES = [
  // sym: centre, radius, facing (degrees, 0 = +z)
  { c: [44.418, 1.45, 9], r: 0.094, f: -90 },
  { c: [14.093, 1.9, 23.2], r: 0.17, f: 90 },
  { c: [9.177, 2.0, 6.2], r: 0.17, f: -90 },
  { c: [49, 2.4, 17.369], r: 0.238, f: 0 },
];
const ROMAN = ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];

function drawSymbol(g, sym, x, y, s) {
  g.save(); g.translate(x, y); g.scale(s, s);
  g.strokeStyle = '#3b2a1c'; g.fillStyle = '#3b2a1c'; g.lineWidth = 2.2; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath();
  if (sym === 0) { // shell: a fan of ribs
    for (let k = 0; k <= 6; k++) { const a = Math.PI * (1.12 + k * 0.127); g.moveTo(0, 8); g.lineTo(Math.cos(a) * 18, 8 + Math.sin(a) * 18); }
    g.moveTo(-17, 2); g.quadraticCurveTo(0, -20, 17, 2);
    g.moveTo(-4, 8); g.lineTo(4, 8); g.stroke();
  } else if (sym === 1) { // gull: two shallow wings
    g.moveTo(-20, -2); g.quadraticCurveTo(-10, -12, 0, 2); g.quadraticCurveTo(10, -12, 20, -2); g.stroke();
  } else if (sym === 2) { // anchor
    g.moveTo(0, -16); g.lineTo(0, 14); g.moveTo(-8, -9); g.lineTo(8, -9);
    g.moveTo(-14, 4); g.quadraticCurveTo(-12, 16, 0, 15); g.quadraticCurveTo(12, 16, 14, 4); g.stroke();
    g.beginPath(); g.arc(0, -19, 3.5, 0, Math.PI * 2); g.stroke();
  } else { // wave: a curling crest
    g.moveTo(-20, 8); g.bezierCurveTo(-12, 8, -8, -14, 6, -12); g.bezierCurveTo(16, -10, 14, 2, 6, 0); g.bezierCurveTo(2, -1, 2, -6, 7, -6);
    g.moveTo(-20, 14); g.bezierCurveTo(-8, 10, 8, 18, 20, 12); g.stroke();
  }
  g.restore();
}

function drawFaces() {
  const g = T.canvas.getContext('2d');
  let seed = 7;
  const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let k = 0; k < 4; k++) {
    const ox = k * 256 + 128, oy = 128;
    g.save();
    const grd = g.createRadialGradient(ox - 20, oy - 30, 10, ox, oy, 128);
    grd.addColorStop(0, '#d9ccad'); grd.addColorStop(0.7, '#c4b38f'); grd.addColorStop(1, '#8f7d5e');
    g.fillStyle = grd; g.fillRect(k * 256, 0, 256, 256);
    // damp: brown blooms and foxing
    for (let i = 0; i < 26; i++) {
      const x = ox + (r() - 0.5) * 240, y = oy + (r() - 0.5) * 240, rr = 4 + r() * 26;
      const sg = g.createRadialGradient(x, y, 0, x, y, rr);
      sg.addColorStop(0, 'rgba(110,80,40,' + (0.08 + r() * 0.18).toFixed(2) + ')'); sg.addColorStop(1, 'rgba(110,80,40,0)');
      g.fillStyle = sg; g.beginPath(); g.arc(x, y, rr, 0, Math.PI * 2); g.fill();
    }
    g.translate(ox, oy);
    g.strokeStyle = '#2c2118'; g.lineWidth = 3; g.beginPath(); g.arc(0, 0, 118, 0, Math.PI * 2); g.stroke();
    g.lineWidth = 1.2; g.beginPath(); g.arc(0, 0, 92, 0, Math.PI * 2); g.stroke();
    for (let m = 0; m < 60; m++) {
      const a = m / 60 * Math.PI * 2, big = m % 5 === 0;
      g.lineWidth = big ? 3 : 1.2;
      g.beginPath(); g.moveTo(Math.sin(a) * 112, -Math.cos(a) * 112); g.lineTo(Math.sin(a) * (big ? 100 : 106), -Math.cos(a) * (big ? 100 : 106)); g.stroke();
    }
    g.fillStyle = '#231a12'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '600 21px "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
    for (let h = 0; h < 12; h++) {
      const a = h / 12 * Math.PI * 2;
      g.save(); g.translate(Math.sin(a) * 76, -Math.cos(a) * 76); g.rotate(a); g.fillText(ROMAN[h], 0, 0); g.restore();
    }
    drawSymbol(g, k, 0, 40, 1.15);
    // the hands, stopped: the hour hand on its hour, the minute hand straight up
    const hour = (G.clockHours && G.clockHours[k]) || 12;
    const ha = (hour % 12) / 12 * Math.PI * 2;
    g.fillStyle = '#16110c';
    g.save(); g.rotate(ha);
    g.beginPath(); g.moveTo(-6, 12); g.lineTo(-4.5, -34); g.lineTo(-13, -46); g.lineTo(0, -64); g.lineTo(13, -46); g.lineTo(4.5, -34); g.lineTo(6, 12); g.closePath(); g.fill();
    g.restore();
    g.beginPath(); g.moveTo(-2.5, 14); g.lineTo(-1.5, -86); g.lineTo(0, -96); g.lineTo(1.5, -86); g.lineTo(2.5, 14); g.closePath(); g.fill();
    g.beginPath(); g.arc(0, 0, 6, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#7a6a3a'; g.beginPath(); g.arc(0, 0, 2.5, 0, Math.PI * 2); g.fill();
    g.restore();
  }
  T.tex.needsUpdate = true;
}

function buildFaces(scene) {
  T.canvas = document.createElement('canvas'); T.canvas.width = 1024; T.canvas.height = 256;
  T.tex = new THREE.CanvasTexture(T.canvas);
  T.tex.colorSpace = THREE.SRGBColorSpace; T.tex.anisotropy = 4;
  const pos = [], nor = [], uv = [], idx = [];
  const SEG = 28;
  FACES.forEach((f, k) => {
    const base = pos.length / 3;
    const a = f.f * Math.PI / 180, nx = Math.sin(a), nz = Math.cos(a);
    // right vector in the face plane
    const rx = Math.cos(a), rz = -Math.sin(a);
    pos.push(f.c[0], f.c[1], f.c[2]); nor.push(nx, 0, nz); uv.push((k * 256 + 128) / 1024, 0.5);
    for (let i = 0; i <= SEG; i++) {
      const t = i / SEG * Math.PI * 2, cx = Math.cos(t), cy = Math.sin(t);
      pos.push(f.c[0] + rx * cx * f.r, f.c[1] + cy * f.r, f.c[2] + rz * cx * f.r);
      nor.push(nx, 0, nz);
      uv.push((k * 256 + 128 + cx * 124) / 1024, 0.5 + cy * 124 / 256);
      if (i < SEG) idx.push(base, base + 1 + i, base + 2 + i);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  const m = new THREE.MeshStandardMaterial({ map: T.tex, color: 0xb4aa9a, roughness: 0.55, metalness: 0, envMapIntensity: 0 });
  T.faces = new THREE.Mesh(g, m);
  T.faces.name = 'clockFaces';
  scene.add(T.faces);
}

// ---------------------------------------------------------------- the mirror: dark old silvering, and once, someone behind you
const MIRROR_VS = /* glsl */`
varying vec2 vUv; varying vec3 vW;
void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const MIRROR_FS = /* glsl */`
uniform float uGhost, uFlash, uLit; uniform vec3 uCam;
varying vec2 vUv; varying vec3 vW;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
void main(){
  vec2 p = vUv;
  // a reflection that moves with you: a soft band of what is behind
  vec3 V = normalize(vW - uCam);
  float band = smoothstep(0.6, 0.0, abs(p.y - 0.55 + V.y * 0.6)) * 0.5 + 0.2;
  vec3 col = vec3(0.012, 0.014, 0.016) * band;
  // the flashlight bounces straight back at you
  vec2 hp = vec2(0.5 - V.z * 1.2, 0.5 - V.y * 1.2);
  col += vec3(1.0, 0.92, 0.78) * uLit * (exp(-dot(p - hp, p - hp) * 160.0) * 0.35 + exp(-dot(p - hp, p - hp) * 12.0) * 0.03);
  col += vec3(0.6, 0.7, 0.85) * uFlash * 0.25 * band;
  // in the lightning, a hooded head over your shoulder
  if (uGhost > 0.0) {
    // a tall hooded head tilted to listen, sloping shoulders: dark against the flash
    vec2 q = p - vec2(0.6, 0.62);
    float ca = cos(0.3), sa = sin(0.3);
    q = vec2(ca * q.x - sa * q.y, sa * q.x + ca * q.y);
    float hood = length(q * vec2(1.0, 0.7) + vec2(0.0, max(q.y, 0.0) * 0.3)) - 0.1;
    float head = smoothstep(0.01, -0.004, hood);
    float w = clamp(0.035 + (0.52 - p.y) * 1.5, 0.0, 0.34);
    float body = smoothstep(0.012, -0.004, abs(p.x - 0.6 + (0.52 - p.y) * 0.08) - w) * step(p.y, 0.52);
    float fig = max(head, body);
    float folds = 0.78 + 0.22 * sin(q.x * 55.0 + n2(p * 9.0) * 5.0);
    vec3 face = vec3(0.34, 0.33, 0.3) * folds * (0.4 + 0.6 * uFlash) * smoothstep(-0.11, 0.05, -q.y + q.x * 0.6);
    vec3 cloth = mix(vec3(0.004, 0.004, 0.005), face, head);
    col = mix(col, cloth, fig * uGhost);
  }
  // the silvering has died in patches
  float rot = smoothstep(0.55, 0.8, n2(p * vec2(9.0, 12.0)) * 0.7 + n2(p * 40.0) * 0.3 + (1.0 - min(min(p.x, 1.0 - p.x), min(p.y, 1.0 - p.y)) * 6.0) * 0.25);
  col = mix(col, vec3(0.03, 0.026, 0.02) * (0.5 + n2(p * 80.0)), rot);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

// ---------------------------------------------------------------- the chain through the front door handles
function chainGeometry() {
  const parts = [];
  const iron = [0.05, 0.032, 0.022], brass = [0.16, 0.1, 0.035];
  const colorize = (g, c) => {
    const n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = c[0]; a[i * 3 + 1] = c[1]; a[i * 3 + 2] = c[2]; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    g.deleteAttribute('uv');
    return g;
  };
  const m = new THREE.Matrix4(), t = new THREE.Vector3(), n = new THREE.Vector3(), b = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const strand = (pts) => {
    const curve = new THREE.CatmullRomCurve3(pts);
    const L = curve.getLength(), count = Math.floor(L / 0.046);
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) / count;
      const p = curve.getPointAt(u); curve.getTangentAt(u, t);
      n.crossVectors(t, up).normalize(); if (n.lengthSq() < 0.1) n.set(0, 0, 1);
      b.crossVectors(t, n);
      if (i % 2) { const tmp = n.clone(); n.copy(b); b.copy(tmp).negate(); }
      const g = new THREE.TorusGeometry(0.021, 0.0075, 4, 8);
      g.scale(1.45, 1, 1);
      m.makeBasis(t, n, b).setPosition(p);
      g.applyMatrix4(m);
      parts.push(colorize(g, iron));
    }
  };
  const z = 0.97;
  strand([new THREE.Vector3(24.78, 1.32, z), new THREE.Vector3(25.0, 1.3, z + 0.02), new THREE.Vector3(25.22, 1.32, z)]);
  strand([new THREE.Vector3(24.78, 1.06, z), new THREE.Vector3(24.9, 0.93, z + 0.02), new THREE.Vector3(25.0, 0.88, z + 0.03), new THREE.Vector3(25.12, 0.93, z + 0.02), new THREE.Vector3(25.22, 1.06, z)]);
  strand([new THREE.Vector3(24.78, 1.32, z), new THREE.Vector3(24.76, 1.2, z + 0.01), new THREE.Vector3(24.78, 1.06, z)]);
  strand([new THREE.Vector3(25.22, 1.32, z), new THREE.Vector3(25.24, 1.2, z + 0.01), new THREE.Vector3(25.22, 1.06, z)]);
  // the padlock
  const body = new THREE.BoxGeometry(0.075, 0.085, 0.03, 1, 1, 1); body.translate(25.0, 0.79, z + 0.035); parts.push(colorize(body, brass));
  const shackle = new THREE.TorusGeometry(0.026, 0.006, 5, 10, Math.PI); shackle.translate(25.0, 0.833, z + 0.035); parts.push(colorize(shackle, iron));
  const hole = new THREE.CylinderGeometry(0.008, 0.008, 0.005, 6); hole.rotateX(Math.PI / 2); hole.translate(25.0, 0.775, z + 0.052); parts.push(colorize(hole, [0.02, 0.02, 0.02]));
  return mergeGeometries(parts.map(g => g.toNonIndexed()));
}

// ---------------------------------------------------------------- build
export function buildThings(scene, hunterMesh) {
  window.__things = T;
  // keys, batteries, the manager's note
  ITEMS.forEach((it, i) => {
    const name = it.kind === 'key' ? 'key' : it.kind === 'battery' ? 'battery' : it.id === 'n_manager' ? 'paper' : null;
    if (!name) return;
    const room = roomAt(it.p[0], it.p[2]);
    const mesh = modelMesh(name, room, it.p[0], it.p[2], name === 'key' ? 1.3 : 1);
    if (!mesh) return;
    mesh.position.set(it.p[0], it.p[1], it.p[2]);
    mesh.rotation.y = (i * 2.399) % (Math.PI * 2);
    mesh.castShadow = false;
    mesh.name = 'item:' + it.id;
    scene.add(mesh);
    T.items.push({ it, mesh, room });
  });
  buildFaces(scene);
  T.chain = new THREE.Mesh(chainGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.35, roughness: 0.78 }));
  T.chain.castShadow = true; T.chain.name = 'chain';
  scene.add(T.chain);
  // the safe door, on its hinge
  const door = modelMesh('safeDoor', roomAt(1.9, 6.6), 1.9, 6.6, 1);
  if (door) {
    const pivot = new THREE.Group();
    pivot.position.set(1.9, 0.13, 6.91);
    pivot.rotation.y = Math.PI / 2;
    pivot.add(door);
    scene.add(pivot);
    T.safeDoor = pivot; T.safeRoom = roomAt(1.9, 6.6);
  }
  // the record, on the radiogram once it plays
  const rec = modelMesh('record', roomAt(21, 21.5), 21, 21.5, 1);
  if (rec) { rec.position.set(20.95, 0.96, 21.5); rec.castShadow = false; rec.visible = false; scene.add(rec); T.record = rec; }
  // the mirror in suite 7's bath
  const mm = new THREE.ShaderMaterial({
    uniforms: { uGhost: { value: 0 }, uFlash: { value: 0 }, uLit: { value: 0 }, uCam: { value: new THREE.Vector3() } },
    vertexShader: MIRROR_VS, fragmentShader: MIRROR_FS,
  });
  T.mirror = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.72), mm);
  T.mirror.position.set(20.19, 1.56, 27.6); T.mirror.rotation.y = -Math.PI / 2;
  T.mirrorRoom = roomAt(20, 27.6);
  scene.add(T.mirror);
  // a slab of the dining room ceiling
  const deb = modelMesh('debris', roomAt(47, 24), 47, 24, 0.75);
  if (deb) { deb.visible = false; scene.add(deb); T.debris = deb; }
  // the shape in the lounge window: the same body, standing still
  if (hunterMesh) {
    const s = new THREE.Mesh(hunterMesh.geometry, hunterMesh.material);
    s.position.set(39.25, 0, 1.75); s.rotation.y = 0.15; s.visible = false; s.castShadow = false;
    s.name = 'shape';
    scene.add(s); T.shape = s;
  }
}

// ---------------------------------------------------------------- every frame
export function updateThings(visible, camera, lightOn) {
  for (const o of T.items) o.mesh.visible = visible.has(o.room) && !G.taken.has(o.it.id);
  // the chain slithers to the floor when it is unlocked
  if (T.chain) {
    T.chain.visible = visible.has(roomAt(25, 3));
    if (!G.chainOff) { T.chainT = -1; T.chain.position.set(0, 0, 0); T.chain.rotation.set(0, 0, 0); }
    else {
      if (T.chainT < 0) T.chainT = G.time;
      const f = Math.min(1, (G.time - T.chainT) / 0.45);
      T.chain.position.set(0, -0.86 * f * f, 0.15 * f);
      T.chain.rotation.set(0, 0, 0);
    }
  }
  // faces follow this night's hours
  const key = G.clockHours ? G.clockHours.join(',') : '';
  if (key !== T.faceKey) { T.faceKey = key; drawFaces(); }
  // the safe door swings when the dials are right
  if (T.safeDoor) {
    const want = G.safeOpen ? -1.95 : 0;
    T.safeA += (want - T.safeA) * (G.safeOpen ? 0.035 : 1);
    T.safeDoor.rotation.y = Math.PI / 2 + T.safeA;
    T.safeDoor.visible = visible.has(T.safeRoom);
  }
  if (T.record) {
    const on = G.radiogramOn || (G.phase === 'over' && G.ending === 'waltz');
    T.record.visible = on;
    if (on) T.record.rotation.y = -G.time * 3.46;
  }
  if (T.mirror) {
    const u = T.mirror.material.uniforms;
    T.mirror.visible = visible.has(T.mirrorRoom);
    const since = G.time - (G.mirrorGhost ?? -99);
    u.uGhost.value = since >= 0 && since < 0.5 ? 1 : 0;
    u.uFlash.value = G.lightning || 0;
    u.uLit.value = lightOn ? 1 : 0;
    u.uCam.value.copy(camera.position);
  }
  if (T.debris) {
    const t = G.debrisFall >= 0 ? G.time - G.debrisFall : -1;
    T.debris.visible = t >= -0.05 && visible.has(roomAt(47, 24));
    if (t >= 0 && G.debrisAt) {
      const fall = Math.min(t, 0.62);
      T.debris.position.set(G.debrisAt[0], Math.max(0, 4.3 - 0.5 * 11 * fall * fall), G.debrisAt[1]);
      T.debris.rotation.set(t < 0.62 ? 0.9 - fall * 1.4 : 0, 0.6, t < 0.62 ? 0.4 - fall : 0);
    }
  }
  if (T.shape) {
    const since = G.time - (G.shapeT ?? -99);
    T.shape.visible = since >= 0 && since < 0.55 && visible.has(roomAt(39.25, 2));
  }
}
