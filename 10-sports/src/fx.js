// Effects: halftone dust, sparks, confetti and flame puffs (one instanced draw), big type
// that slams onto the court, shock rings on the concrete, speed lines over the screen.
import * as THREE from 'three';
import { COMMON, uni } from './shaders.js';
import { UNI, INK } from './palette.js';
import { V3, clamp, lerp, Rng } from './util.js';
import { RIM, BALL_R } from './config.js';
import { makeAtlas, PHRASES } from './type.js';

const MAXP = 360;
const rng = new Rng(99);

const PART_VERT = /* glsl */`
attribute vec4 iPos;   // xyz, size
attribute vec4 iCol;   // rgb, alpha
attribute vec4 iInfo;  // kind, rot, life01, seed
varying vec2 vUv;
varying vec4 vCol;
varying vec4 vInfo;
void main() {
  vUv = position.xy;
  vCol = iCol;
  vInfo = iInfo;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float c = cos(iInfo.y), s = sin(iInfo.y);
  vec2 q = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
  vec3 wp = iPos.xyz + (right * q.x + up * q.y) * iPos.w;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;
const PART_FRAG = /* glsl */`
${COMMON}
varying vec2 vUv;
varying vec4 vCol;
varying vec4 vInfo;
void main() {
  vec2 p = vUv * 2.0;
  float k = vInfo.x;
  float a = 0.0;
  if (k < 0.5) {
    // dust: a disc broken into halftone dots toward its edge
    float r = length(p);
    float cover = smoothstep(1.0, 0.2, r) * (1.0 - vInfo.z * 0.7);
    a = halftone(cover, uDot * 0.9, 0.785);
  } else if (k < 1.5) {
    // spark: four point star
    vec2 q = abs(p);
    a = step(q.x * q.y * 6.0 + (q.x + q.y) * 0.4, 0.4);
  } else if (k < 2.5) {
    // confetti: a strip
    a = step(abs(p.x), 0.45) * step(abs(p.y), 1.0);
  } else {
    // flame lick: teardrop in halftone
    vec2 q = p; q.y += 0.3;
    float r = length(q * vec2(1.0, 0.7)) - 0.6 + q.y * 0.25;
    a = halftone(smoothstep(0.4, -0.3, r), uDot * 0.8, 0.5);
  }
  if (a < 0.5) discard;
  gl_FragColor = vec4(vCol.rgb, 1.0);
}
`;

const TEXT_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }
`;
const TEXT_FRAG = /* glsl */`
uniform sampler2D uAtlas;
uniform float uRow;
uniform float uRows;
uniform float uAlpha;
uniform vec3 uTint;
varying vec2 vUv;
void main() {
  vec2 uv = vec2(vUv.x, (uRow + vUv.y) / uRows);
  vec4 t = texture2D(uAtlas, uv);
  if (t.a < 0.5 || uAlpha < 0.02) discard;
  // the atlas stores ink in red, fill in green, offset print in blue
  vec3 ink = vec3(0.106, 0.082, 0.188);
  vec3 c = mix(ink, uTint, t.g);
  c = mix(c, vec3(0.95, 0.33, 0.36), t.b * (1.0 - t.g));
  gl_FragColor = vec4(c, 1.0);
}
`;

const RING_FRAG = /* glsl */`
uniform float uT;
uniform vec3 uCol;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float R = uT;
  float w = 0.08 * (1.0 - uT) + 0.02;
  if (abs(r - R) > w || uT >= 1.0) discard;
  gl_FragColor = vec4(uCol, 1.0);
}
`;

