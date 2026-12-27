// Shared constants: the page, the palette and every unit's numbers.

export const TICK = 1 / 60;

// The open book: one page is 16 wide (x) and 22 deep (z). The spine runs along z at x = 0.
export const PAGE_W = 16;
export const PAGE_H = 22;
// Where soldiers may stand: inside the inked borders of both pages.
export const FIELD = { minX: -14.9, maxX: 14.9, minZ: -9.7, maxZ: 9.7 };

export const PAL = {
  parchment: '#ead9b0',
  vellum: '#f4e9cc',
  foxing: '#c9ae7e',
  ink: '#2b1e14',
  lapis: '#1e4fa3',
  lapisDeep: '#13306b',
  azurite: '#5b86d6',
  vermilion: '#c2361f',
  vermDeep: '#7a1c10',
  gold: '#d9a93a',
  goldHi: '#f7da7c',
  goldLo: '#8a6418',
  malachite: '#6e9a55',
  malachiteDeep: '#3f6338',
  walnut: '#1c130c',
  umber: '#5a3a22',
};

export const T_INF = 0, T_ARCH = 1, T_CAV = 2, T_CREW = 3;
export const TYPE_NAMES = ['Spears', 'Bows', 'Knights', 'Engines'];

// Per soldier numbers. Speeds are page units per second.
export const UNIT = [
  { // spearmen with shields
    hp: 10, march: 1.3, run: 2.1, dmg: 0.62, atk: 1.05, reach: 0.44, radius: 0.16, mass: 1.0,
    engage: 1.5, spacing: 0.38, ranks: 4, height: 0.52,
  },
  { // archers
    hp: 7, march: 1.4, run: 2.2, dmg: 0.34, atk: 1.2, reach: 0.4, radius: 0.15, mass: 0.8,
    engage: 0.9, spacing: 0.4, ranks: 3, height: 0.5,
    range: 10.5, reload: 2.9, arrowDmg: 1.3,
  },
  { // knights
    hp: 15, march: 2.2, run: 4.3, dmg: 0.95, atk: 1.0, reach: 0.58, radius: 0.25, mass: 2.6,
    engage: 1.3, spacing: 0.58, ranks: 3, height: 0.78, impact: 4.5,
  },
  { // engine crew
    hp: 8, march: 0.85, run: 1.5, dmg: 0.5, atk: 1.2, reach: 0.4, radius: 0.15, mass: 0.9,
    engage: 1.0, spacing: 0.42, ranks: 2, height: 0.5,
  },
];

// Melee damage multiplier [attacker][defender].
export const MELEE = [
  [1.0, 1.45, 2.1, 1.6],
  [0.6, 0.9, 0.5, 1.0],
  [0.75, 2.8, 1.0, 3.0],
  [0.6, 0.8, 0.5, 1.0],
];
// Arrow damage multiplier by defender type.
export const ARROW_VS = [1.0, 1.15, 0.7, 1.25];
// Trebuchet stone multiplier by defender type.
export const STONE_VS = [1.5, 1.3, 0.55, 1.0];

export const ENGINE = { range: 21, minRange: 4, reload: 7.5, flight: 2.4, splash: 1.25, dmg: 13, speed: 0.75 };

export const TEAM_PLAYER = 0, TEAM_ENEMY = 1;
// Which way each side calls forward along x.
export const FORWARD = [1, -1];

export const MAX_SOLDIERS = 1100;
export const MAX_ARROWS = 520;
