// Signs and paint: stencilled bay codes, warning plates, floor markings, crane load stencils. Everything is drawn
// at start up into one canvas atlas with the system's condensed fonts (the HUD's), cut with stencil bridges and
// chipped, then laid on the hall as quads a few millimetres proud of their surface. The paint wears in the shader
// (world space noise eats it at the edges and in the walking lanes), so no two signs wear alike.

import * as THREE from 'three';
import { foundryMaterial } from './shaderlib.js';

const FONT = '"DIN Condensed", "DIN Alternate", "Bahnschrift SemiCondensed", "Roboto Condensed", "sans-serif-condensed", Impact, "Arial Narrow", sans-serif';
const GLYPHS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-./ ';
// stencil bridges: where the cut-out letters keep their islands
const BRIDGE_V = new Set(['0', '4', '6', '8', '9', 'A', 'B', 'D', 'O', 'P', 'Q', 'R']);

function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

export class SignAtlas {
  constructor(scale = 1) {
    const k = this.k = scale;
    const W = 2048 * k, Hh = 1536 * k;
    const c = document.createElement('canvas');
    c.width = W; c.height = Hh;
    const g = c.getContext('2d');
    this.cells = {};
    this.glyph = {};
    // stencil glyphs: 128 x 192, 16 a row
    const gw = 128 * k, gh = 192 * k;
    for (let i = 0; i < GLYPHS.length; i++) {
      const ch = GLYPHS[i];
      const x = (i % 16) * gw, y = Math.floor(i / 16) * gh;
      this.glyph[ch] = this.uv(x, y, gw, gh);
      if (ch === ' ') continue;
      g.save();
      g.beginPath(); g.rect(x, y, gw, gh); g.clip();
      g.fillStyle = '#fff';
      g.font = `bold ${Math.round(gh * 0.98)}px ${FONT}`;
      g.textAlign = 'center'; g.textBaseline = 'alphabetic';
      g.fillText(ch, x + gw / 2, y + gh * 0.88);
      g.globalCompositeOperation = 'destination-out';
      if (BRIDGE_V.has(ch)) g.fillRect(x + gw * 0.475, y, gw * 0.07, gh);
      if (ch === 'E' || ch === 'F') g.fillRect(x + gw * 0.37, y, gw * 0.06, gh);
      g.restore();
    }
    // warning plates
    const plate = (name, x, y, w, h, title, lines, bg, fg) => {
      g.save();
      g.fillStyle = bg; this.round(g, x + 6 * k, y + 6 * k, w - 12 * k, h - 12 * k, 14 * k); g.fill();
      g.lineWidth = 10 * k; g.strokeStyle = fg; this.round(g, x + 20 * k, y + 20 * k, w - 40 * k, h - 40 * k, 8 * k); g.stroke();
      // the warning triangle
      const tx = x + 110 * k, ty = y + h / 2, ts = 78 * k;
      g.beginPath(); g.moveTo(tx, ty - ts); g.lineTo(tx + ts * 1.08, ty + ts * 0.8); g.lineTo(tx - ts * 1.08, ty + ts * 0.8); g.closePath();
      g.fillStyle = fg; g.fill();
      g.beginPath(); g.moveTo(tx, ty - ts * 0.62); g.lineTo(tx + ts * 0.74, ty + ts * 0.6); g.lineTo(tx - ts * 0.74, ty + ts * 0.6); g.closePath();
      g.fillStyle = bg; g.fill();
      g.fillStyle = fg; g.font = `bold ${Math.round(ts * 0.9)}px ${FONT}`; g.textAlign = 'center'; g.fillText('!', tx, ty + ts * 0.5);
      g.textAlign = 'left';
      g.font = `bold ${Math.round(86 * k)}px ${FONT}`; g.fillText(title, x + 205 * k, y + 120 * k, w - 235 * k);
      g.font = `bold ${Math.round(52 * k)}px ${FONT}`;
      lines.forEach((t, j) => g.fillText(t, x + 205 * k, y + (190 + j * 58) * k, w - 235 * k));
      g.restore();
      this.chip(g, x, y, w, h, name.length * 977 + x);
      this.cells[name] = this.uv(x, y, w, h);
    };
    const py = 3 * gh + 24 * k;
    plate('molten', 0, py, 640 * k, 330 * k, 'DANGER', ['MOLTEN METAL', 'KEEP 3 M FROM EDGE'], '#e8b21c', '#111');
    plate('crane', 660 * k, py, 640 * k, 330 * k, 'WARNING', ['OVERHEAD CRANE', 'NO STANDING UNDER LOAD'], '#e8b21c', '#111');
    plate('hot', 1320 * k, py, 640 * k, 330 * k, 'HOT', ['SURFACE 900 C', 'DO NOT TOUCH'], '#e8b21c', '#111');
    plate('vent', 0, py + 350 * k, 640 * k, 330 * k, 'CAUTION', ['EXHAUST VENT', 'HOT GAS DISCHARGE'], '#d8d8d2', '#a3120c');
    plate('hatch', 660 * k, py + 350 * k, 640 * k, 330 * k, 'NOTICE', ['PRESSURE HATCH', 'CYCLE BEFORE ENTRY'], '#1d5fa8', '#f2f2ee');
    // chevrons (yellow and black, both painted) and a solid paint swatch
    const cy = py + 700 * k;
    g.save();
    g.beginPath(); g.rect(1320 * k, cy - 350 * k, 256 * k, 256 * k); g.clip();
    g.fillStyle = '#111'; g.fillRect(1320 * k, cy - 350 * k, 256 * k, 256 * k);
    g.fillStyle = '#e8b21c';
    for (let i = -4; i < 6; i++) {
      g.beginPath();
      const x0 = 1320 * k + i * 64 * k;
      g.moveTo(x0, cy - 350 * k + 256 * k); g.lineTo(x0 + 32 * k, cy - 350 * k + 256 * k); g.lineTo(x0 + 32 * k + 256 * k, cy - 350 * k); g.lineTo(x0 + 256 * k, cy - 350 * k); g.closePath(); g.fill();
    }
    g.restore();
    this.cells.chevron = this.uv(1320 * k, cy - 350 * k, 256 * k, 256 * k);
    g.fillStyle = '#e8b21c'; g.fillRect(1600 * k, cy - 350 * k, 64 * k, 64 * k);
    this.cells.yellow = this.uv(1616 * k, cy - 334 * k, 32 * k, 32 * k);
    g.fillStyle = '#f0f0ea'; g.fillRect(1700 * k, cy - 350 * k, 64 * k, 64 * k);
    this.cells.white = this.uv(1716 * k, cy - 334 * k, 32 * k, 32 * k);
    // machine serials: 8 columns of 256 x 64 from y = 1280, four variants of each kind in a row of four
    const SER = [['TK-0471', 'TK-0518', 'TK-0662', 'TK-0739'], ['HX-12', 'HX-27', 'HX-31', 'HX-48'], ['WLD-07', 'WLD-19', 'WLD-23', 'WLD-40'],
      ['SMT-3A', 'SMT-5C', 'SMT-2B', 'SMT-6A'], ['LNC-21', 'LNC-08', 'LNC-33', 'LNC-14'], ['FH-01', 'FH-01', 'FH-01', 'FH-01']];
    SER.forEach((row, kind) => row.forEach((str, v) => {
      const ci = kind * 4 + v, x = (ci % 8) * 256 * k, y = (1280 + Math.floor(ci / 8) * 64) * k;
      g.save();
      g.beginPath(); g.rect(x, y, 256 * k, 64 * k); g.clip();
      g.fillStyle = '#fff'; g.font = `bold ${Math.round(58 * k)}px ${FONT}`; g.textAlign = 'center';
      g.fillText(str, x + 128 * k, y + 55 * k, 240 * k);
      // a thin rule under the number, the way plant numbers are stencilled
      g.fillRect(x + 14 * k, y + 59 * k, 228 * k, 3 * k);
      g.restore();
    }));
    // machine labels (printed in colour, cells 24 on): a row of 256 x 64 from y = 1472
    const LAB = [['HIGH VOLTAGE', '#e8b21c', '#111', 1], ['HOT SURFACE', '#e8b21c', '#111', 1], ['PINCH POINT', '#e8b21c', '#111', 1],
      ['DANGER', '#b3150d', '#f2f2ee', 0], ['HYDRAULIC 210 BAR', '#1d5fa8', '#f2f2ee', 0], ['NO STEP', '#d8d8d2', '#a3120c', 0], ['', '#e8b21c', '#111', 2]];
    LAB.forEach(([str, bg, fg, tri], i) => {
      const x = i * 256 * k, y = 1472 * k, w = 256 * k, h = 64 * k;
      g.save();
      g.beginPath(); g.rect(x, y, w, h); g.clip();
      g.fillStyle = bg; this.round(g, x + 3 * k, y + 3 * k, w - 6 * k, h - 6 * k, 7 * k); g.fill();
      if (tri === 2) {
        // a painted chevron band (cell 30)
        g.fillStyle = fg;
        for (let j = -2; j < 10; j++) { const x0 = x + j * 36 * k; g.beginPath(); g.moveTo(x0, y + h); g.lineTo(x0 + 18 * k, y + h); g.lineTo(x0 + 18 * k + h, y); g.lineTo(x0 + h, y); g.closePath(); g.fill(); }
        g.restore(); this.chip(g, x, y, w, h, i * 131 + 7); return;
      }
      g.lineWidth = 4 * k; g.strokeStyle = fg; this.round(g, x + 9 * k, y + 9 * k, w - 18 * k, h - 18 * k, 4 * k); g.stroke();
      let tx = x + 22 * k;
      if (tri) {
        const cx = x + 42 * k, cy = y + 33 * k, ts = 17 * k;
        g.beginPath(); g.moveTo(cx, cy - ts); g.lineTo(cx + ts * 1.1, cy + ts * 0.85); g.lineTo(cx - ts * 1.1, cy + ts * 0.85); g.closePath(); g.fillStyle = fg; g.fill();
        g.fillStyle = bg; g.font = `bold ${Math.round(ts * 1.15)}px ${FONT}`; g.textAlign = 'center'; g.fillText('!', cx, cy + ts * 0.72);
        tx = x + 68 * k;
      }
      g.fillStyle = fg; g.font = `bold ${Math.round(29 * k)}px ${FONT}`; g.textAlign = 'left';
      g.fillText(str, tx, y + 43 * k, x + w - 18 * k - tx);
      g.restore();
      this.chip(g, x, y, w, h, i * 131 + 7);
    });
    this.serial = { rect: [0, 1 - 1280 / 1536, 256 / 2048, 64 / 1536], kinds: { tick: 0, hornet: 1, welder: 2, smelter: 3, lancer: 4, heart: 5 } };
    this.canvas = c;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture = t;
  }

