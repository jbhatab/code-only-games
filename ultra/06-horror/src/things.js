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
import { makeCreature, newPose, poseBones, placeLight } from './creature.js';
import { Reflector } from 'three/addons/objects/Reflector.js';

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

// ---------------------------------------------------------------- the mirror: a real reflection in dying silver
// The room is rendered again from the mirrored eye into a small target. In the lightning there is someone standing
// behind you: a second creature on a layer only the mirror's camera sees.
const MIRROR_VS = /* glsl */`
uniform mat4 textureMatrix;
varying vec4 vRef; varying vec2 vUv; varying vec3 vW;
void main(){ vUv = uv; vRef = textureMatrix * vec4(position, 1.0); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const MIRROR_FS = /* glsl */`
uniform sampler2D tDiffuse; uniform vec3 color;
uniform float uFlash, uLit; uniform vec3 uCam, uTorch;
varying vec4 vRef; varying vec2 vUv; varying vec3 vW;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
void main(){
  vec2 p = vUv;
  // old glass is not flat: the image swims a little
  vec2 wob = vec2(n2(p * 7.0) - 0.5, n2(p * 7.0 + 9.0) - 0.5) * 0.006;
  vec2 uv = vRef.xy / vRef.w + wob;
  // a soft image, a little smeared where the silver is thin
  float rot = smoothstep(0.55, 0.8, n2(p * vec2(9.0, 12.0)) * 0.7 + n2(p * 40.0) * 0.3 + (1.0 - min(min(p.x, 1.0 - p.x), min(p.y, 1.0 - p.y)) * 6.0) * 0.25);
  float blur = 0.0015 + rot * 0.006;
  vec3 col = texture2D(tDiffuse, uv).rgb * 0.4;
  col += texture2D(tDiffuse, uv + vec2(blur, 0.0)).rgb * 0.15 + texture2D(tDiffuse, uv - vec2(blur, 0.0)).rgb * 0.15;
  col += texture2D(tDiffuse, uv + vec2(0.0, blur)).rgb * 0.15 + texture2D(tDiffuse, uv - vec2(0.0, blur)).rgb * 0.15;
  // the silver gives back only part of the light, warm and grey
  col *= vec3(0.78, 0.75, 0.68);
  // how much light is about, so the grime and the dead silver scatter what is there instead of glowing on their own
  vec3 amb0 = texture2D(tDiffuse, vec2(0.5)).rgb * 0.25 + col * 0.25 + vec3(0.002);
  // your torch, straight back at you
  vec3 V = normalize(vW - uCam);
  vec3 tr = uTorch - vW;
  float glare = pow(max(dot(normalize(reflect(V, vec3(-1.0, 0.0, 0.0))), normalize(tr)), 0.0), 900.0);
  col += vec3(1.0, 0.9, 0.75) * uLit * (glare * 6.0 + pow(max(dot(normalize(reflect(V, vec3(-1.0, 0.0, 0.0))), normalize(tr)), 0.0), 40.0) * 0.08);
  // the silvering has died in patches and spotted all over
  vec2 fg = p * vec2(30.0, 42.0); vec2 fi = floor(fg); vec2 ff = fract(fg) - 0.5;
  vec2 fo = vec2(h(fi + 3.1), h(fi + 7.7)) - 0.5;
  float fr = 0.1 + 0.28 * h(fi + 1.9);
  float fox = smoothstep(fr, fr * 0.3, length(ff - fo * 0.5)) * step(0.8, h(fi)) * 0.75;
  col = mix(col, vec3(0.03, 0.026, 0.02) * (0.5 + n2(p * 80.0)), clamp(rot + fox, 0.0, 1.0));
  // and from the edges in, where the damp got behind the glass: a dark ragged border, feathered into the silver in
  // fern-like runs, with a grey bloom just inside it where the silver is going
  float eD = min(min(p.x, 1.0 - p.x) * 0.52, min(p.y, 1.0 - p.y) * 0.72);
  float fern = n2(p * vec2(60.0, 60.0)) * 0.5 + n2(p * vec2(140.0, 140.0)) * 0.3 + n2(p * 9.0) * 0.2;
  float reach = 0.025 + 0.045 * n2(p * vec2(7.0, 5.0)) + 0.03 * fern;
  float dead = smoothstep(reach, reach * 0.55, eD);
  float bloom = smoothstep(reach * 1.8, reach, eD) * (1.0 - dead);
  col = mix(col, col * 0.55 + amb0 * 0.5, bloom * 0.7);
  col = mix(col, vec3(0.02, 0.017, 0.013) * (0.6 + 0.8 * n2(p * 120.0)), dead);
  // a film of grime and soap over the glass: it greys the image and glows where the torch light catches it
  float haze = smoothstep(0.25, 0.85, n2(p * 4.0) * 0.7 + n2(p * 17.0) * 0.3);
  // dried water spots, each a pale ring
  vec2 sg = p * vec2(26.0, 34.0); vec2 si = floor(sg); vec2 sf = fract(sg) - 0.5;
  float sr = 0.12 + 0.2 * h(si + 4.4);
  float spot = smoothstep(0.05, 0.0, abs(length(sf - (vec2(h(si + 2.2), h(si + 5.5)) - 0.5) * 0.5) - sr)) * step(0.72, h(si + 8.8));
  // and four fingers dragged down through the grime, from about eye height, where someone steadied themselves
  float drag = 0.0;
  for (int i = 0; i < 4; i++) {
    float fx = 0.36 + float(i) * 0.045 + (p.y - 0.75) * 0.08 + sin(p.y * 9.0 + float(i)) * 0.006;
    drag = max(drag, smoothstep(0.013, 0.004, abs(p.x - fx)) * smoothstep(0.8, 0.74, p.y) * smoothstep(0.3 + float(i) * 0.04, 0.42, p.y));
  }
  float film = clamp(haze * 0.45 + spot * 0.5, 0.0, 1.0) * (1.0 - drag * 0.85);
  col = mix(col, col * 0.7 + amb0 * 0.6 + vec3(0.12, 0.11, 0.095) * uLit * 0.35, film);
  col += vec3(0.05, 0.045, 0.04) * uLit * n2(p * 25.0) * n2(p * 3.0) * 0.4;
  col += vec3(0.04, 0.036, 0.03) * drag * (0.2 + uLit * 0.6) * smoothstep(0.004, 0.01, abs(fract(p.x * 140.0) - 0.5) * 0.02);
  gl_FragColor = vec4(col, 1.0);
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
export function buildThings(scene, hunterMesh, tier) {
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
  const mirrorShader = {
    name: 'Mirror',
    uniforms: { tDiffuse: { value: null }, textureMatrix: { value: null }, color: { value: null },
      uFlash: { value: 0 }, uLit: { value: 0 }, uCam: { value: new THREE.Vector3() }, uTorch: { value: new THREE.Vector3() } },
    vertexShader: MIRROR_VS, fragmentShader: MIRROR_FS,
  };
  const phone = tier === 'phone';
  T.mirror = new Reflector(new THREE.PlaneGeometry(0.52, 0.72), {
    textureWidth: phone ? 256 : 520, textureHeight: phone ? 354 : 720, multisample: phone ? 0 : 4, clipBias: 0.003, shader: mirrorShader,
  });
  T.mirror.position.set(20.19, 1.56, 27.6); T.mirror.rotation.y = -Math.PI / 2;
  T.mirrorRoom = roomAt(20, 27.6);
  T.mirror.name = 'mirror';
  scene.add(T.mirror);
  // the one behind you: only the mirror's camera sees layer 1
  T.ghost = makeCreature(tier);
  T.ghost.layers.set(1); T.ghost.castShadow = false; T.ghost.visible = false; T.ghost.frustumCulled = false;
  const gp = newPose(); gp.roll = 0.5; gp.pitch = 0.35; gp.lean = 0.42; gp.reach = 0.35; gp.curl = 0.6; gp.hunch = 0.6; gp.crouch = 0.08;
  poseBones(T.ghost, gp);
  T.ghost.name = 'ghost';
  scene.add(T.ghost);
  // a slab of the dining room ceiling
  const deb = modelMesh('debris', roomAt(47, 24), 47, 24, 0.75);
  if (deb) { deb.visible = false; scene.add(deb); T.debris = deb; }
  // the shape in the lounge window: the same body, standing still
  if (hunterMesh) {
    const s = makeCreature(tier);
    const pose = newPose(); pose.roll = 0.45; pose.pitch = 0.25; pose.lean = 0.34; pose.curl = 0.5; pose.hunch = 1; pose.crouch = 0.13; pose.shift = 0.8;
    poseBones(s, pose);
    s.position.set(39.25, 0, 1.75); s.rotation.y = 0.15; s.visible = false; s.castShadow = false;
    s.name = 'shape';
    scene.add(s); T.shape = s;
  }
}

// ---------------------------------------------------------------- every frame
export function updateThings(visible, camera, lightOn, flash) {
  T.flash = flash;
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
    // only worth a second render when you are in the bath and in front of it
    const inBath = visible.has(T.mirrorRoom) && camera.position.x < 20.19 && Math.abs(camera.position.z - 27.6) < 4.5 && camera.position.x > 14;
    T.mirror.visible = inBath;
    const since = G.time - (G.mirrorGhost ?? -99);
    const ghost = since >= 0 && since < 0.7;
    u.uFlash.value = G.lightning || 0;
    u.uLit.value = lightOn ? 1 : 0;
    u.uCam.value.copy(camera.position);
    if (T.flash) u.uTorch.value.copy(T.flash.position);
    if (inBath && !T.mirrorLayer) { T.mirror.getReflectionCamera(camera).layers.enable(1); T.mirrorLayer = true; }
    T.ghost.visible = ghost;
    if (ghost) {
      // just behind your shoulder, leaning in, its head tilted to listen
      // over the shoulder away from the torch, so its own reflection does not hide it
      const back = 0.62, side = -0.3;
      const yaw = P.camYaw ?? P.yaw;
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      T.ghost.position.set(camera.position.x - fx * back + Math.cos(yaw) * side, 0, camera.position.z - fz * back - Math.sin(yaw) * side);
      T.ghost.rotation.y = Math.atan2(fx, fz);
      placeLight(T.ghost, T.mirrorRoom);
    }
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
    if (T.shape.visible) placeLight(T.shape, roomAt(39.25, 1.75));
  }
}
