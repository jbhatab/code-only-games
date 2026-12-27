// The floor plan of the Saltglass Hotel. Metres. x runs east, z runs south (the sea is south).
// Every room is an axis aligned rectangle of interior floor. Walls are the 0.25 m gaps between rooms.

export const CELL = 0.25;
export const SIZE_X = 63;
export const SIZE_Z = 35;

// floor: marble | wood | carpet | parquet | tile | concrete
// wall: damask | panel | stripe | plaster | tile | brick
export const ROOMS = [
  { id: 'lobby', name: 'Lobby', r: [17, 1, 33, 14], h: 6.0, floor: 'marble', wall: 'damask', wains: 1.1, tint: [0.86, 0.95, 0.88] },
  { id: 'office', name: 'Front Office', r: [9.5, 1, 16.75, 7.75], h: 3.2, floor: 'wood', wall: 'stripe', wains: 0.9, tint: [1.0, 0.95, 0.85] },
  { id: 'manager', name: "Manager's Office", r: [1, 1, 9.25, 7.75], h: 3.4, floor: 'carpet', wall: 'panel', wains: 0, tint: [0.7, 0.9, 0.75], carpet: 1 },
  { id: 'cloak', name: 'Cloakroom', r: [9.5, 8, 16.75, 14], h: 3.0, floor: 'wood', wall: 'stripe', wains: 0.9, tint: [0.9, 0.85, 0.8] },
  { id: 'writing', name: 'Writing Room', r: [1, 8, 9.25, 14], h: 3.4, floor: 'carpet', wall: 'panel', wains: 0, tint: [0.8, 0.75, 0.9], carpet: 2 },
  { id: 'lounge', name: 'Lounge', r: [33.25, 1, 45, 14], h: 4.2, floor: 'carpet', wall: 'damask', wains: 1.0, tint: [0.95, 0.82, 0.8], carpet: 1 },
  { id: 'phone', name: 'Telephone Room', r: [45.25, 1, 52, 7], h: 3.0, floor: 'wood', wall: 'stripe', wains: 0.9, tint: [0.85, 0.9, 1.0] },
  { id: 'porters', name: "Porters' Room", r: [45.25, 7.25, 52, 14], h: 3.0, floor: 'wood', wall: 'plaster', wains: 0, tint: [0.85, 0.85, 0.8] },
  { id: 'gallery', name: 'Gallery', r: [1, 14.25, 52, 17], h: 3.4, floor: 'wood', wall: 'damask', wains: 1.0, tint: [1.0, 1.0, 1.0], runner: true },
  { id: 'suite5', name: 'Suite 5', r: [1, 17.25, 7.25, 26], h: 3.2, floor: 'carpet', wall: 'damask', wains: 0.9, tint: [0.9, 0.85, 1.0], carpet: 2 },
  { id: 'bath5', name: 'Suite 5 Bath', r: [1, 26.25, 7.25, 31], h: 3.2, floor: 'tile', wall: 'tile', wains: 0, tint: [0.9, 0.95, 0.95] },
  { id: 'suite6', name: 'Suite 6', r: [7.5, 17.25, 13.75, 31], h: 3.2, floor: 'carpet', wall: 'stripe', wains: 0.9, tint: [1.0, 0.9, 0.85], carpet: 0 },
  { id: 'suite7', name: 'Suite 7', r: [14, 17.25, 20.25, 26], h: 3.2, floor: 'carpet', wall: 'damask', wains: 0.9, tint: [0.8, 0.95, 1.0], carpet: 1 },
  { id: 'bath7', name: 'Suite 7 Bath', r: [14, 26.25, 20.25, 31], h: 3.2, floor: 'tile', wall: 'tile', wains: 0, tint: [0.95, 0.95, 0.9] },
  { id: 'ballroom', name: 'Ballroom', r: [20.5, 17.25, 38, 33], h: 6.5, floor: 'parquet', wall: 'damask', wains: 1.2, tint: [1.0, 0.9, 0.8] },
  { id: 'dining', name: 'Dining Room', r: [38.25, 17.25, 52, 30], h: 4.5, floor: 'carpet', wall: 'damask', wains: 1.0, tint: [0.85, 1.0, 0.9], carpet: 0 },
  { id: 'service', name: 'Service Passage', r: [52.25, 1, 55, 30], h: 3.0, floor: 'tile', wall: 'tile', wains: 0, tint: [0.85, 0.95, 0.85] },
  { id: 'laundry', name: 'Laundry', r: [55.25, 1, 62, 8], h: 3.0, floor: 'tile', wall: 'tile', wains: 0, tint: [0.95, 0.95, 1.0] },
  { id: 'boiler', name: 'Boiler Room', r: [55.25, 8.25, 62, 17], h: 3.6, floor: 'concrete', wall: 'brick', wains: 0, tint: [1.0, 0.9, 0.85] },
  { id: 'kitchen', name: 'Kitchen', r: [55.25, 17.25, 62, 30], h: 3.4, floor: 'tile', wall: 'tile', wains: 0, tint: [1.0, 1.0, 0.95] },
];