const LINE_VERT = /* glsl */`
attribute vec4 iLine;  // angle, length, offset, width
uniform float uAmt;
uniform vec2 uCenter;
uniform float uTime;
uniform vec2 uAspect;
varying float vA;
void main() {
  float a = iLine.x;
  float spd = fract(iLine.z + uTime * (1.2 + iLine.w * 2.0));
  float r0 = mix(0.55, 1.6, spd);
  float len = iLine.y * uAmt;
  vec2 dir = vec2(cos(a), sin(a));
  vec2 nrm = vec2(-dir.y, dir.x);
  float along = position.y < 0.5 ? r0 : r0 + len;
  float wid = position.y < 0.5 ? iLine.w * 0.012 * uAmt : 0.0;
  vec2 p = uCenter + dir * along * uAspect + nrm * position.x * wid * uAspect;
  vA = uAmt;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;
const LINE_FRAG = /* glsl */`
uniform vec3 uCol;
varying float vA;
void main() { if (vA < 0.02) discard; gl_FragColor = vec4(uCol, 1.0); }
`;

export class Fx {
  constructor(scene, camera, renderer, game, director, audio) {
    this.scene = scene;
    this.camera = camera;
    this.game = game;
    this.dir = director;
    this.audio = audio;
    this.hype = 0.15;
    this.hypeT = 0.15;
    this.flash = 0;
    this.speed = 0;
    this.speedCenter = new THREE.Vector2(0, 0);
    // particles
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.pPos = new Float32Array(MAXP * 4);
    this.pCol = new Float32Array(MAXP * 4);
    this.pInfo = new Float32Array(MAXP * 4);
    g.setAttribute('iPos', new THREE.InstancedBufferAttribute(this.pPos, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('iCol', new THREE.InstancedBufferAttribute(this.pCol, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('iInfo', new THREE.InstancedBufferAttribute(this.pInfo, 4).setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = 0;
    this.pGeo = g;
    this.pMesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: uni(), vertexShader: PART_VERT, fragmentShader: PART_FRAG }));
    this.pMesh.frustumCulled = false;
    this.pMesh.renderOrder = 5;
    scene.add(this.pMesh);
    this.parts = [];
    for (let i = 0; i < MAXP; i++) this.parts.push({ on: false, p: new V3(), v: new V3(), size: 0.1, grow: 0, life: 1, t: 0, kind: 0, rot: 0, spin: 0, col: [1, 1, 1], drag: 1, grav: 0 });
    // slamming type
    const atlas = makeAtlas();
    this.atlas = atlas;
    this.texts = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.ShaderMaterial({
        uniforms: { uAtlas: { value: atlas.texture }, uRow: { value: 0 }, uRows: { value: atlas.rows }, uAlpha: { value: 0 }, uTint: { value: new THREE.Color(INK.sun) } },
        vertexShader: TEXT_VERT, fragmentShader: TEXT_FRAG, side: THREE.DoubleSide, depthWrite: false,
      });
      const pg = new THREE.PlaneGeometry(1, atlas.rowAspect);
      pg.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(pg, m);
      mesh.visible = false;
      mesh.renderOrder = 4;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.texts.push({ mesh, m, t: 0, on: false, x: 0, z: 0, w: 4, rot: 0, landed: false, up: false });
    }
    // shock rings on the floor
    this.rings = [];
    for (let i = 0; i < 3; i++) {
      const m = new THREE.ShaderMaterial({ uniforms: { uT: { value: 1 }, uCol: { value: new THREE.Color(INK.paper) } }, vertexShader: TEXT_VERT, fragmentShader: RING_FRAG, depthWrite: false, side: THREE.DoubleSide });
      const pg = new THREE.PlaneGeometry(1, 1);
      pg.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(pg, m);
      mesh.visible = false;
      mesh.renderOrder = 3;
      scene.add(mesh);
      this.rings.push({ mesh, m, t: 1, size: 3 });
    }
    // overlay: speed lines
    this.oscene = new THREE.Scene();
    this.ocam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const lg = new THREE.InstancedBufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
    const NL = 46;
    const li = new Float32Array(NL * 4);
    for (let i = 0; i < NL; i++) { li[i * 4] = (i / NL) * Math.PI * 2 + rng.range(-0.05, 0.05); li[i * 4 + 1] = rng.range(0.25, 0.7); li[i * 4 + 2] = rng.next(); li[i * 4 + 3] = rng.range(0.4, 1.3); }
    lg.setAttribute('iLine', new THREE.InstancedBufferAttribute(li, 4));
    lg.instanceCount = NL;
    this.lineMat = new THREE.ShaderMaterial({
      uniforms: { uAmt: { value: 0 }, uCenter: { value: this.speedCenter }, uTime: UNI.uTime, uAspect: { value: new THREE.Vector2(1, 1) }, uCol: { value: new THREE.Color(INK.paper) } },
      vertexShader: LINE_VERT, fragmentShader: LINE_FRAG, depthTest: false, depthWrite: false,
    });
    this.lines = new THREE.Mesh(lg, this.lineMat);
    this.lines.frustumCulled = false;
    this.oscene.add(this.lines);
    this.renderer = renderer;
    this.queue = [];
  }

  resize(w, h) {
    const a = w / h;
    this.lineMat.uniforms.uAspect.value.set(a > 1 ? 1 / a : 1, a > 1 ? 1 : a);
  }

  warm(renderer) {
    for (const t of this.texts) t.mesh.visible = true;
    for (const r of this.rings) r.mesh.visible = true;
    this.pGeo.instanceCount = 1;
    renderer.compile(this.scene, this.camera);
    renderer.compile(this.oscene, this.ocam);
    for (const t of this.texts) t.mesh.visible = false;
    for (const r of this.rings) r.mesh.visible = false;
    this.pGeo.instanceCount = 0;
  }

  // ------------------------------------------------------------------ spawning
  spawn(kind, x, y, z, vx, vy, vz, size, life, col, opts) {
    let p = null;
    for (const q of this.parts) if (!q.on) { p = q; break; }
    if (!p) return null;
    p.on = true; p.kind = kind; p.p.set(x, y, z); p.v.set(vx, vy, vz); p.size = size; p.life = life; p.t = 0;
    p.col = col; p.rot = rng.range(0, 6.28); p.spin = rng.range(-8, 8);
    p.grow = opts && opts.grow || 0; p.drag = opts && opts.drag || 2; p.grav = opts && opts.grav !== undefined ? opts.grav : 0;
    return p;
  }
  dust(x, z, n, spread, col) {
    const c = col || _dustCol;
    for (let i = 0; i < n; i++) {
      const a = rng.range(0, 6.28), s = rng.range(0.4, 1.2) * spread;
      this.spawn(0, x + Math.cos(a) * 0.1, 0.06, z + Math.sin(a) * 0.1, Math.cos(a) * s, rng.range(0.2, 0.8), Math.sin(a) * s, rng.range(0.25, 0.5), rng.range(0.4, 0.8), c, { grow: 1.6, drag: 3 });
    }
  }
  sparks(x, y, z, n, col, speed = 4) {
    for (let i = 0; i < n; i++) {
      const a = rng.range(0, 6.28), e = rng.range(-0.3, 1.2), s = rng.range(0.5, 1) * speed;
      this.spawn(1, x, y, z, Math.cos(a) * Math.cos(e) * s, Math.sin(e) * s, Math.sin(a) * Math.cos(e) * s, rng.range(0.08, 0.16), rng.range(0.25, 0.5), col || _sparkCol, { drag: 2.5, grav: 6 });
    }
  }
  confetti(x, y, z, n) {
    for (let i = 0; i < n; i++) {
      const c = _confCols[i % _confCols.length];
      this.spawn(2, x + rng.range(-2, 2), y + rng.range(0, 2), z + rng.range(-2, 2), rng.range(-2, 2), rng.range(1, 4), rng.range(-2, 2), rng.range(0.07, 0.11), rng.range(1.6, 2.6), c, { drag: 1.2, grav: 2.5 });
    }
  }
  flames(a) {
    const P = a.animator.pose;
    for (const i of [8, 12, 15, 19]) {
      if (rng.next() < 0.5) continue;
      const p = P.p[i];
      this.spawn(3, p.x + rng.range(-0.05, 0.05), p.y, p.z + rng.range(-0.05, 0.05), rng.range(-0.2, 0.2), rng.range(0.8, 1.6), rng.range(-0.2, 0.2), rng.range(0.14, 0.24), rng.range(0.3, 0.5), rng.next() < 0.5 ? _flameA : _flameB, { drag: 1.5, grav: -1, grow: -1 });
    }
  }

  // big words that drop out of the sky and hit the concrete
  slamText(word, x, z, tint, width) {
    const row = this.atlas.index[word];
    if (row === undefined) return;
    let t = this.texts.find((q) => !q.on) || this.texts.reduce((a, b) => (a.t > b.t ? a : b));
    t.on = true; t.t = 0; t.landed = false;
    // land between the camera and the play so it never sits on the athletes
    const f = this.dir.focus;
    const side = f.x > 0.6 ? -1 : (f.x < -0.6 ? 1 : (x >= 0 ? 1 : -1));
    t.x = clamp(f.x + side * 2.6, -4.6, 4.6); t.z = clamp(f.z - 0.9, 1.4, 9.0);
    // keep it out of the lower screen corners, where the thumbs are (the camera may have just cut)
    this.camera.updateMatrixWorld();
    for (let i = 0; i < 6; i++) {
      _sp.set(t.x, 0, t.z).project(this.camera);
      if (_sp.y > -0.4 && Math.abs(_sp.x) < 0.62) break;
      t.z = Math.max(0.6, t.z - 0.5); t.x = lerp(t.x, f.x, 0.3);
    }
    const ww = width || clamp(0.9 + word.length * 0.3, 2.0, 3.6);
    t.w = ww / this.atlas.widths[row];
    t.rot = rng.range(-0.12, 0.12);
    t.m.uniforms.uRow.value = row;
    t.m.uniforms.uTint.value.setHex(tint || INK.sun);
    t.mesh.visible = true;
  }

  ring(x, z, size, col) {
    const r = this.rings.find((q) => q.t >= 1) || this.rings[0];
    r.t = 0; r.size = size;
    r.mesh.position.set(x, 0.02, z);
    r.m.uniforms.uCol.value.setHex(col || INK.paper);
    r.mesh.visible = true;
  }

  burst(amt, x, y) { this.speed = Math.max(this.speed, amt); if (x !== undefined) this.speedCenter.set(x, y); }

  // ------------------------------------------------------------------ events
  onEvent(type, d) {
    const g = this.game;
    switch (type) {
      case 'anim': {
        const a = d.a;
        if (d.e === 'land') { this.dust(a.pos.x, a.pos.z, a.landVy < -4 ? 10 : 5, 1.3); }
        else if (d.e === 'stepHard' && rng.next() < 0.35) { this.dust(a.pos.x, a.pos.z, 1, 0.6); }
        break;
      }
      case 'ball':
        if (d.type === 'rim') { this.sparks(g.ball.pos.x, g.ball.pos.y, g.ball.pos.z, Math.min(10, 2 + d.amt * 2), _sparkCol, 2.5); this.hypeT += 0.04; }
        if (d.type === 'bounce' && d.amt > 2) this.dust(g.ball.pos.x, g.ball.pos.z, 2, 0.5);
        break;
      case 'slam': {
        const a = d.a;
        this.dir.shake(1.0);
        this.dir.kick(1.0);
        this.flash = 1;
        this.burst(1.2, 0, 0.25);
        this.sparks(RIM.x, RIM.y, RIM.z, 22, _sparkCol, 5);
        this.ring(RIM.x, RIM.z + 0.2, 4.5, INK.paper);
        this.hypeT = 1;
        this.slamText(d.shot.poster ? 'POSTERIZED' : (a.heated > 0 ? 'HEAT CHECK' : 'SLAM!'), a.pos.x * 0.5, 2.6, d.shot.poster ? INK.coral : INK.sun);
        break;
      }
      case 'score': {
        const s = d.shot;
        const a = d.a;
        const x = a.pos.x * 0.5, z = 3.2;
        if (s.kind !== 'dunk') {
          let w = 'BUCKET';
          if (s.kind === 'jumper' && d.clean) w = 'SWISH';
          if (d.pts === 2) w = d.clean ? 'SPLASH' : 'FROM DEEP';
          if (s.kind === 'layup') w = d.clean ? 'KISSED IN' : 'BUCKET';
          if (s.perfect) w = 'PURE';
          this.slamText(w, x, z, a.id === 0 ? INK.sun : INK.coral);
          this.hypeT = Math.max(this.hypeT, d.pts === 2 ? 0.8 : 0.6);
          if (d.pts === 2 || s.perfect) this.flash = Math.max(this.flash, 0.5);
        }
        if (a.heated > 0) this.confetti(RIM.x, RIM.y, RIM.z + 1, 40);
        if (d.gamePoint) { this.confetti(0, 4, 3, 120); this.flash = 1; }
        break;
      }
      case 'shot':
        if (d.rating === 'pure') { this.sparks(g.ball.pos.x, g.ball.pos.y, g.ball.pos.z, 10, _pureCol, 2.2); this.burst(0.5, 0, 0.3); }
        break;
      case 'block':
        this.dir.shake(0.7);
        this.flash = 0.7;
        this.sparks(g.ball.pos.x, g.ball.pos.y, g.ball.pos.z, 16, _sparkCol, 4);
        this.slamText('REJECTED', d.a.pos.x * 0.5, 3.5, d.a.id === 0 ? INK.sun : INK.coral);
        this.hypeT = 1;
        this.burst(0.8);
        break;
      case 'steal':
        this.slamText('PICKED', d.a.pos.x, d.a.pos.z - 1, d.a.id === 0 ? INK.teal : INK.coral);
        this.hypeT = Math.max(this.hypeT, 0.6);
        this.dust(d.a.pos.x, d.a.pos.z, 4, 1);
        break;
      case 'ankles':
        this.dir.shake(0.5);
        this.dir.kick(0.6);
        this.slamText('ANKLES!', d.victim.pos.x, d.victim.pos.z - 1.2, d.a.id === 0 ? INK.sun : INK.coral);
        this.dust(d.victim.pos.x, d.victim.pos.z, 12, 1.6);
        this.ring(d.victim.pos.x, d.victim.pos.z, 2.6, INK.sun);
        this.hypeT = 1;
        this.flash = 0.6;
        this.burst(0.7);
        break;
      case 'heated':
        this.slamText('HEATED', 0, 3.4, INK.orange);
        this.flash = 1;
        this.burst(1.0);
        this.hypeT = 1;
        this.dir.shake(0.4);
        break;
      case 'turnover':
        this.slamText(d.kind === 'clock' ? 'SHOT CLOCK' : 'TURNOVER', 0, 4, INK.coral);
        break;
      case 'noclear':
        this.slamText('CLEAR IT', 0, 4, INK.coral);
        break;
      case 'intro':
        this.slamText('FIRST TO 11', 0, 5.2, INK.sun);
        break;
      case 'over':
        this.slamText(d.win ? 'BLOCK LIT' : 'LIGHTS OUT', 0, 4.4, d.win ? INK.sun : INK.coral);
        if (d.win) this.confetti(0, 5, 4, 160);
        this.hypeT = 1;
        break;
      case 'cleared':
        break;
      default: break;
    }
  }

  // ------------------------------------------------------------------ update
  tick(dt) {
    // crowd energy
    this.hypeT = Math.max(0.12, this.hypeT - dt * 0.18);
    const g = this.game;
    let base = 0.12 + g.sunset * 0.15 + g.heatLook * 0.35;
    if (g.score[0] >= 10 || g.score[1] >= 10) base += 0.2;
    this.hypeT = Math.max(this.hypeT, base);
    this.hype += (this.hypeT - this.hype) * (1 - Math.exp(-dt * 4));
    this.flash = Math.max(0, this.flash - dt * 1.4);
    this.speed = Math.max(0, this.speed - dt * 1.6);
    // heated flames
    for (const a of g.athletes) if (a.heated > 0 && !g.replay && rng.next() < 0.6) this.flames(a);
    // particles
    for (const p of this.parts) {
      if (!p.on) continue;
      p.t += dt;
      if (p.t >= p.life) { p.on = false; continue; }
      p.v.y -= p.grav * dt;
      p.v.multiplyScalar(Math.exp(-p.drag * dt));
      p.p.addScaledVector(p.v, dt);
      if (p.p.y < 0.03 && p.kind === 2) { p.p.y = 0.03; p.v.set(0, 0, 0); }
      p.rot += p.spin * dt;
    }
    // type
    for (const t of this.texts) {
      if (!t.on) continue;
      t.t += dt;
      const fall = 0.16;
      if (t.t > fall && !t.landed) {
        t.landed = true;
        this.dir.shake(0.35);
        this.dust(t.x, t.z, 6, 2.2);
        if (this.audio) this.audio.thud();
      }
      if (t.t > 1.5) { t.on = false; t.mesh.visible = false; }
    }
    for (const r of this.rings) if (r.t < 1) r.t = Math.min(1, r.t + dt * 1.8);
  }

  render() {
    // particles to buffers
    let n = 0;
    for (const p of this.parts) {
      if (!p.on) continue;
      const k = n * 4;
      const life = p.t / p.life;
      this.pPos[k] = p.p.x; this.pPos[k + 1] = p.p.y; this.pPos[k + 2] = p.p.z;
      this.pPos[k + 3] = p.size * (1 + p.grow * life) * (p.kind === 1 ? 1 - life : 1);
      this.pCol[k] = p.col[0]; this.pCol[k + 1] = p.col[1]; this.pCol[k + 2] = p.col[2]; this.pCol[k + 3] = 1;
      this.pInfo[k] = p.kind; this.pInfo[k + 1] = p.rot; this.pInfo[k + 2] = life; this.pInfo[k + 3] = 0;
      n++;
    }
    this.pGeo.instanceCount = n;
    this.pMesh.visible = n > 0;
    if (n > 0) {
      this.pGeo.attributes.iPos.needsUpdate = true;
      this.pGeo.attributes.iCol.needsUpdate = true;
      this.pGeo.attributes.iInfo.needsUpdate = true;
    }
    for (const t of this.texts) {
      if (!t.on) continue;
      const fall = 0.16;
      const u = clamp(t.t / fall, 0, 1);
      let s = lerp(1.45, 1, u * u);
      if (t.landed) s = 1 + Math.exp(-(t.t - fall) * 14) * 0.12 * Math.cos((t.t - fall) * 40);
      const out = clamp((t.t - 1.2) / 0.3, 0, 1);
      // falls standing up toward the camera and slaps down onto a leaning angle
      const lift = lerp(1.25, 0.5, u * u);
      const sc = t.w * s * (1 - out * 0.3);
      const half = this.atlas.rowAspect * 0.5 * sc;
      t.mesh.position.set(t.x, lerp(1.3, 0, u * u) + Math.sin(lift) * half + 0.02, t.z + (1 - Math.cos(lift)) * half);
      t.mesh.rotation.set(lift, t.rot, 0);
      t.mesh.scale.setScalar(sc);
      t.m.uniforms.uAlpha.value = 1 - out;
      t.mesh.visible = out < 1;
    }
    for (const r of this.rings) {
      r.mesh.visible = r.t < 1;
      if (r.t < 1) { r.m.uniforms.uT.value = r.t; r.mesh.scale.setScalar(r.size); }
    }
    this.lineMat.uniforms.uAmt.value = Math.min(1, this.speed);
    this.lines.visible = this.speed > 0.02;
  }

  renderOverlay() {
    if (!this.lines.visible) return;
    this.renderer.render(this.oscene, this.ocam);
  }
}
const _dustCol = [0.95, 0.85, 0.7];
const _sp = new V3();
const _sparkCol = [1.0, 0.85, 0.3];
const _pureCol = [1.0, 0.97, 0.88];
const _flameA = [1.0, 0.82, 0.25];
const _flameB = [1.0, 0.42, 0.18];
const _confCols = [[1, 0.82, 0.25], [0.12, 0.64, 0.64], [0.95, 0.33, 0.36], [1, 0.95, 0.84], [0.72, 0.23, 0.49]];
