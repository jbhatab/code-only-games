// Everything that is content rather than rules: regulars, toppings, waves and upgrades.

export const TOPPINGS = ['scallion', 'egg', 'pork', 'fishcake', 'nori', 'chili'];
export const BROTHS = ['gold', 'dark'];

// Order of the regulars matters only for variety. Each one has a face, a temper and a usual bowl.
// likes: the toppings they add as the night gets busier, in that order.
export const REGULARS = [
  {
    id: 'mori', name: 'Old Mori', broth: 'dark', likes: ['egg', 'scallion', 'nori'], patience: 1.3, tip: 1.0, voice: 0.62, speed: 0.8,
    look: { skin: '#e7b68c', hair: '#eeeae2', hairStyle: 'cap', cap: '#3d5a4a', outfit: '#6c5a8c', head: [1.0, 0.95, 0.95], nose: 'round', eyes: 'sleepy', brows: 'bushy', mustache: true, size: 1.0, scarf: null },
    lines: { hi: ['Evening, chef.', 'Rain again.'], wait: ['No rush...', 'Smells right.'], happy: ['Ahh. Warm.', 'Like my mother made.'], angry: ['Hmph.'] },
  },
  {
    id: 'pip', name: 'Pip', broth: 'gold', likes: ['fishcake', 'egg', 'scallion'], patience: 0.72, tip: 0.7, voice: 1.55, speed: 1.3,
    look: { skin: '#f2c9a0', hair: '#5a3a24', hairStyle: 'hood', hood: '#f2c23a', outfit: '#f2c23a', head: [1.05, 1.0, 1.0], nose: 'button', eyes: 'big', brows: 'thin', freckles: true, size: 0.78, scarf: null },
    lines: { hi: ['Hi hi hi!', 'One bowl please!'], wait: ['Is it ready?', 'Hungry...'], happy: ['Yum!', 'Best ever!'], angry: ['Too slow!'] },
  },
  {
    id: 'ume', name: 'Auntie Ume', broth: 'gold', likes: ['scallion', 'nori', 'egg'], patience: 1.45, tip: 1.35, voice: 1.2, speed: 0.75,
    look: { skin: '#e9bf98', hair: '#b9b4ae', hairStyle: 'bun', outfit: '#b5485b', head: [0.98, 1.0, 0.98], nose: 'small', eyes: 'dots', brows: 'thin', glasses: true, size: 0.88, scarf: '#e8d6a8' },
    lines: { hi: ['Good evening, dear.', 'The usual, dear.'], wait: ['Take your time.', 'Lovely rain.'], happy: ['Delicious.', 'You spoil me.'], angry: ['Well, really.'] },
  },
  {
    id: 'dash', name: 'Dash', broth: 'dark', likes: ['pork', 'egg', 'pork'], patience: 0.62, tip: 1.6, voice: 1.0, speed: 1.4,
    look: { skin: '#a8714f', hair: '#1f1a18', hairStyle: 'helmet', helmet: '#e2532d', outfit: '#2f6f8f', head: [1.0, 1.0, 1.0], nose: 'wide', eyes: 'sharp', brows: 'flat', size: 0.98, scarf: null },
    lines: { hi: ['Quick one!', 'On a run, sorry.'], wait: ['Come on...', 'Clock is ticking.'], happy: ['Perfect, gotta go!', 'Fuel!'], angry: ['Forget it.'] },
  },
  {
    id: 'sora', name: 'Sora', broth: 'dark', likes: ['pork', 'egg', 'scallion'], patience: 1.0, tip: 1.1, voice: 0.9, speed: 0.9,
    look: { skin: '#f0c39b', hair: '#2b2530', hairStyle: 'messy', outfit: '#d9d4c7', tie: '#3a4f8a', head: [0.95, 1.08, 0.95], nose: 'long', eyes: 'tired', brows: 'sad', size: 0.95, scarf: null },
    lines: { hi: ['Long day...', 'Finally.'], wait: ['*yawn*', 'Mm.'], happy: ['I feel human again.', 'Thank you.'], angry: ['Never mind.'] },
  },
  {
    id: 'kiko', name: 'Kiko', broth: 'gold', likes: ['chili', 'scallion', 'chili'], patience: 0.85, tip: 1.2, voice: 1.35, speed: 1.15,
    look: { skin: '#d9a074', hair: '#e0457b', hairStyle: 'spiky', outfit: '#262833', head: [1.0, 0.97, 1.0], nose: 'button', eyes: 'sharp', brows: 'angled', stud: true, size: 0.9, scarf: null },
    lines: { hi: ['Make it hot!', 'Yo, chef!'], wait: ['Tick tock.', 'Spicy, right?'], happy: ['Fire!', 'Yes!'], angry: ['Lame.'] },
  },
  {
    id: 'bruno', name: 'Big Bruno', broth: 'dark', likes: ['pork', 'egg', 'fishcake'], patience: 1.1, tip: 1.25, voice: 0.5, speed: 0.85,
    look: { skin: '#c98e68', hair: '#7a3b22', hairStyle: 'beanie', beanie: '#3f6d8c', outfit: '#8c3b2a', head: [1.12, 1.0, 1.05], nose: 'big', eyes: 'dots', brows: 'bushy', beard: true, size: 1.18, scarf: null },
    lines: { hi: ['Big bowl, chef!', 'Ho! Starving!'], wait: ['Hrrm.', 'Smells good!'], happy: ['HA! Good!', 'That hits.'], angry: ['Bah!'] },
  },
  {
    id: 'lulu', name: 'Lulu', broth: 'gold', likes: ['egg', 'fishcake', 'nori'], patience: 0.95, tip: 0.95, voice: 1.4, speed: 1.05,
    look: { skin: '#f4d0ae', hair: '#2a1f1b', hairStyle: 'twinbuns', outfit: '#7fb7a5', head: [1.0, 1.0, 1.0], nose: 'small', eyes: 'big', brows: 'thin', headphones: '#f08a8a', size: 0.86, scarf: null },
    lines: { hi: ['Hello!', 'Study break!'], wait: ['La la la...', 'Hmm hmm.'], happy: ['So good!', 'Yay!'], angry: ['Ugh.'] },
  },
  {
    id: 'vale', name: 'Mr. Vale', broth: 'dark', likes: ['nori', 'scallion', 'egg'], patience: 1.15, tip: 1.4, voice: 0.75, speed: 0.8,
    look: { skin: '#7a4e34', hair: '#1c1a1a', hairStyle: 'bowler', bowler: '#2a2a33', outfit: '#3b3550', head: [0.9, 1.15, 0.92], nose: 'long', eyes: 'dots', brows: 'flat', size: 1.02, scarf: '#c9a13a' },
    lines: { hi: ['Good evening.', 'A table for one.'], wait: ['Hm.', 'Patience is a dish.'], happy: ['Exquisite.', 'Bravo.'], angry: ['Disappointing.'] },
  },
  {
    id: 'mochi', name: 'Mochi', cat: true, broth: null, likes: ['fishcake'], patience: 0.9, tip: 0.5, voice: 1.8, speed: 1.0,
    look: { skin: '#e8a35a', hair: '#fff3e0', outfit: '#e8a35a', head: [1, 1, 1], size: 0.6 },
    lines: { hi: ['Mrrp.'], wait: ['Mew?'], happy: ['Prrrr.'], angry: ['Hss!'] },
  },
];