// Doors. at = centre of the opening, w = width, dir = 'x' when you walk through it along x (wall at constant x).
// type: single | double | arch. lock: key id, 'bar' (opens only from side b), 'front' (the exit), or null.
// hinge: 0 or 1 picks which jamb holds the hinge. swing: +1 or -1 picks the side the leaf opens into.
export const DOORS = [
  { id: 'front', at: [25, 0.875], w: 2.4, dir: 'z', type: 'double', lock: 'front', h: 3.2 },
  { id: 'd_office', at: [16.875, 4.5], w: 1.0, dir: 'x', type: 'single', lock: null, hinge: 0, swing: -1 },
  { id: 'd_manager', at: [9.375, 4], w: 1.0, dir: 'x', type: 'single', lock: 'manager', hinge: 0, swing: -1 },
  { id: 'd_cloak', at: [16.875, 11], w: 1.0, dir: 'x', type: 'single', lock: null, hinge: 1, swing: -1 },
  { id: 'arch', at: [25, 14.125], w: 6.0, dir: 'z', type: 'arch', lock: null, h: 3.2 },
  { id: 'd_lounge', at: [33.125, 6.5], w: 1.0, dir: 'x', type: 'single', lock: null, hinge: 0, swing: 1 },
  { id: 'd_lounge_g', at: [40.5, 14.125], w: 1.0, dir: 'z', type: 'single', lock: null, hinge: 0, swing: -1 },
  { id: 'd_phone', at: [45.125, 3.5], w: 1.0, dir: 'x', type: 'single', lock: null, hinge: 1, swing: 1 },
  { id: 'd_porters', at: [48.5, 14.125], w: 1.0, dir: 'z', type: 'single', lock: null, hinge: 1, swing: -1 },
  { id: 'd_writing', at: [4.5, 14.125], w: 1.0, dir: 'z', type: 'single', lock: null, hinge: 0, swing: -1 },
  { id: 'd_s5', at: [5.5, 17.125], w: 1.0, dir: 'z', type: 'single', lock: null, hinge: 1, swing: 1 },
  { id: 'd_s5b', at: [2.5, 26.125], w: 1.0, dir: 'z', type: 'single', lock: null, hinge: 0, swing: 1 },
  { id: 'd_s6', at: [11.5, 17.125], w: 1.0, dir: 'z', type: 'single', lock: null, hinge: 0, swing: 1 },
  { id: 'd_s7', at: [18.5, 17.125], w: 1.0, dir: 'z', type: 'single', lock: 'suite7', hinge: 1, swing: 1 },
  { id: 'd_s7b', at: [15.5, 26.125], w: 1.0, dir: 'z', type: 'single', lock: null, hinge: 0, swing: 1 },
  { id: 'd_ball', at: [29, 17.125], w: 2.0, dir: 'z', type: 'double', lock: 'ballroom', h: 2.8 },
  { id: 'd_ball_din', at: [38.125, 24.5], w: 1.0, dir: 'x', type: 'single', lock: 'bar', bar: 'ballroom', hinge: 0, swing: 1 },
  { id: 'd_dining', at: [45, 17.125], w: 2.0, dir: 'z', type: 'double', lock: null, h: 2.8 },
  { id: 'd_staff', at: [52.125, 15.5], w: 1.0, dir: 'x', type: 'single', lock: 'staff', hinge: 0, swing: 1 },
  { id: 'd_din_srv', at: [52.125, 22.5], w: 1.0, dir: 'x', type: 'single', lock: 'bar', bar: 'service', hinge: 1, swing: -1 },
  { id: 'd_laundry', at: [55.125, 4.5], w: 1.0, dir: 'x', type: 'single', lock: null, hinge: 0, swing: 1 },
  { id: 'd_boiler', at: [55.125, 12.5], w: 1.0, dir: 'x', type: 'single', lock: null, hinge: 1, swing: 1 },
  { id: 'd_kitchen', at: [55.125, 21.5], w: 1.0, dir: 'x', type: 'single', lock: null, hinge: 0, swing: 1 },
];

