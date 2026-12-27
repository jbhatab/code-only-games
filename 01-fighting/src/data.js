// Fighters, their bodies, weapons, poses and moves.
// Poses are authored in a fighter's own facing space: x points at the enemy, y up, meters and degrees.
//   hx, hy   pelvis offset from the root (hy is relative to standing hip height)
//   lean     torso lean forward, bend: extra upper chest bend, head: head tilt (degrees)
//   aa, ar   weapon hand: angle around the near shoulder (0 forward, 90 up) and reach (fraction of arm)
//   ba, br   free hand around the far shoulder (ignored when the weapon is held in both hands)
//   w, w2    weapon angle and second weapon angle (0 forward, 90 up)
//   fl, fr   lead and rear foot x from the root
//   rot      whole body rotation around the pelvis (knockdowns and throws)

export const POSE_KEYS = ['hx', 'hy', 'lean', 'bend', 'head', 'aa', 'ar', 'ba', 'br', 'w', 'w2', 'fl', 'fr', 'rot'];
export const ANGLE_KEYS = new Set(['lean', 'bend', 'head', 'aa', 'ba', 'w', 'w2', 'rot']);

// ---------------------------------------------------------------- bodies
const BODIES = {
  reed: {
    thigh: 0.46, shin: 0.45, foot: 0.21, spine: 0.52, neck: 0.085, headR: 0.105,
    upper: 0.30, fore: 0.29,
    r: { thigh: [0.085, 0.06], shin: [0.06, 0.042], hip: 0.125, chest: 0.155, waist: 0.11, upper: [0.058, 0.045], fore: [0.046, 0.034], hand: 0.042, neck: 0.048, foot: [0.045, 0.03] },
    robe: { levels: 4, seg: 0.13, r0: 0.11, r1: 0.075, front: 0.11, back: -0.12 },
    hair: 'knot', band: true, sash: [0.62, 0.5], mass: 1.0,
  },
  mire: {
    thigh: 0.5, shin: 0.47, foot: 0.25, spine: 0.6, neck: 0.06, headR: 0.118,
    upper: 0.34, fore: 0.32,
    r: { thigh: [0.125, 0.09], shin: [0.09, 0.062], hip: 0.19, chest: 0.235, waist: 0.17, upper: [0.09, 0.072], fore: [0.072, 0.058], hand: 0.062, neck: 0.075, foot: [0.06, 0.04] },
    robe: { levels: 5, seg: 0.15, r0: 0.17, r1: 0.11, front: 0.16, back: -0.18 },
    hair: 'hat', band: false, sash: [0.45, 0.35], mass: 1.5,
  },
  wren: {
    thigh: 0.41, shin: 0.41, foot: 0.18, spine: 0.47, neck: 0.085, headR: 0.095,
    upper: 0.27, fore: 0.255,
    r: { thigh: [0.072, 0.05], shin: [0.05, 0.034], hip: 0.105, chest: 0.12, waist: 0.085, upper: [0.046, 0.036], fore: [0.037, 0.028], hand: 0.035, neck: 0.038, foot: [0.038, 0.026] },
    robe: { levels: 3, seg: 0.1, r0: 0.09, r1: 0.06, front: 0.08, back: -0.09 },
    hair: 'tail', band: false, sash: [0.5, 0.4], mass: 0.8,
  },
  hollow: {
    thigh: 0.5, shin: 0.5, foot: 0.22, spine: 0.56, neck: 0.1, headR: 0.105,
    upper: 0.33, fore: 0.31,
    r: { thigh: [0.078, 0.055], shin: [0.055, 0.04], hip: 0.115, chest: 0.14, waist: 0.1, upper: [0.052, 0.04], fore: [0.042, 0.032], hand: 0.04, neck: 0.045, foot: [0.042, 0.028] },
    robe: { levels: 6, seg: 0.14, r0: 0.12, r1: 0.08, front: 0.12, back: -0.15 },
    hair: 'hood', band: false, sash: [0.0, 0.0], mass: 1.1, cloak: true,
  },
};

