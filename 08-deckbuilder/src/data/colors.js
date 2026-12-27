// The four glass colors, their blends, and the palette used across the game.

export const COLORS = ['R', 'C', 'A', 'V'];

export const GLASS = {
  R: { name: 'Ruby', base: '#c8213a', lit: '#ff5a5f', deep: '#6e0f22', ink: '#8e1426' },
  C: { name: 'Cobalt', base: '#1f4fd1', lit: '#5aa0ff', deep: '#0d2370', ink: '#173a9c' },
  A: { name: 'Amber', base: '#e8a317', lit: '#ffd76a', deep: '#8a5208', ink: '#7a4a06' },
  V: { name: 'Verdant', base: '#2a9d4b', lit: '#7be08f', deep: '#0f4a25', ink: '#17602f' },
  X: { name: 'Clear', base: '#cfdde3', lit: '#ffffff', deep: '#7d8f98', ink: '#4a5a62' },
  S: { name: 'Soot', base: '#3a3538', lit: '#5c5458', deep: '#191617', ink: '#2a2628' },
};

export const PAL = {
  lead: '#1b1a1f', leadLit: '#5a5866',
  stoneDeep: '#221e26', stone: '#4a4450', stoneLit: '#8a7d6c', mortar: '#141116',
  sun: '#fff1c9', clear: '#e8eef0', parchment: '#f3e7c9', ink: '#24180f', gilt: '#d9b45a',
};

// Blend for an unordered pair of colors.
export const BLENDS = {
  RA: { id: 'ember', name: 'Ember', color: '#ff7a1a', text: '3 to all' },
  RC: { id: 'violet', name: 'Violet', color: '#9a4cff', text: 'Crack' },
  RV: { id: 'briar', name: 'Briar', color: '#d0702a', text: '2 Ivy' },
  CA: { id: 'halo', name: 'Halo', color: '#cfefff', text: '4 Ward' },
  CV: { id: 'tide', name: 'Tide', color: '#1fc5b4', text: 'Heal 2' },
  AV: { id: 'bloom', name: 'Bloom', color: '#c2ec3a', text: 'Draw 1' },
};

export function blendOf(a, b) {
  if (!a || !b || a === b) return null;
  const order = 'RCAV';
  const ia = order.indexOf(a), ib = order.indexOf(b);
  if (ia < 0 || ib < 0) return null;
  return BLENDS[ia < ib ? a + b : b + a] || null;
}

// Keyword glossary shown when a card is inspected.
export const KEYWORDS = {
  Ward: 'Blocks damage. Fades at the start of your turn.',
  Ivy: 'At the start of its turn, the enemy takes damage equal to its Ivy, then Ivy drops by 1.',
  Crack: 'Takes 50% more attack damage. Drops by 1 each turn.',
  Dim: 'Deals 25% less attack damage. Drops by 1 each turn.',
  Temper: 'Each hit deals that much more damage.',
  Thorns: 'Attackers take that much damage back.',
  Light: 'Spent to set panes. Refills to 3 each turn.',
  Shatter: 'Gone for the rest of this fight once set.',
  Deepen: 'Same color as the pane before it: numbers x1.5.',
  Blend: 'Different color from the pane before it: the seam fires a bonus.',
  Radiance: 'Fill every slot of the window: 2 damage to all enemies per different color in it, then it empties. Panes stay in the window between turns.',
  Soot: 'Smothers your next seams: no Deepen, no Blend.',
  Eclipse: 'No Radiance this turn.',
  Clear: 'Clear glass: the pane after it Deepens.',
};
