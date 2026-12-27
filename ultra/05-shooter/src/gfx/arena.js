// The foundry hall, drawn. Static structure is merged per material (a handful of draw calls); pistons, bridges and
// grates are instanced and follow the collision world every frame. Concrete and steel are box mapped in world space
// from the baked textures, so nothing needs UVs, and floors get puddles that mirror the hall.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { foundryMaterial, U, LAMPS } from './shaderlib.js';
import { KitBuilder, bevelBox, chamferCyl, lathe, kitMaterial } from './kit.js';
import { SignAtlas, PaintBuilder, paintMaterial } from './signs.js';
import { HALF, WALL_H, BALC_Y, BALC_IN, PIT, CH, SLAG_PIT_Y, SLAG_CH_Y, PISTON_POS, PISTON_HALF } from '../sim/world.js';

const H = HALF;

// ---------- world mapped surface material ----------
function surfaceMaterial(T, kind) {
  const isSteel = kind === 'steel', isPaint = kind === 'paint';
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  const uniforms = {
    tA: { value: isSteel ? T.steelA : isPaint ? T.paintA : T.concA },
    tN: { value: isSteel ? T.steelN : T.concN },
    tWet: { value: T.wet },
    uTile: { value: isSteel ? 2 : isPaint ? 3 : 4 },
    uWetK: { value: kind === 'conc' ? 1 : isSteel ? 0.6 : 0 },
    uBump: { value: isSteel ? 1.0 : 1.2 },
    uTint: { value: new THREE.Color(isPaint ? 0xffffff : 0xffffff) },
  };
  foundryMaterial(mat, {
    key: 'surf-' + kind, uniforms,
    vertDecl: 'varying vec3 vWN;\n',
    vert: 'vWN = normalize(mat3(modelMatrix) * objectNormal);\n',
    fragDecl: 'uniform sampler2D tA, tN, tWet; uniform float uTile, uWetK, uBump; uniform vec3 uTint; varying vec3 vWN;\nfloat sHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }\n',
    onShader: (sh) => {
      const COLOR = /* glsl */`
      vec3 sN = normalize(vWN);
      vec3 sAx = abs(sN);
      vec2 sUV; vec3 sT, sB;
      if (sAx.y >= sAx.x && sAx.y >= sAx.z) { sUV = vWPos.xz; sT = vec3(1.0, 0.0, 0.0); sB = vec3(0.0, 0.0, 1.0); }
      else if (sAx.x >= sAx.z) { sUV = vec2(vWPos.z, vWPos.y); sT = vec3(0.0, 0.0, 1.0); sB = vec3(0.0, 1.0, 0.0); }
      else { sUV = vWPos.xy; sT = vec3(1.0, 0.0, 0.0); sB = vec3(0.0, 1.0, 0.0); }
      sUV /= uTile;
      vec4 sAlb = texture2D(tA, sUV);
      vec4 sNrm = texture2D(tN, sUV);
      float sWet = 0.0;
      if (sN.y > 0.8 && uWetK > 0.0) {
        vec4 wm = texture2D(tWet, vWPos.xz / 44.0 + 0.5);
        sWet = clamp(wm.x * uWetK + ${kind === 'conc' ? 'smoothstep(0.55, 0.35, sNrm.a) * 0.5 * uWetK' : '0.0'}, 0.0, 1.0);
        sWet *= smoothstep(1.2, 0.0, abs(vWPos.y)) + step(5.2, vWPos.y) * 0.6;
      }
      float sAO = 1.0;
      if (sAx.y < 0.6) sAO *= mix(0.5, 1.0, smoothstep(-0.2, 1.8, vWPos.y));
      if (sN.y > 0.6) {
        // dark where the floor meets the walls
        float dw = H_ - max(abs(vWPos.x), abs(vWPos.z));
        sAO *= mix(0.55, 1.0, smoothstep(0.0, 2.0, dw));
      }
      if (sN.y < -0.6) sAO *= 0.7;
      // below the deck everything is scorched black by the slag with soot streaks running up
      float sBelow = (vWPos.y < -0.02 && sAx.y < 0.6) ? 1.0 - smoothstep(-0.7, 0.0, vWPos.y) * 0.5 : 0.0;
      float sSoot = texture2D(tA, vec2(sUV.x * 3.0, 0.2)).r;
      sAO *= mix(1.0, 0.05 + sSoot * 0.12, sBelow);
      float sGlowB = sBelow > 0.0 ? smoothstep(-0.5, -1.6, vWPos.y) * (0.5 + sSoot * 0.6) : 0.0;
      // a second, rotated scale of the same texture and large scale variation so no tile ever repeats
      vec4 sAlb2 = texture2D(tA, mat2(0.8, -0.6, 0.6, 0.8) * sUV * 0.29 + 0.37);
      float sM1 = texture(tNoise3, vWPos * 0.045 + 0.13).r, sM2 = texture(tNoise3, vWPos * 0.19 + 0.71).r;
      vec3 sCol = mix(sAlb.rgb, sAlb2.rgb, 0.3) * mix(0.72, 1.18, sM1) * mix(vec3(1.04, 1.0, 0.95), vec3(0.95, 0.99, 1.05), sM2);
      float sR = mix(sAlb.a, sAlb2.a, 0.3) + (sM2 - 0.5) * 0.2;
      if (sAx.y < 0.6) {
        // grime and rust streaks run down the walls from every ledge; soot climbs toward the roof
        float sH = dot(vWPos.xz, sT.xz);
        float sSt = texture(tNoise3, vec3(sH * 1.9, vWPos.y * 0.09, 0.31)).r;
        float sStreak = smoothstep(0.56, 0.82, sSt) * smoothstep(0.25, 0.7, sM2);
        sCol = mix(sCol, sCol * vec3(0.5, 0.38, 0.28), sStreak * 0.65);
        sR += sStreak * 0.1;
        float sSootUp = smoothstep(7.0, 15.5, vWPos.y) * (0.45 + 0.55 * sM1);
        sCol *= 1.0 - sSootUp * 0.55;
        sCol *= mix(0.7, 1.0, smoothstep(0.0, 1.4, vWPos.y));
      }
      if (sN.y < -0.6) {
        // undersides: one even coat of soot over the paint, so the light from below shows form, not a pattern
        float sL = dot(sCol, vec3(0.3, 0.5, 0.2));
        sCol = mix(vec3(sL) * vec3(1.0, 0.94, 0.86), sCol, 0.3);
        sCol = mix(vec3(0.16, 0.15, 0.14), sCol, 0.45) * mix(0.38, 0.6, sM1);
      }
      // ---- dirt: oil, scorch, polish and dust on floors; splash grime, soot plumes, seams, bolts and rust on walls
      vec2 sBG = vec2(0.0);
      float sOil = 0.0;
      if (sN.y > 0.6 && vWPos.y > -0.05 && vWPos.y < 5.0) {
        float fH = max(abs(vWPos.x), abs(vWPos.z));
        float fo1 = texture(tNoise3, vec3(vWPos.x * 0.13, 0.41, vWPos.z * 0.13)).r;
        float fo2 = texture(tNoise3, vec3(vWPos.x * 0.7, 0.83, vWPos.z * 0.7)).r;
        // oil: dark glossy pools broken into blotches and drips
        float fom = smoothstep(0.4, 0.6, texture(tNoise3, vec3(vWPos.x * 0.045, 0.23, vWPos.z * 0.045)).r);
        float fos = fo1 * 0.7 + fo2 * 0.3;
        sOil = (smoothstep(0.57, 0.63, fos) * 0.55 + smoothstep(0.63, 0.7, fos) * 0.45) * fom * (1.0 - sWet);
        // the lips of the pit and the channels are burnt black, feathering out; scattered burns from hot debris
        float fdp = fH - 5.0;
        float fdc = fH > 5.0 ? min(abs(vWPos.x), abs(vWPos.z)) - 1.25 : 9.0;
        float fsc = exp(-max(min(fdp, fdc), 0.0) / 0.7) * smoothstep(0.25, 0.65, fo2 * 0.6 + sM2 * 0.4);
        float fspot = smoothstep(0.7, 0.8, texture(tNoise3, vec3(vWPos.x * 0.33, 0.17, vWPos.z * 0.33)).r);
        float fScorch = clamp(fsc + fspot * 0.7, 0.0, 1.0);
        // boots polish a lane round the pit and along the channels; dust settles against the walls
        float fLane = smoothstep(1.6, 0.0, abs(fH - 9.0)) * 0.6 + smoothstep(1.2, 0.0, abs(min(abs(vWPos.x), abs(vWPos.z)) - 2.4)) * 0.5;
        fLane *= smoothstep(0.3, 0.6, sM2 * 0.5 + fo2 * 0.5);
        float fDust = smoothstep(3.0, 0.2, H_ - fH) * smoothstep(0.35, 0.7, fo1);
        sCol = mix(sCol, vec3(0.3, 0.29, 0.27) * mix(0.8, 1.1, fo2), fDust * 0.4);
        sCol *= mix(1.0, ${isSteel ? '1.22' : '1.08'}, fLane);
        sR = mix(sR, sR * 0.6, fLane);
        sCol = mix(sCol, vec3(0.03, 0.028, 0.026), fScorch * 0.8);
        sR = mix(sR, 0.95, fScorch * 0.7);
        sCol *= mix(1.0, 0.34, sOil);
        sR = mix(sR, 0.14, sOil * 0.9);
      }
      if (sAx.y < 0.6 && vWPos.y > -0.05) {
        bool wX = sAx.x > sAx.z;
        float wT = wX ? vWPos.z : vWPos.x;
        bool wWall = max(abs(vWPos.x), abs(vWPos.z)) > H_ - 0.05;
        // splash grime rising from each floor with a ragged top
        float wn = texture(tNoise3, vec3(wT * 0.35, vWPos.y * 0.6, 0.57)).r;
        float wg = 1.0 - smoothstep(0.35 + wn * 0.9, 0.9 + wn * 1.2, vWPos.y);
        float wg2 = (vWPos.y > 5.45 && wWall) ? 1.0 - smoothstep(5.6 + wn * 0.5, 6.0 + wn * 0.8, vWPos.y) : 0.0;
        sCol = mix(sCol, sCol * vec3(0.42, 0.36, 0.3), max(wg, wg2 * 0.7) * 0.85);
        if (wWall) {
          // soot climbing the walls above the slag channels' mouths, and plumes over the exhaust vents
          float wc = exp(-vWPos.y / 6.0) * smoothstep(4.5 + vWPos.y * 0.25, 0.8, abs(wT));
          float tv = floor((wT - 2.75) / 11.0 + 0.5) * 11.0 + 2.75;
          bool hasVent = abs(tv) < 22.0 && !(wX && abs(tv - 13.75) < 0.1) && !(!wX && (vWPos.z < 0.0 || abs(tv + 8.25) < 0.1));
          float vy = vWPos.y - 7.9;
          float wv = (hasVent && vy > -1.1) ? exp(-max(vy, 0.0) / 3.2) * smoothstep(0.95 + max(vy, 0.0) * 0.35, 0.3, abs(wT - tv)) : 0.0;
          float ws = clamp(wc + wv, 0.0, 1.0) * mix(0.6, 1.0, wn);
          sCol = mix(sCol, vec3(0.025, 0.022, 0.02), ws * 0.85);
          sR = mix(sR, 0.92, ws * 0.6);
        }
        ${isPaint ? `
        // the panels: seams every third of a bay, a row of bolts each side, rust bleeding down from some of them
        float pP = 5.5 / 3.0;
        float pk = floor(wT / pP + 0.5);
        float pd = wT - pk * pP;
        float pSeam = 1.0 - smoothstep(0.003, 0.009, abs(pd));
        float pSide = pd < 0.0 ? -1.0 : 1.0;
        float pdx = pd - pSide * 0.05;
        float pRow = floor(vWPos.y / 0.25);
        float pdy = vWPos.y - (pRow + 0.5) * 0.25;
        float pb = 1.0 - smoothstep(0.009, 0.012, length(vec2(pdx, pdy)));
        float pRust = 0.0;
        for (int i = 0; i < 5; i++) {
          float ri = pRow + float(i);
          float dyb = (ri + 0.5) * 0.25 - vWPos.y;
          if (dyb < 0.0) continue;
          float h = sHash(vec2(pk * 2.0 + pSide, ri));
          float L = 0.25 + h * 1.1;
          float w = 0.006 + dyb * 0.012;
          pRust += step(0.62, h) * exp(-dyb / L) * exp(-pdx * pdx / (w * w));
        }
        pRust = clamp(pRust, 0.0, 1.0) * mix(0.5, 1.0, wn);
        sCol = mix(sCol, vec3(0.3, 0.12, 0.045), pRust * 0.75);
        sCol *= mix(1.0, 0.3, pSeam) * mix(1.0, 0.55, pb);
        sR = mix(sR, 0.75, pRust * 0.5);
        sBG = vec2(pdx, pdy) / 0.012 * pb * 0.7 + vec2(-sign(pd) * pSeam * 0.6, 0.0);
        ` : ''}
      }
      diffuseColor.rgb = sCol * uTint * mix(1.0, 0.42, sWet) * sAO ${kind === 'conc' ? '* mix(0.75, 1.05, sNrm.a)' : ''};
      float sRough = mix(mix(clamp(sR, 0.05, 1.0), 0.035, sWet), 0.85, sBelow);
      `.replace(/H_/g, H.toFixed(1));
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <map_fragment>', '#include <map_fragment>\n' + COLOR)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sRough;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += vec3(1.0, 0.22, 0.03) * sGlowB * sGlowB * 0.9;')
        .replace('#include <metalnessmap_fragment>', `float metalnessFactor = ${isSteel ? 'sNrm.a * 0.9 * (1.0 - sWet)' : isPaint ? '0.35' : '0.0'} * (1.0 - sBelow * 0.9);`)
        .replace('#include <normal_fragment_maps>', /* glsl */`
          vec3 sTn = ${isPaint ? 'vec3(sBG, 1.0)' : 'sNrm.xyz * 2.0 - 1.0'};
          sTn.xy *= uBump * (1.0 - sWet * 0.9);
          vec3 sNw = normalize(sT * sTn.x + sB * sTn.y + sN * max(sTn.z, 0.1));
          normal = normalize((viewMatrix * vec4(sNw, 0.0)).xyz);`);
    },
  });
  return mat;
}

