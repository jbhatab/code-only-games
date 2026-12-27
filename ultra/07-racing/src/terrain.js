// Streamed terrain. The land is cut into 128 m chunks, each built at one of
// four levels of detail on demand, a few rows per frame so nothing hitches.
// A coarse backdrop mesh covers everything out to the horizon and sinks out
// of the way wherever detailed chunks exist. Both come from heightAt().
import * as THREE from 'three';
import { heightAt, baseHeight, biomeCoord, world } from './world.js';
import { track, ROAD_HALF, SHOULDER } from './track.js';
import { atmo, patchMaterial } from './atmo.js';
import { clamp, smoothstep, noise2, fbm2 } from './util.js';
import { surf, SURF, SURF_TILE, SURF_GLSL } from './surfaces.js';

export const CHUNK = 128;
const LOD_SEGS = [64, 32, 16, 8];

// ---- colour of the land -------------------------------------------------------
const lin = (hex) => new THREE.Color(hex);
const PAL = {
  sand: lin('#d7a067'), sandDark: lin('#b7804e'), sandLight: lin('#e8bd86'),
  rockRed: lin('#9a4b33'), rockOrange: lin('#b5744c'), rockCream: lin('#d8bc9a'), rockDark: lin('#5e3426'),
  moss: lin('#587a3e'), forest: lin('#3f5634'), earth: lin('#5a4834'), needles: lin('#6a5638'),
  gravel: lin('#7d7770'), scree: lin('#65605a'), rockGrey: lin('#6d6964'),
  snow: lin('#e6edf5'), snowShadow: lin('#b7c6dc'),
  verge: lin('#7a6a55'),
};
const glc = (c) => `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
const cA = new THREE.Color(), cB = new THREE.Color(), cOut = new THREE.Color();
let landRock = 0; // how much bare rock the last landColor() call found
let landNoSnow = false; // the far mountains draw their own snow per pixel
// Gully detail for the land, baked once on the GPU from the backdrop heights:
// rg = extra slope from erosion, b = ridge (+) or gully (-), a = valley depth.
export const DETAIL = { tex: { value: null }, box: { value: new THREE.Vector4(0, 0, 1, 1) }, hz: { value: null } };
// The direct light is scaled by the land's own horizon (mountains shading valleys at sunset).
const SUN_SHADOW_LIGHTS = (expr) => THREE.ShaderChunk.lights_fragment_begin
  .replace('getSunLightInfo( sunLight, directLight );', 'getSunLightInfo( sunLight, directLight ); directLight.color *= ' + expr + ';')
  .replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= ' + expr + ';');
const HZ_GLSL = /* glsl */ `
uniform sampler2D uHz;
float horizonShadow(vec3 wp) {
  // four taps and a wide edge: a far rim's shadow has a penumbra metres wide, not a texel's hard step
  vec2 uv = (wp.xz - uDBox.xy) / uDBox.zw;
  vec2 tx = 1.6 / vec2(textureSize(uHz, 0));
  float el = asin(clamp(uKeyDir.y, -1.0, 1.0));
  float s = 0.0;
  s += smoothstep(-0.045, 0.03, el - texture2D(uHz, uv + vec2(0.7, 0.25) * tx).r);
  s += smoothstep(-0.045, 0.03, el - texture2D(uHz, uv + vec2(-0.7, -0.25) * tx).r);
  s += smoothstep(-0.045, 0.03, el - texture2D(uHz, uv + vec2(-0.25, 0.7) * tx).r);
  s += smoothstep(-0.045, 0.03, el - texture2D(uHz, uv + vec2(0.25, -0.7) * tx).r);
  return s * 0.25;
}`;
// which baked surface the last landColor() call found: sand, forest floor, scree, snow
export const landW = [1, 0, 0, 0];
function toward(k, t) {
  for (let i = 0; i < 4; i++) landW[i] *= 1 - t;
  landW[k] += t;
}

// Writes the colour for a land point into out (linear RGB).
export function landColor(x, z, h, ny, roadW, ad, out, s = -1) {
  const b = baseHeight(x, z);
  // past the canyon the valley floor is forest even where it lies low
  const bc = s > 0 ? Math.max(biomeCoord(b), 1.0 + 0.7 * smoothstep(3950, 4250, s)) : biomeCoord(b);
  const n1 = noise2(x * 0.013, z * 0.013), n2 = noise2(x * 0.06, z * 0.06);
  const slope = 1 - ny; // 0 flat, ~0.3 at 45 degrees
  // desert floor
  cA.copy(PAL.sand).lerp(PAL.sandLight, clamp(0.5 + n1 * 0.6, 0, 1)).lerp(PAL.sandDark, clamp(0.4 - n2 * 0.6, 0, 1) * 0.5);
  landW[0] = 1; landW[1] = 0; landW[2] = 0; landW[3] = 0;
  // canyon rock: banded strata
  const band = Math.sin(h * 0.55 + n1 * 3.0) * 0.5 + 0.5;
  cB.copy(PAL.rockRed).lerp(PAL.rockOrange, band).lerp(PAL.rockCream, smoothstep(0.75, 0.95, band) * 0.6);
  const rockiness = smoothstep(0.06, 0.25, slope);
  // red rock belongs to the canyon; past it the forest takes the banks
  const desertRock = smoothstep(0.35, 1.0, bc) * (1 - smoothstep(1.6, 2.2, bc)) * (s > 0 ? 1 - smoothstep(3950, 4250, s) : 1);
  cA.lerp(cB, clamp(rockiness * 0.9 + desertRock * 0.35 + (bc > 0.5 && bc < 1.6 ? smoothstep(0.03, 0.12, slope) * 0.5 : 0), 0, 1));
  // forest floor
  if (bc > 1.15) {
    cB.copy(PAL.forest).lerp(PAL.moss, clamp(0.5 + n1 * 0.7, 0, 1)).lerp(PAL.needles, clamp(n2 * 0.8, 0, 0.6));
    cB.lerp(PAL.rockGrey, rockiness * 0.8);
    cA.lerp(cB, smoothstep(1.15, 1.65, bc));
    toward(1, smoothstep(1.15, 1.65, bc));
  }
  // high scree
  if (bc > 2.5) {
    cB.copy(PAL.scree).lerp(PAL.gravel, clamp(0.5 + n2, 0, 1)).lerp(PAL.forest, clamp(0.3 - n1, 0, 0.5));
    cA.lerp(cB, smoothstep(2.5, 3.2, bc));
    toward(2, smoothstep(2.5, 3.2, bc));
  }
  // snow by altitude, sliding off steep faces
  const snowAmt = landNoSnow ? 0 : smoothstep(atmo.u.uSnowLine.value - 30 + n1 * 40, atmo.u.uSnowLine.value + 40, h) * (1 - smoothstep(0.25, 0.45, slope));
  cA.lerp(PAL.snow, snowAmt);
  toward(3, snowAmt);
  // in the rain forest moss and ferns cover all but the steepest banks
  const forestW = smoothstep(1.15, 1.65, bc) * (1 - smoothstep(2.5, 3.2, bc));
  landRock = clamp(rockiness * 1.2 * (1 - 0.6 * forestW) + desertRock * 0.5, 0, 1) * (1 - snowAmt * 0.8);
  // verge next to the road: churned and dusty
  if (roadW > 0) { cA.lerp(PAL.verge, roadW * 0.25 * (1 - snowAmt)); toward(2, roadW * 0.35 * (1 - snowAmt) * (1 - landW[0])); }
  out.copy(cA);
  return out;
}

// ---- material ---------------------------------------------------------------------
export function makeTerrainMaterial(noiseTex) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  patchMaterial(mat, (shader) => {
    shader.uniforms.uSurf = { value: surf.tex };
    shader.uniforms.uDetail = DETAIL.tex;
    shader.uniforms.uDBox = DETAIL.box;
    shader.uniforms.uHz = DETAIL.hz;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aSurf;\nvarying vec4 vSurf;\nvarying vec3 vWPos;\nvarying vec3 vWNrm;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSurf = aSurf;\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNrm = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec4 vSurf;
varying vec3 vWPos;
varying vec3 vWNrm;
uniform sampler2D uNoise;
uniform float uWet, uSnow, uSnowLine, uTime;
uniform vec3 uHeadPos, uHeadDir;
uniform float uHeadOn;
uniform sampler2D uDetail;
uniform vec4 uDBox;
uniform vec3 uKeyDir;
${HZ_GLSL}
${SURF_GLSL}
// ground surfaces on steep banks: blend in two side projections so ripples and grain are not stretched into stripes
vec4 surfSlope(float L, vec2 p, vec3 wp, vec3 dx, vec3 dy, vec3 N, float T, float mixv) {
  vec4 top = surfAt(L, p, dx.xz, dy.xz, T, mixv);
  float st = 1.0 - smoothstep(0.55, 0.85, N.y);
  if (st < 0.01) return top;
  vec2 bw = pow(abs(N.xz), vec2(4.0)); bw /= (bw.x + bw.y + 1e-5);
  vec4 sx = surfAt(L, wp.zy, dx.zy, dy.zy, T, mixv);
  vec4 sz = surfAt(L, wp.xy, dx.xy, dy.xy, T, mixv);
  return mix(top, sx * bw.x + sz * bw.y, st);
}
vec3 surfN = vec3(0.0, 1.0, 0.0);
float surfH = 0.5, surfRough = 0.92, surfSnow = 0.0;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec2 p = vWPos.xz;
  vec3 N = normalize(vWNrm);
  vec3 dWx = dFdx(vWPos), dWy = dFdy(vWPos);
  float dist = length(vWPos - cameraPosition);
  {
    // gullies from the erosion bake take over where the ground's own grain is too fine to see
    vec4 dt = texture2D(uDetail, (p - uDBox.xy) / uDBox.zw);
    float fe = smoothstep(220.0, 650.0, dist);
    N = normalize(N / max(N.y, 0.15) + vec3(-dt.x, 0.0, -dt.y) * fe);
  }
  float d1 = texture2D(uNoise, p * 0.021).g;
  float d2 = texture2D(uNoise, p * 0.11).b;
  float mixv = texture2D(uNoise, p * 0.013).r;
  // large scale variation still comes from the vertex colours
  diffuseColor.rgb *= 0.86 + 0.22 * d1 + 0.12 * d2;
  float rock = 0.0;
#ifdef USE_COLOR_ALPHA
  rock = vColor.a;
  diffuseColor.a = 1.0;
#endif
  // blend the baked surfaces by weight, sharpened by their heights
  vec4 W = vSurf * (1.0 - rock);
  vec3 pert = vec3(0.0); float alb = 0.0, hh = 0.0, ws = 0.0;
  // old tyre tracks wander across the open sand: a pair of ruts that flatten the ripples
  float trk = 0.0; vec2 trkN = vec2(0.0);
  if (W.x > 0.3 && dist < 160.0) {
    vec2 cid = floor(p / 46.0);
    float th = fract(sin(dot(cid, vec2(12.9898, 78.233))) * 43758.5453);
    if (th < 0.55) {
      float ang = th * 11.4;
      vec2 dir = vec2(cos(ang), sin(ang)), nrm = vec2(-dir.y, dir.x);
      vec2 q = p - (cid + 0.5) * 46.0;
      float along = dot(q, dir);
      float d = dot(q, nrm) + 2.0 * sin(along * 0.06 + th * 40.0) + (th - 0.27) * 14.0;
      float r1 = abs(d - 0.78), r2 = abs(d + 0.78);
      float r = min(r1, r2);
      float aa = fwidth(d) * 1.5;
      float w = (1.0 - smoothstep(0.14, 0.2 + aa, r)) * (1.0 - smoothstep(10.0, 20.0, abs(along)));
      w *= smoothstep(0.85, 0.95, N.y) * smoothstep(0.3, 0.6, W.x) * (1.0 - smoothstep(60.0, 150.0, dist));
      w *= 0.55 + 0.45 * texture2D(uNoise, p * 0.08).g;
      trk = w;
      // the rut walls: the floor tilts toward its centre line
      float sd = (r1 < r2 ? d - 0.78 : d + 0.78);
      trkN = nrm * clamp(sd / 0.17, -1.0, 1.0) * 0.35 * w;
    }
  }
  vec3 rockTint = vec3(1.0); float rockGloss = 0.0;
  if (W.x > 0.01) { vec4 s = surfSlope(${SURF.sand}.0, p, vWPos, dWx, dWy, N, ${SURF_TILE.sand.toFixed(1)}, mixv); float w = W.x * (0.3 + s.w); float rip = (0.35 + 0.65 * smoothstep(0.3, 0.7, d1)) * (1.0 - 0.85 * (1.0 - smoothstep(0.72, 0.9, N.y))) * (1.0 - 0.8 * trk); pert += vec3(s.x, 0.0, s.y) * w * 0.3 * rip; alb += mix(1.0, s.z, 0.35 * rip) * w; hh += s.w * w; ws += w; }
  if (W.y > 0.01) { vec4 s = surfSlope(${SURF.forest}.0, p, vWPos, dWx, dWy, N, ${SURF_TILE.forest.toFixed(1)}, mixv); float w = W.y * (0.3 + s.w); pert += vec3(s.x, 0.0, s.y) * w; alb += s.z * w; hh += s.w * w; ws += w; }
  if (W.z > 0.01) { vec4 s = surfSlope(${SURF.gravel}.0, p, vWPos, dWx, dWy, N, ${(SURF_TILE.gravel * 1.6).toFixed(1)}, mixv); float w = W.z * (0.3 + s.w); pert += vec3(s.x, 0.0, s.y) * w; alb += s.z * w; hh += s.w * w; ws += w; }
  if (W.w > 0.01) { vec4 s = surfSlope(${SURF.snow}.0, p, vWPos, dWx, dWy, N, ${SURF_TILE.snow.toFixed(1)}, mixv); float w = W.w * (0.3 + s.w) * 1.6; pert += vec3(s.x, 0.0, s.y) * w * 0.8; alb += s.z * w; hh += s.w * w; ws += w; surfSnow += w; }
  if (rock > 0.01) {
    // rock: three projections, strata run level on the cliff faces
    vec3 bw = pow(abs(N), vec3(4.0)); bw /= dot(bw, vec3(1.0));
    float T = ${SURF_TILE.rock.toFixed(1)};
    vec4 rx = surfOne(${SURF.rock}.0, vWPos.zy, dWx.zy, dWy.zy, T);
    vec4 rz = surfOne(${SURF.rock}.0, vWPos.xy, dWx.xy, dWy.xy, T);
    // a second, larger scale so whole cliffs read as layered rock, not a repeat
    vec4 Rx = surfOne(${SURF.rock}.0, vWPos.zy + 17.0, dWx.zy, dWy.zy, T * 3.7);
    vec4 Rz = surfOne(${SURF.rock}.0, vWPos.xy + 31.0, dWx.xy, dWy.xy, T * 3.7);
    // (the big layer's crack lines would read as scribbles across a whole wall: it adds relief, little colour)
    rx = vec4(rx.xy * 0.65 + Rx.xy * 0.45, rx.z * mix(1.0, Rx.z, 0.35), rx.w * 0.4 + Rx.w * 0.6);
    rz = vec4(rz.xy * 0.65 + Rz.xy * 0.45, rz.z * mix(1.0, Rz.z, 0.35), rz.w * 0.4 + Rz.w * 0.6);
    // seen from above, rock is broken scree: the cliff's joint pattern would draw a net of scribbles over banks
    vec4 ry = surfOne(${SURF.gravel}.0, vWPos.xz, dWx.xz, dWy.xz, ${(SURF_TILE.gravel * 1.6).toFixed(1)});
    vec4 r = rx * bw.x + rz * bw.z + ry * bw.y;
    vec3 rp = vec3(0.0, rx.y, rx.x * sign(N.x)) * bw.x + vec3(rz.x * sign(N.z), rz.y, 0.0) * bw.z + vec3(ry.x, 0.0, ry.y) * bw.y;
    {
      // sandstone walls: level beds whose ledges catch the light over shadowed undercuts, joints running down
      // through them, dark desert varnish streaking from the ledges, and rubble piled at the foot (talus)
      float sst = clamp((diffuseColor.r - diffuseColor.b) * 5.0 - 0.2, 0.0, 1.0);
      float wall = 1.0 - smoothstep(0.4, 0.65, N.y);
      vec2 hor = normalize(vec2(N.z, -N.x) + vec2(1e-4, 0.0));
      {
        // the beds' colour per pixel: the vertex colours sample the land every 2 m, far too coarse for beds a
        // few metres thick, and painted every big wall triangle as its own flat patch
        float n1p = texture2D(uNoise, vWPos.xz * 0.0021).r;
        float bandP = sin(vWPos.y * 0.55 + n1p * 6.0) * 0.5 + 0.5;
        vec3 cb = mix(${glc(PAL.rockRed)}, ${glc(PAL.rockOrange)}, bandP);
        cb = mix(cb, ${glc(PAL.rockCream)}, smoothstep(0.75, 0.95, bandP) * 0.6);
        diffuseColor.rgb = mix(diffuseColor.rgb, cb * (0.86 + 0.22 * d1 + 0.12 * d2), wall * sst * 0.85);
      }
      // the baked grain's crack net reads as drawn lines over a whole wall: the beds and joints below replace it
      rp *= 1.0 - 0.6 * wall * sst;
      r.z = mix(r.z, 1.0, 0.6 * wall * sst);
      // the coordinate across the wall comes from the two side projections, never from the wall's facing:
      // a facing times kilometres of world position would turn every bend of the cliff into a contour line
      float wx = bw.x / max(bw.x + bw.z, 1e-4);
      float warp = texture2D(uNoise, vWPos.xz * 0.0031).r * 3.0 + texture2D(uNoise, vWPos.xz * 0.0012).g * 6.0;
      // major beds about 6 m thick, each a ledge over a shadowed undercut, fine bedding between
      float Ly = (vWPos.y + warp) / 6.3;
      float f = fract(Ly);
      float fw = fwidth(Ly);
      float vis = 1.0 - smoothstep(0.12, 0.35, fw);
      float hard = 0.55 + 0.45 * step(0.4, fract(floor(Ly) * 0.618 + 0.21));
      float ledge = smoothstep(0.84, 0.92, f) * (1.0 - smoothstep(0.95, 1.0, f));
      float under = (1.0 - smoothstep(0.0, 0.15, f)) * smoothstep(0.0, min(0.05, fw * 1.5) + 1e-4, f);
      float Lf = (vWPos.y + warp * 0.6) / 1.55;
      float ff = fract(Lf);
      float fine = smoothstep(0.84, 0.94, ff) * (1.0 - smoothstep(0.96, 1.0, ff)) * (1.0 - smoothstep(0.2, 0.45, fwidth(Lf)));
      float k = wall * sst * hard * vis;
      rp += vec3(0.0, 1.5, 0.0) * ledge * k - vec3(0.0, 1.0, 0.0) * under * k + vec3(0.0, 0.5, 0.0) * fine * wall * sst;
      rockTint *= 1.0 + 0.35 * ledge * k - 0.45 * under * k + 0.1 * fine * wall * sst;
      // joints: nearly straight vertical cracks 12 to 20 m apart, some faint, dying out up and down the wall
      float joint = 0.0, jside = 0.0, vn = 0.0;
      for (int A = 0; A < 2; A++) {
        float u = A == 0 ? vWPos.z : vWPos.x;
        float wa = A == 0 ? wx : 1.0 - wx;
        if (wa < 0.02) continue;
        float jn = texture2D(uNoise, vec2(vWPos.y * 0.003, u * 0.001 + float(A) * 0.5)).b;
        float jq = u * 0.065 + jn * 0.4;
        float jc = abs(fract(jq) - 0.5) * 2.0;
        float jon = step(0.35, fract(sin(floor(jq) * 91.7 + float(A) * 13.0) * 4375.85));
        float jj = (1.0 - smoothstep(0.0, 0.035 + fwidth(jq) * 2.5, jc)) * jon;
        jj *= smoothstep(0.35, 0.55, texture2D(uNoise, vec2(u * 0.008, vWPos.y * 0.006)).g) * (1.0 - smoothstep(0.12, 0.3, fwidth(jq)));
        joint += jj * wa;
        jside += jj * wa * sign(fract(jq) - 0.5);
        vn += wa * (texture2D(uNoise, vec2(u * 0.05, floor(Ly) * 0.137 + 0.3 + float(A) * 0.25)).r * 0.7 + texture2D(uNoise, vec2(u * 0.011, vWPos.y * 0.004)).g * 0.3);
      }
      joint *= wall; jside *= wall;
      rp += vec3(hor.x, 0.0, hor.y) * jside * 0.9;
      rockTint *= 1.0 - 0.6 * joint;
      // desert varnish: long dark, faintly glossy streaks hanging under the ledges
      float varnish = smoothstep(0.52, 0.7, vn) * wall * sst * pow(f, 1.6) * vis;
      rockTint *= mix(vec3(1.0), vec3(0.34, 0.27, 0.24), varnish * 0.8);
      rockGloss = varnish * 0.5;
      // talus: broken rubble on the mid slopes at the walls' feet, paler than the cliff
      float talus = smoothstep(0.38, 0.55, N.y) * (1.0 - smoothstep(0.78, 0.92, N.y)) * sst;
      vec4 tl = surfOne(${SURF.gravel}.0, vWPos.xz * 0.8, dWx.xz * 0.8, dWy.xz * 0.8, ${(SURF_TILE.gravel * 1.6).toFixed(1)});
      rp = mix(rp, vec3(tl.x, 0.0, tl.y) * 1.4, talus);
      r.z = mix(r.z, tl.z, talus);
      rockTint *= mix(vec3(1.0), vec3(1.18, 1.1, 1.02), talus);
    }
    float w = rock * (0.3 + r.w) * 1.5;
    pert += rp * w * 1.3; alb += r.z * w; hh += r.w * w; ws += w;
  }
  if (ws > 0.0) {
    pert /= ws; alb /= ws; hh /= ws; surfSnow /= ws;
    float fade = 1.0 - 0.6 * smoothstep(120.0, 500.0, dist);
    surfN = normalize(N + pert * fade);
    surfH = hh;
    diffuseColor.rgb *= mix(1.0, alb, 0.9);
    diffuseColor.rgb *= mix(vec3(1.0), rockTint, rock);
    // ruts: packed darker sand, their walls catching the light
    surfN = normalize(surfN + vec3(trkN.x, 0.0, trkN.y));
    diffuseColor.rgb *= 1.0 - 0.16 * trk;
    {
      // loose stones on open ground near the eye: pebbles and fist sized stones, each a little dome with
      // a dark rim where it sits in the ground; thick on scree, few on the forest floor, none under snow
      float flatG = smoothstep(0.6, 0.85, N.y);
      float dens = (W.x * 0.16 + W.y * 0.1 + W.z * 0.55 + rock * 0.4) * flatG * (1.0 - surfSnow);
      dens *= 0.55 + 0.9 * texture2D(uNoise, p * 0.013 + 0.37).b;
      vec3 stoneC = mix(diffuseColor.rgb * vec3(0.8, 0.78, 0.8), vec3(0.2, 0.19, 0.18), 0.35);
      for (int L = 0; L < 2; L++) {
        float sc = L == 0 ? 3.1 : 0.75;
        vec2 g = p * sc;
        float fd = 1.0 - smoothstep(0.3, 0.8, length(fwidth(g)));
        if (fd < 0.01 || dens < 0.01) continue;
        vec2 id = floor(g), f = fract(g);
        float h = fract(sin(dot(id + float(L) * 17.0, vec2(127.1, 311.7))) * 43758.5453);
        vec2 c = vec2(0.3 + 0.4 * h, 0.3 + 0.4 * fract(h * 13.7));
        float rr = (L == 0 ? 0.13 : 0.09) + (L == 0 ? 0.15 : 0.12) * fract(h * 7.1);
        vec2 q = (f - c) / rr;
        q.x *= 1.0 + 0.5 * fract(h * 5.3);
        float d2 = dot(q, q);
        float on = step(1.0 - dens * (L == 0 ? 1.0 : 0.55), fract(h * 3.3)) * fd;
        float m = (1.0 - smoothstep(0.75, 1.0, d2)) * on;
        float rim = (1.0 - smoothstep(1.0, 1.9, d2)) * (1.0 - m) * on;
        vec3 sc3 = stoneC * (0.7 + 0.6 * fract(h * 9.7));
        diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.3 * rim), sc3, m);
        surfN = normalize(surfN + vec3(q.x, 0.0, q.y) * m * 0.9);
        surfH = max(surfH, m);
      }
    }
  } else surfN = N;
  // rain darkens the ground and fills the low spots
  float wetK = uWet * smoothstep(0.6, 0.9, N.y);
  diffuseColor.rgb *= 1.0 - wetK * (0.3 + 0.25 * (1.0 - surfH));
  // water only stands on level ground
  float pud = uWet * smoothstep(0.93, 0.985, N.y) * smoothstep(0.32, 0.18, surfH) * (1.0 - surfSnow) * smoothstep(0.55, 0.7, d1);
  surfRough = mix(0.92 - surfSnow * 0.25, 0.42, wetK * 0.8);
  surfRough = mix(surfRough, 0.55, rockGloss * rock);
  surfRough = mix(surfRough, 0.12, pud);
  surfN = normalize(mix(surfN, N, pud));
  // fresh snow settles on flat ground and in hollows as the storm builds
  float fresh = uSnow * smoothstep(0.75, 0.95, N.y) * smoothstep(300.0, 420.0, vWPos.y) * (0.55 + 0.45 * d1 + 0.4 * (0.5 - surfH));
  fresh = clamp(fresh, 0.0, 1.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.97), fresh);
  surfN = normalize(mix(surfN, N, fresh * 0.6));
  surfRough = mix(surfRough, 0.7, fresh);
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = surfRough;
{
  // specular anti-aliasing: fine bumps that a pixel cannot resolve widen the highlight instead of sparkling
  vec3 dnx = dFdx(surfN), dny = dFdy(surfN);
  float kv = min(0.5 * (dot(dnx, dnx) + dot(dny, dny)), 0.2);
  roughnessFactor = sqrt(clamp(roughnessFactor * roughnessFactor + kv, 0.0, 1.0));
}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
normal = normalize((viewMatrix * vec4(surfN, 0.0)).xyz);`)
      .replace('#include <lights_fragment_begin>', 'float landSh = mix(1.0, horizonShadow(vWPos), smoothstep(240.0, 330.0, length(vWPos - cameraPosition)));\n' + SUN_SHADOW_LIGHTS('landSh'))
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
{
  // banks and trees hide the low sky, so wet ground mirrors the dark land, not a bright horizon
  vec3 rW = inverseTransformDirection(reflect(-geometryViewDir, normal), viewMatrix);
  radiance *= mix(0.3, 1.0, smoothstep(0.03, 0.35, rW.y));
}`);
  });
  return mat;
}

// ---- chunk building ---------------------------------------------------------------
const indexCache = [];
function indexFor(lod) {
  if (indexCache[lod]) return indexCache[lod];
  const n = LOD_SEGS[lod];
  const vpr = n + 1;
  const idx = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * vpr + i, b = a + 1, c = a + vpr, d = c + 1;
    // alternate the diagonal for a less regular look
    if ((i + j) & 1) { idx.push(a, c, b, b, c, d); } else { idx.push(a, c, d, a, d, b); }
  }
  // skirts: ring of extra vertices after the grid, one per edge vertex
  const base = vpr * vpr;
  const edge = [];
  for (let i = 0; i < n; i++) edge.push(i); // top row (j=0)
  for (let j = 0; j < n; j++) edge.push(j * vpr + n); // right column
  for (let i = n; i > 0; i--) edge.push(n * vpr + i); // bottom row
  for (let j = n; j > 0; j--) edge.push(j * vpr); // left column
  const E = edge.length;
  for (let k = 0; k < E; k++) {
    const a = edge[k], b = edge[(k + 1) % E];
    const sa = base + k, sb = base + ((k + 1) % E);
    idx.push(a, sa, b, b, sa, sb);
  }
  const attr = new THREE.BufferAttribute(new (vpr * vpr + E > 65535 ? Uint32Array : Uint16Array)(idx), 1);
  indexCache[lod] = { attr, edge };
  return indexCache[lod];
}

// A resumable job that fills one chunk at one LOD.
class ChunkJob {
  constructor(chunk, lod) {
    this.chunk = chunk; this.lod = lod;
    const n = LOD_SEGS[lod];
    this.n = n;
    this.step = CHUNK / n;
    const vpr = n + 1;
    const vb = n + 3; // with a one vertex border for normals
    this.h = new Float32Array(vb * vb);
    this.rw = new Float32Array(vb * vb);
    this.ad = new Float32Array(vb * vb);
    this.ss = new Float32Array(vb * vb);
    this.row = 0;
    this.phase = 0;
    this.vpr = vpr; this.vb = vb;
    this.done = false;
    this.mesh = null;
  }
  run(deadline) {
    const { n, vb, step } = this;
    const x0 = this.chunk.cx * CHUNK, z0 = this.chunk.cz * CHUNK;
    const o = { s: 0, d: 0, roadW: 0 };
    while (this.phase === 0 && this.row < vb) {
      const j = this.row;
      const z = z0 + (j - 1) * step;
      for (let i = 0; i < vb; i++) {
        const x = x0 + (i - 1) * step;
        const h = heightAt(x, z, o);
        const k = j * vb + i;
        this.h[k] = h; this.rw[k] = o.roadW; this.ad[k] = Math.abs(o.d); this.ss[k] = o.s;
      }
      this.row++;
      if (performance.now() > deadline) return false;
    }
    if (this.phase === 0) { this.phase = 1; this.row = 0; }
    // build the geometry in one go (cheap compared to the heights)
    const vpr = this.vpr;
    const { edge, attr } = indexFor(this.lod);
    const nv = vpr * vpr + edge.length;
    const pos = new Float32Array(nv * 3);
    const nrm = new Int8Array(nv * 3);
    const col = new Uint8Array(nv * 4);
    const sw = new Uint8Array(nv * 4);
    let ymin = Infinity, ymax = -Infinity;
    for (let j = 0; j < vpr; j++) {
      for (let i = 0; i < vpr; i++) {
        const k = (j + 1) * vb + (i + 1);
        const h = this.h[k];
        const x = x0 + i * step, z = z0 + j * step;
        const hl = this.h[k - 1], hr = this.h[k + 1], hu = this.h[k - vb], hd = this.h[k + vb];
        let nx = (hl - hr) / (2 * step), nz = (hu - hd) / (2 * step), ny = 1;
        const l = Math.hypot(nx, ny, nz);
        nx /= l; ny /= l; nz /= l;
        const v = j * vpr + i;
        pos[v * 3] = i * step; pos[v * 3 + 1] = h; pos[v * 3 + 2] = j * step;
        nrm[v * 3] = nx * 127; nrm[v * 3 + 1] = ny * 127; nrm[v * 3 + 2] = nz * 127;
        landColor(x, z, h, ny, this.rw[k], this.ad[k], cOut, this.ss[k]);
        col[v * 4] = Math.min(255, Math.sqrt(cOut.r) * 255);
        col[v * 4 + 1] = Math.min(255, Math.sqrt(cOut.g) * 255);
        col[v * 4 + 2] = Math.min(255, Math.sqrt(cOut.b) * 255);
        col[v * 4 + 3] = landRock * 255;
        sw[v * 4] = landW[0] * 255; sw[v * 4 + 1] = landW[1] * 255; sw[v * 4 + 2] = landW[2] * 255; sw[v * 4 + 3] = landW[3] * 255;
        if (h < ymin) ymin = h; if (h > ymax) ymax = h;
      }
    }
    // skirts hang below the edge to hide cracks between levels of detail
    const base = vpr * vpr;
    const drop = step * 0.9 + 1.5;
    for (let k = 0; k < edge.length; k++) {
      const v = edge[k], w = base + k;
      pos[w * 3] = pos[v * 3]; pos[w * 3 + 1] = pos[v * 3 + 1] - drop; pos[w * 3 + 2] = pos[v * 3 + 2];
      nrm[w * 3] = nrm[v * 3]; nrm[w * 3 + 1] = nrm[v * 3 + 1]; nrm[w * 3 + 2] = nrm[v * 3 + 2];
      col[w * 4] = col[v * 4]; col[w * 4 + 1] = col[v * 4 + 1]; col[w * 4 + 2] = col[v * 4 + 2]; col[w * 4 + 3] = col[v * 4 + 3];
      sw[w * 4] = sw[v * 4]; sw[w * 4 + 1] = sw[v * 4 + 1]; sw[w * 4 + 2] = sw[v * 4 + 2]; sw[w * 4 + 3] = sw[v * 4 + 3];
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3, true));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 4, true));
    geo.setAttribute('aSurf', new THREE.BufferAttribute(sw, 4, true));
    geo.setIndex(attr);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(CHUNK / 2, (ymin + ymax) / 2, CHUNK / 2), Math.hypot(CHUNK / 2, CHUNK / 2, (ymax - ymin) / 2 + drop));
    geo.boundingBox = new THREE.Box3(new THREE.Vector3(0, ymin - drop, 0), new THREE.Vector3(CHUNK, ymax, CHUNK));
    this.geo = geo;
    this.done = true;
    void n;
    return true;
  }
}

// Vertex colours are stored as sqrt(linear) for precision; undo in the shader.
function fixColorDecode(mat) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, r) => {
    prev(shader, r);
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= diffuseColor.rgb;');
  };
}

export class Terrain {
  constructor(scene, noiseTex, quality) {
    this.scene = scene;
    this.q = quality;
    this.mat = makeTerrainMaterial(noiseTex);
    fixColorDecode(this.mat);
    this.chunks = new Map();
    this.jobs = [];
    this.lodDist = quality.phone ? [150, 330, 560, 800] : [210, 440, 760, 1120];
    this.radius = this.lodDist[3];
    this.group = new THREE.Group();
    scene.add(this.group);
    this.backdrop = this.makeBackdrop(noiseTex);
    scene.add(this.backdrop);
    // The land near the camera casts shadows through one coarse proxy mesh that
    // only the shadow pass sees (layer 1): canyon walls and dunes shade the road
    // at sunset for two draw calls.
    if (!quality.phone) {
      const MAXC = 72, G = 17;
      this.shMax = MAXC;
      this.shPos = new Float32Array(MAXC * G * G * 3);
      const idx = new Uint32Array(MAXC * 16 * 16 * 6);
      let o = 0;
      for (let b = 0; b < MAXC; b++) for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
        const a = b * G * G + j * G + i, c = a + G;
        idx[o++] = a; idx[o++] = c; idx[o++] = a + 1; idx[o++] = a + 1; idx[o++] = c; idx[o++] = c + 1;
      }
      const g = new THREE.BufferGeometry();
      const pa = new THREE.BufferAttribute(this.shPos, 3);
      pa.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('position', pa);
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      g.setDrawRange(0, 0);
      const sm = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide }));
      sm.layers.set(1);
      sm.castShadow = true; sm.receiveShadow = false; sm.frustumCulled = false;
      sm.matrixAutoUpdate = false;
      scene.add(sm);
      this.shadowMesh = sm;
      this.shKey = '';
      // the same coarse grid at the true height with the land's colours: the world a car's paint
      // mirrors (drawn only into the car's reflection cube, layer 3)
      const eg = new THREE.BufferGeometry();
      this.envPos = new Float32Array(MAXC * G * G * 3);
      this.envNrm = new Float32Array(MAXC * G * G * 3);
      this.envCol = new Float32Array(MAXC * G * G * 3);
      for (const [k, a] of [['position', this.envPos], ['normal', this.envNrm], ['color', this.envCol]]) {
        const at = new THREE.BufferAttribute(a, 3);
        at.setUsage(THREE.DynamicDrawUsage);
        eg.setAttribute(k, at);
      }
      eg.setIndex(g.index);
      eg.setDrawRange(0, 0);
      const em = new THREE.Mesh(eg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
      em.layers.set(3);
      em.frustumCulled = false;
      em.matrixAutoUpdate = false;
      scene.add(em);
      this.envMesh = em;
    }
    this.genMs = 0;
  }

  key(cx, cz) { return (cx + 2048) * 4096 + (cz + 2048); }

  wantLod(d) {
    const L = this.lodDist;
    return d < L[0] ? 0 : d < L[1] ? 1 : d < L[2] ? 2 : d < L[3] + CHUNK * 0.75 ? 3 : -1;
  }

  // Decide what each chunk should be and queue work. focus points: camera
  // now and where it will be a few seconds from now.
  update(cam, ahead, budgetMs, sync = false) {
    const t0 = performance.now();
    const R = this.radius + CHUNK;
    const minx = Math.floor((Math.min(cam.x, ahead.x) - R) / CHUNK), maxx = Math.floor((Math.max(cam.x, ahead.x) + R) / CHUNK);
    const minz = Math.floor((Math.min(cam.z, ahead.z) - R) / CHUNK), maxz = Math.floor((Math.max(cam.z, ahead.z) + R) / CHUNK);
    for (const c of this.chunks.values()) c.seen = false;
    const want = [];
    for (let cz = minz; cz <= maxz; cz++) {
      for (let cx = minx; cx <= maxx; cx++) {
        const mx = (cx + 0.5) * CHUNK, mz = (cz + 0.5) * CHUNK;
        const dNow = Math.max(0, Math.hypot(mx - cam.x, mz - cam.z) - CHUNK * 0.5);
        const dAhead = Math.max(0, Math.hypot(mx - ahead.x, mz - ahead.z) - CHUNK * 0.5);
        const lodNow = this.wantLod(dNow);
        const lodAhead = this.wantLod(dAhead);
        if (lodNow < 0 && lodAhead < 0) continue;
        const k = this.key(cx, cz);
        let c = this.chunks.get(k);
        if (!c) {
          c = { cx, cz, k, meshes: [null, null, null, null], shown: -1, job: null, seen: true };
          this.chunks.set(k, c);
        }
        c.seen = true;
        c.want = lodNow;
        c.wantAhead = lodAhead;
        c.dist = dNow;
        // what to build: the level we need now, and the one we will need soon
        if (lodNow >= 0 && !c.meshes[lodNow]) want.push({ c, lod: lodNow, pri: dNow * 0.5 });
        if (lodAhead >= 0 && !c.meshes[lodAhead] && lodAhead !== lodNow) want.push({ c, lod: lodAhead, pri: dAhead + 300 });
      }
    }
    // drop chunks far away
    for (const [k, c] of this.chunks) {
      if (!c.seen) {
        for (const m of c.meshes) if (m) { this.group.remove(m); m.geometry.dispose(); }
        this.chunks.delete(k);
      }
    }
    // keep the job list sorted by priority
    want.sort((a, b) => a.pri - b.pri);
    // cancel jobs no longer wanted
    this.jobs = this.jobs.filter((j) => this.chunks.get(j.chunk.k) === j.chunk);
    for (const w of want) {
      if (!this.jobs.some((j) => j.chunk === w.c && j.lod === w.lod)) {
        if (this.jobs.length < 24) this.jobs.push(Object.assign(new ChunkJob(w.c, w.lod), { pri: w.pri }));
      } else {
        const j = this.jobs.find((jj) => jj.chunk === w.c && jj.lod === w.lod);
        j.pri = w.pri;
      }
    }
    this.jobs.sort((a, b) => a.pri - b.pri);
    // run jobs within the time budget (or all of them when asked to be exact)
    const deadline = sync ? Infinity : t0 + budgetMs;
    while (this.jobs.length) {
      const j = this.jobs[0];
      if (!sync && performance.now() > deadline) break;
      if (j.run(sync ? Infinity : deadline)) {
        this.jobs.shift();
        const mesh = new THREE.Mesh(j.geo, this.mat);
        mesh.position.set(j.chunk.cx * CHUNK, 0, j.chunk.cz * CHUNK);
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        mesh.visible = false;
        j.chunk.meshes[j.lod] = mesh;
        this.group.add(mesh);
      } else break;
    }
    // choose what each chunk shows: the wanted level, else the nearest built
    for (const c of this.chunks.values()) {
      let show = -1;
      if (c.want >= 0) {
        if (c.meshes[c.want]) show = c.want;
        else {
          for (let d = 1; d < 4 && show < 0; d++) {
            if (c.want + d < 4 && c.meshes[c.want + d]) show = c.want + d;
            else if (c.want - d >= 0 && c.meshes[c.want - d]) show = c.want - d;
          }
        }
      }
      for (let l = 0; l < 4; l++) if (c.meshes[l]) c.meshes[l].visible = l === show;
      // free detail we no longer need
      for (let l = 0; l < 4; l++) {
        if (c.meshes[l] && l !== show && l !== c.wantAhead && Math.abs(l - c.want) > 1) {
          this.group.remove(c.meshes[l]); c.meshes[l].geometry.dispose(); c.meshes[l] = null;
        }
      }
    }
    if (this.shadowMesh) this.updateShadowProxy(cam);
    this.genMs = performance.now() - t0;
    // the backdrop sinks where detail exists
    this.backdrop.material.userData.center.value.set(cam.x, cam.z);
    return want.length;
  }

  pending() { return this.jobs.length; }

  updateShadowProxy(cam) {
    const list = [];
    for (const c of this.chunks.values()) {
      let show = -1;
      for (let l = 0; l < 2; l++) if (c.meshes[l] && c.meshes[l].visible) show = l;
      if (show < 0) continue;
      const d = Math.hypot((c.cx + 0.5) * CHUNK - cam.x, (c.cz + 0.5) * CHUNK - cam.z);
      if (d > 420) continue;
      list.push([d, c, show]);
    }
    list.sort((a, b) => a[0] - b[0]);
    if (list.length > this.shMax) list.length = this.shMax;
    const key = list.map((e) => e[1].k * 4 + e[2]).join(',');
    if (key === this.shKey) return;
    this.shKey = key;
    const G = 17, P = this.shPos, EP = this.envPos, EN = this.envNrm, EC = this.envCol;
    list.forEach(([, c, show], b) => {
      const m = c.meshes[show];
      const pos = m.geometry.attributes.position.array;
      const nrm = m.geometry.attributes.normal, col = m.geometry.attributes.color;
      const n = LOD_SEGS[show], vpr = n + 1, st = n / 16;
      for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
        const v = (j * st) * vpr + i * st;
        const o = (b * G * G + j * G + i) * 3;
        // below the real ground everywhere around this point, so the land never shadows itself
        let lo = Infinity;
        for (let dj = -st; dj <= st; dj += st > 1 ? st >> 1 : 1) for (let di = -st; di <= st; di += st > 1 ? st >> 1 : 1) {
          const jj = Math.min(n, Math.max(0, j * st + dj)), ii = Math.min(n, Math.max(0, i * st + di));
          const hy = pos[(jj * vpr + ii) * 3 + 1];
          if (hy < lo) lo = hy;
        }
        P[o] = pos[v * 3] + m.position.x; P[o + 1] = lo - 0.5; P[o + 2] = pos[v * 3 + 2] + m.position.z;
        EP[o] = P[o]; EP[o + 1] = pos[v * 3 + 1]; EP[o + 2] = P[o + 2];
        for (let k = 0; k < 3; k++) {
          EN[o + k] = nrm ? nrm.getComponent(v, k) : (k === 1 ? 1 : 0);
          EC[o + k] = col ? col.getComponent(v, k) : 0.4;
        }
      }
    });
    {
      const eg = this.envMesh.geometry;
      for (const k of ['position', 'normal', 'color']) {
        const a = eg.attributes[k];
        a.clearUpdateRanges();
        a.addUpdateRange(0, list.length * G * G * 3);
        a.needsUpdate = true;
      }
      eg.setDrawRange(0, list.length * 16 * 16 * 6);
    }
    const g = this.shadowMesh.geometry;
    g.attributes.position.clearUpdateRanges();
    g.attributes.position.addUpdateRange(0, list.length * G * G * 3);
    g.attributes.position.needsUpdate = true;
    g.setDrawRange(0, list.length * 16 * 16 * 6);
  }

  makeBackdrop(noiseTex) {
    // bounds: the road's box plus a wide margin
    let minx = Infinity, minz = Infinity, maxx = -Infinity, maxz = -Infinity;
    for (let i = 0; i < track.N; i += 10) {
      minx = Math.min(minx, track.X[i]); maxx = Math.max(maxx, track.X[i]);
      minz = Math.min(minz, track.Z[i]); maxz = Math.max(maxz, track.Z[i]);
    }
    const m = 5200;
    minx -= m; maxx += m; minz -= m; maxz += m;
    const step = this.q.phone ? 100 : 40;
    const nx = Math.ceil((maxx - minx) / step), nz = Math.ceil((maxz - minz) / step);
    const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
    const col = new Uint8Array((nx + 1) * (nz + 1) * 3);
    const hs = new Float32Array((nx + 1) * (nz + 1));
    const o = { s: 0, d: 0, roadW: 0 };
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const x = minx + i * step, z = minz + j * step;
      hs[j * (nx + 1) + i] = heightAt(x, z, o);
    }
    const bcs = new Uint8Array((nx + 1) * (nz + 1));
    landNoSnow = true;
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const k = j * (nx + 1) + i;
      const x = minx + i * step, z = minz + j * step;
      const h = hs[k];
      // the flat ground colour; rock and snow are drawn per pixel from the gully bake
      landColor(x, z, h, 1, 0, 99, cOut);
      // a faint scar where the road runs, so the switchbacks read from far away
      heightAt(x, z, o);
      if (Math.abs(o.d) < 40) cOut.lerp(PAL.verge, 0.35 * (1 - Math.abs(o.d) / 40));
      col[k * 3] = Math.sqrt(cOut.r) * 255; col[k * 3 + 1] = Math.sqrt(cOut.g) * 255; col[k * 3 + 2] = Math.sqrt(cOut.b) * 255;
      pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z;
      bcs[k] = Math.min(255, biomeCoord(baseHeight(x, z)) / 4 * 255);
    }
    landNoSnow = false;
    this.bd = { hs, nx, nz, minx, minz, step };
    DETAIL.box.value.set(minx, minz, nx * step, nz * step);
    const idx = [];
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    geo.setAttribute('aBc', new THREE.BufferAttribute(bcs, 1, true));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // tiles that share the vertex buffers, so the ones behind the camera are culled
    const TX = this.q.phone ? 3 : 5, TZ = this.q.phone ? 4 : 7;
    const tiles = [], coarse = [];
    for (let ty = 0; ty < TZ; ty++) for (let tx = 0; tx < TX; tx++) {
      const i0 = Math.floor(nx * tx / TX), i1 = Math.floor(nx * (tx + 1) / TX);
      const j0 = Math.floor(nz * ty / TZ), j1 = Math.floor(nz * (ty + 1) / TZ);
      const ti = new Uint32Array((i1 - i0) * (j1 - j0) * 6);
      let o = 0, lo = Infinity, hi = -Infinity;
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
        const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
        ti[o++] = a; ti[o++] = c; ti[o++] = b; ti[o++] = b; ti[o++] = c; ti[o++] = d;
      }
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const h = hs[j * (nx + 1) + i]; if (h < lo) lo = h; if (h > hi) hi = h; }
      const tg = new THREE.BufferGeometry();
      for (const k of ['position', 'normal', 'color', 'aBc']) tg.setAttribute(k, geo.attributes[k]);
      tg.setIndex(new THREE.BufferAttribute(ti, 1));
      tg.boundingBox = new THREE.Box3(new THREE.Vector3(minx + i0 * step, lo - 70, minz + j0 * step), new THREE.Vector3(minx + i1 * step, hi + 5, minz + j1 * step));
      tg.boundingSphere = tg.boundingBox.getBoundingSphere(new THREE.Sphere());
      tiles.push(tg);
      // the same tile at half the resolution, for the car's 256 px reflection cube only (layer 3)
      const ci = [];
      for (let j = j0; j < j1; j += 2) for (let i = i0; i < i1; i += 2) {
        const i2 = Math.min(i1, i + 2), j2 = Math.min(j1, j + 2);
        const a = j * (nx + 1) + i, b = j * (nx + 1) + i2, c = j2 * (nx + 1) + i, d = j2 * (nx + 1) + i2;
        ci.push(a, c, b, b, c, d);
      }
      const cg = new THREE.BufferGeometry();
      for (const k of ['position', 'normal', 'color', 'aBc']) cg.setAttribute(k, geo.attributes[k]);
      cg.setIndex(new THREE.BufferAttribute(new Uint32Array(ci), 1));
      cg.boundingBox = tg.boundingBox; cg.boundingSphere = tg.boundingSphere;
      coarse.push(cg);
    }
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    const center = { value: new THREE.Vector2() };
    mat.userData.center = center;
    const inner = this.lodDist[3] - CHUNK * 1.2;
    const c3 = (c) => `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
    patchMaterial(mat, (shader) => {
      shader.uniforms.uCenter = center;
      shader.uniforms.uDetail = DETAIL.tex;
      shader.uniforms.uDBox = DETAIL.box;
      shader.uniforms.uHz = DETAIL.hz;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec2 uCenter;\nattribute float aBc;\nvarying float vBc;\nvarying vec3 vWPos;\nvarying vec3 vWNrm;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  float dc = distance(transformed.xz, uCenter);
  transformed.y -= 4.0 + 60.0 * (1.0 - smoothstep(${(inner - 160).toFixed(1)}, ${inner.toFixed(1)}, dc));
  vBc = aBc * 4.0;
}`)
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNrm = normalize(mat3(modelMatrix) * objectNormal);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
uniform sampler2D uDetail, uNoise;
uniform vec4 uDBox;
uniform float uSnowLine, uSnow;
uniform vec3 uKeyDir;
${HZ_GLSL}
varying float vBc;
varying vec3 vWPos;
varying vec3 vWNrm;
vec3 bdN = vec3(0.0, 1.0, 0.0);
// noise on all three planes, so steep faces do not smear it into streaks
vec4 triN(vec3 p, vec3 n, float k) {
  vec3 w = pow(abs(n), vec3(4.0)); w /= dot(w, vec3(1.0));
  return texture2D(uNoise, p.zy * k) * w.x + texture2D(uNoise, p.xz * k) * w.y + texture2D(uNoise, p.xy * k) * w.z;
}`)
        .replace('#include <color_fragment>', `#include <color_fragment>
diffuseColor.rgb *= diffuseColor.rgb;
{
  vec4 dt = texture2D(uDetail, (vWPos.xz - uDBox.xy) / uDBox.zw);
  vec3 Nb = normalize(vWNrm);
  vec2 g = -Nb.xz / max(Nb.y, 0.15) + dt.xy;
  // a finer grain of noise for the nearer slopes
  vec2 q = vWPos.xz * 0.004;
  vec2 fn = vec2(texture2D(uNoise, q).r - texture2D(uNoise, q + vec2(0.004, 0.0)).r, texture2D(uNoise, q).r - texture2D(uNoise, q + vec2(0.0, 0.004)).r);
  g += fn * 1.2 * smoothstep(0.08, 0.3, length(g));
  bdN = normalize(vec3(-g.x, 1.0, -g.y));
  float slope = 1.0 - bdN.y;
  float ridge = dt.z, conc = dt.w;
  float n1 = texture2D(uNoise, vWPos.xz * 0.0009).g;
  float n2 = texture2D(uNoise, vWPos.xz * 0.0041).b;
  // rock: red banded sandstone low down, grey granite up high
  float band = sin(vWPos.y * 0.06 + n1 * 5.0) * 0.5 + 0.5;
  vec3 red = mix(${c3(PAL.rockRed)}, ${c3(PAL.rockOrange)}, band);
  red = mix(red, ${c3(PAL.rockCream)}, smoothstep(0.82, 0.97, band) * 0.55);
  red = mix(red, ${c3(PAL.rockDark)}, smoothstep(0.1, 0.6, -ridge) * 0.35);
  vec3 grey = mix(${c3(PAL.rockGrey)} * 1.35, ${c3(PAL.scree)}, n2);
  grey = mix(grey, grey * 0.65, smoothstep(0.0, 0.6, -ridge));
  // streaks of grain and lichen down the faces
  float st = triN(vWPos, bdN, 0.006).r;
  grey *= 0.85 + 0.3 * st;
  red *= 0.88 + 0.24 * st;
  vec3 rockC = mix(red, grey, smoothstep(1.4, 2.1, vBc));
  float rockAmt = smoothstep(0.1, 0.32, slope + ridge * 0.08 + (n2 - 0.5) * 0.08);
  // forest gives way to rock with height and steepness, scree gathers below the faces
  vec3 col = mix(diffuseColor.rgb, rockC, rockAmt);
  col = mix(col, ${c3(PAL.scree)}, smoothstep(0.05, 0.4, conc) * smoothstep(2.3, 2.8, vBc) * (1.0 - rockAmt) * 0.6);
  // snow: a ragged line that reaches down the gullies and leaves the ridges and cliffs bare
  float line = uSnowLine + (n1 - 0.5) * 160.0 - conc * 80.0 + ridge * 40.0;
  float snowA = smoothstep(line - 25.0, line + 45.0, vWPos.y);
  snowA *= 1.0 - smoothstep(0.38, 0.62, slope + ridge * 0.18 - conc * 0.2 + (n2 - 0.5) * 0.15);
  snowA = max(snowA, uSnow * smoothstep(380.0, 520.0, vWPos.y) * smoothstep(0.75, 0.9, bdN.y));
  // powder caught on ledges of the high faces
  float ledge = smoothstep(0.55, 0.85, triN(vWPos, bdN, 0.011).g + bdN.y * 0.35 - 0.2) * smoothstep(line - 200.0, line, vWPos.y);
  snowA = max(snowA, ledge * rockAmt * 0.85);
  col = mix(col, mix(${c3(PAL.snowShadow)}, ${c3(PAL.snow)}, 0.6 + 0.4 * clamp(ridge + 0.5, 0.0, 1.0)), snowA);
  diffuseColor.rgb = col;
}`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
normal = normalize((viewMatrix * vec4(bdN, 0.0)).xyz);`)
        .replace('#include <lights_fragment_begin>', 'float landSh = horizonShadow(vWPos);\n' + SUN_SHADOW_LIGHTS('landSh'));
    });
    const group = new THREE.Group();
    group.material = mat;
    for (const tg of tiles) {
      const mesh = new THREE.Mesh(tg, mat);
      mesh.receiveShadow = false;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
    if (!this.q.phone) for (const cg of coarse) {
      const mesh = new THREE.Mesh(cg, mat);
      mesh.layers.set(3);
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
    group.matrixAutoUpdate = false;
    return group;
  }
}

// Bakes the gully detail for the whole map once, on the GPU.
export function bakeDetail(renderer, terrain, size) {
  const { hs, nx, nz, step } = terrain.bd;
  const ht = new THREE.DataTexture(hs, nx + 1, nz + 1, THREE.RedFormat, THREE.FloatType);
  ht.needsUpdate = true;
  const rt = new THREE.WebGLRenderTarget(size, size, {
    type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
  });
  rt.texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uH: { value: ht }, uN: { value: new THREE.Vector2(nx + 1, nz + 1) }, uBox: DETAIL.box, uStep: { value: step },
      uOct: { value: size > 1024 ? 5 : 4 },
    },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: BAKE_FRAG,
    depthTest: false, depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const prev = renderer.getRenderTarget();
  const at = renderer.autoClear;
  renderer.setRenderTarget(rt);
  renderer.render(quad, cam);
  renderer.setRenderTarget(prev);
  renderer.autoClear = at;
  // the horizon toward the evening sun, for mountain shadows at any sun height
  const hs2 = Math.max(256, size >> 1);
  const hz = new THREE.WebGLRenderTarget(hs2, hs2, { type: THREE.HalfFloatType, format: THREE.RedFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const az = (282 * Math.PI) / 180;
  quad.material = new THREE.ShaderMaterial({
    uniforms: { uH: { value: ht }, uN: mat.uniforms.uN, uBox: DETAIL.box, uStep: { value: step }, uDir: { value: new THREE.Vector2(Math.sin(az), -Math.cos(az)) } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: HZ_FRAG, depthTest: false, depthWrite: false,
  });
  renderer.setRenderTarget(hz);
  renderer.render(quad, cam);
  renderer.setRenderTarget(prev);
  quad.material.dispose();
  DETAIL.hz.value = hz.texture;
  quad.geometry.dispose(); mat.dispose(); ht.dispose();
  DETAIL.tex.value = rt.texture;
  terrain.detailRT = rt;
}

const BAKE_FRAG = /* glsl */ `
uniform sampler2D uH;
uniform vec2 uN;
uniform vec4 uBox;
uniform float uStep;
uniform int uOct;
varying vec2 vUv;
float hF(ivec2 c) { return texelFetch(uH, clamp(c, ivec2(0), ivec2(uN) - 1), 0).r; }
float cr(vec4 v, float f) {
  return v.y + 0.5 * f * (v.z - v.x + f * (2.0 * v.x - 5.0 * v.y + 4.0 * v.z - v.w + f * (3.0 * (v.y - v.z) + v.w - v.x)));
}
float row(ivec2 c, float f) { return cr(vec4(hF(c + ivec2(-1, 0)), hF(c), hF(c + ivec2(1, 0)), hF(c + ivec2(2, 0))), f); }
float hAt(vec2 g) {
  vec2 i = floor(g); vec2 f = g - i; ivec2 c = ivec2(i);
  return cr(vec4(row(c + ivec2(0, -1), f.x), row(c, f.x), row(c + ivec2(0, 1), f.x), row(c + ivec2(0, 2), f.x)), f.y);
}
vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453) * 2.0 - 1.0;
}
// gullies that run down the slope (after Fewes' eroded terrain noise)
vec3 erosion(vec2 p, vec2 dir) {
  vec2 ip = floor(p), fp = fract(p);
  vec3 va = vec3(0.0); float wt = 0.0;
  for (int i = -2; i <= 1; i++) for (int j = -2; j <= 1; j++) {
    vec2 o = vec2(i, j);
    vec2 pp = fp + o - hash2(ip - o) * 0.5;
    float w = exp(-dot(pp, pp) * 2.0);
    float mag = dot(pp, dir) * 6.2831853;
    va += vec3(cos(mag), -sin(mag) * dir) * w;
    wt += w;
  }
  return va / wt;
}
void main() {
  vec2 w = uBox.xy + vUv * uBox.zw;
  vec2 g = (w - uBox.xy) / uStep;
  float h0 = hAt(g);
  vec2 G = vec2(hAt(g + vec2(0.5, 0.0)) - hAt(g - vec2(0.5, 0.0)), hAt(g + vec2(0.0, 0.5)) - hAt(g - vec2(0.0, 0.5))) / uStep;
  float conc = 0.25 * (hAt(g + vec2(3.0, 0.0)) + hAt(g - vec2(3.0, 0.0)) + hAt(g + vec2(0.0, 3.0)) + hAt(g - vec2(0.0, 3.0))) - h0;
  const float SC = 1.0 / 240.0, AMP = 48.0;
  vec3 h = vec3(0.0);
  float a = 1.0, f = 1.0, sa = 0.0;
  float fade = smoothstep(0.04, 0.3, length(G));
  for (int k = 0; k < 6; k++) {
    if (k >= uOct) break;
    vec2 gt = G + h.yz * AMP * SC;
    vec2 perp = vec2(gt.y, -gt.x) * 3.0;
    float lp = length(perp);
    if (lp > 1.8) perp *= 1.8 / lp;
    h += erosion(w * SC * f, perp) * a * vec3(1.0, f, f);
    sa += a;
    a *= 0.5; f *= 2.0;
  }
  vec2 dg = h.yz * AMP * SC * fade;
  gl_FragColor = vec4(dg, h.x / sa * fade, conc / 40.0);
}
`;

const HZ_FRAG = /* glsl */ `
uniform sampler2D uH;
uniform vec2 uN;
uniform vec4 uBox;
uniform float uStep;
uniform vec2 uDir;
varying vec2 vUv;
float hF(ivec2 c) { return texelFetch(uH, clamp(c, ivec2(0), ivec2(uN) - 1), 0).r; }
float hB(vec2 g) {
  vec2 i = floor(g); vec2 f = g - i; ivec2 c = ivec2(i);
  return mix(mix(hF(c), hF(c + ivec2(1, 0)), f.x), mix(hF(c + ivec2(0, 1)), hF(c + ivec2(1, 1)), f.x), f.y);
}
void main() {
  vec2 w = uBox.xy + vUv * uBox.zw;
  vec2 g = (w - uBox.xy) / uStep;
  float h0 = hB(g) + 2.0;
  float best = -0.3;
  float t = 25.0;
  for (int k = 0; k < 64; k++) {
    float h = hB(g + uDir * t / uStep);
    best = max(best, (h - h0) / t);
    t *= 1.085;
  }
  gl_FragColor = vec4(atan(best), 0.0, 0.0, 1.0);
}`;