// ---------------------------------------------------------------- weapons
// kind: blade | maul | fans | brush. len: from hand to tip. back: from hand to butt. grip2: second hand along the shaft.
const WEAPONS = {
  reed: { kind: 'blade', len: 0.92, back: 0.2, grip2: 0, width: 0.032 },
  mire: { kind: 'maul', len: 0.62, back: 0.62, grip2: 0.42, width: 0.04, head: [0.3, 0.2] },
  wren: { kind: 'fans', len: 0.42, back: 0.05, grip2: 0, width: 0.026 },
  hollow: { kind: 'brush', len: 1.35, back: 0.75, grip2: 0.55, width: 0.028 },
};

// ---------------------------------------------------------------- stances
const STANCE = {
  reed: { hx: -0.02, hy: -0.1, lean: 8, bend: 4, head: -4, aa: -32, ar: 0.7, ba: -105, br: 0.75, w: 38, w2: 0, fl: 0.34, fr: -0.3, rot: 0 },
  mire: { hx: -0.04, hy: -0.12, lean: 12, bend: 6, head: -2, aa: -18, ar: 0.72, ba: 0, br: 0.7, w: 62, w2: 0, fl: 0.4, fr: -0.34, rot: 0 },
  wren: { hx: -0.03, hy: -0.16, lean: 16, bend: 6, head: -10, aa: -20, ar: 0.82, ba: 30, br: 0.7, w: 20, w2: 120, fl: 0.32, fr: -0.3, rot: 0 },
  hollow: { hx: -0.06, hy: -0.1, lean: 6, bend: 8, head: 2, aa: -40, ar: 0.82, ba: 0, br: 0.7, w: 8, w2: 0, fl: 0.38, fr: -0.34, rot: 0 },
};

// key: [frame, overrides, ease, stiffness, damping]
// stiffness multiplies the body's limb spring frequency for the segment ending at this key.

const K = (f, p, e = 'io', k = 1, z = 0.7) => ({ f, p, e, k, z });