export const WAVES = [
  { name: 'Opening', clock: [19, 0], count: 4, gap: 10, first: 1.0, toppings: 1, pool: ['scallion', 'egg', 'fishcake'], patience: 60, rain: 0.35 },
  { name: 'Evening rush', clock: [21, 0], count: 8, gap: 6.6, first: 1.5, toppings: 2, pool: ['scallion', 'egg', 'fishcake', 'pork'], patience: 54, rain: 0.6 },
  { name: 'Midnight rush', clock: [23, 0], count: 10, gap: 5.2, first: 1.5, toppings: 3, pool: ['scallion', 'egg', 'fishcake', 'pork', 'nori', 'chili'], patience: 55, rain: 1.0 },
  { name: 'Last orders', clock: [0, 30], count: 7, gap: 4.4, first: 1.5, toppings: 3, pool: ['scallion', 'egg', 'fishcake', 'pork', 'nori', 'chili'], patience: 50, rain: 0.55 },
];

export const UPGRADES = [
  { id: 'basket3', name: 'Third basket', text: 'Cook three nests at once.', cost: 12, icon: 'basket' },
  { id: 'ladle', name: 'Measured ladle', text: 'Pours stop at the line by themselves.', cost: 10, icon: 'ladle' },
  { id: 'knife', name: 'Sharp knife', text: 'Every chop cuts twice as much.', cost: 8, icon: 'knife' },
  { id: 'bowl4', name: 'Fourth bowl', text: 'One more bowl on the pass.', cost: 14, icon: 'bowl' },
  { id: 'kettle', name: 'Tea kettle', text: 'Drag tea to a waiting guest to calm them.', cost: 12, icon: 'tea' },
  { id: 'lid', name: 'Heavy lids', text: 'Broth stays hot twice as long.', cost: 8, icon: 'lid' },
  { id: 'radio', name: 'Little radio', text: 'Music makes everyone wait longer.', cost: 14, icon: 'radio' },
  { id: 'bell', name: 'Noodle bell', text: 'Baskets lift out at the perfect moment.', cost: 12, icon: 'bell' },
  { id: 'lantern', name: 'Fresh lantern', text: 'Relight one lantern.', cost: 9, icon: 'lantern', repeat: true },
];

export const PRICE_BASE = 6;
export const PRICE_TOPPING = 2;