function hazardMaterial() {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.2 });
  foundryMaterial(mat, {
    key: 'hazard',
    onShader: (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', /* glsl */`#include <map_fragment>
        float hz = step(0.5, fract((vWPos.x + vWPos.z + vWPos.y) * 1.6));
        float wear = fract(sin(dot(floor(vWPos.xz * 5.0 + vWPos.y * 3.0), vec2(12.9898, 78.233))) * 43758.5453);
        diffuseColor.rgb = mix(vec3(0.018), vec3(0.34, 0.2, 0.025) * (0.6 + 0.4 * wear), hz);`);
    },
  });
  return mat;
}

// open bar grating (walkways): 5 mm bearing bars 30 mm deep every 41 mm, twisted cross rods every 100 mm. Drawn as a
// plane whose bar pattern is filtered over the pixel and turned into MSAA coverage, so it is see through up close, and
// closes up the way real grating does when seen at a slant (the bars' depth hides the gaps) or far away
function gratingMaterial(mode = 'ring', panel = [1.375, 0.0]) {
  // mode 'ring': the balcony ring (bars run toward the nearest wall), 'local': the object's own x (bridges, the hub)
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.75, side: THREE.DoubleSide, alphaToCoverage: true });
  const local = mode === 'local';
  foundryMaterial(mat, {
    key: 'grating-' + mode, uniforms: { uAOOn: { value: 0 }, uGPanel: { value: new THREE.Vector2(panel[0], panel[1]) } },
    vertDecl: 'varying vec3 vGLoc; varying vec3 vGCam;\n',
    vert: local ? `vGLoc = transformed;
      #ifdef USE_INSTANCING
      vGCam = (inverse(modelMatrix * instanceMatrix) * vec4(cameraPosition, 1.0)).xyz;
      #else
      vGCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
      #endif
      ` : 'vGLoc = transformed; vGCam = cameraPosition;\n',
    fragDecl: 'varying vec3 vGLoc; varying vec3 vGCam; uniform vec2 uGPanel;\n',
    onShader: (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', /* glsl */`#include <map_fragment>
        ${local ? `vec3 gP = vGLoc; bool gAlong = false;` : `vec3 gP = vWPos; bool gAlong = abs(vWPos.x) > abs(vWPos.z);`}
        // bearing bars span the walkway: they are spaced along it
        float gu = gAlong ? gP.z : gP.x;
        float gv = gAlong ? gP.x : gP.z;
        vec3 gd = normalize(gP - vGCam);
        float gy = max(abs(gd.y), 0.04);
        float gtu = abs(gAlong ? gd.z : gd.x) / gy, gtv = abs(gAlong ? gd.x : gd.z) / gy;
        float gwb = min(0.005 + 0.03 * gtu, 0.041), gwc = min(0.006 + 0.008 * gtv, 0.1);
        float gfu = max(fwidth(gu), 1e-4), gfv = max(fwidth(gv), 1e-4);
        #define GBAR(x, p, w) (floor((x) / (p)) * (w) + clamp((x) - floor((x) / (p)) * (p), 0.0, (w)))
        #define GPULSE(x, p, w, f) ((GBAR((x) + (f) * 0.5, p, w) - GBAR((x) - (f) * 0.5, p, w)) / (f))
        float gcb = GPULSE(gu, 0.041, gwb, gfu);
        float gtop = GPULSE(gu, 0.041, 0.005, gfu);
        float gcc = GPULSE(gv, 0.1, gwc, gfv);
        // band bars where the panels meet over the joists
        float gpb = GPULSE(gu - uGPanel.y + 0.006, uGPanel.x, 0.012, gfu);
        float gcov = 1.0 - (1.0 - gcb) * (1.0 - gcc) * (1.0 - gpb);
        diffuseColor.a = clamp(gcov, 0.0, 1.0);
        // galvanised steel gone grey with oil and grime; bar sides seen at a slant darker than the tops; cross rods
        // darker; a worn bright path down the middle of every walkway
        float gn1 = texture(tNoise3, vWPos * 0.21 + 0.17).r, gn2 = texture(tNoise3, vWPos * 0.9 + 0.53).r;
        ${local ? `float gpath = exp(-pow(gP.z / 0.7, 2.0));` : `float gpath = exp(-pow((max(abs(vWPos.x), abs(vWPos.z)) - (vWPos.y > 9.0 ? 21.45 : 19.7)) / (vWPos.y > 9.0 ? 0.3 : 0.75), 2.0));`}
        vec3 gcol = vec3(0.3, 0.3, 0.29) * mix(0.55, 1.1, gn1) * mix(0.8, 1.05, gn2);
        gcol = mix(gcol, vec3(0.18, 0.12, 0.08), smoothstep(0.55, 0.8, gn1) * 0.6);
        float gside = clamp((gcb - gtop) / max(gcb, 1e-3), 0.0, 1.0) * (1.0 - gpb);
        gcol *= mix(1.0, 0.5, gside) * mix(1.0, 0.7, gcc * (1.0 - gcb));
        diffuseColor.rgb = mix(gcol, vec3(0.42, 0.42, 0.41), gpath * 0.5 * (1.0 - gside));
        float gRough = mix(0.62, 0.38, gpath) + (gn2 - 0.5) * 0.12;`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = gRough;');
    },
  });
  return mat;
}

// unlit glow (lamps, pad rings, warning lights) with HDR strength in vertex colour
function emitMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: U.uTime },
    vertexShader: /* glsl */`
      attribute vec3 color; attribute vec3 lens; varying vec3 vC; varying vec3 vP; varying vec3 vL;
      void main() { vC = color; vP = position; vL = lens; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform float uTime; varying vec3 vC; varying vec3 vP; varying vec3 vL;
      void main() {
        vec3 c = vC;
        if (vL.z > 0.5) {
          // a high bay lens: four rings of LEDs behind a frosted diffuser, a hot centre, a dark metal rim
          float r = length(vL.xy);
          float a = atan(vL.y, vL.x);
          float k = floor(r * 4.2);
          float n = 6.0 + k * 7.0;
          float ra = (k + 0.5) / 4.2;
          vec2 led = vec2((r - ra) * 4.2, (fract(a / 6.2831 * n) - 0.5) * n / 6.2831 * 4.2 * max(ra, 0.1));
          float dot1 = exp(-dot(led, led) * 9.0) * step(r, 0.86);
          float fw = fwidth(r) * 9.0;
          dot1 = mix(dot1, 0.12, clamp(fw, 0.0, 1.0));
          float diff = 0.03 + 0.1 * exp(-r * r * 5.0);
          c = vC * (diff + dot1 * 1.3) * smoothstep(0.98, 0.9, r) + vec3(0.02) * step(0.9, r);
        }
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}

// Molten slag: a lit surface (the crust takes lamp light and highlights), its heat as emission. Crust plates drift on
// the flow (toward the pit in the channels, a slow churn in the pit), torn apart by glowing veins, with open pools of
// liquid metal; colour follows temperature like a black body.
const SLAG_DECL = /* glsl */`
#define NO_PIT_LIGHT
float slagT = 0.0, slagPool = 0.0; vec3 slagN = vec3(0.0, 1.0, 0.0);
vec3 blackbody(float t) {
  vec3 c = mix(vec3(0.5, 0.02, 0.0), vec3(1.0, 0.22, 0.02), smoothstep(0.0, 0.45, t));
  c = mix(c, vec3(1.0, 0.55, 0.12), smoothstep(0.4, 0.8, t));
  return mix(c, vec3(1.0, 0.7, 0.3), smoothstep(0.8, 1.0, t));
}
vec2 sHash2(vec2 p) { p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return fract(sin(p) * 43758.5453); }
// crust plates: a warped Voronoi; x = distance to the crack between plates, y = plate id, zw = plate tilt
vec4 plates(vec2 x, float t) {
  vec2 n = floor(x), f = fract(x);
  float d1 = 8.0, d2 = 8.0; vec2 id = n; vec2 c1 = vec2(0.0), c2 = vec2(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 o = sHash2(n + g);
    o = 0.5 + 0.38 * sin(t * 0.25 + 6.2831 * o);
    vec2 r = g + o - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; c2 = c1; d1 = d; c1 = r; id = n + g; } else if (d < d2) { d2 = d; c2 = r; }
  }
  // distance to the bisector between the two nearest sites: a true crack width
  float e = dot(0.5 * (c1 + c2), normalize(c2 - c1));
  vec2 h = sHash2(id + 17.0);
  return vec4(e, h.x, h - 0.5);
}
`;
function slagMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0.0, emissive: 0xffffff });
  return foundryMaterial(m, {
    key: 'slag2',
    fragDecl: SLAG_DECL,
    color: /* glsl */`
      {
        vec2 p = vWPos.xz; float t = uTime;
        bool chan = (abs(p.x) > 4.9 || abs(p.y) > 4.9);
        vec2 flow = chan ? -sign(p) * step(abs(p.yx), vec2(2.0)) : vec2(0.0);
        vec2 sw = chan ? vec2(0.0) : vec2(-p.y, p.x) * 0.025;
        vec2 q = p - flow * t * 0.45 - sw * t;
        // in the channels the crust is stretched along the flow
        vec2 qa = q;
        if (chan) { vec2 fd = abs(p.x) > 4.9 && abs(p.y) < 2.0 ? vec2(1.0, 0.0) : vec2(0.0, 1.0); vec2 sd = vec2(-fd.y, fd.x); qa = fd * dot(q, fd) * 0.55 + sd * dot(q, sd); }
        // warp the plates so they are torn and uneven
        vec2 w = vec2(texture(tNoise3, vec3(q * 0.11, t * 0.01)).r, texture(tNoise3, vec3(q * 0.11 + 0.41, t * 0.01 + 0.5)).r) - 0.5;
        vec2 x = qa * (chan ? 2.1 : 1.35) + w * 1.6;
        vec4 pl = plates(x, t);
        vec4 pl2 = plates(x * 2.7 + 3.1, t * 1.3);
        float n3 = texture(tNoise3, vec3(q * 1.7, t * 0.05)).r;
        float big = texture(tNoise3, vec3(q * 0.07 + 0.2, t * 0.008 + 0.3)).r;
        // open pools where the crust has melted back (more of them toward the middle of the pit)
        float core = chan ? 0.0 : 1.0 - smoothstep(0.5, 5.0, length(p));
        float pool = smoothstep(0.63, 0.78, big + core * 0.08 + (n3 - 0.5) * 0.1);
        if (chan) {
          // a molten seam down the middle of each channel where the crust keeps breaking
          float c = abs(p.x) > 4.9 && abs(p.y) < 2.0 ? abs(p.y) : abs(p.x);
          float river = 1.0 - smoothstep(0.06, 0.32, c + (n3 - 0.5) * 0.22 + (texture(tNoise3, vec3(q * 0.45, t * 0.03)).r - 0.5) * 0.34);
          pool = max(pool, river * 0.92);
        }
        // crack width changes per plate and along its length; thin cracks are cooler than wide ones
        float along = texture(tNoise3, vec3(q * 0.8 + 1.3, t * 0.02)).r;
        float cw = (0.01 + 0.075 * pl.y * pl.y) * smoothstep(0.12, 0.6, along) + pool * 0.3;
        float crack = 1.0 - smoothstep(cw * 0.3, cw + 0.004, pl.x);
        float cw2 = 0.011 * smoothstep(0.45, 0.8, along + pl2.y * 0.3);
        float crack2 = 1.0 - smoothstep(cw2 * 0.3, cw2 + 0.003, pl2.x);
        // some cracks have skinned over and gone dull
        float live = smoothstep(0.28, 0.6, texture(tNoise3, vec3(q * 0.23 + 0.7, t * 0.02 + 0.1)).r);
        float heat = max(crack * (0.3 + 0.7 * live) * (0.5 + 0.5 * smoothstep(0.01, 0.06, cw)), crack2 * 0.4 * live);
        float rim = exp(-pl.x / (cw * 2.5 + 0.02)) * 0.3 * smoothstep(0.0, 0.04, cw);
        // thin crust patches glow a dull red through
        float thin = smoothstep(0.55, 0.85, texture(tNoise3, vec3(q * 0.35 + 2.0, t * 0.01)).r) * 0.16;
        slagPool = max(pool, heat * 0.85);
        float crustT = 0.04 + rim + thin + (n3 - 0.5) * 0.04;
        slagT = clamp(mix(crustT, 0.6 + 0.3 * n3 * (0.6 + 0.4 * live), slagPool) + core * 0.04, 0.0, 1.0);
        if (chan) slagT *= mix(0.35, 1.0, uChan);
        // plates tilt a little each, rough bumps on top, sunk at the cracks
        vec3 nrm = vec3(pl.z * 0.35, 1.0, pl.w * 0.35) + vec3(dFdx(n3), 0.0, dFdy(n3)) * 0.0;
        float bx = texture(tNoise3, vec3((q + vec2(0.04, 0.0)) * 1.7, t * 0.05)).r - n3, bz = texture(tNoise3, vec3((q + vec2(0.0, 0.04)) * 1.7, t * 0.05)).r - n3;
        nrm += vec3(-bx, 0.0, -bz) * 9.0 * (1.0 - slagPool);
        slagN = normalize(mix(nrm, vec3(0.0, 1.0, 0.0), slagPool));
        diffuseColor.rgb = mix(vec3(0.045, 0.04, 0.036) * (0.55 + 0.9 * n3) * (0.8 + 0.4 * pl.y), vec3(0.02, 0.01, 0.005), slagPool);
      }`,
    rough: 'float roughnessFactor = mix(0.85, 0.45, slagPool);',
    metal: 'float metalnessFactor = 0.0;',
    normal: 'normal = normalize((viewMatrix * vec4(slagN, 0.0)).xyz);',
    emissive: /* glsl */`
      totalEmissiveRadiance = blackbody(slagT) * (pow(slagT, 3.0) * 11.0 + slagT * 0.5) * mix(0.6, 1.0, uPit) * uEmisScale;`,
  });
}

function glassMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0x0a1520, roughness: 0.08, metalness: 0.9, transparent: true, opacity: 0.22, depthWrite: false });
  foundryMaterial(m, { key: 'glass' });
  return m;
}