// ---------------------------------------------------------------- moves
function reedMoves() {
  return {
    l1: {
      kind: 'light', startup: 6, active: 3, recovery: 12, dmg: 45, reach: [0.3, 1.55], hitstun: 17, blockstun: 12, push: 0.3,
      chain: { light: 'l2', heavy: 'h', special: 's' }, root: [[2, 0], [8, 0.14]], trail: [0.25, 1],
      keys: [K(3, { aa: -5, ar: 0.55, w: 100, lean: 2, hx: -0.06 }, 'out', 1.6, 0.7),
        K(6, { aa: -14, ar: 1, w: 4, lean: 18, hx: 0.08, fl: 0.46 }, 'in', 3.0, 0.45),
        K(9, { aa: -38, ar: 0.94, w: -40, lean: 20, hx: 0.08, fl: 0.46 }, 'out', 1.8, 0.5),
        K(21, {}, 'io', 0.9, 0.8)],
    },
    l2: {
      kind: 'light', startup: 7, active: 3, recovery: 14, dmg: 45, reach: [0.3, 1.55], hitstun: 18, blockstun: 12, push: 0.3,
      chain: { light: 'l3', heavy: 'h', special: 's' }, root: [[2, 0], [9, 0.12]], trail: [0.25, 1],
      keys: [K(4, { aa: -50, ar: 0.78, w: -70, lean: 14, hx: 0.02 }, 'out', 1.6, 0.7),
        K(7, { aa: 28, ar: 1, w: 84, lean: 4, hx: 0.1, fl: 0.46 }, 'in', 3.0, 0.45),
        K(10, { aa: 52, ar: 0.86, w: 128, lean: -2, hx: 0.08, fl: 0.46 }, 'out', 1.8, 0.5),
        K(24, {}, 'io', 0.9, 0.8)],
    },
    l3: {
      kind: 'light', startup: 9, active: 4, recovery: 20, dmg: 70, reach: [0.3, 1.9], hitstun: 24, blockstun: 14, push: 0.75, kd: false,
      chain: { special: 's' }, root: [[5, 0], [11, 0.38]], trail: [0.5, 1], thrust: true,
      keys: [K(5, { aa: -18, ar: 0.42, w: 2, lean: -6, hx: -0.1, fl: 0.36 }, 'out', 1.4, 0.7),
        K(9, { aa: -8, ar: 1, w: -2, lean: 24, hx: 0.24, hy: -0.16, fl: 0.74 }, 'in', 3.4, 0.5),
        K(14, { aa: -10, ar: 1, w: -6, lean: 26, hx: 0.24, hy: -0.17, fl: 0.74 }, 'io', 2, 0.6),
        K(33, {}, 'io', 0.8, 0.85)],
    },
    h: {
      kind: 'heavy', startup: 16, active: 4, recovery: 24, dmg: 120, reach: [0.3, 2.0], hitstun: 28, blockstun: 16, push: 0.7, kd: true,
      chain: { special: 's' }, root: [[11, 0], [18, 0.42]], trail: [0.2, 1], big: true,
      keys: [K(6, { aa: 96, ar: 0.82, w: 150, lean: -8, hx: -0.08, hy: -0.06 }, 'out', 1.3, 0.75),
        K(13, { aa: 112, ar: 0.9, w: 168, lean: -13, hx: -0.1, hy: -0.07 }, 'io', 1, 0.8),
        K(16, { aa: -8, ar: 1, w: -10, lean: 28, hx: 0.3, hy: -0.2, fl: 0.8 }, 'in', 3.4, 0.42),
        K(20, { aa: -36, ar: 0.96, w: -50, lean: 32, hx: 0.3, hy: -0.22, fl: 0.8 }, 'out', 2, 0.5),
        K(30, { aa: -40, ar: 0.93, w: -56, lean: 30, hx: 0.28, hy: -0.2, fl: 0.8 }, 'io', 1, 0.8),
        K(45, {}, 'io', 0.8, 0.85)],
    },
    s: {
      kind: 'special', startup: 12, active: 9, recovery: 26, dmg: 140, reach: [-0.6, 1.4], hitstun: 30, blockstun: 18, push: 0.5, kd: true,
      cost: 50, passThrough: true, root: [[10, 0], [20, 3.0]], trail: [0, 1], big: true, name: 'Crossing Stroke',
      keys: [K(8, { aa: -125, ar: 0.72, w: -165, lean: 32, hy: -0.22, hx: -0.04 }, 'out', 1.4, 0.7),
        K(11, { aa: -125, ar: 0.72, w: -168, lean: 34, hy: -0.24, hx: -0.04 }, 'io', 1, 0.8),
        K(13, { aa: 2, ar: 1, w: 4, lean: 20, hx: 0.3, hy: -0.2, fl: 0.6 }, 'in', 3.8, 0.45),
        K(21, { aa: 38, ar: 0.95, w: 72, lean: 10, hx: 0.12, hy: -0.18, fl: 0.6 }, 'out', 2, 0.55),
        K(32, { aa: 75, ar: 0.82, w: 118, lean: 4, hx: 0.04, hy: -0.16 }, 'io', 1.2, 0.8),
        K(47, {}, 'io', 0.8, 0.85)],
    },
    throw: {
      kind: 'throw', startup: 5, active: 2, recovery: 22, dmg: 100, reach: [0, 0.95], throwLen: 30,
      victim: [[0, 0.62, 0.0, 0], [8, 0.45, 0.4, 40], [15, 0.2, 1.0, 160], [23, 0.9, 0.45, 300], [30, 1.25, 0.0, 450]],
      keys: [K(4, { ba: -5, br: 1, hx: 0.06, lean: 14, aa: -60, ar: 0.6, w: -40 }, 'out', 2, 0.6),
        K(12, { ba: 40, br: 0.55, lean: -12, hx: -0.06, aa: -70, ar: 0.6, w: -50 }, 'io', 1.4, 0.7),
        K(22, { ba: -60, br: 1, lean: 40, hx: 0.16, hy: -0.2, fl: 0.6, aa: -80, ar: 0.7, w: -60 }, 'in', 2.4, 0.5),
        K(34, {}, 'io', 0.9, 0.8)],
    },
  };
}