// Exterior windows. wall: n | s | w | e, from..to along the wall, sill and top heights. frosted = bathroom glass.
export const WINDOWS = [
  { room: 'lobby', wall: 'n', from: 19.5, to: 21.5, sill: 1.1, top: 4.9 },
  { room: 'lobby', wall: 'n', from: 28.5, to: 30.5, sill: 1.1, top: 4.9 },
  { room: 'office', wall: 'n', from: 12, to: 13.5, sill: 1.0, top: 2.7 },
  { room: 'manager', wall: 'n', from: 3, to: 4.5, sill: 0.9, top: 2.9 },
  { room: 'writing', wall: 'w', from: 10, to: 11.5, sill: 0.9, top: 2.9 },
  { room: 'lounge', wall: 'n', from: 35, to: 36.5, sill: 0.8, top: 3.5 },
  { room: 'lounge', wall: 'n', from: 38.5, to: 40, sill: 0.8, top: 3.5 },
  { room: 'lounge', wall: 'n', from: 41.5, to: 43, sill: 0.8, top: 3.5 },
  { room: 'phone', wall: 'n', from: 47.5, to: 49, sill: 1.0, top: 2.6 },
  { room: 'gallery', wall: 'w', from: 15, to: 16.25, sill: 0.7, top: 3.0 },
  { room: 'suite5', wall: 'w', from: 20, to: 21.5, sill: 0.9, top: 2.8 },
  { room: 'bath5', wall: 's', from: 3.5, to: 4.5, sill: 1.4, top: 2.6, frosted: true },
  { room: 'suite6', wall: 's', from: 9.75, to: 11.5, sill: 0.8, top: 2.8 },
  { room: 'bath7', wall: 's', from: 16.5, to: 17.5, sill: 1.4, top: 2.6, frosted: true },
  { room: 'ballroom', wall: 's', from: 22.5, to: 24.5, sill: 0.5, top: 5.6 },
  { room: 'ballroom', wall: 's', from: 26.5, to: 28.5, sill: 0.5, top: 5.6 },
  { room: 'ballroom', wall: 's', from: 30, to: 32, sill: 0.5, top: 5.6 },
  { room: 'ballroom', wall: 's', from: 34, to: 36, sill: 0.5, top: 5.6 },
  { room: 'dining', wall: 's', from: 40, to: 42, sill: 0.7, top: 3.7 },
  { room: 'dining', wall: 's', from: 44, to: 46, sill: 0.7, top: 3.7 },
  { room: 'dining', wall: 's', from: 48, to: 50, sill: 0.7, top: 3.7 },
  { room: 'laundry', wall: 'e', from: 3, to: 4.5, sill: 1.2, top: 2.5 },
  { room: 'kitchen', wall: 'e', from: 22, to: 23.5, sill: 1.1, top: 2.7 },
  { room: 'service', wall: 'n', from: 53, to: 54.25, sill: 1.2, top: 2.5 },
];

