// The book on the desk: cover, page blocks, the two open pages and the page that turns.
import * as THREE from 'three';
import { PAGE_W, PAGE_H } from './config.js';
import { paintDesk, paintLeather, paintPageEdges, paintPaperNormal } from './paint.js';
import { clamp, smoothstep } from './util.js';

const NX = 56, NZ = 6;
const BASE_Y = -0.62;

function pageMaterial(normalTex) {
  const mat = new THREE.MeshStandardMaterial({
    roughness: 0.92, metalness: 0, normalMap: normalTex, normalScale: new THREE.Vector2(0.35, 0.35),
  });
  const uniforms = { uMask: { value: null }, uGlint: { value: 0 } };
  mat.userData.uniforms = uniforms;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uMask;
        uniform float uGlint;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        vec4 gm = texture2D(uMask, vMapUv);
        float goldAmt = gm.r;
        roughnessFactor = mix(roughnessFactor, 0.22 + gm.g * 0.4, goldAmt);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 1.0, goldAmt);`)
      .replace('#include <normal_fragment_maps>', `
        vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
        mapN.xy *= normalScale * mix(1.0, 3.2, texture2D(uMask, vMapUv).r);
        normal = normalize( tbn * mapN );`);
  };
  mat.customProgramCacheKey = () => 'page';
  return mat;
}

export class Book {
  constructor(scene, world) {
    this.world = world;
    this.group = new THREE.Group();
    scene.add(this.group);
    const desk = new THREE.CanvasTexture(paintDesk());
    desk.wrapS = desk.wrapT = THREE.RepeatWrapping;
    desk.repeat.set(6, 6);
    desk.colorSpace = THREE.SRGBColorSpace;
    desk.anisotropy = 4;
    const deskMesh = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), new THREE.MeshStandardMaterial({ map: desk, roughness: 0.6, metalness: 0 }));
    deskMesh.rotation.x = -Math.PI / 2;
    deskMesh.position.y = -0.98;
    deskMesh.receiveShadow = true;
    this.group.add(deskMesh);

    // cover boards in dyed leather, with a gold tooled line
    const leather = new THREE.CanvasTexture(paintLeather());
    leather.wrapS = leather.wrapT = THREE.RepeatWrapping;
    leather.repeat.set(4, 3);
    leather.colorSpace = THREE.SRGBColorSpace;
    const coverMat = new THREE.MeshStandardMaterial({ map: leather, roughness: 0.55, metalness: 0.05 });
    const cover = new THREE.Mesh(new THREE.BoxGeometry(PAGE_W * 2 + 1.7, 0.34, PAGE_H + 1.6), coverMat);
    cover.position.set(0, -0.8, 0);
    cover.receiveShadow = true;
    cover.castShadow = true;
    this.group.add(cover);
    const goldMat = new THREE.MeshStandardMaterial({ color: '#d9a93a', roughness: 0.28, metalness: 1 });
    // gilded tooling round the cover's rim
    const rimW = PAGE_W * 2 + 1.3, rimH = PAGE_H + 1.2;
    for (const [w, h, x, z] of [[rimW, 0.05, 0, rimH / 2], [rimW, 0.05, 0, -rimH / 2], [0.05, rimH, rimW / 2, 0], [0.05, rimH, -rimW / 2, 0]]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.02, h), goldMat);
      m.position.set(x, -0.625, z);
      this.group.add(m);
    }
    // corner pieces of worked gold
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.08, 6), goldMat);
      m.position.set(sx * (rimW / 2 + 0.2), -0.6, sz * (rimH / 2 + 0.2));
      this.group.add(m);
    }

    // page blocks: the edges of many pages
    const edgeTex = new THREE.CanvasTexture(paintPageEdges());
    edgeTex.colorSpace = THREE.SRGBColorSpace;
    edgeTex.wrapS = edgeTex.wrapT = THREE.RepeatWrapping;
    this.edgeMat = new THREE.MeshStandardMaterial({ map: edgeTex, roughness: 0.95 });
    this.group.add(this.pageBlock(-1));
    this.group.add(this.pageBlock(1));

    const normalTex = new THREE.CanvasTexture(paintPaperNormal());
    normalTex.wrapS = normalTex.wrapT = THREE.RepeatWrapping;
    normalTex.repeat.set(1, 1);
    this.normalTex = normalTex;
    this.leftMat = pageMaterial(normalTex);
    this.rightMat = pageMaterial(normalTex);
    this.left = new THREE.Mesh(this.pageGeometry(-1), this.leftMat);
    this.right = new THREE.Mesh(this.pageGeometry(1), this.rightMat);
    for (const m of [this.left, this.right]) { m.receiveShadow = true; this.group.add(m); }

    // the turning page, two sided
    this.turnGeo = this.pageGeometry(1, true);
    this.turnFrontMat = pageMaterial(normalTex);
    this.turnBackMat = pageMaterial(normalTex);
    this.turnBackMat.side = THREE.BackSide;
    this.turnFront = new THREE.Mesh(this.turnGeo, this.turnFrontMat);
    this.turnBack = new THREE.Mesh(this.turnGeo, this.turnBackMat);
    for (const m of [this.turnFront, this.turnBack]) { m.castShadow = true; m.receiveShadow = true; m.visible = false; m.frustumCulled = false; this.group.add(m); }
    this.turnRest = Float32Array.from(this.turnGeo.attributes.position.array);
    this.spreads = [];
  }

  // Curved page surface. side -1 left page, 1 right page.
  pageGeometry(side, dynamic = false) {
    const g = new THREE.BufferGeometry();
    const pos = [], uv = [], idx = [];
    for (let j = 0; j <= NZ; j++) {
      for (let i = 0; i <= NX; i++) {
        const u = i / NX;
        // more columns near the spine where the page bends
        const s = Math.pow(u, 1.6);
        const x = side * s * PAGE_W;
        const z = -PAGE_H / 2 + (j / NZ) * PAGE_H;
        pos.push(x, this.world.pageHeight(x), z);
        // canvas: left page runs x -16..0, right page 0..16
        const cu = side < 0 ? 1 - s : s;
        uv.push(cu, 1 - j / NZ);
      }
    }
    for (let j = 0; j < NZ; j++) {
      for (let i = 0; i < NX; i++) {
        const a = j * (NX + 1) + i, b = a + 1, c = a + NX + 1, d = c + 1;
        if (side > 0) idx.push(a, c, b, b, c, d);
        else idx.push(a, b, c, b, d, c);
      }
    }
    g.setIndex(idx);
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    if (dynamic) {
      g.attributes.position.setUsage(THREE.DynamicDrawUsage);
      g.attributes.normal.setUsage(THREE.DynamicDrawUsage);
    }
    return g;
  }

  // The visible stack of page edges under one page.
  pageBlock(side) {
    const g = new THREE.BufferGeometry();
    const pos = [], uv = [], nor = [], idx = [];
    const quad = (a, b, c, d, n, u0, u1) => {
      const k = pos.length / 3;
      pos.push(...a, ...b, ...c, ...d);
      for (let i = 0; i < 4; i++) nor.push(...n);
      uv.push(u0, 1, u1, 1, u1, 0, u0, 0);
      idx.push(k, k + 2, k + 1, k, k + 3, k + 2);
    };
    const W = this.world;
    const steps = 24;
    // the front and back faces follow the page curve
    for (const zs of [1, -1]) {
      const z = zs * PAGE_H / 2;
      for (let i = 0; i < steps; i++) {
        const x0 = side * Math.pow(i / steps, 1.6) * PAGE_W, x1 = side * Math.pow((i + 1) / steps, 1.6) * PAGE_W;
        const a = [x0, W.pageHeight(x0) - 0.005, z], b = [x1, W.pageHeight(x1) - 0.005, z];
        const c = [x1, BASE_Y, z], d = [x0, BASE_Y, z];
        if ((zs > 0) === (side > 0)) quad(a, b, c, d, [0, 0, zs], i / steps * 6, (i + 1) / steps * 6);
        else quad(b, a, d, c, [0, 0, zs], (i + 1) / steps * 6, i / steps * 6);
      }
    }
    // the outer edge
    const xo = side * PAGE_W;
    const yo = W.pageHeight(xo) - 0.005;
    const a = [xo, yo, -PAGE_H / 2], b = [xo, yo, PAGE_H / 2], c = [xo, BASE_Y, PAGE_H / 2], d = [xo, BASE_Y, -PAGE_H / 2];
    if (side > 0) quad(b, a, d, c, [1, 0, 0], 0, 8); else quad(a, b, c, d, [-1, 0, 0], 0, 8);
    g.setIndex(idx);
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const m = new THREE.Mesh(g, this.edgeMat);
    m.receiveShadow = true;
    return m;
  }

  // textures for one spread: {L:{map,mask}, R:{map,mask}}
  addSpread(tex) { this.spreads.push(tex); }

  setMats(mat, t) {
    mat.map = t.map;
    mat.userData.uniforms.uMask.value = t.mask;
    mat.needsUpdate = false;
  }

  show(spread) {
    const S = this.spreads[spread];
    this.setMats(this.leftMat, S.L);
    this.setMats(this.rightMat, S.R);
    this.turnFront.visible = this.turnBack.visible = false;
  }

  // p: 0..1 progress of the right page turning over onto the left.
  turn(from, to, p) {
    const A = this.spreads[from], B = this.spreads[to];
    this.setMats(this.leftMat, A.L);
    this.setMats(this.rightMat, B.R);
    this.setMats(this.turnFrontMat, A.R);
    this.setMats(this.turnBackMat, B.Lflip);
    this.turnFront.visible = this.turnBack.visible = true;
    this.curl(p);
  }

  curl(p) {
    const pos = this.turnGeo.attributes.position.array;
    const rest = this.turnRest;
    const W = this.world;
    const lift = Math.sin(p * Math.PI);
    const base = Math.PI * smoothstep(0, 1, p);
    const curl = 1.35 * lift;
    // cross section of the page from the spine out
    const col = this.col || (this.col = new Float32Array((NX + 1) * 2));
    let x = 0, y = W.pageHeight(0) + 0.01;
    col[0] = x; col[1] = y;
    for (let i = 1; i <= NX; i++) {
      const s0 = Math.pow((i - 1) / NX, 1.6), s1 = Math.pow(i / NX, 1.6);
      const ds = (s1 - s0) * PAGE_W;
      const u = (s0 + s1) / 2;
      let a = clamp(base - curl * u + 0.35 * lift * (1 - u), 0, Math.PI);
      x += Math.cos(a) * ds; y += Math.sin(a) * ds;
      col[i * 2] = x; col[i * 2 + 1] = y;
    }
    const w0 = 1 - smoothstep(0, 0.06, p), w1 = smoothstep(0.94, 1, p);
    for (let j = 0; j <= NZ; j++) {
      for (let i = 0; i <= NX; i++) {
        const k = (j * (NX + 1) + i) * 3;
        let px = col[i * 2], py = col[i * 2 + 1] + 0.02 * lift;
        // settle exactly onto the page surfaces at the ends of the turn
        const rx = rest[k], ry = rest[k + 1];
        px = px * (1 - w0) + rx * w0; py = py * (1 - w0) + ry * w0;
        px = px * (1 - w1) + (-rx) * w1; py = py * (1 - w1) + (W.pageHeight(-rx) + 0.006) * w1;
        pos[k] = px; pos[k + 1] = py; pos[k + 2] = rest[k + 2];
      }
    }
    this.turnGeo.attributes.position.needsUpdate = true;
    this.turnGeo.computeVertexNormals();
    this.turnGeo.attributes.normal.needsUpdate = true;
    this.turnGeo.computeBoundingSphere();
  }
}
