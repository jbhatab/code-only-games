// The clay miniature: builds every mesh at load, then mirrors the simulation each frame.

import * as THREE from 'three';
import * as L from './layout.js';
import { StrandView } from './strands.js';
import { clayMaterial, mergeClay } from './clay.js';
import * as PR from './props.js';
import { People } from './people.js';
import { LiquidDiscs, liquidMaterial, Stream } from './liquids.js';
import { World } from './world.js';
import { Fx } from './fx.js';
import { Post } from './post.js';
import { clamp, lerp } from './util.js';
import { STRANDS } from './noodles.js';

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler();

const clampP = (x) => Math.max(-1, Math.min(1, x));

export class View {
  constructor(canvas, game) {
    this.g = game; this.sim = game.sim;
    this.phone = game.phone;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.info.autoReset = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = !this.phone;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#141628');
    this.scene.fog = new THREE.FogExp2(new THREE.Color('#1c2040'), 0.045);
    this.cam = new THREE.PerspectiveCamera(30, 1, 0.3, 80);
    this.time = 0;
    this.shake = 0;
  }

  async build(progress) {
    const S = this.scene, sim = this.sim;
    this.buildTimes = [];
    let t0 = performance.now();
    const step = async (f) => { const t1 = performance.now(); this.buildTimes.push([f, Math.round(t1 - t0)]); t0 = t1; progress(f); await PR.pause(); };
    this.clay = clayMaterial({ rough: 0.62 });
    this.clayGloss = clayMaterial({ rough: 0.28, print: 0.6, env: 0.9 });
    this.clayMetal = clayMaterial({ rough: 0.36, print: 0.8, env: 1.0 });

    // environment light for reflections: a dim street with warm lantern blobs
    this.makeEnv();
    await step(0.05);

    // ---- static stall: one merged mesh per material ----
    const parts = [];
    parts.push(PR.counterTop()); await step(0.1);
    parts.push(PR.counterBody()); await step(0.16);
    parts.push(PR.postsAndRoof()); await step(0.2);
    this.roof = new THREE.Mesh(PR.roof(), this.clay);
    this.roof.castShadow = false; this.roof.receiveShadow = true;
    this.roof.name = 'roof';
    S.add(this.roof);
    await step(0.22);
    parts.push(PR.stools()); await step(0.26);
    parts.push(PR.noodleBox()); await step(0.3);
    parts.push(PR.bucket()); await step(0.32);
    parts.push(PR.board()); await step(0.34);
    parts.push(PR.tray()); await step(0.38);
    parts.push(PR.clutter()); await step(0.42);
    this.partTris = parts.map((g) => g.index.count / 3);
    const stall = new THREE.Mesh(mergeClay(parts), this.clay);
    stall.receiveShadow = true; stall.castShadow = false;
    S.add(stall);
    const pots = [PR.boilPot()];
    await step(0.46);
    sim.pots.forEach((p, i) => pots.push(PR.brothPot(p, i)));
    const potMesh = new THREE.Mesh(mergeClay(pots), this.clayMetal);
    potMesh.receiveShadow = true; potMesh.castShadow = true;
    S.add(potMesh);
    await step(0.5);

    // ---- the world around: ground, market, rain, lanterns, cloth ----
    this.world = new World(this);
    await this.world.build(step);
    await step(0.62);

    // ---- dynamic props ----
    const inst = (geo, mat, n, cast = true) => {
      const im = new THREE.InstancedMesh(geo, mat, n);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false; im.castShadow = cast; im.receiveShadow = true;
      for (let i = 0; i < n; i++) im.setMatrixAt(i, ZERO);
      S.add(im);
      return im;
    };
    this.bowlIM = inst(PR.bowlGeo(), this.clayGloss, sim.bowls.length);
    await step(0.66);
    this.basketIM = inst(PR.basketGeo(), this.clay, 3);
    this.ladleIM = inst(PR.ladleGeo(), this.clayMetal, 2);
    this.knifeIM = inst(PR.knifeGeo(), this.clayMetal, 1);
    this.jugIM = inst(PR.jugGeo(), this.clayGloss, 1);
    this.kettleIM = inst(PR.kettleGeo(), this.clayGloss, 2);
    this.cupGeo = PR.cupGeo();
    this.cookHand = new THREE.Mesh(PR.cookHandGeo(), this.clay);
    this.cookHand.castShadow = true; this.cookHand.visible = false; this.cookHand.name = 'cookHand';
    S.add(this.cookHand);
    this.handK = 0; this.handPos = new THREE.Vector3(); this.handRot = new THREE.Euler();
    // a soft contact shadow under whatever is held, so its height reads on any screen
    const blobMat = new THREE.ShaderMaterial({
      uniforms: { uA: { value: 0.5 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform float uA; varying vec2 vUv; void main() { float r = length(vUv); float a = (1.0 - smoothstep(0.2, 1.0, r)) * uA; gl_FragColor = vec4(0.05, 0.02, 0.0, a); }',
      transparent: true, depthWrite: false,
    });
    const bg = new THREE.PlaneGeometry(1, 1); bg.rotateX(-Math.PI / 2);
    this.blob = new THREE.Mesh(bg, blobMat); this.blob.renderOrder = 3; this.blob.visible = false; this.blob.name = 'blob';
    S.add(this.blob);
    await step(0.7);
    const nb = sim.bowls.length;
    this.top = {
      egg: inst(PR.eggGeo(), this.clayGloss, nb * 2 + 2, false),
      pork: inst(PR.porkGeo(), this.clay, nb * 2 + 6, false),
      fishcake: inst(PR.fishcakeGeo(), this.clay, nb * 2 + 2, false),
      nori: inst(PR.noriGeo(), this.clay, nb * 2 + 2, false),
    };
    await step(0.74);
    this.ringIM = inst(PR.ringGeo(), this.clay, 260, false);
    this.stalkIM = inst(PR.stalkPieceGeo(false), this.clay, 10, false);
    this.rootIM = inst(PR.stalkPieceGeo(true), this.clay, 1, false);
    this.rollIM = inst(PR.rollPieceGeo(), this.clay, 6, false);
    this.nestIM = inst(PR.nestGeo(), this.clay, 1, false);
    await step(0.78);

    // ---- liquids ----
    this.liqMat = liquidMaterial('broth');
    this.waterMat = liquidMaterial('water');
    this.bowlLiq = new LiquidDiscs(nb, this.liqMat);
    S.add(this.bowlLiq.mesh);
    this.potLiq = new LiquidDiscs(3, this.waterMat);
    S.add(this.potLiq.mesh);
    this.stream = new Stream(new THREE.MeshStandardMaterial({ color: 0xd8902a, roughness: 0.1, transparent: true, opacity: 0.85 }));
    S.add(this.stream.mesh);
    this.chiliStream = new Stream(new THREE.MeshStandardMaterial({ color: 0xc8301a, roughness: 0.1, transparent: true, opacity: 0.9 }));
    S.add(this.chiliStream.mesh);

    // ---- noodles ----
    this.strands = new StrandView(sim);
    S.add(this.strands.mesh);

    // ---- people ----
    this.people = new People(this);
    await this.people.build(this.clay);
    await step(0.9);

    // ---- particles: steam, splashes, bits ----
    this.fx = new Fx(this);
    this.fx.build();

    // ---- target glow rings ----
    this.glow = this.makeGlow();
    S.add(this.glow.mesh);

    // ---- lights ----
    this.makeLights();

    this.post = new Post(this);
    stall.name = 'stall'; potMesh.name = 'pots';
    for (const k of ['bowlIM', 'basketIM', 'ladleIM', 'knifeIM', 'jugIM', 'kettleIM', 'ringIM', 'stalkIM', 'rootIM', 'rollIM', 'nestIM']) this[k].name = k;
    for (const k in this.top) this.top[k].name = 'top_' + k;
    for (const k of ['limbs', 'hands', 'feet', 'umbrellas', 'eyes', 'glints', 'brows', 'smiles', 'opens', 'lines', 'chops', 'cups']) this.people[k].name = 'p_' + k;
    for (const it of this.people.items) { it.head.name = 'head_' + it.c.def.id; it.torso.name = 'torso_' + it.c.def.id; }
    const W = this.world;
    W.ground.name = 'ground'; W.paperIM.name = 'paper'; W.capIM.name = 'caps'; W.walkIM.name = 'walkers'; W.rain.name = 'rain'; W.noren.mesh.name = 'noren';
    this.fx.bitIM.name = 'bits'; this.strands.mesh.name = 'strands';
    await step(1);
  }

  makeEnv() {
    const r = this.renderer;
    const env = new THREE.Scene();
    const sky = new THREE.Mesh(new THREE.SphereGeometry(20, 24, 12), new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true }));
    const pos = sky.geometry.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 20;
      const c = new THREE.Color().lerpColors(new THREE.Color('#0a0c18'), new THREE.Color('#2a3058'), clamp(y * 0.5 + 0.5, 0, 1));
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    sky.geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
    env.add(sky);
    const blob = (x, y, z, s, c) => { const m = new THREE.Mesh(new THREE.SphereGeometry(s, 12, 8), new THREE.MeshBasicMaterial({ color: c })); m.position.set(x, y, z); env.add(m); };
    blob(0, 6, 2, 2.4, new THREE.Color(5, 3.2, 1.6));
    blob(-8, 3, -6, 1.2, new THREE.Color(4, 1.6, 0.6));
    blob(8, 3, -7, 1.4, new THREE.Color(4, 2.0, 0.8));
    blob(3, 2, -12, 1.0, new THREE.Color(1.2, 1.6, 4));
    blob(-6, 2, 8, 1.0, new THREE.Color(3, 1.2, 0.5));
    const pm = new THREE.PMREMGenerator(r);
    this.envTex = pm.fromScene(env, 0.02).texture;
    this.scene.environment = this.envTex;
    this.scene.environmentIntensity = 0.7;
    pm.dispose();
  }