// Furniture. t = model, p = [x, z], r = degrees about y (0 faces +z, the model's front), s = optional scale.
// col: collision footprint [w, d] (before rotation) or 0 for none.
export const PROPS = [
  // Lobby
  { t: 'reception', p: [19.2, 5.5], r: 90, col: [6.2, 0.8] },
  { t: 'cubbies', p: [17.25, 6.8], r: 90, col: [2.2, 0.4] },
  { t: 'chandelier', p: [25, 7.2], y: 4.3 },
  { t: 'chandelierFallen', p: [27.5, 10.5], r: 30, col: [1.6, 1.6] },
  { t: 'sheetSofa', p: [31.6, 6], r: -90, col: [2.1, 0.95] },
  { t: 'sheetChair', p: [29.6, 4.3], r: -120, col: [0.9, 0.9] },
  { t: 'sheetChair', p: [29.4, 7.9], r: -60, col: [0.9, 0.9] },
  { t: 'roundTable', p: [30.2, 6], r: 0, s: 0.7, col: [0.9, 0.9] },
  { t: 'trolley', p: [22.3, 2.6], r: 20, col: [1.0, 0.6] },
  { t: 'palm', p: [17.8, 13.2], r: 0, col: [0.6, 0.6] },
  { t: 'palm', p: [32.2, 13.2], r: 40, col: [0.6, 0.6] },
  { t: 'palm', p: [32.2, 1.8], r: 80, col: [0.6, 0.6] },
  { t: 'debris', p: [31.2, 11.2], r: 10, col: [1.6, 1.2] },
  { t: 'sheetTall', p: [21.5, 12.6], r: 160, col: [0.6, 0.6] },
  { t: 'shutterSwitch', p: [22.9, 1.0], y: 1.3, r: 0 },
  // Front office
  { t: 'desk', p: [13.2, 3.1], r: 0, col: [1.6, 0.8] },
  { t: 'chair', p: [13.2, 2.3], r: 170 },
  { t: 'cabinet', p: [10.0, 1.6], r: 90, col: [0.5, 0.6] },
  { t: 'cabinet', p: [10.0, 2.3], r: 90, col: [0.5, 0.6] },
  { t: 'wardrobe', p: [10.0, 6.9], r: 90, col: [1.2, 0.6], hide: 'h_office' },
  { t: 'sheetChair', p: [15.4, 6.8], r: 200, col: [0.9, 0.9] },
  // Manager
  { t: 'desk', p: [5.2, 4.4], r: 90, col: [1.6, 0.8] },
  { t: 'chair', p: [4.3, 4.4], r: 80 },
  { t: 'safe', p: [1.5, 6.6], r: 90, col: [0.8, 0.8] },
  { t: 'bookshelf', p: [6.6, 1.25], r: 0, col: [1.2, 0.4] },
  { t: 'bookshelf', p: [7.9, 1.25], r: 0, col: [1.2, 0.4] },
  { t: 'bookshelf', p: [1.25, 2.6], r: 90, col: [1.2, 0.4] },
  { t: 'sheetChair', p: [7.4, 6.6], r: 220, col: [0.9, 0.9] },
  { t: 'rug', p: [5, 4.4], r: 0, s: 1.0 },
  // Cloakroom
  { t: 'coats', p: [10.1, 10.4], r: 90, col: [1.8, 0.7], hide: 'h_cloak' },
  { t: 'coats', p: [10.1, 12.9], r: 90, col: [1.8, 0.7] },
  { t: 'counter', p: [14.8, 9.2], r: 0, col: [2.4, 0.7] },
  { t: 'trunk', p: [13.0, 13.4], r: 5, col: [1.0, 0.6] },
  // Writing room
  { t: 'desk', p: [3.0, 9.0], r: 0, s: 0.85, col: [1.4, 0.7] },
  { t: 'desk', p: [7.0, 9.0], r: 0, s: 0.85, col: [1.4, 0.7] },
  { t: 'chair', p: [3.0, 9.9], r: 170 },
  { t: 'chair', p: [7.2, 10.0], r: 200 },
  { t: 'sheetChair', p: [6.8, 12.6], r: 30, col: [0.9, 0.9] },
  { t: 'sheetChair', p: [2.4, 12.4], r: -20, col: [0.9, 0.9] },
  { t: 'bookshelf', p: [9.0, 11.0], r: -90, col: [1.2, 0.4] },
  // Lounge
  { t: 'fireplace', p: [44.65, 9], r: -90, col: [2.2, 0.6] },
  { t: 'sheetSofa', p: [41.0, 9], r: 90, col: [2.1, 0.95] },
  { t: 'sheetChair', p: [42.6, 6.4], r: 30, col: [0.9, 0.9] },
  { t: 'sheetChair', p: [42.6, 11.6], r: 150, col: [0.9, 0.9] },
  { t: 'rug', p: [42.6, 9], r: 90, s: 1.3 },
  { t: 'sheetChair', p: [36.5, 4.5], r: 200, col: [0.9, 0.9] },
  { t: 'sheetSofa', p: [35.0, 8.5], r: 90, col: [2.1, 0.95] },
  { t: 'roundTable', p: [36.6, 8.5], r: 0, s: 0.6, col: [0.75, 0.75] },
  { t: 'bookshelf', p: [35.5, 13.75], r: 180, col: [1.2, 0.4] },
  { t: 'bookshelf', p: [36.8, 13.75], r: 180, col: [1.2, 0.4] },
  { t: 'bookshelf', p: [43.5, 13.75], r: 180, col: [1.2, 0.4] },
  { t: 'sheetTall', p: [35.75, 1.45], r: 0, col: [0.6, 0.6] },
  { t: 'piano', p: [38.5, 11.2], r: 20, s: 0.8, col: [1.3, 1.6] },
  // Telephone room
  { t: 'switchboard', p: [51.7, 3.5], r: -90, col: [2.0, 0.6] },
  { t: 'desk', p: [48.2, 5.6], r: 0, s: 0.8, col: [1.3, 0.65] },
  { t: 'phone', p: [48.5, 5.5], y: 0.62, r: 200 },
  { t: 'chair', p: [50.6, 3.6], r: 90 },
  { t: 'cabinet', p: [45.8, 1.5], r: 0, col: [0.6, 0.5] },
  // Porters
  { t: 'wardrobe', p: [51.6, 10.5], r: -90, col: [1.2, 0.6], hide: 'h_porters' },
  { t: 'trunk', p: [46.3, 8.2], r: 0, col: [1.0, 0.6] },
  { t: 'trunk', p: [47.4, 8.3], r: -8, s: 0.85, col: [0.9, 0.55] },
  { t: 'trolley', p: [47.5, 12.2], r: 70, col: [1.0, 0.6] },
  { t: 'sheetTall', p: [50.8, 13.2], r: -140, col: [0.6, 0.6] },
  // Gallery
  { t: 'sideTable', p: [8.5, 14.5], r: 0, col: [0.9, 0.45] },
  { t: 'sideTable', p: [15.5, 16.75], r: 180, col: [0.9, 0.45] },
  { t: 'sideTable', p: [34.5, 14.5], r: 0, col: [0.9, 0.45] },
  { t: 'sideTable', p: [41.5, 16.75], r: 180, col: [0.9, 0.45] },
  { t: 'sheetChair', p: [2.0, 16.2], r: 120, col: [0.8, 0.8] },
  { t: 'sheetChair', p: [37.0, 16.4], r: -10, s: 0.9, col: [0.8, 0.8] },
  { t: 'debris', p: [32.5, 15.0], r: 70, s: 0.7, col: [1.1, 0.8] },
  { t: 'sheetTall', p: [51.4, 16.5], r: -100, col: [0.5, 0.5] },
  // Suite 5
  { t: 'bed', p: [2.1, 21.5], r: 90, col: [1.6, 2.1] },
  { t: 'nightstand', p: [1.45, 19.8], r: 90, col: [0.45, 0.45] },
  { t: 'wardrobe', p: [6.95, 23.5], r: -90, col: [1.2, 0.6], hide: 'h_s5' },
  { t: 'sheetChair', p: [5.8, 18.6], r: 200, col: [0.9, 0.9] },
  { t: 'tub', p: [5.9, 30.55], r: 0, col: [1.7, 0.8] },
  { t: 'basin', p: [1.3, 28.5], r: 90, col: [0.6, 0.5] },
  // Suite 6
  { t: 'bed', p: [8.55, 26.6], r: 90, col: [1.6, 2.1] },
  { t: 'nightstand', p: [7.8, 28.1], r: 90, col: [0.45, 0.45] },
  { t: 'wardrobe', p: [13.45, 21.5], r: -90, col: [1.2, 0.6], hide: 'h_s6' },
  { t: 'desk', p: [8.4, 19.5], r: 90, s: 0.8, col: [1.3, 0.65] },
  { t: 'sheetChair', p: [12.3, 29.5], r: -30, col: [0.9, 0.9] },
  { t: 'sheetTall', p: [7.9, 23.2], r: 90, col: [0.6, 0.6] },
  // Suite 7
  { t: 'bed', p: [15.05, 21.5], r: 90, col: [1.6, 2.1] },
  { t: 'nightstand', p: [14.35, 19.9], r: 90, col: [0.45, 0.45] },
  { t: 'wardrobe', p: [19.95, 19.0], r: -90, col: [1.2, 0.6], hide: 'h_s7' },
  { t: 'trunk', p: [17.6, 25.3], r: 10, s: 0.8, col: [0.8, 0.5] },
  { t: 'sheetChair', p: [19.4, 24.4], r: -150, col: [0.9, 0.9] },
  { t: 'tub', p: [18.9, 30.55], r: 0, col: [1.7, 0.8] },
  { t: 'basin', p: [19.95, 27.6], r: -90, col: [0.6, 0.5] },
  // Ballroom
  { t: 'chandelier', p: [25.5, 25], y: 4.6, s: 1.3 },
  { t: 'chandelier', p: [33, 25], y: 4.6, s: 1.3 },
  { t: 'piano', p: [22.8, 29.8], r: 30, col: [1.5, 2.0] },
  { t: 'radiogram', p: [20.85, 21.5], r: 90, col: [1.2, 0.55] },
  { t: 'roundTable', p: [36.0, 20.0], r: 0, col: [1.2, 1.2] },
  { t: 'roundTable', p: [36.0, 23.6], r: 0, col: [1.2, 1.2] },
  { t: 'roundTable', p: [35.6, 28.6], r: 0, col: [1.2, 1.2] },
  { t: 'roundTable', p: [23.4, 19.8], r: 0, col: [1.2, 1.2] },
  { t: 'chair', p: [34.8, 20.2], r: 80 }, { t: 'chair', p: [37.1, 19.6], r: -100 },
  { t: 'chair', p: [36.3, 24.8], r: 190 }, { t: 'chair', p: [34.6, 28.0], r: 60 },
  { t: 'chairFallen', p: [30.2, 27.4], r: 40 },
  { t: 'chair', p: [24.6, 19.4], r: -80 },
  { t: 'sheetTall', p: [37.4, 31.9], r: -130, col: [0.6, 0.6] },
  { t: 'debris', p: [28.5, 31.6], r: -20, s: 0.8, col: [1.2, 0.9] },
  // Dining
  { t: 'roundTable', p: [41.0, 20.5], r: 0, col: [1.2, 1.2] },
  { t: 'roundTable', p: [45.5, 21.0], r: 0, col: [1.2, 1.2] },
  { t: 'roundTable', p: [49.8, 20.5], r: 0, col: [1.2, 1.2] },
  { t: 'roundTable', p: [41.4, 26.4], r: 0, col: [1.2, 1.2] },
  { t: 'roundTable', p: [49.6, 26.6], r: 0, col: [1.2, 1.2] },
  { t: 'chair', p: [40.0, 21.1], r: 120 }, { t: 'chair', p: [42.0, 19.7], r: -60 },
  { t: 'chair', p: [46.6, 21.5], r: -100 }, { t: 'chair', p: [44.4, 20.4], r: 70 },
  { t: 'chair', p: [48.7, 20.0], r: 60 }, { t: 'chair', p: [50.8, 21.4], r: -120 },
  { t: 'chair', p: [42.5, 27.0], r: -110 }, { t: 'chair', p: [48.6, 27.2], r: 110 },
  { t: 'chairFallen', p: [45.5, 26.5], r: 160 },
  { t: 'sideTable', p: [51.6, 25.5], r: -90, col: [0.9, 0.45] },
  // Service passage
  { t: 'cart', p: [53.6, 7.5], r: 0, s: 0.9, col: [1.1, 0.65] },
  { t: 'cabinet', p: [54.6, 18.5], r: -90, col: [0.6, 0.5] },
  // Laundry
  { t: 'cart', p: [57.0, 6.6], r: 10, col: [1.2, 0.7], hide: 'h_laundry' },
  { t: 'cart', p: [60.8, 6.6], r: -5, col: [1.2, 0.7] },
  { t: 'counter', p: [58.6, 1.4], r: 180, col: [3.0, 0.7] },
  { t: 'sheetsHanging', p: [58.6, 4.0], r: 0 },
  // Boiler
  { t: 'boiler', p: [58.5, 14.6], r: 0, col: [2.6, 2.6] },
  { t: 'breaker', p: [61.95, 11.2], y: 1.45, r: -90 },
  { t: 'chart', p: [61.98, 9.8], y: 1.6, r: -90 },
  { t: 'cabinet', p: [55.8, 9.0], r: 90, col: [0.6, 0.5] },
  // Kitchen
  { t: 'counter', p: [58.6, 23.6], r: 0, s: 1.0, col: [3.0, 0.8] },
  { t: 'counter', p: [58.6, 25.0], r: 180, s: 1.0, col: [3.0, 0.8] },
  { t: 'stove', p: [61.4, 19.2], r: -90, col: [1.6, 0.9] },
  { t: 'shelf', p: [55.65, 26.5], r: 90, col: [1.8, 0.5] },
  { t: 'shelf', p: [58.5, 29.65], r: 180, col: [1.8, 0.5] },
  { t: 'wardrobe', p: [61.6, 28.4], r: -90, col: [1.2, 0.6], hide: 'h_kitchen', look: 'coldstore' },
  // the four stopped clocks (faces are drawn by things.js)
  { t: 'clockMantel', p: [44.5, 9], y: 1.25, r: -90 },
  { t: 'clockWall', p: [14.05, 23.2], y: 1.9, r: 90 },
  { t: 'clockWall', p: [9.22, 6.2], y: 2.0, r: -90 },
  { t: 'clockWall', p: [49, 17.31], y: 2.4, r: 0, s: 1.4 },
  // mirrors over the basins
  { t: 'mirror', p: [20.21, 27.6], y: 1.15, r: -90 },
  { t: 'mirror', p: [1.04, 28.5], y: 1.15, r: 90 },
  // curtains: the lounge windows, the ballroom windows, and two you can stand behind
  { t: 'curtain', p: [34.85, 1.14], r: 0, sx: 0.45, sy: 1.12 }, { t: 'curtain', p: [36.65, 1.14], r: 0, sx: 0.45, sy: 1.12 },
  { t: 'curtain', p: [38.35, 1.14], r: 0, sx: 0.45, sy: 1.12 }, { t: 'curtain', p: [40.15, 1.14], r: 0, sx: 0.45, sy: 1.12 },
  { t: 'curtain', p: [41.72, 1.85], r: 0, sx: 0.5, sy: 1.12 }, { t: 'curtain', p: [42.78, 1.85], r: 0, sx: 0.5, sy: 1.12 },
  { t: 'curtain', p: [22.3, 32.86], r: 180, sx: 0.5, sy: 1.8 }, { t: 'curtain', p: [24.7, 32.86], r: 180, sx: 0.5, sy: 1.8 },
  { t: 'curtain', p: [26.3, 32.86], r: 180, sx: 0.5, sy: 1.8 }, { t: 'curtain', p: [28.7, 32.86], r: 180, sx: 0.5, sy: 1.8 },
  { t: 'curtain', p: [33.8, 32.86], r: 180, sx: 0.5, sy: 1.8 }, { t: 'curtain', p: [36.2, 32.86], r: 180, sx: 0.5, sy: 1.8 },
  { t: 'curtain', p: [30.42, 32.35], r: 180, sx: 0.62, sy: 1.8 }, { t: 'curtain', p: [31.58, 32.35], r: 180, sx: 0.62, sy: 1.8 },
];