function mireMoves() {
  return {
    l1: {
      kind: 'light', startup: 8, active: 4, recovery: 14, dmg: 55, reach: [0.3, 1.6], hitstun: 18, blockstun: 13, push: 0.4,
      chain: { light: 'l2', heavy: 'h', special: 's' }, root: [[3, 0], [10, 0.16]], trail: [0.6, 1],
      keys: [K(4, { aa: 10, ar: 0.5, w: 70, lean: 2, hx: -0.06 }, 'out', 1.4, 0.7),
        K(8, { aa: -6, ar: 1, w: 18, lean: 22, hx: 0.12, fl: 0.52 }, 'in', 2.6, 0.5),
        K(12, { aa: -20, ar: 0.95, w: 2, lean: 24, hx: 0.12, fl: 0.52 }, 'out', 1.6, 0.6),
        K(26, {}, 'io', 0.8, 0.85)],
    },
    l2: {
      kind: 'light', startup: 10, active: 4, recovery: 18, dmg: 70, reach: [0.3, 1.75], hitstun: 22, blockstun: 14, push: 0.7,
      chain: { heavy: 'h', special: 's' }, root: [[4, 0], [12, 0.2]], trail: [0.5, 1],
      keys: [K(5, { aa: 60, ar: 0.7, w: 160, lean: -4, hx: -0.04 }, 'out', 1.3, 0.7),
        K(10, { aa: -30, ar: 1, w: -40, lean: 30, hx: 0.16, hy: -0.12, fl: 0.56 }, 'in', 2.8, 0.45),
        K(14, { aa: -55, ar: 0.9, w: -80, lean: 34, hx: 0.16, hy: -0.14, fl: 0.56 }, 'out', 1.6, 0.6),
        K(30, {}, 'io', 0.8, 0.85)],
    },
    h: {
      kind: 'heavy', startup: 22, active: 5, recovery: 28, dmg: 165, reach: [0.4, 2.25], hitstun: 32, blockstun: 18, push: 0.9, kd: true, armor: [5, 21],
      chain: {}, root: [[14, 0], [24, 0.4]], trail: [0.55, 1], big: true, quake: true,
      keys: [K(8, { aa: 100, ar: 0.85, w: 150, lean: -14, hx: -0.12, hy: -0.04 }, 'out', 1, 0.8),
        K(18, { aa: 118, ar: 0.95, w: 176, lean: -20, hx: -0.14, hy: -0.02 }, 'io', 0.9, 0.85),
        K(22, { aa: -40, ar: 1, w: -40, lean: 50, hx: 0.28, hy: -0.32, fl: 0.82 }, 'in', 3.2, 0.42),
        K(27, { aa: -55, ar: 0.95, w: -62, lean: 54, hx: 0.28, hy: -0.34, fl: 0.82 }, 'out', 1.4, 0.7),
        K(40, { aa: -55, ar: 0.95, w: -62, lean: 48, hx: 0.26, hy: -0.32, fl: 0.82 }, 'io', 1, 0.8),
        K(56, {}, 'io', 0.7, 0.9)],
    },
    s: {
      kind: 'special', startup: 20, active: 3, recovery: 30, dmg: 115, reach: [0.4, 1.6], hitstun: 30, blockstun: 18, push: 0.6, kd: true,
      cost: 50, wave: { speed: 7.5, life: 50, dmg: 115 }, root: [[10, 0], [20, 0.1]], trail: [0.55, 1], big: true, name: 'Stone Wave', quake: true,
      keys: [K(10, { aa: 110, ar: 0.95, w: 170, lean: -16, hx: -0.12 }, 'out', 1.1, 0.8),
        K(16, { aa: 115, ar: 1, w: 178, lean: -18, hx: -0.12 }, 'io', 1, 0.8),
        K(20, { aa: -62, ar: 1, w: -70, lean: 56, hx: 0.2, hy: -0.36, fl: 0.7 }, 'in', 3.4, 0.45),
        K(36, { aa: -62, ar: 1, w: -72, lean: 54, hx: 0.2, hy: -0.36, fl: 0.7 }, 'io', 1, 0.8),
        K(52, {}, 'io', 0.7, 0.9)],
    },
    throw: {
      kind: 'throw', startup: 6, active: 2, recovery: 26, dmg: 130, reach: [0, 1.0], throwLen: 38,
      victim: [[0, 0.7, 0.0, 0], [10, 0.55, 0.9, -20], [20, 0.5, 1.5, -40], [28, 0.95, 0.6, 60], [33, 1.15, 0.0, 90], [38, 1.2, 0.0, 90]],
      keys: [K(5, { ba: 0, br: 1, hx: 0.08, lean: 16, aa: 40, ar: 0.7, w: 100 }, 'out', 2, 0.6),
        K(18, { ba: 80, br: 1, lean: -14, hy: -0.06, aa: 60, ar: 0.7, w: 120 }, 'io', 1.2, 0.75),
        K(30, { ba: -40, br: 1, lean: 50, hx: 0.2, hy: -0.32, fl: 0.7, aa: -30, ar: 0.8, w: 40 }, 'in', 2.6, 0.5),
        K(44, {}, 'io', 0.8, 0.85)],
    },
  };
}

