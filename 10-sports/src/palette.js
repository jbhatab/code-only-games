// The screen print inks. Every material reads its colors from the shared uniforms here,
// so the whole scene shifts together as the sun goes down and when someone gets HEATED.
import * as THREE from 'three';
import { hexRgb, lerp, clamp } from './util.js';

export const INK = {
  night: 0x1b1530, paper: 0xfff1d6, sun: 0xffd23f, orange: 0xff7a2f, coral: 0xf2545b,
  magenta: 0xb83b7e, violet: 0x5b3a8c, teal: 0x1fa3a3, blue: 0x23305e,
};

// t: 0 gold, 0.36 blaze, 0.72 dusk, 1 night
const KEYS = [
  {
    t: 0.0,
    skyTop: 0xff9f43, skyMid: 0xffc061, skyLow: 0xffe08a, sun: 0xfff1d6, glow: 0xffd23f,
    light: 0xfff1d6, shadow: 0x8a4f7d, deep: 0x5b3a8c, rim: 0xffd23f, ink: 0x1b1530,
    haze: 0xffc777, city: 0xc0566a, cityFar: 0xe98a6a, win: 0xffe9a8, winOff: 0x8c3d5c,
    court: 0xd9a27a, courtDark: 0xb7805f, lit: 0.0, sunY: 0.20, lightElev: 0.62, flood: 0.0,
  },
  {
    t: 0.36,
    skyTop: 0xe8505b, skyMid: 0xff7a2f, skyLow: 0xffb347, sun: 0xffe08a, glow: 0xff7a2f,
    light: 0xffe2b0, shadow: 0x7a2e6b, deep: 0x4b2c6f, rim: 0xff9f43, ink: 0x1b1530,
    haze: 0xff8f5a, city: 0x9b3a62, cityFar: 0xd85a5e, win: 0xffd98a, winOff: 0x6b2d55,
    court: 0xcf8a6e, courtDark: 0xa8625a, lit: 0.18, sunY: 0.10, lightElev: 0.5, flood: 0.0,
  },
  {
    t: 0.72,
    skyTop: 0x4b2c6f, skyMid: 0xb83b7e, skyLow: 0xf2545b, sun: 0xffb36b, glow: 0xf2545b,
    light: 0xffc9a8, shadow: 0x3a2160, deep: 0x2a1850, rim: 0xff7a8a, ink: 0x140f26,
    haze: 0xa8456e, city: 0x3d2358, cityFar: 0x6e2f66, win: 0xffd23f, winOff: 0x3b2150,
    court: 0x9c6a78, courtDark: 0x6f4566, lit: 0.45, sunY: 0.02, lightElev: 0.42, flood: 0.35,
  },
  {
    t: 1.0,
    skyTop: 0x141433, skyMid: 0x2d1f4f, skyLow: 0x6b2d6b, sun: 0xd9c8ff, glow: 0x6b2d6b,
    light: 0xe8dcff, shadow: 0x23305e, deep: 0x1b1530, rim: 0x6fd6d6, ink: 0x0d0a1a,
    haze: 0x3a2558, cityFar: 0x2a1d45, city: 0x1d1636, win: 0xffd23f, winOff: 0x221a3a,
    court: 0x6f6488, courtDark: 0x4a4068, lit: 0.62, sunY: -0.12, lightElev: 0.95, flood: 1.0,
  },
];

const HEAT = {
  skyTop: 0x8a1538, skyMid: 0xf2545b, skyLow: 0xffe14d, sun: 0xfff1d6, glow: 0xffe14d,
  light: 0xffe9a0, shadow: 0x8a1538, deep: 0x4a0a28, rim: 0xffe14d, ink: 0x2a0a12,
  haze: 0xff5a3c, city: 0x6a1230, cityFar: 0xb8283c, win: 0xffe14d, winOff: 0x8a1538,
  court: 0xd86a4a, courtDark: 0x9a2a3a,
};

const COLOR_KEYS = ['skyTop', 'skyMid', 'skyLow', 'sun', 'glow', 'light', 'shadow', 'deep', 'rim', 'ink', 'haze', 'city', 'cityFar', 'win', 'winOff', 'court', 'courtDark'];

function U(v) { return { value: v }; }

// The single uniform object shared by every material
export const UNI = {
  uTime: U(0),
  uRes: U(new THREE.Vector2(1280, 720)),
  uDot: U(5.0),            // halftone cell in pixels
  uLightDir: U(new THREE.Vector3(-0.6, 0.62, -0.5).normalize()),
  uHeat: U(0),             // 0..1 heated look
  uLit: U(0),              // city windows on
  uFlood: U(0),            // court flood lights
  uHype: U(0),             // crowd energy
  uFlash: U(0),            // camera flash pops in the crowd
  uSunPos: U(new THREE.Vector3(-0.35, 0.2, -1).normalize()),
  uShadowMap: U(null),
  uShadowMat: U(new THREE.Matrix4()),
  uShadowOn: U(1),
  uReplay: U(0),
};
for (const k of COLOR_KEYS) UNI['c_' + k] = U(new THREE.Color());

const _tmp = [0, 0, 0];
function mixHex(a, b, t, out) {
  const A = hexRgb(a), B = hexRgb(b);
  out[0] = lerp(A[0], B[0], t); out[1] = lerp(A[1], B[1], t); out[2] = lerp(A[2], B[2], t);
  return out;
}

export const PAL = { t: 0, heat: 0, lightElev: 0.6, sunY: 0.2 };

// set the palette for sunset progress t (0..1) and heat (0..1)
export function setPalette(t, heat) {
  t = clamp(t, 0, 1);
  PAL.t = t; PAL.heat = heat;
  let i = 0;
  while (i < KEYS.length - 2 && t > KEYS[i + 1].t) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const f = clamp((t - a.t) / (b.t - a.t), 0, 1);
  const h = clamp(heat, 0, 1) * 0.72;
  for (const k of COLOR_KEYS) {
    mixHex(a[k], b[k], f, _tmp);
    if (h > 0 && HEAT[k] !== undefined) {
      const H = hexRgb(HEAT[k]);
      _tmp[0] = lerp(_tmp[0], H[0], h); _tmp[1] = lerp(_tmp[1], H[1], h); _tmp[2] = lerp(_tmp[2], H[2], h);
    }
    UNI['c_' + k].value.setRGB(_tmp[0], _tmp[1], _tmp[2]);
  }
  UNI.uLit.value = lerp(a.lit, b.lit, f);
  UNI.uFlood.value = lerp(a.flood, b.flood, f);
  UNI.uHeat.value = heat;
  PAL.sunY = lerp(a.sunY, b.sunY, f);
  PAL.lightElev = lerp(a.lightElev, b.lightElev, f);
  // sun sits behind the hoop, a little left, sinking
  UNI.uSunPos.value.set(-0.32, PAL.sunY, -1).normalize();
  // the key light that shades the athletes: from the sun side, kept high enough to read
  const el = PAL.lightElev;
  UNI.uLightDir.value.set(-0.62, el, -0.42).normalize();
}

export function colorOf(name) { return UNI['c_' + name].value; }
