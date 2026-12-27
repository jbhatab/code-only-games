// Paper trebuchets: a frame of cut planks and a throwing arm that swings on its axle.
import * as THREE from 'three';
import { PaperBuilder, paperMaterial, rgb } from './paper.js';
import { PAL } from './config.js';
import { clamp } from './util.js';

const EDGE = rgb('#efe4c8');
const AXLE = 1.15;

function plank(B, x0, y0, x1, y1, w, z, t, color) {
  const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy);
  const nx = (-dy / l) * w / 2, ny = (dx / l) * w / 2;
  B.slab([[x0 + nx, y0 + ny], [x0 - nx, y0 - ny], [x1 - nx, y1 - ny], [x1 + nx, y1 + ny]], [0, 0, z], [1, 0, 0], [0, 1, 0], t, color, EDGE, {});
}

function frameGeo(team) {
  const B = new PaperBuilder();
  const wood = rgb('#8a5a32'), dark = rgb('#5e3b1f');
  const trim = rgb(team === 0 ? PAL.lapis : PAL.vermilion);
  for (const z of [-0.34, 0.34]) {
    plank(B, -0.75, 0.06, 0.75, 0.06, 0.1, z, 0.08, dark);       // sill
    plank(B, -0.55, 0.06, 0.0, AXLE, 0.09, z, 0.07, wood);       // A frame legs
    plank(B, 0.55, 0.06, 0.0, AXLE, 0.09, z, 0.07, wood);
    plank(B, -0.3, 0.55, 0.3, 0.55, 0.06, z, 0.07, wood);        // brace
    // a painted shield on the frame for team colour
    B.slab([[-0.14, 0.7], [0.14, 0.7], [0.14, 0.52], [0.0, 0.42], [-0.14, 0.52]], [0, 0, z + Math.sign(z) * 0.05], [1, 0, 0], [0, 1, 0], 0.02, trim, EDGE, { kind: 0 });
  }
  // cross beams along z
  const beam = (x, y, w, h, color) => {
    B.slab([[-0.36, -h / 2], [0.36, -h / 2], [0.36, h / 2], [-0.36, h / 2]], [x, y, 0], [0, 0, 1], [0, 1, 0], w, color, EDGE, {});
  };
  beam(-0.75, 0.06, 0.1, 0.1, dark);
  beam(0.75, 0.06, 0.1, 0.1, dark);
  beam(0, AXLE, 0.08, 0.08, dark);
  // wheels
  for (const x of [-0.55, 0.55]) for (const z of [-0.42, 0.42]) {
    const pts = [];
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; pts.push([x + Math.cos(a) * 0.16, 0.12 + Math.sin(a) * 0.16]); }
    B.slab(pts, [0, 0, z], [1, 0, 0], [0, 1, 0], 0.05, dark, EDGE, {});
  }
  return B.build();
}

function armGeo() {
  const B = new PaperBuilder();
  const wood = rgb('#9b6a3e'), iron = rgb('#4b4038'), rope = rgb('#d9c79f');
  // arm lies along +x for the long end, pivot at origin
  plank(B, -0.55, 0, 1.6, 0, 0.09, 0, 0.08, wood);
  // counterweight box at the short end
  B.slab([[-0.75, -0.42], [-0.35, -0.42], [-0.35, -0.02], [-0.75, -0.02]], [0, 0, 0], [1, 0, 0], [0, 1, 0], 0.36, iron, EDGE, {});
  // sling rope hanging from the tip
  plank(B, 1.6, 0, 1.6, -0.42, 0.025, 0, 0.02, rope);
  return B.build();
}

export class EngineLayer {
  constructor(scene, sim, world) {
    this.scene = scene;
    this.sim = sim;
    this.world = world;
    this.mat = paperMaterial({ key: 'engine', roughness: 0.85, inkW: 0.012 });
    this.frames = [frameGeo(0), frameGeo(1)];
    this.arm = armGeo();
    this.stoneGeo = new THREE.IcosahedronGeometry(0.13, 0);
    this.stoneMat = new THREE.MeshStandardMaterial({ color: '#8d8578', roughness: 0.9, flatShading: true });
    this.pool = [];
    this.lastEngines = null;
  }

  make(team) {
    const g = new THREE.Group();
    const frame = new THREE.Mesh(this.frames[team], this.mat);
    frame.castShadow = true; frame.receiveShadow = true;
    const armPivot = new THREE.Group();
    armPivot.position.set(0, AXLE, 0);
    const arm = new THREE.Mesh(this.arm, this.mat);
    arm.castShadow = true;
    armPivot.add(arm);
    const stone = new THREE.Mesh(this.stoneGeo, this.stoneMat);
    stone.position.set(1.6, -0.5, 0);
    stone.castShadow = true;
    armPivot.add(stone);
    g.add(frame); g.add(armPivot);
    g.userData = { armPivot, stone, team };
    g.scale.setScalar(0.85);
    // join the shadow layer (see Renderer.shadowLayers)
    g.traverse((o) => { if (o.castShadow) o.layers.enable(1); });
    this.scene.add(g);
    return g;
  }

  update(game, time) {
    const s = this.sim;
    if (s.engines !== this.lastEngines || s.engines.length !== this.pool.filter((p) => p.visible).length) {
      for (const p of this.pool) p.visible = false;
      this.lastEngines = s.engines;
      s.engines.forEach((E, k) => {
        let g = this.pool.find((p) => !p.visible && p.userData.team === E.team);
        if (!g) { g = this.make(E.team); this.pool.push(g); }
        g.visible = true;
        E.view = g;
      });
    }
    for (const E of s.engines) {
      const g = E.view;
      if (!g) continue;
      const y = this.world.height(E.x, E.z);
      g.position.set(E.x, y, E.z);
      // the arm swings back toward the enemy side: the long end starts behind
      g.rotation.set(0, Math.atan2(-E.fz, E.fx) + Math.PI, 0);
      const ap = g.userData.armPivot;
      let a = -0.62; // resting: long end down at the back
      if (E.throwT >= 0) {
        const t = E.throwT;
        if (t < 0.55) a = -0.62 + Math.pow(t / 0.55, 2.2) * 2.55;           // the swing
        else if (t < 0.8) a = 1.93 - (t - 0.55) * 1.2;                         // overshoot settles
        else a = 1.63 - clamp((t - 0.8) / 0.8, 0, 1) * 2.25;                   // winch back down
      }
      ap.rotation.z = a;
      g.userData.stone.visible = !(E.throwT >= 0.55) && E.alive;
      // a wrecked engine tips over and sinks into the page
      if (!E.alive) {
        const k = clamp(E.deadT / 0.8, 0, 1);
        g.rotation.x = k * 1.4;
        g.position.y = y - k * 0.2;
      } else g.rotation.x = 0;
      const stand = game.stand;
      g.scale.set(0.85, 0.85 * Math.max(0.001, stand), 0.85);
      g.visible = !(game.sub === 'turn' && game.swapped && stand <= 0);
    }
  }
}