function wrenMoves() {
  return {
    l1: {
      kind: 'light', startup: 4, active: 2, recovery: 10, dmg: 32, reach: [0.25, 1.3], hitstun: 15, blockstun: 11, push: 0.2,
      chain: { light: 'l2', heavy: 'h', special: 's' }, root: [[1, 0], [6, 0.12]], trail: [0.2, 1],
      keys: [K(2, { aa: 10, ar: 0.6, w: 90, lean: 12 }, 'out', 2, 0.7),
        K(4, { aa: -12, ar: 1, w: -10, lean: 22, hx: 0.06, fl: 0.4 }, 'in', 3.6, 0.45),
        K(7, { aa: -40, ar: 0.9, w: -60, lean: 22, hx: 0.06, fl: 0.4 }, 'out', 2, 0.55),
        K(17, {}, 'io', 1.2, 0.75)],
    },
    l2: {
      kind: 'light', startup: 5, active: 2, recovery: 11, dmg: 32, reach: [0.25, 1.3], hitstun: 15, blockstun: 11, push: 0.2,
      chain: { light: 'l3', heavy: 'h', special: 's' }, root: [[1, 0], [7, 0.12]], trail: [0.2, 1], off: true,
      keys: [K(2, { ba: 100, br: 0.8, w2: 150, lean: 12, aa: -50, ar: 0.7, w: -40 }, 'out', 2, 0.7),
        K(5, { ba: -8, br: 1, w2: 0, lean: 24, hx: 0.08, fl: 0.42, aa: -60, ar: 0.6 }, 'in', 3.6, 0.45),
        K(8, { ba: -40, br: 0.9, w2: -55, lean: 24, hx: 0.08, fl: 0.42, aa: -60, ar: 0.6 }, 'out', 2, 0.55),
        K(19, {}, 'io', 1.2, 0.75)],
    },
    l3: {
      kind: 'light', startup: 6, active: 3, recovery: 12, dmg: 36, reach: [0.25, 1.4], hitstun: 17, blockstun: 12, push: 0.25,
      chain: { light: 'l4', heavy: 'h', special: 's' }, root: [[2, 0], [8, 0.16]], trail: [0.2, 1],
      keys: [K(3, { aa: -60, ar: 0.7, w: -80, lean: 26, hy: -0.08 }, 'out', 2, 0.7),
        K(6, { aa: 35, ar: 1, w: 95, lean: 8, hx: 0.1, fl: 0.44 }, 'in', 3.6, 0.45),
        K(9, { aa: 60, ar: 0.9, w: 135, lean: 2, hx: 0.1, fl: 0.44 }, 'out', 2, 0.55),
        K(20, {}, 'io', 1.2, 0.75)],
    },
    l4: {
      kind: 'light', startup: 8, active: 3, recovery: 18, dmg: 55, reach: [0.25, 1.6], hitstun: 24, blockstun: 13, push: 0.8, kd: true,
      chain: { special: 's' }, root: [[3, 0], [11, 0.42]], trail: [0.1, 1], off: true, both: true,
      keys: [K(4, { aa: 100, ar: 0.8, w: 150, ba: 110, br: 0.8, w2: 160, lean: -6, hx: -0.06, hy: -0.04 }, 'out', 1.8, 0.7),
        K(8, { aa: -30, ar: 1, w: -30, ba: -20, br: 1, w2: -20, lean: 34, hx: 0.24, hy: -0.2, fl: 0.7 }, 'in', 3.6, 0.45),
        K(12, { aa: -55, ar: 0.9, w: -70, ba: -50, br: 0.9, w2: -70, lean: 36, hx: 0.24, hy: -0.22, fl: 0.7 }, 'out', 2, 0.55),
        K(29, {}, 'io', 1, 0.8)],
    },
    h: {
      kind: 'heavy', startup: 12, active: 8, recovery: 20, dmg: 52, hits: 2, hitEvery: 5, reach: [0.25, 1.75], hitstun: 26, blockstun: 14, push: 0.6, kd: true,
      chain: { special: 's' }, root: [[8, 0], [18, 0.6]], trail: [0, 1], both: true, big: true, off: true,
      keys: [K(6, { aa: 120, ar: 0.8, w: 160, ba: -120, br: 0.8, w2: -160, lean: -8, hy: -0.04, hx: -0.06 }, 'out', 1.6, 0.7),
        K(10, { aa: 130, ar: 0.85, w: 175, ba: -130, br: 0.85, w2: -170, lean: -10, hy: -0.06 }, 'io', 1.2, 0.8),
        K(13, { aa: -20, ar: 1, w: -20, ba: 60, br: 1, w2: 80, lean: 28, hx: 0.22, hy: -0.18, fl: 0.66 }, 'in', 3.6, 0.45),
        K(17, { aa: -80, ar: 0.9, w: -110, ba: 10, br: 1, w2: 5, lean: 32, hx: 0.26, hy: -0.2, fl: 0.66 }, 'io', 3, 0.5),
        K(22, { aa: -70, ar: 0.85, w: -100, ba: -40, br: 0.9, w2: -60, lean: 30, hx: 0.24, hy: -0.2, fl: 0.66 }, 'out', 1.6, 0.6),
        K(40, {}, 'io', 1, 0.8)],
    },
    s: {
      kind: 'special', startup: 14, active: 8, recovery: 18, dmg: 120, reach: [0.0, 1.3], hitstun: 30, blockstun: 16, push: 0.6, kd: true,
      cost: 50, invuln: [3, 15], air: [[4, 0], [10, 0.95], [16, 0.75], [22, 0]], root: [[4, 0], [22, 2.6]], trail: [0, 1], both: true, big: true, name: 'Swallow Dive', off: true,
      keys: [K(4, { aa: -30, ar: 0.6, w: -40, ba: -40, br: 0.6, w2: -50, lean: 40, hy: -0.3 }, 'out', 1.8, 0.7),
        K(10, { aa: 140, ar: 0.95, w: 170, ba: 150, br: 0.95, w2: 175, lean: -20, hy: 0.0, fl: 0.2, fr: -0.1 }, 'out', 2.4, 0.6),
        K(16, { aa: -40, ar: 1, w: -50, ba: -30, br: 1, w2: -40, lean: 50, hy: -0.05, fl: 0.25, fr: -0.15 }, 'in', 3.6, 0.45),
        K(22, { aa: -70, ar: 0.9, w: -100, ba: -60, br: 0.9, w2: -90, lean: 46, hy: -0.32, fl: 0.6 }, 'out', 2, 0.55),
        K(40, {}, 'io', 1, 0.8)],
    },
    throw: {
      kind: 'throw', startup: 4, active: 2, recovery: 20, dmg: 80, reach: [0, 0.9], throwLen: 26,
      victim: [[0, 0.55, 0.0, 0], [8, 0.7, 0.3, 50], [16, 1.0, 0.4, 90], [22, 1.25, 0.1, 90], [26, 1.3, 0.0, 90]],
      keys: [K(3, { ba: -5, br: 1, hx: 0.06, lean: 16 }, 'out', 2.4, 0.6),
        K(12, { ba: -30, br: 1, lean: 30, hy: -0.28, hx: 0.12, fl: 0.6 }, 'io', 1.6, 0.7),
        K(20, { ba: 30, br: 0.9, lean: 20, hy: -0.2, hx: 0.16, fl: 0.6 }, 'in', 2, 0.6),
        K(30, {}, 'io', 1, 0.8)],
    },
  };
}