// Things you can use. kind: key | clock | battery | note | safe | breaker | shutter | radiogram | cubbies | desk
export const ITEMS = [
  { id: 'k_suite7', kind: 'key', key: 'suite7', p: [17.5, 1.45, 7.2], room: 'lobby', label: 'Suite 7 key' },
  { id: 'k_manager', kind: 'key', key: 'manager', p: [14.35, 0.62, 19.9], room: 'suite7', label: "Manager's key" },
  { id: 'k_staff', kind: 'key', key: 'staff', p: [5.0, 0.8, 4.0], room: 'manager', label: 'Staff key' },
  { id: 'k_ballroom', kind: 'key', key: 'ballroom', p: [56.5, 1.5, 17.3], room: 'kitchen', label: 'Ballroom key' },
  { id: 'c_shell', kind: 'clock', sym: 0, p: [44.42, 1.45, 9], room: 'lounge', face: -90 },
  { id: 'c_gull', kind: 'clock', sym: 1, p: [14.02, 1.9, 23.2], room: 'suite7', face: 90, wall: true },
  { id: 'c_anchor', kind: 'clock', sym: 2, p: [9.23, 2.0, 6.2], room: 'manager', face: -90, wall: true },
  { id: 'c_wave', kind: 'clock', sym: 3, p: [49.0, 2.4, 17.27], room: 'dining', face: 0, wall: true },
  { id: 'b_office', kind: 'battery', p: [10.0, 1.42, 2.0], room: 'office' },
  { id: 'b_cloak', kind: 'battery', p: [14.6, 1.0, 9.2], room: 'cloak' },
  { id: 'b_phone', kind: 'battery', p: [47.9, 0.63, 5.5], room: 'phone' },
  { id: 'b_laundry', kind: 'battery', p: [59.6, 0.95, 1.4], room: 'laundry' },
  { id: 'b_writing', kind: 'battery', p: [7.0, 0.66, 8.9], room: 'writing' },
  { id: 'n_manager', kind: 'note', p: [5.4, 0.8, 4.8], room: 'manager', text: 'note_safe' },
  { id: 'safe', kind: 'safe', p: [1.95, 0.75, 6.6], room: 'manager' },
  { id: 'breaker', kind: 'breaker', p: [61.8, 1.45, 11.2], room: 'boiler' },
  { id: 'chart', kind: 'note', p: [61.9, 1.6, 9.8], room: 'boiler', text: 'note_chart' },
  { id: 'shutter', kind: 'shutter', p: [22.9, 1.3, 1.1], room: 'lobby' },
  { id: 'radiogram', kind: 'radiogram', p: [21.2, 0.9, 21.5], room: 'ballroom' },
];