  makeLights() {
    const S = this.scene;
    const key = new THREE.SpotLight(0xffc488, 26, 10, 0.98, 0.75, 1.3);
    key.position.set(0.25, 3.35, 1.2);
    key.target.position.set(0, L.WS, 0.15);
    key.castShadow = !this.phone;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 4;
    key.shadow.camera.near = 0.8; key.shadow.camera.far = 6;
    S.add(key, key.target);
    this.key = key;
    const lampL = new THREE.PointLight(0xffa060, 2.0, 5, 1.6);
    lampL.position.set(-1.55, 2.35, -0.2);
    const lampR = new THREE.PointLight(0xffa868, 2.0, 5, 1.6);
    lampR.position.set(1.55, 2.35, -0.2);
    // a warm glow on the regulars' faces from the lanterns above the counter
    const face = new THREE.PointLight(0xffd2a8, 2.6, 4.8, 1.4);
    face.position.set(0, 2.35, 0.45);
    S.add(lampL, lampR, face);
    this.lamps = [lampL, lampR];
    this.faceLight = face;
    const rim = new THREE.DirectionalLight(0x8aa4ea, 1.3);
    rim.position.set(-2, 4, -7);
    S.add(rim);
    const fill = new THREE.HemisphereLight(0x5a6aa8, 0x3a2418, 0.42);
    S.add(fill);
    this.fill = fill;
  }