function hollowMoves() {
  return {
    l1: {
      kind: 'light', startup: 8, active: 3, recovery: 14, dmg: 50, reach: [0.6, 2.15], hitstun: 18, blockstun: 12, push: 0.35,
      chain: { light: 'l2', heavy: 'h', special: 's' }, root: [[3, 0], [10, 0.18]], trail: [0.7, 1], thrust: true,
      keys: [K(4, { aa: -40, ar: 0.45, w: 6, lean: 0, hx: -0.1 }, 'out', 1.5, 0.7),
        K(8, { aa: -16, ar: 1, w: 0, lean: 18, hx: 0.12, fl: 0.56 }, 'in', 3.2, 0.48),
        K(12, { aa: -16, ar: 1, w: -2, lean: 20, hx: 0.12, fl: 0.56 }, 'io', 1.8, 0.6),
        K(26, {}, 'io', 0.9, 0.8)],
    },
    l2: {
      kind: 'light', startup: 10, active: 4, recovery: 16, dmg: 60, reach: [0.5, 2.2], hitstun: 22, blockstun: 13, push: 0.6,
      chain: { heavy: 'h', special: 's' }, root: [[4, 0], [12, 0.2]], trail: [0.5, 1],
      keys: [K(5, { aa: -70, ar: 0.7, w: -60, lean: 14 }, 'out', 1.5, 0.7),
        K(10, { aa: 20, ar: 1, w: 50, lean: 6, hx: 0.12, fl: 0.56 }, 'in', 3.2, 0.45),
        K(14, { aa: 40, ar: 0.9, w: 95, lean: 0, hx: 0.12, fl: 0.56 }, 'out', 1.8, 0.55),
        K(30, {}, 'io', 0.9, 0.8)],
    },
    h: {
      kind: 'heavy', startup: 18, active: 5, recovery: 26, dmg: 135, reach: [0.4, 2.45], hitstun: 30, blockstun: 16, push: 0.8, kd: true,
      chain: { special: 's' }, root: [[12, 0], [20, 0.36]], trail: [0.45, 1], big: true,
      keys: [K(7, { aa: 95, ar: 0.8, w: 140, lean: -10, hx: -0.1 }, 'out', 1.2, 0.75),
        K(15, { aa: 110, ar: 0.9, w: 170, lean: -14, hx: -0.12 }, 'io', 1, 0.8),
        K(18, { aa: -10, ar: 1, w: -10, lean: 30, hx: 0.26, hy: -0.2, fl: 0.78 }, 'in', 3.2, 0.42),
        K(23, { aa: -50, ar: 0.95, w: -60, lean: 36, hx: 0.26, hy: -0.22, fl: 0.78 }, 'out', 1.8, 0.55),
        K(32, { aa: -52, ar: 0.95, w: -62, lean: 32, hx: 0.24, hy: -0.2, fl: 0.78 }, 'io', 1, 0.8),
        K(46, {}, 'io', 0.8, 0.85)],
    },
    s: {
      kind: 'special', startup: 16, active: 6, recovery: 26, dmg: 100, reach: [0.6, 3.9], hitstun: 26, blockstun: 16, push: 0.6, kd: false,
      cost: 50, lash: true, root: [[6, 0], [16, 0.25]], trail: [0.3, 1], big: true, name: 'Ink Lash',
      keys: [K(8, { aa: 60, ar: 0.7, w: 120, lean: -10, hx: -0.12 }, 'out', 1.4, 0.75),
        K(14, { aa: 80, ar: 0.8, w: 150, lean: -14, hx: -0.14 }, 'io', 1, 0.8),
        K(17, { aa: -4, ar: 1, w: 2, lean: 26, hx: 0.18, hy: -0.14, fl: 0.7 }, 'in', 3.6, 0.42),
        K(24, { aa: -10, ar: 1, w: -8, lean: 28, hx: 0.18, hy: -0.16, fl: 0.7 }, 'io', 1.6, 0.6),
        K(42, {}, 'io', 0.8, 0.85)],
    },
    throw: {
      kind: 'throw', startup: 6, active: 2, recovery: 24, dmg: 100, reach: [0, 1.0], throwLen: 32,
      victim: [[0, 0.65, 0.0, 0], [10, 0.4, 0.6, 40], [18, -0.1, 1.0, 150], [26, -0.8, 0.4, 300], [32, -1.1, 0.0, 450]],
      flip: true,
      keys: [K(5, { ba: 0, br: 1, hx: 0.08, lean: 14 }, 'out', 2, 0.6),
        K(16, { ba: 110, br: 0.9, lean: -22, hx: -0.06 }, 'io', 1.4, 0.7),
        K(26, { ba: 160, br: 0.9, lean: -30, hx: -0.12, hy: -0.1 }, 'in', 2.2, 0.6),
        K(38, {}, 'io', 0.9, 0.8)],
    },
  };
}

