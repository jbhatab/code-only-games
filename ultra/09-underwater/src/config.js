// Game data: materials, species, recipes.

export const MATERIALS = {
  scrap: { name: 'Scrap', color: '#c9d3d6' },
  kelp: { name: 'Kelp fibre', color: '#c8d66a' },
  shell: { name: 'Shell', color: '#f2b8a0' },
  glow: { name: 'Glow gel', color: '#6ff7ff' },
  nodule: { name: 'Nodule', color: '#b49cff' },
};
export const MAT_KEYS = Object.keys(MATERIALS);

// Species: zone is where they live, scan is seconds of scanning.
export const SPECIES = [
  { id: 'glint', name: 'Glintfish', zone: 0, scan: 0.9, blurb: 'Schools in their hundreds and turns as one body.' },
  { id: 'spear', name: 'Spearjaw', zone: 0, scan: 1.2, blurb: 'Hunts the schools in short, brutal lunges.' },
  { id: 'ribbon', name: 'Ribbon eel', zone: 0, scan: 1.0, blurb: 'Lives in sand burrows and vanishes when you come close.' },
  { id: 'skate', name: 'Sand skate', zone: 0, scan: 1.1, blurb: 'Buries itself flat in the sand. Bolts if found.' },
  { id: 'puff', name: 'Puffling', zone: 0, scan: 0.9, blurb: 'Curious. Follows divers, puffs up when startled.' },
  { id: 'moonray', name: 'Moonray', zone: 1, scan: 1.4, blurb: 'Glides beside anything with a light. Gentle.' },
  { id: 'jelly', name: 'Lantern jelly', zone: 1, scan: 1.0, blurb: 'Drifts and pulses. Its trailing threads sting.' },
  { id: 'hatchet', name: 'Silver hatchet', zone: 1, scan: 1.0, blurb: 'Hides its silhouette with a glowing belly.' },
  { id: 'lancer', name: 'Lancer eel', zone: 2, scan: 1.4, blurb: 'Hunts by light. Turn your lamp off to vanish.' },
  { id: 'chain', name: 'Chain drifter', zone: 2, scan: 1.2, blurb: 'A colony that lives as one long glowing string.' },
  { id: 'levi', name: 'Leviathan', zone: 2, scan: 2.6, blurb: 'Ninety metres long. Older than the trench maps.' },
  { id: 'angler', name: 'Lure angler', zone: 3, scan: 1.4, blurb: 'Waits in the dark behind a blinking bait.' },
  { id: 'crawler', name: 'Ash crawler', zone: 3, scan: 1.0, blurb: 'Scavenges the hadal floor in slow armoured herds.' },
];
export const SPECIES_INDEX = Object.fromEntries(SPECIES.map((s, i) => [s.id, i]));

// Upgrades. need: species scanned. key: opens deeper water.
export const RECIPES = [
  { id: 'fins', name: 'Kelp Fins', desc: 'Swim 20% faster.', cost: { kelp: 2 }, icon: 'fins' },
  { id: 'tank1', name: 'Bladder Tank', desc: 'Air 60 to 90 seconds.', cost: { scrap: 2, kelp: 2 }, icon: 'tank' },
  { id: 'shell1', name: 'Depth Shell I', desc: 'Safe down to 1000 m.', cost: { scrap: 3, shell: 2 }, need: 2, key: true, icon: 'shell' },
  { id: 'sonar', name: 'Sonar Pinger', desc: 'Ping to reveal materials and air.', cost: { shell: 2, glow: 1 }, icon: 'sonar' },
  { id: 'lamp', name: 'Arc Lamp', desc: 'A brighter, longer beam.', cost: { glow: 2, scrap: 1 }, icon: 'lamp' },
  { id: 'shell2', name: 'Depth Shell II', desc: 'Safe down to 3000 m.', cost: { glow: 2, shell: 1, scrap: 2 }, need: 5, key: true, icon: 'shell' },
  { id: 'tank2', name: 'Twin Tanks', desc: 'Air 90 to 140 seconds.', cost: { nodule: 1, glow: 1, scrap: 1 }, icon: 'tank' },
  { id: 'jet', name: 'Pulse Jet', desc: 'A burst of speed to escape.', cost: { nodule: 2, kelp: 1 }, icon: 'jet' },
  { id: 'weave', name: 'Hull Weave', desc: 'Hull 100 to 150, slow self repair.', cost: { nodule: 2, kelp: 1 }, icon: 'weave' },
  { id: 'flares', name: 'Lure Flares', desc: 'Four flares that draw hunters away.', cost: { glow: 2, nodule: 1 }, icon: 'flare' },
  { id: 'shell3', name: 'Depth Shell III', desc: 'Safe all the way to the floor.', cost: { nodule: 3, glow: 2 }, need: 8, key: true, icon: 'shell' },
];
export const RECIPE_INDEX = Object.fromEntries(RECIPES.map((r, i) => [r.id, i]));

// Suit depth limits in world y.
export const RATINGS = [-100, -192, -288, -430];

export const TUNE = {
  thrust: 13.5,
  drag: 1.55,
  vThrust: 9,
  o2Base: 60,
  hullBase: 100,
  scanRange: 15,
  lampRange: [26, 44],
  lampPower: [2.4, 4.2],
};