// ---------- geometry helpers ----------
// boxes marked as casters also go into the shadow caster list (receivers only, like the floor and the back walls, do
// not, so they never self shadow)
const CASTERS = [];
class Bucket {
  constructor() { this.geos = []; }
  box(x0, y0, z0, x1, y1, z1, cast = false) {
    const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    this.geos.push(g);
    if (cast) CASTERS.push(g);
  }
  add(g) { this.geos.push(g); }
  build() {
    const gs = this.geos.map((g) => { const n = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal') n.deleteAttribute(k); return n; });
    const m = mergeGeometries(gs, false);
    m.computeBoundingSphere();
    return m;
  }
}

class EmitBucket {
  constructor() { this.pos = []; this.col = []; this.lens = []; }
  box(x0, y0, z0, x1, y1, z1, r, g, b) {
    const geo = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).toNonIndexed();
    geo.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { this.pos.push(p.getX(i), p.getY(i), p.getZ(i)); this.col.push(r, g, b); this.lens.push(0, 0, 0); }
  }
  // lens: [cx, cz, radius] makes the face a lamp lens (rings of LEDs behind a diffuser) instead of a flat glow
  geo(geo, r, g, b, m, lens) {
    const n = (geo.index ? geo.toNonIndexed() : geo).clone();
    if (m) n.applyMatrix4(m);
    const p = n.attributes.position;
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i)); this.col.push(r, g, b);
      if (lens) this.lens.push((p.getX(i) - lens[0]) / lens[2], (p.getZ(i) - lens[1]) / lens[2], 1); else this.lens.push(0, 0, 0);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('lens', new THREE.Float32BufferAttribute(this.lens, 3));
    g.computeBoundingSphere();
    return g;
  }
}

