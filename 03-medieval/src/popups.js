// Pop up scenery that stands out of the page: folded hills, slotted trees, a watchtower, a bridge
// and the castle. Each spread builds its own set; everything rises and folds with the page.
import * as THREE from 'three';
import { PaperBuilder, paperMaterial, rgb } from './paper.js';
import { PAL } from './config.js';
import { makeRng, clamp, springRise } from './util.js';
import { WALL_X0, WALL_X1, HILL_LAYERS, hillContour } from './world.js';

const EDGE = rgb('#efe4c8');

export class Popups {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.root = new THREE.Group();
    scene.add(this.root);
    // hills: plain green paper, pen hatched on the faces turned from the sun
    this.hillMat = paperMaterial({
      key: 'hill', roughness: 0.92, inkW: 0.02, inkAmt: 0.9,
      vertexHead: 'varying vec3 vHp; varying vec3 vHn;',
      vertexBody: 'vHp = position; vHn = normal;',
      fragmentHead: 'varying vec3 vHp; varying vec3 vHn;',
      colorBody: `
        // the cut edge of each layer: pen strokes on the side away from the sun
        float side = 1.0 - smoothstep(0.3, 0.6, abs(vHn.y));
        float away = smoothstep(0.1, -0.5, dot(normalize(vHn.xz), normalize(vec2(-0.5, 0.45))));
        float hl = (vHp.x - vHp.z) * 9.0;
        float st = 1.0 - smoothstep(0.12, 0.12 + fwidth(hl) * 1.5, abs(fract(hl) - 0.5));
        paperCol = mix(paperCol, paperCol * 0.62, side * away * st);
        // a soft painted mottle on the tops
        float m = hash12(floor(vHp.xz * 3.0)) * 0.05;
        paperCol *= 1.0 - m * (1.0 - side);`,
    });
    // cut stone: courses of blocks inked on every upright face, each block a little different
    this.stoneMat = paperMaterial({
      key: 'stone', roughness: 0.9, inkW: 0.016, inkAmt: 0.85, side: THREE.DoubleSide,
      vertexHead: 'varying vec3 vSp; varying vec3 vSn;',
      vertexBody: 'vSp = position; vSn = normal;',
      fragmentHead: 'varying vec3 vSp; varying vec3 vSn;',
      colorBody: `
        float upright = 1.0 - smoothstep(0.4, 0.7, abs(vSn.y));
        float along = abs(vSn.x) > abs(vSn.z) ? vSp.z : vSp.x;
        float rv = vSp.y / 0.19;
        float row = floor(rv);
        float u = along / 0.36 + mod(row, 2.0) * 0.5;
        float fu = fract(u), fv = fract(rv);
        float wu = fwidth(u) * 1.2, wv = fwidth(rv) * 1.2;
        float joint = max(1.0 - smoothstep(0.03, 0.05 + wu, min(fu, 1.0 - fu)), 1.0 - smoothstep(0.05, 0.08 + wv, min(fv, 1.0 - fv)));
        float tone = hash12(vec2(floor(u), row) + 3.7) * 0.16 - 0.08;
        paperCol *= 1.0 + tone * upright;
        paperCol = mix(paperCol, paperCol * 0.58, joint * upright * 0.85);
        // the walk on top: square flagstones, so a wall reads as stone from above too
        vec2 fq = vSp.xz / 0.42 + vec2(0.0, mod(floor(vSp.x / 0.42), 2.0) * 0.5);
        vec2 ff = fract(fq), fw2 = fwidth(fq) * 1.2;
        float fj = max(1.0 - smoothstep(0.03, 0.06 + fw2.x, min(ff.x, 1.0 - ff.x)), 1.0 - smoothstep(0.03, 0.06 + fw2.y, min(ff.y, 1.0 - ff.y)));
        float ftone = hash12(floor(fq) + 9.1) * 0.14 - 0.07;
        float flat2 = 1.0 - upright;
        paperCol *= 1.0 + ftone * flat2;
        paperCol = mix(paperCol, paperCol * 0.66, fj * flat2 * 0.7);`,
    });
    this.woodMat = paperMaterial({ key: 'wood', roughness: 0.8, inkW: 0.014, inkAmt: 0.85, side: THREE.DoubleSide });
    this.treeMat = paperMaterial({ key: 'tree', roughness: 0.9, inkW: 0.014, inkAmt: 0.85 });
    this.flagMat = paperMaterial({
      key: 'flag', roughness: 0.75, inkW: 0.01, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 } },
      vertexHead: 'uniform float uTime;',
      vertexBody: `float fw = max(0.0, transformed.x - 0.0) ; transformed.z += sin(uTime * 6.0 + transformed.x * 9.0) * 0.06 * fw; transformed.y += sin(uTime * 5.0 + transformed.x * 7.0) * 0.02 * fw;`,
    });
    this.items = [];   // {obj, kind, delay, x, z, base, section}
    this.spread = -1;
    this.time = 0;
  }

  clear() {
    for (const it of this.items) {
      this.root.remove(it.obj);
      if (it.obj.geometry && !it.shared) it.obj.geometry.dispose();
    }
    this.items.length = 0;
  }

  build(spread) {
    this.clear();
    this.spread = spread;
    const W = this.world;
    const rng = makeRng(400 + spread * 9);
    // hills: one merged folded sheet
    if (W.hills.length) {
      const B = new PaperBuilder();
      for (const H of W.hills) this.hill(B, H, rng);
      const geo = B.build();
      // follow the bow of the page underneath
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) pos.setY(i, pos.getY(i) + W.pageHeight(pos.getX(i)));
      const m = new THREE.Mesh(geo, this.hillMat);
      m.castShadow = true; m.receiveShadow = true;
      m.position.y = 0.005;
      this.add(m, 'hills', 0.1, 0, 0);
    }
    // trees: slotted card pairs, instanced
    const trees = [];
    for (const f of W.forests) {
      const n = Math.round(f.r * f.r * 2.4);
      for (let k = 0; k < n * 3 && trees.filter((t) => t.f === f).length < n; k++) {
        const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * f.r * 0.95;
        const x = f.x + Math.cos(a) * r, z = f.z + Math.sin(a) * r;
        if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 0.5)) continue;
        trees.push({ x, z, s: 0.75 + rng() * 0.45, rot: rng() * Math.PI, f, kind: rng() < 0.35 ? 1 : 0, tint: 0.8 + rng() * 0.35 });
      }
    }
    if (trees.length) {
      for (let kind = 0; kind < 2; kind++) {
        const list = trees.filter((t) => t.kind === kind);
        if (!list.length) continue;
        const mesh = new THREE.InstancedMesh(this.treeGeo(kind), this.treeMat, list.length);
        mesh.castShadow = true; mesh.receiveShadow = true;
        const col = new THREE.Color();
        list.forEach((t, i) => { col.setRGB(t.tint * 0.95, t.tint, t.tint * 0.85); mesh.setColorAt(i, col); });
        mesh.userData.trees = list;
        this.add(mesh, 'trees', 0.25, 0, 0, true);
      }
    }
    for (const t of W.towers) this.add(this.watchtower(t), 'tower', 0.5, t.x, t.z);
    if (W.river) for (const b of W.river.bridges) this.add(this.bridge(b), 'bridge', 0.15, 0, (b.z0 + b.z1) / 2);
    if (W.sections) {
      W.sections.forEach((s, k) => {
        const obj = this.section(s);
        const it = this.add(obj, 'section', 0.25 + Math.abs((s.z0 + s.z1) / 2) * 0.03, WALL_X0, 0);
        it.section = s;
      });
      this.add(this.keep(W.keep), 'keep', 0.55, 13.4, 0);
    }
  }

  add(obj, kind, delay, x, z, isInst = false) {
    const it = { obj, kind, delay, x, z, inst: isInst, section: null, downT: -1 };
    this.items.push(it);
    this.root.add(obj);
    return it;
  }

  // ---- hills -----------------------------------------------------------------------------------
  hill(B, H, rng) {
    // three stacked layers of green card, each with its own cut edge
    const tops = [rgb('#7fae57'), rgb('#90bd64'), rgb('#a3cb74')];
    const edge = rgb('#e6d7ae');
    for (let i = 0; i < HILL_LAYERS.length; i++) {
      const pts = hillContour(H, HILL_LAYERS[i], 56).map(([x, z]) => [x, -z]);
      const t = H.h / HILL_LAYERS.length;
      B.slab(pts, [0, t * (i + 0.5), 0], [1, 0, 0], [0, 0, -1], t, tops[i], edge, {}, { noBack: true });
    }
  }

  // ---- trees: two slotted cards ----------------------------------------------------------------
  treeGeo(kind) {
    const B = new PaperBuilder();
    const leaf = rgb(kind ? '#4e7a3e' : '#6b9a4f'), trunk = rgb('#6b4426');
    let pts;
    if (kind === 0) {
      // a round crown with scalloped edges on a short trunk
      const crown = [];
      for (let i = 0; i <= 16; i++) {
        const a = -0.45 + (i / 16) * (Math.PI + 0.9);
        const r = 0.4 + (i % 2 ? 0.06 : 0);
        crown.push([Math.cos(a) * r, 0.82 + Math.sin(a) * r * 0.95]);
      }
      pts = [[-0.05, 0], [0.05, 0], [0.06, 0.48], ...crown, [-0.06, 0.48]];
    } else {
      // a conifer of stacked tiers
      pts = [[-0.05, 0], [0.05, 0], [0.05, 0.22], [0.42, 0.22], [0.16, 0.55], [0.34, 0.55], [0.12, 0.86], [0.26, 0.86], [0, 1.25], [-0.26, 0.86], [-0.12, 0.86], [-0.34, 0.55], [-0.16, 0.55], [-0.42, 0.22], [-0.05, 0.22]];
    }
    // two cards slotted together, so the tree reads from any side
    B.slab(pts, [0, 0, 0], [1, 0, 0], [0, 1, 0], 0.03, leaf, EDGE, {});
    B.slab(pts, [0, 0, 0], [0, 0, 1], [0, 1, 0], 0.03, leaf, EDGE, {});
    // the trunk painted on both faces
    const tr = [[-0.05, 0], [0.05, 0], [0.05, 0.5], [-0.05, 0.5]];
    B.slab(tr, [0, 0, 0.018], [1, 0, 0], [0, 1, 0], 0.004, trunk, trunk, {}, { noSides: true });
    B.slab(tr, [0, 0, -0.018], [1, 0, 0], [0, 1, 0], 0.004, trunk, trunk, {}, { noSides: true });
    return B.build();
  }

  // ---- buildings -------------------------------------------------------------------------------
  // a crenellated box made of inked paper faces; returns a Mesh with its base at y=0
  block(B, x0, x1, z0, z1, top, opts = {}) {
    const col = rgb(opts.color || '#dccfb2'), side = rgb(opts.side || '#cbbd9c'), topc = rgb(opts.top || '#b9ab8b');
    const merl = opts.merlons ?? 0.22;
    // outer (-x) face with merlons along the top
    const zs = [];
    const n = Math.max(2, Math.round((z1 - z0) / 0.36));
    const face = (x, flip, color) => {
      const pts = [[x, 0, z0]];
      if (merl > 0) {
        for (let i = 0; i < n; i++) {
          const za = z0 + ((z1 - z0) * i) / n, zb = z0 + ((z1 - z0) * (i + 0.5)) / n, zc = z0 + ((z1 - z0) * (i + 1)) / n;
          pts.push([x, top + merl, za], [x, top + merl, zb], [x, top, zb], [x, top, zc]);
        }
        pts[pts.length - 1][1] = top + merl;
        pts.push([x, 0, z1]);
      } else pts.push([x, top, z0], [x, top, z1], [x, 0, z1]);
      if (flip) pts.reverse();
      B.face(pts, color, {});
    };
    face(x0, false, col);
    face(x1, true, side);
    // ends
    B.face([[x0, 0, z1], [x0, top, z1], [x1, top, z1], [x1, 0, z1]].reverse(), side, {});
    B.face([[x0, 0, z0], [x0, top, z0], [x1, top, z0], [x1, 0, z0]], side, {});
    // walkway
    B.face([[x0, top, z0], [x0, top, z1], [x1, top, z1], [x1, top, z0]], topc, {});
  }

  section(s) {
    const B = new PaperBuilder();
    const z0 = Math.max(s.z0, -11), z1 = Math.min(s.z1, 11);
    const g = new THREE.Group();
    if (s.kind === 'gate') {
      // two pillars and a lintel: the opening stays when the door is gone
      this.block(B, s.x0, s.x1, z0, z0 + 0.5, s.top, { merlons: 0.24 });
      this.block(B, s.x0, s.x1, z1 - 0.5, z1, s.top, { merlons: 0.24 });
      const L = new PaperBuilder();
      const y0 = 1.15;
      L.face([[s.x0, y0, z0 + 0.5], [s.x0, y0, z1 - 0.5], [s.x0, s.top, z1 - 0.5], [s.x0, s.top, z0 + 0.5]], rgb('#dccfb2'), {});
      L.face([[s.x0, s.top, z0 + 0.5], [s.x0, s.top, z1 - 0.5], [s.x1, s.top, z1 - 0.5], [s.x1, s.top, z0 + 0.5]], rgb('#b9ab8b'), {});
      L.face([[s.x0, y0, z0 + 0.5], [s.x1, y0, z0 + 0.5], [s.x1, y0, z1 - 0.5], [s.x0, y0, z1 - 0.5]], rgb('#8c7e64'), {});
      const lint = new THREE.Mesh(L.build(), this.stoneMat);
      lint.castShadow = true;
      g.add(lint);
      // the door: planks and gold studs, hinged at its foot
      const D = new PaperBuilder();
      const wood = rgb('#6e4423'), band = rgb('#3b2a1e');
      D.slab([[0, 0], [z1 - z0 - 1.0, 0], [z1 - z0 - 1.0, 1.15], [0, 1.15]], [0, 0, 0], [0, 0, 1], [0, 1, 0], 0.08, wood, EDGE, {});
      for (const y of [0.25, 0.85]) D.slab([[0, y], [z1 - z0 - 1.0, y], [z1 - z0 - 1.0, y + 0.09], [0, y + 0.09]], [-0.05, 0, 0], [0, 0, 1], [0, 1, 0], 0.02, band, band, {});
      const door = new THREE.Mesh(D.build(), this.woodMat);
      door.position.set(s.x0 + 0.04, 0, z0 + 0.5);
      door.castShadow = true;
      g.add(door);
      g.userData.door = door;
      g.userData.lint = lint;
    } else {
      this.block(B, s.x0, s.x1, z0, z1, s.top, { merlons: s.kind === 'tower' ? 0.3 : 0.22, color: s.kind === 'tower' ? '#e2d6bb' : '#dccfb2' });
      // arrow slits and postern doors drawn as dark cut outs on the outer face
      const dark = rgb('#2b1e14');
      const n = Math.floor((z1 - z0) / 1.3);
      for (let i = 0; i < n; i++) {
        const zc = z0 + ((i + 0.5) / n) * (z1 - z0);
        const y = s.kind === 'tower' ? 1.3 : 0.75;
        B.face([[s.x0 - 0.005, y, zc - 0.05], [s.x0 - 0.005, y, zc + 0.05], [s.x0 - 0.005, y + 0.32, zc + 0.05], [s.x0 - 0.005, y + 0.32, zc - 0.05]].reverse(), dark, {});
      }
      if (s.postern) {
        const [p0, p1] = s.postern;
        B.face([[s.x0 - 0.006, 0, p0], [s.x0 - 0.006, 0.8, p0], [s.x0 - 0.006, 0.95, (p0 + p1) / 2], [s.x0 - 0.006, 0.8, p1], [s.x0 - 0.006, 0, p1]], rgb('#4a3020'), {});
      }
      if (s.kind === 'tower') {
        // a pennant pole on the tower
        const F = new PaperBuilder();
        F.slab([[0, 0], [0.6, -0.12], [0, -0.3]], [0, 0, 0], [0, 0, 1], [0, 1, 0], 0.01, rgb(PAL.vermilion), EDGE, {});
        const flag = new THREE.Mesh(F.build(), this.flagMat);
        flag.position.set((s.x0 + s.x1) / 2 + 0.3, s.top + 1.2, (z0 + z1) / 2);
        g.add(flag);
        const P = new PaperBuilder();
        P.slab([[-0.02, 0], [0.02, 0], [0.02, 0.95], [-0.02, 0.95]], [(s.x0 + s.x1) / 2 + 0.3, s.top + 0.3, (z0 + z1) / 2], [1, 0, 0], [0, 1, 0], 0.02, rgb('#4b3220'), EDGE, {});
        const pole = new THREE.Mesh(P.build(), this.woodMat);
        g.add(pole);
      }
    }
    const m = new THREE.Mesh(B.build(), this.stoneMat);
    m.castShadow = true; m.receiveShadow = true;
    g.add(m);
    // pivot at the outer foot so a broken section folds down outward
    const pivot = new THREE.Group();
    pivot.position.set(s.x0, 0.12, 0);
    g.position.set(-s.x0, 0, 0);
    pivot.add(g);
    pivot.userData.inner = g;
    return pivot;
  }

  keep(k) {
    const B = new PaperBuilder();
    this.block(B, k.x0, k.x1, k.z0, k.z1, 3.0, { merlons: 0.3, color: '#e6dabf' });
    const g = new THREE.Group();
    const m = new THREE.Mesh(B.build(), this.stoneMat);
    m.castShadow = true; m.receiveShadow = true;
    g.add(m);
    // corner turrets with vermilion cones and gold finials
    const roofMat = new THREE.MeshStandardMaterial({ color: PAL.vermilion, roughness: 0.7, flatShading: true });
    const goldMat = new THREE.MeshStandardMaterial({ color: PAL.gold, roughness: 0.25, metalness: 1 });
    for (const [x, z] of [[k.x0, k.z0], [k.x0, k.z1], [k.x1, k.z0], [k.x1, k.z1]]) {
      const TB = new PaperBuilder();
      this.block(TB, x - 0.35, x + 0.35, z - 0.35, z + 0.35, 3.6, { merlons: 0, color: '#e9dec4' });
      const t = new THREE.Mesh(TB.build(), this.stoneMat);
      t.castShadow = true;
      g.add(t);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.1, 8), roofMat);
      cone.position.set(x, 4.15, z);
      cone.castShadow = true;
      g.add(cone);
      const fin = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 4), goldMat);
      fin.position.set(x, 4.75, z);
      g.add(fin);
    }
    // a great banner of the Count
    const F = new PaperBuilder();
    F.slab([[0, 0], [1.2, -0.05], [1.0, -0.4], [1.2, -0.75], [0, -0.8]], [0, 0, 0], [0, 0, 1], [0, 1, 0], 0.012, rgb(PAL.vermilion), EDGE, {});
    F.slab([[0.25, -0.25], [0.55, -0.25], [0.55, -0.55], [0.25, -0.55]], [0, 0, 0.012], [0, 0, 1], [0, 1, 0], 0.004, rgb(PAL.gold), EDGE, { gold: 1 });
    const flag = new THREE.Mesh(F.build(), this.flagMat);
    flag.position.set((k.x0 + k.x1) / 2, 5.0, 0);
    flag.rotation.y = Math.PI / 2;
    g.add(flag);
    const P = new PaperBuilder();
    P.slab([[-0.03, 0], [0.03, 0], [0.03, 2.1], [-0.03, 2.1]], [(k.x0 + k.x1) / 2, 3.0, 0], [1, 0, 0], [0, 1, 0], 0.03, rgb('#4b3220'), EDGE, {});
    g.add(new THREE.Mesh(P.build(), this.stoneMat));
    g.position.y = 0.12;
    return g;
  }

  watchtower(t) {
    const B = new PaperBuilder();
    const r = t.r;
    this.block(B, t.x - r, t.x + r, t.z - r, t.z + r, t.perch, { merlons: 0.26, color: '#e2d6bb' });
    const m = new THREE.Mesh(B.build(), this.stoneMat);
    m.castShadow = true; m.receiveShadow = true;
    const g = new THREE.Group();
    g.add(m);
    const F = new PaperBuilder();
    F.slab([[0, 0], [0.55, -0.12], [0, -0.28]], [0, 0, 0], [0, 0, 1], [0, 1, 0], 0.01, rgb(PAL.vermilion), EDGE, {});
    const flag = new THREE.Mesh(F.build(), this.flagMat);
    flag.position.set(t.x + r - 0.05, t.perch + 1.1, t.z - r + 0.05);
    g.add(flag);
    const P = new PaperBuilder();
    P.slab([[-0.02, 0], [0.02, 0], [0.02, 0.9], [-0.02, 0.9]], [t.x + r - 0.05, t.perch + 0.2, t.z - r + 0.05], [1, 0, 0], [0, 1, 0], 0.02, rgb('#4b3220'), EDGE, {});
    g.add(new THREE.Mesh(P.build(), this.stoneMat));
    g.position.y = 0.1;
    return g;
  }

  bridge(b) {
    const B = new PaperBuilder();
    const W = this.world;
    const plank = rgb('#a77a4c'), rail = rgb('#8a6038');
    const pts = [];
    for (let i = 0; i <= 12; i++) {
      const x = -1.9 + (i / 12) * 3.8;
      pts.push([x, W.bridgeY(x)]);
    }
    // deck: a curved strip of quads
    for (let i = 0; i < 12; i++) {
      const [xa, ya] = pts[i], [xb, yb] = pts[i + 1];
      B.face([[xa, ya, b.z0], [xa, ya, b.z1], [xb, yb, b.z1], [xb, yb, b.z0]], plank, {});
    }
    // arched side cards
    for (const z of [b.z0, b.z1]) {
      const side = [];
      for (let i = 0; i <= 12; i++) side.push([pts[i][0], pts[i][1] + 0.22]);
      for (let i = 12; i >= 0; i--) {
        const x = pts[i][0];
        const arch = Math.abs(x) < 1.2 ? -0.05 - (1 - (x / 1.2) ** 2) * 0.0 : 0;
        side.push([x, Math.max(-0.4, pts[i][1] - 0.18 + arch)]);
      }
      B.slab(side, [0, 0, z], [1, 0, 0], [0, 1, 0], 0.05, rail, EDGE, {});
    }
    const m = new THREE.Mesh(B.build(), this.stoneMat);
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }

  // ---- animation -------------------------------------------------------------------------------
  update(game, dt, time) {
    this.time = time;
    this.flagMat.userData.uniforms.uTime.value = time;
    const rise = this.world.rise;
    for (const it of this.items) {
      const local = clamp((rise - it.delay * 0.4) / (1 - it.delay * 0.4), 0, 1);
      // a springy pop as each piece stands
      const k = rise >= 1 ? 1 : springRise(local * 1.6) * (local > 0 ? 1 : 0);
      const sy = Math.max(0.001, k);
      if (it.kind === 'trees') {
        this.updateTrees(it.obj, rise);
      } else if (it.kind === 'section') {
        const s = it.section;
        it.obj.scale.set(1, sy, 1);
        const inner = it.obj.userData.inner;
        if (!s.alive) {
          if (it.downT < 0) it.downT = 0;
          it.downT += dt;
          const f = clamp(it.downT / 0.7, 0, 1);
          const e = f * f * (3 - 2 * f);
          if (s.kind === 'gate') {
            const door = inner.userData.door;
            door.rotation.z = 0;
            door.rotation.set(0, 0, 0);
            // the door falls outward onto the field and the arch above drops, so the breach reads
            // from above as a gap in the wall
            door.rotation.z = e * 1.5;
            const lint = inner.userData.lint;
            const f2 = clamp((it.downT - 0.15) / 0.5, 0, 1);
            lint.position.y = -f2 * f2 * 1.3;
            lint.rotation.x = f2 * 0.25;
            lint.visible = f2 < 1;
          } else {
            it.obj.rotation.z = e * 1.45;
            it.obj.position.y = 0.12 - e * 0.05;
          }
        } else if (s.hp < s.maxHp) {
          // damaged: lean a little
          const lean = (1 - s.hp / s.maxHp) * 0.06;
          it.obj.rotation.z = lean;
        }
      } else {
        it.obj.scale.set(1, sy, 1);
      }
      it.obj.visible = rise > 0.001 || it.kind === 'section';
      if (rise <= 0.001) it.obj.visible = false;
    }
  }

  updateTrees(mesh, rise) {
    const list = mesh.userData.trees;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const e = new THREE.Euler();
    const W = this.world;
    if (mesh.userData.lastRise === rise) return;
    mesh.userData.lastRise = rise;
    list.forEach((t, i) => {
      const local = clamp(rise * 1.3 - (Math.abs(t.x) / 16) * 0.3, 0, 1);
      const k = rise >= 1 ? 1 : springRise(local * 1.6) * (local > 0 ? 1 : 0);
      p.set(t.x, W.pageHeight(t.x) + W.hillHeight(t.x, t.z), t.z);
      e.set(0, t.rot, 0);
      q.setFromEuler(e);
      s.set(t.s, t.s * Math.max(0.001, k), t.s);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
  }
}