// Hiding places: where you stand to enter, where your eye goes, and which way you look out.
export const HIDES = [
  { id: 'h_office', at: [10.9, 6.9], eye: [10.05, 1.55, 6.9], look: 90, room: 'office' },
  { id: 'h_cloak', at: [11.0, 10.4], eye: [10.05, 1.5, 10.4], look: 90, room: 'cloak' },
  { id: 'h_porters', at: [50.7, 10.5], eye: [51.55, 1.55, 10.5], look: -90, room: 'porters' },
  { id: 'h_s5', at: [6.05, 23.5], eye: [6.9, 1.55, 23.5], look: -90, room: 'suite5' },
  { id: 'h_s6', at: [12.55, 21.5], eye: [13.4, 1.55, 21.5], look: -90, room: 'suite6' },
  { id: 'h_s7', at: [19.05, 19.0], eye: [19.9, 1.55, 19.0], look: -90, room: 'suite7' },
  { id: 'h_laundry', at: [57.0, 5.6], eye: [57.0, 0.95, 6.6], look: 180, room: 'laundry', low: true },
  { id: 'h_kitchen', at: [60.7, 28.4], eye: [61.55, 1.55, 28.4], look: -90, room: 'kitchen' },
  { id: 'h_lobby', at: [18.2, 9.2], eye: [18.3, 0.9, 9.0], look: 70, room: 'lobby', low: true },
  { id: 'h_lounge', at: [42.25, 2.2], eye: [42.25, 1.55, 1.45], look: 0, room: 'lounge', curtain: true },
  { id: 'h_ball', at: [31, 32.0], eye: [31, 1.55, 32.75], look: 180, room: 'ballroom', curtain: true },
];

// Places that change how a step sounds. glass crunches, water splashes.
export const PUDDLES = [
  [24.2, 9.4, 1.3], [20.6, 11.6, 0.9], [26.5, 3.2, 0.8], [12.0, 15.6, 0.9], [30.5, 16.0, 1.1], [46.0, 15.4, 0.8],
  [29.0, 31.2, 1.6], [33.0, 31.6, 1.2], [24.0, 31.5, 1.0], [45.5, 28.6, 1.1], [41.0, 29.0, 0.8], [57.0, 20.0, 1.0],
  [17.0, 29.0, 1.0], [4.0, 29.0, 0.8], [53.6, 12.0, 0.9], [26.2, 22.8, 1.2],
];
export const GLASS = [[27.5, 10.5, 2.0], [29.0, 17.9, 1.0], [47.0, 24.0, 1.4]];

// The four marks on the safe, in the order the dials sit left to right.
export const SYMBOLS = ['Shell', 'Gull', 'Anchor', 'Wave'];
export const SAFE_ORDER = [2, 0, 3, 1];

export const START = { p: [25, 3.2], look: -60 };
export const HUNTER_START = [46.5, 26.0];