export function withParams(im) {
  im.geometry.setAttribute('iParams', new THREE.InstancedBufferAttribute(new Float32Array(im.count * 4), 4));
  return im;
}

// cut an indexed geometry into n x n cells of the floor plan by triangle centre (each keeps the whole triangle)
function splitGrid(geo, n) {
  const pos = geo.attributes.position, idx = geo.index.array;
  const cells = Array.from({ length: n * n }, () => []);
  const cell = (v) => Math.min(n - 1, Math.max(0, Math.floor((v + HALF) / (2 * HALF) * n)));
  for (let t = 0; t < idx.length; t += 3) {
    let x = 0, z = 0;
    for (let k = 0; k < 3; k++) { x += pos.getX(idx[t + k]); z += pos.getZ(idx[t + k]); }
    cells[cell(z / 3) * n + cell(x / 3)].push(idx[t], idx[t + 1], idx[t + 2]);
  }
  const out = [];
  for (const c of cells) {
    if (!c.length) continue;
    // compact the vertices this cell uses
    const map = new Map(), keep = [];
    const ni = new Uint32Array(c.length);
    for (let i = 0; i < c.length; i++) {
      let j = map.get(c[i]);
      if (j === undefined) { j = keep.length; map.set(c[i], j); keep.push(c[i]); }
      ni[i] = j;
    }
    const g = new THREE.BufferGeometry();
    for (const k in geo.attributes) {
      const a = geo.attributes[k], sz = a.itemSize;
      const arr = new a.array.constructor(keep.length * sz);
      for (let i = 0; i < keep.length; i++) for (let q = 0; q < sz; q++) arr[i * sz + q] = a.array[keep[i] * sz + q];
      g.setAttribute(k, new THREE.BufferAttribute(arr, sz, a.normalized));
    }
    g.setIndex(new THREE.BufferAttribute(keep.length < 65536 ? new Uint16Array(ni) : ni, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    out.push(g);
  }
  return out;
}

export class ArenaView {
  constructor(view, world, T, kitMat, hall = null) {
    this.view = view; this.world = world; this.T = T; this.kitMat = kitMat;
    // the steel made in blender/hall.py (roof framing, trusses, crane, pipe runs, cable trays): replaces the simple
    // coffers, pipes and crane below when present
    this.hall = hall;
    this.group = new THREE.Group();
    this.tmpM = new THREE.Matrix4(); this.tmpQ = new THREE.Quaternion(); this.tmpP = new THREE.Vector3(); this.tmpS = new THREE.Vector3(1, 1, 1);
  }

  build() {
    const T = this.T;
    const conc = new Bucket(), steel = new Bucket(), paint = new Bucket(), hazard = new Bucket(), glass = new Bucket(), slag = new Bucket();
    const kit = new KitBuilder();
    const emit = new EmitBucket();

    // ----- floor slabs (same footprint as the collision floor) -----
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const a = (v0, v1, s) => (s > 0 ? [v0, v1] : [-v1, -v0]);
      const [ax0, ax1] = a(CH, H, sx), [az0, az1] = a(PIT, H, sz);
      conc.box(ax0, -2.6, az0, ax1, 0, az1);
      const [bx0, bx1] = a(PIT, H, sx), [bz0, bz1] = a(CH, PIT, sz);
      conc.box(bx0, -2.6, bz0, bx1, 0, bz1);
    }
    // steel ring around the pit
    const R2 = 7.6;
    for (const s of [-1, 1]) {
      steel.box(-R2, 0, s > 0 ? PIT : -R2, -CH, 0.025, s > 0 ? R2 : -PIT);
      steel.box(CH, 0, s > 0 ? PIT : -R2, R2, 0.025, s > 0 ? R2 : -PIT);
      steel.box(s > 0 ? PIT : -R2, 0, -PIT, s > 0 ? R2 : -PIT, 0.025, -CH);
      steel.box(s > 0 ? PIT : -R2, 0, CH, s > 0 ? R2 : -PIT, 0.025, PIT);
    }
    // pit lip: a heavy steel edge with hazard paint
    for (const s of [-1, 1]) {
      hazard.box(-PIT, -0.2, s * PIT - 0.12, -CH, 0.04, s * PIT + 0.12);
      hazard.box(CH, -0.2, s * PIT - 0.12, PIT, 0.04, s * PIT + 0.12);
      hazard.box(s * PIT - 0.12, -0.2, -PIT, s * PIT + 0.12, 0.04, -CH);
      hazard.box(s * PIT - 0.12, -0.2, CH, s * PIT + 0.12, 0.04, PIT);
    }
    // channel edges: steel lips along the trenches
    for (const s of [-1, 1]) {
      for (const e of [-1, 1]) {
        steel.box(s > 0 ? PIT : -H, -0.9, e * CH - 0.08, s > 0 ? H : -PIT, 0.03, e * CH + 0.08);
        steel.box(e * CH - 0.08, -0.9, s > 0 ? PIT : -H, e * CH + 0.08, 0.03, s > 0 ? H : -PIT);
      }
    }
    // slag surfaces
    const sp = new THREE.PlaneGeometry(PIT * 2, PIT * 2, 1, 1); sp.rotateX(-Math.PI / 2); sp.translate(0, SLAG_PIT_Y, 0); slag.add(sp);
    for (const [x, z, w, d] of [[(PIT + H) / 2, 0, H - PIT, CH * 2], [-(PIT + H) / 2, 0, H - PIT, CH * 2], [0, (PIT + H) / 2, CH * 2, H - PIT], [0, -(PIT + H) / 2, CH * 2, H - PIT]]) {
      const g = new THREE.PlaneGeometry(w, d); g.rotateX(-Math.PI / 2); g.translate(x, SLAG_CH_Y, z); slag.add(g);
    }

    // ----- walls: flush base, recessed bays between pilasters, flush cornice -----
    const bay = 5.5;
    const wallFace = (axis, s) => {
      // axis 'x': wall at x = s*H spanning z; axis 'z': wall at z = s*H spanning x
      const W = (a0, a1, y0, y1, d0, d1, cast = false) => {
        if (axis === 'x') { const x0 = s > 0 ? H + d0 : -H - d1, x1 = s > 0 ? H + d1 : -H - d0; conc.box(x0, y0, a0, x1, y1, a1, cast); }
        else { const z0 = s > 0 ? H + d0 : -H - d1, z1 = s > 0 ? H + d1 : -H - d0; conc.box(a0, y0, z0, a1, y1, z1, cast); }
      };
      const north = axis === 'z' && s < 0;
      // back plane (the north wall keeps a hole for the window)
      if (!north) W(-H, H, -2.6, WALL_H, 0.6, 1.4);
      else { W(-H, H, -2.6, 6.8, 0.6, 1.4); W(-H, H, 15.0, WALL_H, 0.6, 1.4); W(-H, -16.4, 6.8, 15.0, 0.6, 1.4); W(16.4, H, 6.8, 15.0, 0.6, 1.4); }
      // base and cornice (flush)
      W(-H, H, -2.6, 1.0, 0, 0.6);
      W(-H, H, WALL_H - 1.6, WALL_H, 0, 0.6, true);
      if (!north) W(-H, H, BALC_Y - 0.6, BALC_Y + 0.4, 0, 0.6, true);
      // pilasters
      for (let a = -H; a <= H + 0.01; a += bay) {
        if (north && Math.abs(a) < 16.5 && a !== -16.5) { W(a - 0.4, a + 0.4, -2.6, 6.8, 0, 0.6, true); continue; }
        W(a - 0.7, a + 0.7, -2.6, WALL_H, 0, 0.6, true);
      }
      if (north) {
        // under the window: a deep sill; around it: solid concrete
        W(-H, H, -2.6, 6.8, 0, 0.6);
        W(-H, -16.4, -2.6, WALL_H, 0, 0.6, true);
        W(16.4, H, -2.6, WALL_H, 0, 0.6, true);
        W(-16.4, 16.4, 15.0, WALL_H, 0, 0.6, true);
      }
      // painted steel panels in the bays (below and above the balcony)
      if (!north) {
        for (let a = -H; a < H - 0.1; a += bay) {
          const a0 = a + 0.7, a1 = a + bay - 0.7;
          if (axis === 'x') {
            const x = s > 0 ? H + 0.45 : -H - 0.55;
            paint.box(x, 1.2, a0 + 0.1, x + 0.1, BALC_Y - 0.8, a1 - 0.1);
            paint.box(x, BALC_Y + 0.6, a0 + 0.1, x + 0.1, WALL_H - 1.8, a1 - 0.1);
          } else {
            const z = s > 0 ? H + 0.45 : -H - 0.55;
            paint.box(a0 + 0.1, 1.2, z, a1 - 0.1, BALC_Y - 0.8, z + 0.1);
            paint.box(a0 + 0.1, BALC_Y + 0.6, z, a1 - 0.1, WALL_H - 1.8, z + 0.1);
          }
        }
      }
    };
    wallFace('x', 1); wallFace('x', -1); wallFace('z', 1); wallFace('z', -1);

    // ----- ceiling: slab with a square well, coffer beams, a round turbine shaft -----
    const CY = WALL_H, HW = 6.8;
    conc.box(-H - 1.4, CY, -H - 1.4, H + 1.4, CY + 1.5, -HW);
    conc.box(-H - 1.4, CY, HW, H + 1.4, CY + 1.5, H + 1.4);
    conc.box(-H - 1.4, CY, -HW, -HW, CY + 1.5, HW);
    conc.box(HW, CY, -HW, H + 1.4, CY + 1.5, HW);
    for (let a = -H + bay; a < H - 0.1; a += bay) {
      if (Math.abs(a) < HW + 0.5 || this.hall) continue;
      conc.box(a - 0.35, CY - 0.9, -H, a + 0.35, CY, H, true);
      conc.box(-H, CY - 0.9, a - 0.35, H, CY, a + 0.35, true);
    }
    // well rim beams
    conc.box(-HW - 0.6, CY - 1.2, -HW - 0.6, HW + 0.6, CY, -HW, true);
    conc.box(-HW - 0.6, CY - 1.2, HW, HW + 0.6, CY, HW + 0.6, true);
    conc.box(-HW - 0.6, CY - 1.2, -HW, -HW, CY, HW, true);
    conc.box(HW, CY - 1.2, -HW, HW + 0.6, CY, HW, true);
    // the shaft (inside faces) and the corner fill between the square well and the round shaft
    const shaft = lathe([[6.4, CY + 7], [6.4, CY - 0.0]], 40);
    conc.add(shaft);
    for (let k = 0; k < 4; k++) {
      // corner wedges: a ring segment from radius 6.4 to the square
      const ring = new THREE.RingGeometry(6.4, 9.6, 10, 1, k * Math.PI / 2, Math.PI / 2);
      ring.rotateX(Math.PI / 2); ring.translate(0, CY + 0.02, 0);
      const pos = ring.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i), r = Math.hypot(x, z);
        if (r > 6.5) { const m = Math.max(Math.abs(x), Math.abs(z)); const k2 = HW / m; pos.setXYZ(i, x * k2, CY + 0.02, z * k2); }
      }
      ring.computeVertexNormals();
      conc.add(ring);
    }

    // ----- balconies (steel walkways on a ring) -----
    const by0 = BALC_Y - 0.5, by1 = BALC_Y;
    // with the Blender steel the decks are open grating on joists (they still shadow as slabs)
    const deck = this.hall ? new Bucket() : steel;
    deck.box(BALC_IN, by0, -H, H, by1, H, true);
    deck.box(-H, by0, -H, -BALC_IN, by1, H, true);
    deck.box(-BALC_IN, by0, BALC_IN, BALC_IN, by1, H, true);
    deck.box(-BALC_IN, by0, -H, BALC_IN, by1, -BALC_IN, true);
    const grate = [];
    if (this.hall) {
      const plane = (x0, z0, x1, z1, y) => { const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0); g.rotateX(-Math.PI / 2); g.translate((x0 + x1) / 2, y, (z0 + z1) / 2); grate.push(g); };
      plane(BALC_IN + 0.16, -H, H, H, by1); plane(-H, -H, -BALC_IN - 0.16, H, by1);
      plane(-BALC_IN - 0.16, BALC_IN + 0.16, BALC_IN + 0.16, H, by1); plane(-BALC_IN - 0.16, -H, BALC_IN + 0.16, -BALC_IN - 0.16, by1);
      // the catwalk under the roof (east, west and south walls)
      plane(H - 1.1, -H, H, H, 13.2); plane(-H, -H, -H + 1.1, H, 13.2); plane(-H + 1.1, H - 1.1, H - 1.1, H, 13.2);
    }
    // hazard edges along the balcony lips
    const he = 0.16;
    hazard.box(BALC_IN - 0.02, by0 - 0.25, -BALC_IN, BALC_IN + he, by1 + 0.02, BALC_IN, true);
    hazard.box(-BALC_IN - he, by0 - 0.25, -BALC_IN, -BALC_IN + 0.02, by1 + 0.02, BALC_IN, true);
    hazard.box(-BALC_IN, by0 - 0.25, BALC_IN - 0.02, BALC_IN, by1 + 0.02, BALC_IN + he, true);
    hazard.box(-BALC_IN, by0 - 0.25, -BALC_IN - he, BALC_IN, by1 + 0.02, -BALC_IN + 0.02, true);
    // brackets under the balconies
    const bracket = bevelBox(0.35, 0.5, 5.4, 0.05);
    for (let a = -H + bay; a < H - 0.1; a += bay) {
      for (const s of [-1, 1]) {
        kit.add(bracket, 0, { p: [s * 19.9, BALC_Y - 2.2, a], r: [s * 0.62, Math.PI / 2, 0], order: 'YXZ' });
        kit.add(bracket, 0, { p: [a, BALC_Y - 2.2, s * 19.9], r: [-s * 0.62, 0, 0] });
      }
    }

    // ----- the window: mullions and glass -----
    const WZ = -H - 0.3;
    const mullV = bevelBox(0.36, 8.4, 0.5, 0.05), mullH = bevelBox(32.4, 0.3, 0.45, 0.05);
    for (let x = -16; x <= 16.01; x += 4) kit.add(mullV, 2, { p: [x, 10.9, WZ] });
    for (const y of [6.8, 9.5, 12.2, 15.0]) kit.add(mullH, 2, { p: [0, y, WZ] });
    const gl = new THREE.PlaneGeometry(32, 8.2); gl.translate(0, 10.9, WZ - 0.05);
    glass.add(gl);
    // sill with hazard trim
    hazard.box(-16.4, 6.55, -H - 0.6, 16.4, 6.8, -H + 0.05);

    // ----- hatches where machines come in -----
    const hatchFrame = (x, y, z, axis) => {
      const s = axis === 'x' ? Math.sign(x) : Math.sign(z);
      const r = axis === 'x' ? [0, s > 0 ? -Math.PI / 2 : Math.PI / 2, 0] : [0, s > 0 ? Math.PI : 0, 0];
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), new THREE.Vector3(1, 1, 1));
      kit.add(bevelBox(0.4, 3.4, 0.5, 0.06), 3, { p: [-1.75, 1.7, 0.1], m });
      kit.add(bevelBox(0.4, 3.4, 0.5, 0.06), 3, { p: [1.75, 1.7, 0.1], m });
      kit.add(bevelBox(3.9, 0.45, 0.5, 0.06), 3, { p: [0, 3.55, 0.1], m });
      kit.add(bevelBox(3.1, 3.2, 0.2, 0.04), 2, { p: [0, 1.6, -0.25], m });
      // door ribs
      for (let k = 0; k < 5; k++) kit.add(bevelBox(3.0, 0.12, 0.12, 0.03), 0, { p: [0, 0.4 + k * 0.62, -0.1], m });
      const lamp = new THREE.BoxGeometry(0.9, 0.16, 0.1); lamp.translate(0, 3.95, 0.25);
      emit.geo(lamp, 3.0, 0.7, 0.18, m);
    };
    for (const s of [-1, 1]) {
      hatchFrame(s * H, 0, -9, 'x'); hatchFrame(s * H, 0, 9, 'x');
      hatchFrame(s * H, BALC_Y, -14, 'x'); hatchFrame(s * H, BALC_Y, 14, 'x');
      hatchFrame(-10, BALC_Y, s * H, 'z'); hatchFrame(10, BALC_Y, s * H, 'z');
    }
    hatchFrame(-9, 0, H, 'z'); hatchFrame(9, 0, H, 'z');

    // ----- jump pads -----
    for (const p of this.world.pads) {
      kit.add(chamferCyl(1.45, 0.16, 28, 0.04), 2, { p: [p.x, 0.02, p.z] }, { cyl: true });
      kit.add(chamferCyl(1.0, 0.1, 28, 0.03), 1, { p: [p.x, 0.12, p.z] }, { cyl: true });
      const ring = new THREE.RingGeometry(1.08, 1.3, 32); ring.rotateX(-Math.PI / 2); ring.translate(p.x, 0.12, p.z);
      emit.geo(ring, 0.5, 1.6, 4.0);
      for (let k = 0; k < 3; k++) {
        const chev = new THREE.RingGeometry(0.3 + k * 0.22, 0.38 + k * 0.22, 24, 1, 0, Math.PI * 2); chev.rotateX(-Math.PI / 2); chev.translate(p.x, 0.175, p.z);
        emit.geo(chev, 0.25, 0.8, 2.0);
      }
    }

    // ----- pipes and the gantry crane -----
    const pipe = chamferCyl(0.28, 44, 14, 0.02);
    if (!this.hall) for (const s of [-1, 1]) {
      kit.add(pipe, 0, { p: [s * (H - 0.35), 9.6, 0], r: [Math.PI / 2, 0, 0] }, { cyl: true });
      kit.add(pipe, 13, { p: [s * (H - 0.35), 10.4, 0], r: [Math.PI / 2, 0, 0] }, { cyl: true });
      kit.add(pipe, 0, { p: [0, 9.6, H - 0.35], r: [0, 0, Math.PI / 2] }, { cyl: true });
    }
    if (!this.hall) {
      for (const s of [-1, 1]) kit.add(bevelBox(44, 0.7, 0.6, 0.06), 3, { p: [0, WALL_H - 1.3, s * 12] });
      kit.add(bevelBox(0.9, 0.9, 24.5, 0.08), 3, { p: [-11, WALL_H - 2.0, 0] });
      kit.add(bevelBox(1.6, 1.0, 1.4, 0.08), 2, { p: [-11, WALL_H - 2.9, 4] });
      const chain = chamferCyl(0.06, 6.5, 6, 0.01);
      kit.add(chain, 1, { p: [-11.2, WALL_H - 6.6, 4] }); kit.add(chain, 1, { p: [-10.8, WALL_H - 6.6, 4] });
      kit.add(bevelBox(0.8, 0.5, 0.8, 0.06), 3, { p: [-11, WALL_H - 10.0, 4] });
    }

    // ----- caged bulkhead lamps on the pilasters (the shader lights them) -----
    const bulk = (x, y, z, ry) => {
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(1, 1, 1));
      kit.add(bevelBox(0.34, 0.22, 0.12, 0.03), 2, { p: [0, 0.02, -0.06], m });
      kit.add(bevelBox(0.3, 0.06, 0.26, 0.02), 2, { p: [0, 0.12, 0.1], m });
      for (const sx of [-0.13, 0, 0.13]) kit.add(bevelBox(0.018, 0.2, 0.018, 0.005), 1, { p: [sx, -0.02, 0.2], m });
      kit.add(bevelBox(0.3, 0.018, 0.018, 0.005), 1, { p: [0, -0.11, 0.2], m });
      const g = new THREE.BoxGeometry(0.24, 0.05, 0.18); g.translate(0, 0.07, 0.1);
      emit.geo(g, 9, 11, 12, m);
    };
    for (let a = -H; a <= H + 0.01; a += bay) {
      for (const y of [3.7, 11.6]) {
        bulk(21.75 + 0.15, y, a, -Math.PI / 2);
        bulk(-21.75 - 0.15, y, a, Math.PI / 2);
        bulk(a, y, 21.75 + 0.15, Math.PI);
        if (!(y > 6 && Math.abs(a) < 17)) bulk(a, y, -21.75 - 0.15, 0);
      }
    }
    // ----- high bay lamps hung from the coffers: a rod, a ribbed reflector and a hot lens (they light the deck) -----
    const shade = lathe([[0.12, 0.5], [0.2, 0.46], [0.36, 0.3], [0.56, 0.06], [0.62, 0.0], [0.58, -0.02], [0.52, 0.04], [0.33, 0.25], [0.18, 0.38], [0.1, 0.42]], 24);
    for (const L of LAMPS) {
      const [x, y, z] = L;
      kit.add(chamferCyl(0.025, CY - y - 0.5, 6, 0.005), 1, { p: [x, (CY + y + 0.5) / 2, z] }, { cyl: true });
      kit.add(chamferCyl(0.15, 0.3, 12, 0.03), 2, { p: [x, y + 0.62, z] }, { cyl: true });
      kit.add(shade, 0, { p: [x, y, z] }, { cyl: true });
      for (let k = 0; k < 6; k++) kit.add(bevelBox(0.03, 0.28, 0.08, 0.01), 2, { p: [x + Math.cos(k * 1.047) * 0.44, y + 0.17, z + Math.sin(k * 1.047) * 0.44], r: [0, -k * 1.047, 0.62] });
      const lens = new THREE.CircleGeometry(0.5, 24); lens.rotateX(Math.PI / 2); lens.translate(x, y + 0.03, z);
      emit.geo(lens, 14, 16, 18, null, [x, z, 0.5]);
    }
    // glowing guide strips on the floor near the pit corners (cold)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      emit.box(sx * 7.75 - 0.05, 0.03, sz * 3 - 1.5, sx * 7.75 + 0.05, 0.05, sz * 3 + 1.5, 0.3, 1.0, 2.4);
      emit.box(sz * 3 - 1.5, 0.03, sx * 7.75 - 0.05, sz * 3 + 1.5, 0.05, sx * 7.75 + 0.05, 0.3, 1.0, 2.4);
    }

    // ----- shaft: a collar and the fan above it -----
    kit.add(lathe([[6.4, CY - 0.6], [7.0, CY - 0.6], [7.0, CY + 0.1], [6.4, CY + 0.1]], 48), 0, {}, { cyl: true });
    this.fan = this.buildFan();

    // ----- meshes -----
    const add = (geo, mat, name) => { const m = new THREE.Mesh(geo, mat); m.name = name; m.matrixAutoUpdate = false; m.updateMatrix(); this.group.add(m); return m; };
    this.mConc = add(conc.build(), surfaceMaterial(T, 'conc'), 'concrete');
    this.mSteel = add(steel.build(), surfaceMaterial(T, 'steel'), 'steel');
    this.mPaint = add(paint.build(), surfaceMaterial(T, 'paint'), 'paint');
    this.mHaz = add(hazard.build(), hazardMaterial(), 'hazard');
    // the kit and the hall steel are cut into floor plan cells so the frustum culls what is behind the camera
    const kitGeo = kit.build();
    this.mKit = { geometry: kitGeo, parts: splitGrid(kitGeo, 3).map((g) => add(g, this.kitMat, 'kit')) };
    this.mEmit = add(emit.build(), emitMaterial(), 'emit');
    this.mSlag = add(slag.build(), slagMaterial(), 'slag');
    this.mGlass = add(glass.build(), glassMaterial(), 'glass');
    this.mGlass.renderOrder = 5;
    if (this.hall) {
      // drawn in the main pass only (it is thin and overhead): it works out its own shadows instead of reading the
      // screen space masks of the hall behind it
      this.hallMat = kitMaterial(T, { key: 'world', detail: true, detailAmp: 0.15, opScale: 0.1, ambient: 0.7, noAO: true });
      // the big steel everywhere; rivets, bolts and dials only within a few metres of the camera
      const names = Object.keys(this.hall);
      const hallGeo = mergeGeometries(names.filter((k) => !k.endsWith('_f')).map((k) => this.hall[k]), false);
      const fineGeo = mergeGeometries(names.filter((k) => k.endsWith('_f')).map((k) => this.hall[k]), false);
      this.mHall = { geometry: hallGeo, parts: splitGrid(hallGeo, 4).map((g) => add(g, this.hallMat, 'hall')) };
      this.hallFine = splitGrid(fineGeo, 6).map((g) => add(g, this.hallMat, 'hall-fine'));
      this.mHall.parts.push(...this.hallFine);
      this.mGrate = add(mergeGeometries(grate, false), gratingMaterial(), 'grating');
      this.mHall.parts.push(this.mGrate);
    }

    this.buildMovers();
    this.buildPaint(add);
    this.view.scene.add(this.group);
    // shadow casters: marked boxes plus every kit prop, in world space, position only
    const cg = CASTERS.map((g) => { const n = g.index ? g.toNonIndexed() : g.clone(); for (const k of Object.keys(n.attributes)) if (k !== 'position') n.deleteAttribute(k); return n; });
    const kg = this.mKit.geometry.clone(); for (const k of Object.keys(kg.attributes)) if (k !== 'position') kg.deleteAttribute(k);
    cg.push(kg.index ? kg.toNonIndexed() : kg);
    if (this.mHall) { const hg = this.mHall.geometry.clone(); for (const k of Object.keys(hg.attributes)) if (k !== 'position') hg.deleteAttribute(k); cg.push(hg.index ? hg.toNonIndexed() : hg); }
    this.casterGeo = mergeGeometries(cg, false);
    CASTERS.length = 0;
    // movers with how finely to split them for the curved pit map (0: as is)
    this.liveCasters = [[this.pistons, 1.8], [this.bridges, 1.2], [this.hub, 1.5], [this.grates, 0], [this.fan, 0]];
  }

  buildFan() {
    const kb = new KitBuilder();
    kb.add(chamferCyl(1.1, 0.9, 20, 0.08), 2, {}, { cyl: true });
    kb.add(chamferCyl(0.5, 1.3, 12, 0.05), 1, {}, { cyl: true });
    const blade = bevelBox(4.9, 0.12, 1.25, 0.03);
    for (let i = 0; i < 7; i++) {
      const a = i / 7 * Math.PI * 2;
      // (blackened steel: seen from below against the star they are silhouettes)
      kb.add(blade, 2, { p: [Math.cos(a) * 3.6, 0, -Math.sin(a) * 3.6], r: [0.38, a, 0], order: 'YXZ' });
    }
    kb.add(lathe([[6.25, -0.5], [6.4, -0.5], [6.4, 0.5], [6.25, 0.5]], 48), 2, {}, { cyl: true });
    // struts
    for (let i = 0; i < 3; i++) kb.add(bevelBox(12.6, 0.3, 0.3, 0.04), 2, { p: [0, 0.55, 0], r: [0, i * Math.PI / 3, 0] });
    const m = new THREE.Mesh(kb.build(), this.kitMat);
    m.position.set(0, WALL_H + 2.6, 0);
    this.group.add(m);
    // sky disc above the fan: the star's glare
    const discMat = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vP; void main() { vP = position.xy / 6.4; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 vP; void main() { float d = length(vP); gl_FragColor = vec4(vec3(1.0, 0.95, 0.86) * (0.12 + 1.1 * exp(-d * d * 5.0)), 1.0); }',
    });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(6.4, 40), discMat);
    disc.rotation.x = Math.PI / 2; disc.position.set(0, WALL_H + 6.8, 0);
    this.group.add(disc);
    return m;
  }

  buildMovers() {
    const kb = new KitBuilder();
    const w = PISTON_HALF * 2;
    const colH = 7;
    kb.add(bevelBox(w, colH, w, 0.08), 2, { p: [0, -colH / 2, 0] });
    kb.add(bevelBox(w + 0.06, 0.16, w + 0.06, 0.04), 3, { p: [0, -0.18, 0] });
    for (const y of [-0.9, -2.2, -3.5]) kb.add(bevelBox(w + 0.1, 0.22, w + 0.1, 0.05), 0, { p: [0, y, 0] });
    kb.add(bevelBox(w - 0.3, 0.1, w - 0.3, 0.04), 2, { p: [0, 0.0, 0] });
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2;
      kb.add(bevelBox(0.18, colH - 1.2, 0.12, 0.03), 6, { p: [Math.sin(a) * (w / 2 + 0.03), -colH / 2 - 0.4, Math.cos(a) * (w / 2 + 0.03)], r: [0, a, 0] });
      kb.add(bevelBox(w * 0.7, 0.14, 0.1, 0.03), 1, { p: [Math.sin(a) * (w / 2 + 0.03), -1.4, Math.cos(a) * (w / 2 + 0.03)], r: [0, a, 0] });
    }
    // corner bolts on the top plate
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) kb.add(chamferCyl(0.12, 0.1, 8, 0.02), 1, { p: [sx * (w / 2 - 0.35), 0.03, sz * (w / 2 - 0.35)] }, { cyl: true });
    this.pistons = withParams(new THREE.InstancedMesh(kb.build(), this.kitMat, 8));
    this.pistons.frustumCulled = false;
    this.group.add(this.pistons);

    // bridges: a catwalk with girders, along +X from 0 to L
    const L = BALC_IN - 2.2 + 0.4;
    const bb = new KitBuilder();
    // with the Blender steel the decks are open grating: the cross beams rise to carry it and show through
    const open = !!this.hall;
    if (!open) bb.add(bevelBox(L, 0.14, 2.7, 0.03), 2, { p: [L / 2, -0.07, 0] });
    for (const s of [-1, 1]) {
      bb.add(bevelBox(L, 0.42, 0.16, 0.04), 0, { p: [L / 2, -0.32, s * 1.3] });
      bb.add(bevelBox(L, 0.06, 0.1, 0.02), 3, { p: [L / 2, -0.05, s * 1.36] });
    }
    for (let x = 0.6; x < L; x += 1.2) bb.add(bevelBox(0.1, 0.32, 2.5, 0.02), 1, { p: [x, open ? -0.19 : -0.3, 0] });
    if (open) for (let x = 0.0; x < L; x += 0.6) for (const z of [-0.65, 0.65]) bb.add(bevelBox(0.6, 0.12, 0.05, 0.01), 1, { p: [x + 0.3, -0.09, z] });
    this.bridgeL = L;
    this.bridges = withParams(new THREE.InstancedMesh(bb.build(), this.kitMat, 4));
    this.bridges.frustumCulled = false;
    this.group.add(this.bridges);
    this.openDecks = [];
    if (open) {
      const g = new THREE.PlaneGeometry(L, 2.6); g.rotateX(-Math.PI / 2); g.translate(L / 2, 0, 0);
      this.bridgeGrate = new THREE.InstancedMesh(g, gratingMaterial('local', [1.2, 0.6]), 4);
      this.bridgeGrate.instanceMatrix = this.bridges.instanceMatrix;
      this.bridgeGrate.frustumCulled = false;
      this.group.add(this.bridgeGrate);
      this.openDecks.push(this.bridgeGrate);
    }
    const hb = new KitBuilder();
    if (!open) {
      hb.add(bevelBox(4.4, 0.5, 4.4, 0.06), 2, { p: [0, -0.25, 0] });
      hb.add(bevelBox(4.5, 0.12, 4.5, 0.04), 3, { p: [0, -0.06, 0] });
    } else {
      // a ring of channels and a grid of beams under a grating, a painted edge
      for (const s of [-1, 1]) {
        hb.add(bevelBox(4.5, 0.45, 0.16, 0.03), 2, { p: [0, -0.24, s * 2.17] });
        hb.add(bevelBox(0.16, 0.45, 4.2, 0.03), 2, { p: [s * 2.17, -0.24, 0] });
        hb.add(bevelBox(4.55, 0.06, 0.12, 0.02), 3, { p: [0, -0.03, s * 2.2] });
        hb.add(bevelBox(0.12, 0.06, 4.3, 0.02), 3, { p: [s * 2.2, -0.03, 0] });
      }
      for (const a of [-1.1, 0, 1.1]) { hb.add(bevelBox(0.1, 0.3, 4.2, 0.02), 1, { p: [a, -0.18, 0] }); hb.add(bevelBox(4.2, 0.3, 0.1, 0.02), 1, { p: [0, -0.18, a] }); }
    }
    hb.add(chamferCyl(1.0, 0.06, 24, 0.02), 6, { p: [0, 0.0, 0] }, { cyl: true });
    this.hub = new THREE.Mesh(hb.build(), this.kitMat);
    this.group.add(this.hub);
    if (open) {
      const g = new THREE.PlaneGeometry(4.24, 4.24); g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, gratingMaterial('local', [1.1, 0.0]));
      this.hub.add(m);
      this.openDecks.push(m);
    }

    // grates: bars over the channels, length along +X
    const gl = H - PIT;
    const gb = new KitBuilder();
    for (let z = -CH + 0.12; z < CH; z += 0.3) gb.add(bevelBox(gl, 0.22, 0.07, 0.02), 2, { p: [gl / 2, -0.11, z] }, { edgeConst: 0.65 });
    for (let x = 0.5; x < gl; x += 2.0) gb.add(bevelBox(0.12, 0.26, CH * 2, 0.02), 0, { p: [x, -0.14, 0] });
    this.grates = withParams(new THREE.InstancedMesh(gb.build(), this.kitMat, 4));
    this.grates.frustumCulled = false;
    this.group.add(this.grates);
    this.update(0);
  }

  // stencilled bay codes, warning plates, floor markings and load stencils (one draw)
  buildPaint(add) {
    const atlas = this.signAtlas = new SignAtlas(this.view.touch ? 0.5 : 1);
    const pb = new PaintBuilder(atlas);
    const H = HALF, C = atlas.cells, PH = PISTON_HALF;
    const white = [0.92, 0.92, 0.88], yellow = [1, 1, 1], black = [0.09, 0.09, 0.09];
    const walls = [['E', 'x', 1], ['W', 'x', -1], ['S', 'z', 1], ['N', 'z', -1]];
    for (const [L, axis, s] of walls) {
      const n = axis === 'x' ? [-s, 0, 0] : [0, 0, -s];
      const right = axis === 'x' ? [0, 0, s] : [-s, 0, 0];
      const at = (t, y, d) => (axis === 'x' ? [s * d, y, t] : [t, y, s * d]);
      const panelD = L === 'N' ? H - 0.004 : H + 0.446;
      // bay codes on the lower panels (not where a hatch is)
      let k = 1;
      // (bays with a pipe drop get a small code beside the pipe)
      const drops = L === 'E' || L === 'W' ? [-8.25, 2.75] : L === 'S' ? [8.25] : [];
      for (const t of [-19.25, -13.75, -8.25, -2.75, 2.75, 8.25, 13.75, 19.25]) {
        if (L !== 'N' && Math.abs(Math.abs(t) - 8.25) < 0.1) continue;
        const code = `${L}-${String(k++).padStart(2, '0')}`;
        const tint = (k % 3 === 0) ? [0.95, 0.72, 0.14] : white, wear = 0.3 + (k % 4) * 0.05;
        if (drops.includes(t)) pb.text(code, at(t - 1.05 * s * (axis === 'x' ? 1 : -1), 3.1, panelD), right, [0, 1, 0], 0.55, tint, wear);
        else pb.text(code, at(t, 2.6, panelD), right, [0, 1, 0], 1.05, tint, wear);
      }
      // a big faded hall number high on the wall
      if (L !== 'N') pb.text({ E: '03', W: '04', S: '05' }[L], at(-2.75, 11.85, panelD), right, [0, 1, 0], 1.9, white, 0.46);
      // warning plates at eye height on the pilasters
      const plate = (t, cell) => pb.quad(at(t, 1.95, H - 0.004), right, [0, 1, 0], 1.24, 0.64, C[cell], [1, 1, 1], 0.16);
      for (const t of [-5.5, 5.5]) plate(t, 'molten');
      if (L === 'E' || L === 'W') { plate(-16.5, 'hot'); plate(16.5, 'hot'); plate(-11, 'hatch'); plate(11, 'hatch'); }
      if (L === 'S') { plate(-11, 'crane'); plate(11, 'hatch'); plate(-16.5, 'hot'); }
      if (L === 'N') { plate(-11, 'crane'); plate(16.5, 'hot'); }
      // a yellow line on the floor along the balcony's edge, broken at the channels
      for (const [t0, t1] of [[-17.3, -1.6], [1.6, 17.3]]) pb.strip(at(t0, 0.004, 17.3), at(t1, 0.004, 17.3), [0, 1, 0], 0.11, C.yellow, yellow, 0.34, 4);
      // keep clear boxes in front of the floor hatches
      const doors = L === 'E' || L === 'W' ? [-9, 9] : L === 'S' ? [-9, 9] : [];
      for (const t of doors) {
        const y = 0.005, d0 = 20.1, d1 = 21.95;
        pb.strip(at(t - 1.9, y, d0), at(t + 1.9, y, d0), [0, 1, 0], 0.16, C.chevron, yellow, 0.36, 0.5);
        pb.strip(at(t - 1.9, y, d0), at(t - 1.9, y, d1), [0, 1, 0], 0.16, C.chevron, yellow, 0.36, 0.5);
        pb.strip(at(t + 1.9, y, d0), at(t + 1.9, y, d1), [0, 1, 0], 0.16, C.chevron, yellow, 0.36, 0.5);
        // read standing in the hall facing the wall
        const toWall = axis === 'x' ? [s, 0, 0] : [0, 0, s];
        pb.text('KEEP CLEAR', at(t, y, 21.05), [-toWall[2], 0, toWall[0]], toWall, 0.42, yellow, 0.4);
      }
    }
    // hatched borders and numbers round every piston
    PISTON_POS.forEach(([px, pz], i) => {
      const y = 0.004, e = PH + 0.26, w = 0.42;
      pb.strip([px - e - w / 2, y, pz - e], [px + e + w / 2, y, pz - e], [0, 1, 0], w, C.chevron, yellow, 0.38, 0.6);
      pb.strip([px - e - w / 2, y, pz + e], [px + e + w / 2, y, pz + e], [0, 1, 0], w, C.chevron, yellow, 0.38, 0.6);
      pb.strip([px - e, y, pz - e + w / 2], [px - e, y, pz + e - w / 2], [0, 1, 0], w, C.chevron, yellow, 0.38, 0.6);
      pb.strip([px + e, y, pz - e + w / 2], [px + e, y, pz + e - w / 2], [0, 1, 0], w, C.chevron, yellow, 0.38, 0.6);
      // the number reads from the hall's centre
      const ox = Math.abs(px) > Math.abs(pz) ? Math.sign(px) : 0, oz = ox ? 0 : Math.sign(pz);
      pb.text(`LIFT ${String(i + 1).padStart(2, '0')}`, [px - ox * (e + 0.55), y + 0.001, pz - oz * (e + 0.55)], [-oz, 0, ox], [ox, 0, oz], 0.36, yellow, 0.42);
    });
    // load stencils on the crane's girders
    if (this.hall) {
      for (const [x, sx] of [[-11.81, -1], [-10.19, 1]]) for (const z of [-6, 6]) pb.text('SWL 40 T', [x + sx * 0.002, 14.95, z], [0, 0, -sx], [0, 1, 0], 0.52, black, 0.28);
    }
    this.mDecal = add(pb.build(), paintMaterial(atlas), 'paint-decal');
    this.mDecal.renderOrder = 2;
  }

  update(time) {
    const w = this.world, M = this.tmpM, Q = this.tmpQ, P = this.tmpP, S = this.tmpS;
    if (this.hallFine) {
      const c = this.view.camera.position;
      for (const m of this.hallFine) { const bs = m.geometry.boundingSphere; m.visible = c.distanceTo(bs.center) - bs.radius < 9; }
    }
    S.set(1, 1, 1);
    for (let i = 0; i < 8; i++) {
      const b = w.pistons[i];
      P.set((b.x0 + b.x1) / 2, b.y1, (b.z0 + b.z1) / 2); Q.identity();
      M.compose(P, Q, S); this.pistons.setMatrixAt(i, M);
    }
    this.pistons.instanceMatrix.needsUpdate = true;
    const bo = w.bridgeOut;
    for (let i = 0; i < 4; i++) {
      const br = w.bridges[i];
      const ang = br.ax > 0 ? Math.PI : br.ax < 0 ? 0 : br.az > 0 ? Math.PI / 2 : -Math.PI / 2;
      // retracted bridges slide back under the balcony
      const ext = 2.2 + (BALC_IN - 2.2) * (1 - bo);
      const sink = (1 - bo) * 0.62;
      const dx = br.ax || 0, dz = br.az || 0;
      P.set(dx * (ext - 0.2), BALC_Y - sink, dz * (ext - 0.2));
      Q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang);
      M.compose(P, Q, S); this.bridges.setMatrixAt(i, M);
    }
    this.bridges.instanceMatrix.needsUpdate = true;
    this.bridges.visible = bo > 0.002;
    if (this.bridgeGrate) this.bridgeGrate.visible = this.bridges.visible;
    const hs = Math.max(0.001, bo);
    this.hub.visible = bo > 0.01;
    this.hub.position.set(0, BALC_Y - (1 - bo) * 3, 0);
    this.hub.scale.set(hs, 1, hs);
    for (let i = 0; i < 4; i++) {
      const g = w.grates[i];
      const ang = i === 0 ? 0 : i === 1 ? Math.PI : i === 2 ? -Math.PI / 2 : Math.PI / 2;
      const x = i === 0 ? PIT : i === 1 ? -PIT : 0, z = i === 2 ? PIT : i === 3 ? -PIT : 0;
      P.set(x, g.y1, z); Q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang);
      M.compose(P, Q, S); this.grates.setMatrixAt(i, M);
    }
    this.grates.instanceMatrix.needsUpdate = true;
    this.grates.visible = w.gratesOpen < 0.99;
    U.uChan.value = w.gratesOpen;
    if (this.fan) this.fan.rotation.y = -U.uFanRot.value;
  }
}
