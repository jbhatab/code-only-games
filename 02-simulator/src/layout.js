// Where everything stands on the stall, in world units. y is up, customers sit toward -z, the cook stands at +z.
// The stall is compact (about four units wide) so it reads well on a phone held upright, and the wide
// screens simply see more of the rainy street on either side.

export const WS = 1.0;            // the cook's work surface
export const LEDGE_Y = 1.3;       // the customers' counter ledge
export const LEDGE_Z = -0.47;     // where served bowls sit
export const SEAT_Z = -1.12;
export const SEATS_X = [-1.8, -1.08, -0.36, 0.36, 1.08, 1.8];
export const STREET_Z = -2.25;
export const QUEUE = [[-2.75, -2.45], [-3.35, -2.6], [-3.95, -2.75], [-4.55, -2.9]];

export const COUNTER = { x0: -1.98, x1: 1.98, z0: -0.22, z1: 1.8 };

export const BOIL = { x: -1.2, z: 0.12, r: 0.56, waterY: WS + 0.27 };
export const BASKET_R = 0.16;
export const BASKET_H = 0.3;
export function basketSlots(n) {
  return n >= 3 ? [[-0.24, 0.12], [0.24, 0.12], [0, -0.24]] : [[-0.22, 0.02], [0.22, 0.02]];
}
export const NOODLE_BOX = { x: -1.36, z: 1.46, w: 0.7, d: 0.42 };
export const BUCKET = { x: -1.62, z: 0.86, r: 0.19 };

export const BOWL_Z = 0.84;
export function bowlSpots(n) { return n >= 4 ? [-1.0, -0.34, 0.32, 0.98] : [-0.7, 0.0, 0.7]; }
export const BOWL_R = 0.27;       // rim radius
export const BOWL_H = 0.2;        // inner depth

export const POTS = [
  { x: 0.5, z: 0.1, r: 0.37, type: 'gold' },
  { x: 1.4, z: 0.1, r: 0.37, type: 'dark' },
];
export const POT_LIQUID = WS + 0.3;

export const BOARD = { x: 0.0, z: 1.46, w: 0.84, d: 0.48 };
export const STALK = { x0: -0.34, x1: 0.04, z: 1.38 };   // scallion lies along x
export const ROLL = { x0: 0.12, x1: 0.36, z: 1.4 };      // pork roll lies along x
export const PILE = { x: -0.18, z: 1.6 };
export const SLICES = { x: 0.24, z: 1.61 };

export const TRAY = { x: 1.3, z: 1.46, w: 0.82, d: 0.52 };
export const TRAY_ITEMS = {
  egg: { x: 1.1, z: 1.33 },
  fishcake: { x: 1.5, z: 1.33 },
  nori: { x: 1.1, z: 1.58 },
  chili: { x: 1.52, z: 1.58 },
};
export const KETTLE = { x: 1.64, z: 0.86 };

export const HOLD_Y = WS + 0.36;  // height things float at while carried

// Where a topping sits on the broth of a bowl, relative to the bowl centre, as [x, z, yaw].
export const TOPPING_SPOTS = {
  egg: [[0.1, 0.05, 0.4], [0.15, -0.06, 1.2]],
  pork: [[-0.1, -0.06, -0.3], [-0.04, -0.12, 0.5]],
  fishcake: [[0.05, 0.13, 0.2], [-0.07, 0.14, -0.4]],
  nori: [[-0.02, -0.17, 0], [0.09, -0.16, 0.25]],
};