  uv(x, y, w, h) { const W = this.canvas ? this.canvas.width : 2048 * this.k, H = 1536 * this.k; return [x / W, 1 - (y + h) / H, w / W, h / H]; }

  round(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }

  // knocks chips and scratches out of a plate
  chip(g, x, y, w, h, seed) {
    const R = rng(seed), k = this.k;
    g.save();
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 40; i++) {
      const cx = x + R() * w, cy = y + (R() < 0.5 ? R() * 0.15 : 0.85 + R() * 0.15) * h;
      g.beginPath(); g.arc(cx, cy, (2 + R() * 9) * k, 0, Math.PI * 2); g.fill();
    }
    g.lineWidth = 1.5 * k;
    for (let i = 0; i < 18; i++) {
      const cx = x + R() * w, cy = y + R() * h, a = R() * 0.6 - 0.3, l = (20 + R() * 90) * k;
      g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l); g.stroke();
    }
    g.restore();
  }
}

// collects quads: each a centre, a right and an up direction (unit), a size, an atlas cell, a tint and how worn
export class PaintBuilder {
  constructor(atlas) { this.a = atlas; this.p = []; this.n = []; this.uv = []; this.c = []; this.w = []; }

  quad(o, right, up, w, h, cell, tint = [1, 1, 1], wear = 0.3, u0 = 0, u1 = 1) {
    const O = new THREE.Vector3(...o), R = new THREE.Vector3(...right).normalize(), U = new THREE.Vector3(...up).normalize();
    const N = new THREE.Vector3().crossVectors(R, U).normalize();
    const pts = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    const vs = pts.map(([a, b]) => O.clone().addScaledVector(R, a * w).addScaledVector(U, b * h));
    const uvs = [[u0, 0], [u1, 0], [u1, 1], [u0, 1]].map(([a, b]) => [cell[0] + a * cell[2], cell[1] + b * cell[3]]);
    for (const i of [0, 1, 2, 0, 2, 3]) {
      this.p.push(vs[i].x, vs[i].y, vs[i].z); this.n.push(N.x, N.y, N.z); this.uv.push(...uvs[i]); this.c.push(...tint); this.w.push(wear);
    }
  }