// ---------------------------------------------------------------- fighters
export const FIGHTERS = {
  reed: {
    id: 'reed', name: 'Reed', title: 'the Straight Line', hp: 1000, walk: 1.9, back: 1.45, dash: [1.5, 16], backdash: [1.3, 18],
    rhythm: 1.0, half: 0.26, body: BODIES.reed, weapon: WEAPONS.reed, stance: STANCE.reed, moves: reedMoves(),
    blurb: 'Balanced blade. Clean lines, a crossing dash.',
  },
  mire: {
    id: 'mire', name: 'Mire', title: 'the Inkstone', hp: 1220, walk: 1.35, back: 1.1, dash: [1.15, 20], backdash: [1.0, 22],
    rhythm: 1.35, half: 0.33, body: BODIES.mire, weapon: WEAPONS.mire, stance: STANCE.mire, moves: mireMoves(),
    blurb: 'Huge and slow. Swings through hits, splits the floor.',
  },
  wren: {
    id: 'wren', name: 'Wren', title: 'the Twin Fans', hp: 860, walk: 2.4, back: 1.9, dash: [2.1, 14], backdash: [1.8, 16],
    rhythm: 0.78, half: 0.22, body: BODIES.wren, weapon: WEAPONS.wren, stance: STANCE.wren, moves: wrenMoves(),
    blurb: 'Fast and fragile. Long chains, a diving leap.',
  },
  hollow: {
    id: 'hollow', name: 'Hollow', title: 'the Unfinished', hp: 1100, walk: 1.7, back: 1.35, dash: [1.5, 18], backdash: [1.4, 18],
    rhythm: 1.05, half: 0.26, body: BODIES.hollow, weapon: WEAPONS.hollow, stance: STANCE.hollow, moves: hollowMoves(),
    blurb: 'The rival. A brush as long as a spear.',
  },
};

export const PLAYABLE = ['wren', 'reed', 'mire'];

export const STAGES = [
  { id: 'bamboo', name: 'Bamboo Hollow', seed: 11 },
  { id: 'pine', name: 'Pine Ridge', seed: 23 },
  { id: 'scroll', name: 'The Unfinished Scroll', seed: 37 },
];

// Convert authored degrees to radians and fill every pose with the stance defaults.
function finalize() {
  const D = Math.PI / 180;
  for (const id in FIGHTERS) {
    const F = FIGHTERS[id];
    const st = {};
    for (const k of POSE_KEYS) st[k] = ANGLE_KEYS.has(k) ? F.stance[k] * D : F.stance[k];
    F.pose = st;
    for (const mid in F.moves) {
      const m = F.moves[mid];
      m.id = mid;
      for (const key of m.keys) {
        const p = {};
        for (const k of POSE_KEYS) {
          const v = key.p[k];
          p[k] = v === undefined ? st[k] : ANGLE_KEYS.has(k) ? v * D : v;
        }
        key.pose = p;
      }
      m.total = m.startup + m.active + m.recovery;
      if (m.kind === 'throw') m.total = m.startup + m.active + m.recovery;
    }
  }
}
finalize();
