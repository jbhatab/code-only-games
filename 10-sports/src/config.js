// Court, physics and rule constants. The hoop is at the origin, the court runs toward +Z.
export const DT = 1 / 60;
export const G = 9.81;

export const RIM = { x: 0, y: 3.05, z: 0, r: 0.2286, tube: 0.011 };
export const BALL_R = 0.121;
export const BOARD = { z: -0.375, w: 1.83, h: 1.07, bottom: 2.9, thick: 0.05 };
export const BASELINE_Z = -1.6;
export const COURT = { minX: -7.2, maxX: 7.2, minZ: -1.6, maxZ: 9.6 };
export const WALL = { minX: -7.9, maxX: 7.9, minZ: -2.6, maxZ: 10.6 };
export const ARC_R = 6.0;          // beyond this from the rim a make is worth 2
export const ARC_CORNER_X = 5.4;   // straight corner lines
export const LANE_W = 4.9;
export const FT_Z = 4.2;
export const CHECK_Z = 7.3;
export const WIN_SCORE = 11;
export const SHOT_CLOCK = 14;

export function arcDist(x, z) {
  // distance from the rim on the floor, used for the 2 point line (with straight corners)
  return Math.hypot(x, z);
}
export function beyondArc(x, z) {
  if (z < 1.2) return Math.abs(x) > ARC_CORNER_X;
  return Math.hypot(x, z) > ARC_R;
}

// The opponents (and the player). Builds match blender/bodies.py.
export const ATHLETES = {
  ace: {
    name: 'YOU', full: 'ACE', body: 'ace', num: 7,
    speed: 5.7, accel: 30, jump: 1.0, shoot: 1.0, handle: 1.0, reach: 1.0, mass: 1.0, dunk: 1.0,
    colors: { skin: 0x8a5a3c, jersey: 0x1fa3a3, jersey2: 0xfff1d6, shorts: 0x1b1530, trim: 0xffd23f, shoe: 0xfff1d6, shoe2: 0xf2545b, sock: 0xfff1d6, hair: 0x1b1530 },
  },
  flicker: {
    name: 'FLICKER', full: 'FLICKER', body: 'flicker', num: 1, tier: 1,
    blurb: 'Quick hands. Lives on the crossover.',
    speed: 6.2, accel: 36, jump: 0.92, shoot: 0.9, handle: 1.15, reach: 0.9, mass: 0.85, dunk: 0.75,
    colors: { skin: 0xc58a5e, jersey: 0xffd23f, jersey2: 0x5b3a8c, shorts: 0x5b3a8c, trim: 0xffd23f, shoe: 0x5b3a8c, shoe2: 0xffd23f, sock: 0xffd23f, hair: 0x2a1a14 },
    ai: { reaction: 0.3, gap: 1.15, steal: 0.55, block: 0.2, drive: 0.45, three: 0.3, cross: 0.8, stepback: 0.45, aimErr: 0.12, ankle: 0.6, jumpTiming: 0.09 },
  },
  mason: {
    name: 'MASON', full: 'MASON', body: 'mason', num: 44, tier: 2,
    blurb: 'Bully ball. Walls off the paint.',
    speed: 5.0, accel: 24, jump: 1.05, shoot: 0.85, handle: 0.85, reach: 1.05, mass: 1.45, dunk: 1.3,
    colors: { skin: 0x5e3b29, jersey: 0xf2545b, jersey2: 0x1b1530, shorts: 0xf2545b, trim: 0x1b1530, shoe: 0x1b1530, shoe2: 0xf2545b, sock: 0x1b1530, hair: 0x1b1530 },
    ai: { reaction: 0.15, gap: 1.3, steal: 0.3, block: 0.8, drive: 0.95, three: 0.12, cross: 0.3, stepback: 0.15, aimErr: 0.032, ankle: 0.3, jumpTiming: 0.05 },
  },
  wire: {
    name: 'WIRE', full: 'WIRE', body: 'wire', num: 11, tier: 3,
    blurb: 'Long arms. Shoots over everyone.',
    speed: 5.6, accel: 30, jump: 1.1, shoot: 1.12, handle: 1.0, reach: 1.15, mass: 0.95, dunk: 1.15,
    colors: { skin: 0x9b6a47, jersey: 0xfff1d6, jersey2: 0xb83b7e, shorts: 0xb83b7e, trim: 0xfff1d6, shoe: 0xb83b7e, shoe2: 0xfff1d6, sock: 0xfff1d6, hair: 0x1b1530 },
    ai: { reaction: 0.13, gap: 1.25, steal: 0.4, block: 0.85, drive: 0.55, three: 0.55, cross: 0.55, stepback: 0.6, aimErr: 0.042, ankle: 0.2, jumpTiming: 0.04 },
  },
};
export const LADDER = ['flicker', 'mason', 'wire'];