  // stencilled text, centred on o
  text(str, o, right, up, h, tint, wear) {
    const R = new THREE.Vector3(...right).normalize();
    const adv = h * (128 / 192) * 0.74;
    const x0 = -adv * (str.length - 1) / 2;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === ' ' || !this.a.glyph[ch]) continue;
      const c = new THREE.Vector3(...o).addScaledVector(R, x0 + i * adv);
      this.quad([c.x, c.y, c.z], right, up, h * (128 / 192), h, this.a.glyph[ch], tint, wear);
    }
  }

  // a long strip split into tiles along its length (chevrons)
  strip(a, b, normal, width, cell, tint, wear, tile = 1) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), Nn = new THREE.Vector3(...normal);
    const L = A.distanceTo(B), R = B.clone().sub(A).normalize(), U = new THREE.Vector3().crossVectors(Nn, R).normalize();
    const n = Math.max(1, Math.round(L / tile));
    for (let i = 0; i < n; i++) {
      const c = A.clone().addScaledVector(R, (i + 0.5) * L / n);
      this.quad([c.x, c.y, c.z], [R.x, R.y, R.z], [U.x, U.y, U.z], L / n, width, cell, tint, wear);
    }
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aWear', new THREE.Float32BufferAttribute(this.w, 1));
    g.computeBoundingSphere();
    return g;
  }
}