  makeGlow() {
    const n = 12;
    const g = new THREE.RingGeometry(0.9, 1.0, 48);
    g.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending });
    const mesh = new THREE.InstancedMesh(g, mat, n);
    mesh.frustumCulled = false; mesh.renderOrder = 5;
    for (let i = 0; i < n; i++) mesh.setMatrixAt(i, ZERO);
    const col = new THREE.Color();
    for (let i = 0; i < n; i++) mesh.setColorAt(i, col.set(0xffd27a));
    return { mesh, n };
  }

  resize(w, h, dpr) {
    this.w = w; this.h = h; this.dpr = dpr;
    this.portrait = w / h < 0.85;
    this.faceLight.intensity = this.portrait ? 3.6 : 2.6;
    this.roof.visible = !this.portrait;
    this.world.noren.mesh.visible = !this.portrait;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.post.resize(w, h, dpr);
  }

  tick(dt) {
    this.time += dt;
    // a tiny hit pause on a great serve: the characters and steam hold for a beat
    const k = this.freeze > 0 ? 0.15 : 1;
    this.freeze = Math.max(0, (this.freeze || 0) - dt);
    this.people.tick(dt * k);
    this.fx.tick(dt * k);
    this.world.tick(dt);
    this.shake = Math.max(0, this.shake - dt * 3);
    // the lens punch springs back
    this.punchV = (this.punchV || 0) + (-(this.punch || 0) * 140 - (this.punchV || 0) * 14) * dt;
    this.punch = (this.punch || 0) + this.punchV * dt;
  }

  onEvent(e) {
    this.fx.onEvent(e);
    this.world.onEvent(e);
    if (e.type === 'storm' || e.type === 'lanternOut') this.shake = Math.max(this.shake, 0.5);
    if (e.type === 'thunder') this.shake = Math.max(this.shake, 0.25);
    if (e.type === 'serve') { this.punchV = (this.punchV || 0) + (e.s === 'perfect' ? 5 : 2.5); if (e.s === 'perfect') this.freeze = 0.08; }
    if (e.type === 'chop') this.punchV = (this.punchV || 0) + 0.6;
    if (e.type === 'noodlesIn' || e.type === 'coins') this.punchV = (this.punchV || 0) + 0.9;
  }

  compile() {
    // everything visible once so every program is linked before play
    const hidden = [];
    this.scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
    this.syncCamera();
    this.renderer.compile(this.scene, this.cam);
    this.post.compile();
    for (const o of hidden) o.visible = false;
  }

  syncCamera() {
    const rig = this.g.camera;
    const c = this.cam;
    c.fov = rig.cam.fov; c.aspect = rig.cam.aspect; c.near = rig.cam.near; c.far = rig.cam.far;
    c.position.copy(rig.cam.position); c.quaternion.copy(rig.cam.quaternion);
    // breathe like a hand held macro lens, and jolt on drama
    const t = this.time;
    const sh = this.shake * this.shake;
    c.position.x += Math.sin(t * 0.37) * 0.02 + Math.sin(t * 31) * sh * 0.05;
    c.position.y += Math.sin(t * 0.29 + 1) * 0.015 + Math.cos(t * 27) * sh * 0.04;
    if (this.sim.phase === 'title') {
      c.position.x += Math.sin(t * 0.12) * 0.35;
      c.lookAt(rig.target);
    }
    c.fov = rig.cam.fov * (1 - clampP(this.punch || 0) * 0.04);
    c.updateProjectionMatrix();
    c.updateMatrixWorld(true);
  }

  render(dt) {
    const sim = this.sim;
    this.syncCamera();
    this.syncProps();
    this.people.sync(dt);
    this.strands.sync();
    this.fx.sync(this.cam);
    this.world.sync(this.cam);
    this.liqMat.userData.uniforms.uTime.value = this.time;
    this.waterMat.userData.uniforms.uTime.value = this.time;
    const r = this.renderer;
    r.info.reset();
    this.post.render(dt);
    void sim;
  }

  syncProps() {
    const sim = this.sim, t = this.time;
    // bowls and what is in them
    const nb = sim.bowls.length;
    const counts = { egg: 0, pork: 0, fishcake: 0, nori: 0 };
    let rings = 0, bn = 0, ln = 0;
    for (let i = 0; i < nb; i++) {
      const b = sim.bowls[i];
      if (!b.active) continue;
      const pop = b.pop < 1 ? easeBack(b.pop) : 1;
      _q.setFromEuler(_e.set(b.sz * 2, 0, -b.sx * 2));
      _s.setScalar(Math.max(0.001, pop));
      _m.compose(_p.set(b.x, b.y, b.z), _q, _s);
      this.bowlIM.setMatrixAt(bn++, _m);
      if (b.fill > 0.01) {
        const y = 0.02 + Math.min(b.fill, 1.1) * 0.15;
        const R = 0.2823;
        const rr = Math.sqrt(Math.max(0, R * R - (R - y) * (R - y))) * 0.985;
        const ci = b.mixed ? 2 : b.broth === 'dark' ? 1 : 0;
        this.bowlLiq.set(ln++, b.x, b.y + y, b.z, rr * pop, ci, b.top.chili, b.heat, b.sx, b.sz, 0, 0);
      }
      // toppings arranged on top
      const ly = b.y + 0.02 + Math.min(b.fill, 1) * 0.15 + 0.012;
      const baseY = b.fill > 0.05 ? ly : b.y + (b.noodles ? 0.1 : 0.04);
      for (const k of ['egg', 'pork', 'fishcake', 'nori']) {
        const n = b.top[k];
        for (let j = 0; j < 2; j++) {
          if (j >= n) continue;
          const sp = L.TOPPING_SPOTS[k][j];
          const im = this.top[k];
          const ii = counts[k]++;
          if (k === 'nori') {
            _q.setFromEuler(_e.set(-0.35, sp[2], 0));
            _m.compose(_p.set(b.x + sp[0], baseY + 0.06, b.z + sp[1]), _q, _s.setScalar(pop));
          } else {
            _q.setFromEuler(_e.set(k === 'egg' ? 0 : 0.12, sp[2], 0));
            _m.compose(_p.set(b.x + sp[0], baseY + (k === 'egg' ? 0.0 : 0.005), b.z + sp[1]), _q, _s.setScalar(pop));
          }
          im.setMatrixAt(ii, _m);
        }
      }
      if (b.top.scallion > 0) {
        const n = 7 * b.top.scallion;
        for (let j = 0; j < n && rings < 220; j++) {
          const a = j * 2.39996 + b.id, rr = 0.03 + 0.07 * Math.sqrt((j + 0.5) / n);
          _q.setFromEuler(_e.set((j % 3) * 0.3, j, 0));
          _m.compose(_p.set(b.x + Math.cos(a) * rr, baseY + 0.005, b.z + Math.sin(a) * rr - 0.02), _q, _s.setScalar(pop));
          this.ringIM.setMatrixAt(rings++, _m);
        }
      }
    }
    this.bowlIM.count = bn; this.bowlIM.instanceMatrix.needsUpdate = true;
    this.bowlLiq.mesh.count = ln;
    this.bowlLiq.commit();
    // held toppings and the chopped pile
    const h = sim.hand;
    const held = h.kind;
    const B = sim.board;
    const addHeld = (k) => {
      const im = this.top[k];
      _q.setFromEuler(_e.set(k === 'nori' ? -1.2 : 0.2, t * 0.5, 0.1));
      _m.compose(_p.set(h.x, h.y - 0.05, h.z), _q, _s.setScalar(1.2));
      im.setMatrixAt(counts[k]++, _m);
    };
    if (held === 'egg' || held === 'fishcake' || held === 'nori') addHeld(held);
    if (held === 'slice') addHeld('pork');
    // pork slices fanned on the board
    const slicesOnBoard = B.slices - (held === 'slice' ? 1 : 0);
    for (let j = 0; j < slicesOnBoard; j++) {
      _q.setFromEuler(_e.set(0.0, j * 0.5, 0.25));
      _m.compose(_p.set(L.SLICES.x - 0.04 + j * 0.03, L.WS + 0.06 + j * 0.008, L.SLICES.z + j * 0.01), _q, _s.setScalar(1));
      this.top.pork.setMatrixAt(counts.pork++, _m);
    }
    for (const k in this.top) {
      const im = this.top[k];
      im.count = counts[k];
      im.instanceMatrix.needsUpdate = true;
    }
    // scallion pile on the board, or a pinch in the hand
    let pileN = held === 'pile' && h.valid ? Math.max(0, B.pile - 3) : B.pile;
    for (let j = 0; j < pileN * 4 && rings < 250; j++) {
      const a = j * 2.39996, rr = 0.012 * Math.sqrt(j + 1);
      _q.setFromEuler(_e.set((j % 4) * 0.5, j, (j % 3) * 0.4));
      _m.compose(_p.set(L.PILE.x + Math.cos(a) * rr, L.WS + 0.058 + (j % 5) * 0.004, L.PILE.z + Math.sin(a) * rr * 0.7), _q, _s.setScalar(1));
      this.ringIM.setMatrixAt(rings++, _m);
    }
    if (held === 'pile' && h.valid) {
      for (let j = 0; j < 12; j++) {
        const a = j * 2.39996, rr = 0.012 * Math.sqrt(j + 1);
        _q.setFromEuler(_e.set(j, j * 0.7, 0));
        _m.compose(_p.set(h.x + Math.cos(a) * rr, h.y - 0.05 + (j % 3) * 0.008, h.z + Math.sin(a) * rr), _q, _s.setScalar(1));
        this.ringIM.setMatrixAt(rings++, _m);
      }
    }
    this.ringIM.count = rings;
    this.ringIM.instanceMatrix.needsUpdate = true;
    // scallion stalk and pork roll shrink from their cut end
    const knifeBob = B.knifeT;
    const stalkN = Math.ceil(B.stalk * 9.999);
    let sn = 0;
    for (let j = 0; j < 10; j++) {
      const x = L.STALK.x1 - 0.026 - j * 0.042;
      if (j < stalkN && B.stalk > 0.04) {
        _q.setFromEuler(_e.set(j * 0.3, 0, 0));
        _m.compose(_p.set(x, L.WS + 0.075, L.STALK.z), _q, _s.setScalar(1));
        this.stalkIM.setMatrixAt(sn++, _m);
      }
    }
    this.stalkIM.count = sn;
    this.stalkIM.instanceMatrix.needsUpdate = true;
    _m.compose(_p.set(L.STALK.x1 + 0.016, L.WS + 0.075, L.STALK.z), _q.identity(), _s.setScalar(B.stalk > 0.04 ? 1 : 0.0001));
    this.rootIM.setMatrixAt(0, _m); this.rootIM.instanceMatrix.needsUpdate = true;
    const rollN = Math.ceil(B.roll * 5.999);
    let rn = 0;
    for (let j = 0; j < 6; j++) {
      const x = L.ROLL.x1 - 0.02 - j * 0.042;
      if (j < rollN && B.roll > 0.04) { _m.compose(_p.set(x, L.WS + 0.1, L.ROLL.z), _q.identity(), _s.setScalar(1)); this.rollIM.setMatrixAt(rn++, _m); }
    }
    this.rollIM.count = rn;
    this.rollIM.instanceMatrix.needsUpdate = true;
    // knife: rests on the board, jumps to chop
    const kx = B.knifeX, kz = B.knifeZ;
    const lift = held === 'knife' ? 0.02 + (1 - knifeBob) * 0.08 : 0.06;
    _q.setFromEuler(_e.set(held === 'knife' ? -0.15 : 0, 0.15, held === 'knife' ? 0 : Math.PI / 2 - 0.1));
    const knifePos = held === 'knife' || knifeBob > 0 ? _p.set(kx, L.WS + 0.045 + lift, kz + 0.02) : _p.set(L.BOARD.x + 0.25, L.WS + 0.06, L.BOARD.z + 0.2);
    _m.compose(knifePos, _q, _s.setScalar(1));
    this.knifeIM.setMatrixAt(0, _m); this.knifeIM.instanceMatrix.needsUpdate = true;
    // baskets
    let kn = 0;
    for (let i = 0; i < 3; i++) {
      const b = sim.baskets[i];
      if (!b.on) continue;
      const held2 = h.kind === 'basket' && h.ref === i;
      const tilt = held2 ? clamp(h.vx * 0.05, -0.4, 0.4) : Math.sin(t * 3 + i) * 0.03;
      const tiltZ = held2 ? clamp(-h.vz * 0.05, -0.4, 0.4) : 0;
      _q.setFromEuler(_e.set(tiltZ, i * 2.1, -tilt));
      _m.compose(_p.set(b.x, b.y + (b.state === 'cook' ? Math.sin(t * 9 + i) * 0.006 : 0), b.z), _q, _s.setScalar(1));
      this.basketIM.setMatrixAt(kn++, _m);
    }
    this.basketIM.count = kn;
    this.basketIM.instanceMatrix.needsUpdate = true;
    // ladles
    for (let i = 0; i < 2; i++) {
      const l = sim.pots[i].ladle;
      const stir = h.kind === 'ladle' && h.ref === i && h.mode === 'stir';
      _q.setFromEuler(_e.set(0, stir ? Math.atan2(l.z - sim.pots[i].z, l.x - sim.pots[i].x) * -1 + Math.PI : -0.6 - i * 0.2, l.tilt * 1.4));
      _m.compose(_p.set(l.x, l.y - 0.06, l.z), _q, _s.setScalar(1));
      this.ladleIM.setMatrixAt(i, _m);
    }
    this.ladleIM.instanceMatrix.needsUpdate = true;
    // chili jug
    const j = sim.chiliJug;
    if (sim.chiliOn()) {
      _q.setFromEuler(_e.set(0, -0.5, j.tilt * 1.6));
      _m.compose(_p.set(j.x, j.y, j.z), _q, _s.setScalar(1));
      this.jugIM.setMatrixAt(0, _m);
      this.jugIM.count = 1;
    } else this.jugIM.count = 0;
    this.jugIM.instanceMatrix.needsUpdate = true;
    // kettle and its tea cup in the hand
    if (sim.up.kettle) {
      _m.compose(_p.set(L.KETTLE.x, L.WS, L.KETTLE.z), _q.setFromEuler(_e.set(0, 2.2, 0)), _s.setScalar(1));
      this.kettleIM.setMatrixAt(0, _m);
      this.kettleIM.count = 1;
    } else this.kettleIM.count = 0;
    this.kettleIM.instanceMatrix.needsUpdate = true;
    // the raw nest before it lands in a basket is drawn by the strand renderer
    this.nestIM.count = 0;
    // liquids in the pots
    const P = sim.pots;
    const boilR = L.BOIL.r - 0.055;
    this.potLiq.set(0, L.BOIL.x, L.BOIL.waterY, L.BOIL.z, boilR, 3, 0, 1, 0, 0, t * 0.2, 0);
    for (let i = 0; i < 2; i++) {
      const p = P[i];
      this.potLiq.set(i + 1, p.x, L.POT_LIQUID, p.z, p.r - 0.055, p.type === 'gold' ? 0 : 1, 0, p.heat, 0, 0, p.swirl, clamp((0.5 - p.heat) * 2.2, 0, 1));
    }
    this.potLiq.commit();
    // the pouring stream
    if (h.pouring === 1) {
      const l = P[h.ref].ladle;
      const b = sim.bowls[h.tref];
      this.stream.mesh.material.color.set(P[h.ref].type === 'gold' ? 0xd8902a : 0x5a2a12);
      this.stream.update(true, l.x - 0.08, l.y + 0.0, l.z, b.x + 0.02, b.y + 0.04 + b.fill * 0.15, b.z, 0.018, t);
    } else this.stream.update(false);
    if (h.pouring === 2) {
      const b = sim.bowls[h.tref];
      this.chiliStream.update(true, j.x + 0.05, j.y + 0.14, j.z, b.x + 0.03, b.y + 0.04 + b.fill * 0.15, b.z, 0.006, t);
    } else this.chiliStream.update(false);
    // glow rings on valid targets while holding something
    this.syncGlow();
    this.syncHand(t);
  }

  // the cook's hand grips whatever is held: the handle of a basket or ladle, the rim of a bowl, a pinch of a topping
  syncHand(t) {
    const sim = this.sim, h = sim.hand;
    const holding = !!h.kind && sim.phase === 'play';
    this.handK = holding ? Math.min(1, this.handK + 0.2) : Math.max(0, this.handK - 0.25);
    const H = this.cookHand;
    H.visible = this.handK > 0.01;
    this.blob.visible = holding && h.kind !== 'ladle';
    if (!H.visible) return;
    let x = h.x, y = h.y, z = h.z, yaw = 0, pitch = 0.25, roll = 0;
    const tiltX = clamp(-h.vz * 0.04, -0.35, 0.35), tiltZ = clamp(h.vx * 0.04, -0.35, 0.35);
    switch (h.kind) {
      case 'basket': { const b = sim.baskets[h.ref]; x = b.x; y = b.y + L.BASKET_H + 0.32; z = b.z + L.BASKET_R + 0.2; pitch = 0.5; break; }
      case 'ladle': { const l = sim.pots[h.ref].ladle; x = l.x + 0.3; y = l.y + 0.42; z = l.z + 0.12; yaw = -0.6; pitch = 0.6; break; }
      case 'knife': { x = sim.board.knifeX; y = L.WS + 0.17 + (sim.board.knifeT > 0 ? 0 : 0.05); z = sim.board.knifeZ + 0.25; pitch = 0.4; break; }
      case 'bowl': { const b = sim.bowls[h.ref]; x = b.x; y = b.y + 0.22; z = b.z + 0.24; pitch = 0.9; break; }
      case 'chili': { const j = sim.chiliJug; x = j.x - 0.07; y = j.y + 0.16; z = j.z + 0.06; yaw = 0.8; pitch = 0.3; roll = -0.4; break; }
      case 'nest': y = h.y + 0.06; z = h.z + 0.02; break;
      default: y = h.y + 0.03; z = h.z + 0.03; break;
    }
    const k = this.handK;
    const ease = 1 - (1 - k) * (1 - k);
    this.handPos.set(x, y + (1 - ease) * 0.25, z + (1 - ease) * 0.4);
    H.position.copy(this.handPos);
    H.rotation.set(pitch * 0.4 + tiltX, yaw, roll + tiltZ, 'YXZ');
    // drawn a little larger than life so the cook's hand reads at a glance, like a toy figure's
    H.scale.setScalar(1.5 * (0.9 + 0.1 * ease) + (h.kind === 'knife' && sim.board.knifeT > 0.6 ? -0.08 : 0));
    // the blob shadow sits on the counter under the held thing
    const hy = Math.max(0, h.y - L.WS);
    this.blob.position.set(h.x, L.WS + 0.004, h.z);
    const bs = 0.22 + hy * 0.4;
    this.blob.scale.set(bs, 1, bs);
    this.blob.material.uniforms.uA.value = 0.45 / (1 + hy * 4);
    void t;
  }

  syncGlow() {
    const sim = this.sim, h = sim.hand;
    const G = this.glow;
    let n = 0;
    if (h.kind && h.kind !== 'knife') {
      const cnt = sim.targets(h.kind);
      for (let i = 0; i < cnt && n < G.n; i++) {
        const t = sim.targs[i];
        const hot = h.tkind === t.kind && h.tref === t.ref;
        const pulse = 1 + Math.sin(this.time * 7) * 0.06;
        let r = t.kind === 'bowl' ? 0.33 : t.kind === 'basket' ? 0.22 : t.kind === 'bucket' ? 0.26 : t.kind === 'cust' ? 0.22 : 0.3;
        let y = t.kind === 'bowl' ? L.WS + 0.012 : t.kind === 'basket' ? L.BOIL.waterY + 0.01 : t.kind === 'cust' ? L.LEDGE_Y + 0.012 : L.WS + 0.01;
        let x = t.x, z = t.z;
        if (t.kind === 'cust') { z = L.LEDGE_Z; }
        if (t.kind === 'bowl') { const b = sim.bowls[t.ref]; x = b.x; z = b.z; }
        _m.compose(_p.set(x, y, z), _q.identity(), _s.set(r * pulse * (hot ? 1.15 : 1), 1, r * pulse * (hot ? 1.15 : 1)));
        G.mesh.setMatrixAt(n, _m);
        G.mesh.setColorAt(n, hot ? _c.setRGB(1.6, 1.4, 0.9) : _c.setRGB(0.55, 0.38, 0.18));
        n++;
      }
    }
    G.mesh.count = n;
    G.mesh.instanceMatrix.needsUpdate = true;
    if (G.mesh.instanceColor) G.mesh.instanceColor.needsUpdate = true;
  }
}
const _c = new THREE.Color();
function easeBack(t) { const c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); }
void lerp; void STRANDS;