// paint on steel and concrete: the atlas's colour, chipped by world space noise, dirtied, matte
export function paintMaterial(atlas) {
  const mat = new THREE.MeshStandardMaterial({ map: atlas.texture, vertexColors: true, roughness: 0.7, metalness: 0, alphaToCoverage: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  foundryMaterial(mat, {
    key: 'paint-decal',
    vertDecl: 'attribute float aWear; varying float vWear; varying vec3 vPN;\n',
    vert: 'vWear = aWear; vPN = normalize(mat3(modelMatrix) * objectNormal);\n',
    fragDecl: 'varying float vWear; varying vec3 vPN;\n',
    onShader: (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', /* glsl */`#include <map_fragment>
        float pn1 = texture(tNoise3, vWPos * 0.9 + 0.31).r, pn2 = texture(tNoise3, vWPos * 4.3 + 0.77).r, pn3 = texture(tNoise3, vWPos * 17.0 + 0.13).r;
        float pe = pn1 * 0.5 + pn2 * 0.32 + pn3 * 0.18;
        // floors wear most where boots go: everywhere but the very edges of the hall
        float pw = vWear + (vPN.y > 0.7 ? 0.12 * smoothstep(19.5, 16.0, max(abs(vWPos.x), abs(vWPos.z))) : 0.0);
        float pkeep = smoothstep(pw - 0.05, pw + 0.05, pe);
        diffuseColor.a *= pkeep;
        // grime settles into the paint, darker low on walls and on floors
        float pg = mix(0.55, 1.0, pn1) * (vPN.y > 0.7 ? 0.72 : mix(0.7, 1.0, smoothstep(0.0, 3.0, vWPos.y)));
        diffuseColor.rgb *= pg * mix(vec3(0.9, 0.85, 0.78), vec3(1.0), pn2);`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(0.55, 0.85, pn2);');
    },
  });
  return mat;
}
