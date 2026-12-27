// Every pane of glass in the game.
// n: numbers the text refers to as {0}, {1}... Each is [kind, value]:
//   d damage per hit, w ward, v ivy, h heal, t temper/thorns (all of these Deepen), x plain count.
// up: the annealed (upgraded) version: new numbers and/or cost.
// play(c): runs the effect. c.N(i) is number i after Deepen and Gold Leaf.

export const CARDS = {};
function card(def) {
  def.shatter = !!def.shatter;
  def.n = def.n || [];
  def.up = def.up || {};
  CARDS[def.id] = def;
}

// ---------- RUBY: damage, Crack, Temper ----------
card({ id: 'r_shard', name: 'Ruby Shard', color: 'R', cost: 1, type: 'attack', rarity: 'S', target: true,
  n: [['d', 6]], up: { n: [['d', 9]] }, text: 'Deal {0}.',
  play(c) { c.hit(c.N(0)); } });
card({ id: 'r_twin', name: 'Twin Facets', color: 'R', cost: 1, type: 'attack', rarity: 'C', target: true,
  n: [['d', 4]], up: { n: [['d', 6]] }, text: 'Deal {0} twice.',
  play(c) { c.hit(c.N(0), 2); } });
card({ id: 'r_storm', name: 'Shardstorm', color: 'R', cost: 1, type: 'attack', rarity: 'C',
  n: [['d', 5]], up: { n: [['d', 8]] }, text: 'Deal {0} to ALL enemies.',
  play(c) { c.hitAll(c.N(0)); } });
card({ id: 'r_hammer', name: 'Hammerglass', color: 'R', cost: 2, type: 'attack', rarity: 'C', target: true,
  n: [['d', 13], ['x', 1]], up: { n: [['d', 17], ['x', 2]] }, text: 'Deal {0}. Apply {1} Crack.',
  play(c) { c.hit(c.N(0)); c.crack(c.N(1)); } });
card({ id: 'r_ember', name: 'Ember Lance', color: 'R', cost: 1, type: 'attack', rarity: 'C', target: true,
  n: [['d', 7], ['d', 7]], up: { n: [['d', 9], ['d', 9]] }, text: 'Deal {0}. After Amber, deal {1} more.',
  cond: (c) => c.prev === 'A',
  play(c) { c.hit(c.N(0)); if (c.prev === 'A') c.hit(c.N(1)); } });
card({ id: 'r_split', name: 'Splitting Point', color: 'R', cost: 1, type: 'attack', rarity: 'U', target: true,
  n: [['d', 5]], up: { n: [['d', 7]] }, text: 'Deal {0}. A Cracked enemy takes it 3 times.',
  cond: (c) => c.target && c.target.crack > 0,
  play(c) { c.hit(c.N(0), c.target && c.target.crack > 0 ? 3 : 1); } });
card({ id: 'r_temper', name: 'Tempering', color: 'R', cost: 1, type: 'power', rarity: 'U',
  n: [['t', 2]], up: { n: [['t', 3]] }, text: 'Gain {0} Temper.',
  play(c) { c.temper(c.N(0)); } });
card({ id: 'r_chip', name: 'Chip', color: 'R', cost: 0, type: 'attack', rarity: 'C', target: true,
  n: [['d', 3]], up: { n: [['d', 5]] }, text: 'Deal {0}. Apply 1 Crack.',
  play(c) { c.hit(c.N(0)); c.crack(1); } });
card({ id: 'r_spectrum', name: 'Spectrum Blade', color: 'R', cost: 2, type: 'attack', rarity: 'U', target: true,
  n: [['d', 5]], up: { n: [['d', 7]] }, text: 'Deal {0} for each color in the window.',
  play(c) { c.hit(c.N(0) * c.colors); } });
card({ id: 'r_rose', name: 'Burning Rose', color: 'R', cost: 2, type: 'attack', rarity: 'R',
  n: [['d', 10]], up: { n: [['d', 14]] }, text: 'Deal {0} to ALL. Deepened: twice.',
  cond: (c) => c.deep,
  play(c) { c.hitAll(c.N(0)); if (c.deep) c.hitAll(c.N(0)); } });
card({ id: 'r_volley', name: 'Scatter Shot', color: 'R', cost: 1, type: 'attack', rarity: 'C',
  n: [['d', 3]], up: { n: [['d', 4]] }, text: 'Deal {0} to a random enemy 3 times.',
  play(c) { for (let i = 0; i < 3; i++) c.hitRandom(c.N(0)); } });
card({ id: 'r_keystone', name: 'Keystone', color: 'R', cost: 1, type: 'attack', rarity: 'R', target: true,
  n: [['d', 6], ['d', 22]], up: { n: [['d', 8], ['d', 28]] }, text: 'Deal {0}. Fills the window: deal {1} instead.',
  cond: (c) => c.completes,
  play(c) { c.hit(c.completes ? c.N(1) : c.N(0)); } });

// ---------- COBALT: Ward, Dim, control ----------
card({ id: 'c_shard', name: 'Cobalt Shard', color: 'C', cost: 1, type: 'skill', rarity: 'S',
  n: [['w', 5]], up: { n: [['w', 8]] }, text: 'Gain {0} Ward.',
  play(c) { c.ward(c.N(0)); } });
card({ id: 'c_bulwark', name: 'Bulwark', color: 'C', cost: 2, type: 'skill', rarity: 'C',
  n: [['w', 13]], up: { n: [['w', 17]] }, text: 'Gain {0} Ward.',
  play(c) { c.ward(c.N(0)); } });
card({ id: 'c_frost', name: 'Frost Lattice', color: 'C', cost: 1, type: 'skill', rarity: 'C', target: true,
  n: [['w', 6], ['x', 1]], up: { n: [['w', 8], ['x', 2]] }, text: 'Gain {0} Ward. Apply {1} Dim.',
  play(c) { c.ward(c.N(0)); c.dim(c.N(1)); } });
card({ id: 'c_tide', name: 'Tidebreaker', color: 'C', cost: 1, type: 'attack', rarity: 'U', target: true,
  n: [], up: { cost: 0 }, text: 'Deal damage equal to your Ward.',
  play(c) { c.hit(Math.floor(c.wardNow * c.mult)); } });
card({ id: 'c_deep', name: 'Deep Water', color: 'C', cost: 1, type: 'skill', rarity: 'U',
  n: [], up: { cost: 0 }, text: 'Double your Ward.',
  play(c) { c.ward(c.wardNow); } });
card({ id: 'c_still', name: 'Still Glass', color: 'C', cost: 0, type: 'skill', rarity: 'C',
  n: [['w', 3]], up: { n: [['w', 5]] }, text: 'Gain {0} Ward. The next pane Deepens.',
  play(c) { c.ward(c.N(0)); c.nextDeepen(); } });
card({ id: 'c_vigil', name: 'Night Vigil', color: 'C', cost: 2, type: 'power', rarity: 'R',
  n: [], up: { cost: 1 }, text: 'Your Ward no longer fades.',
  play(c) { c.power('vigil', 1); } });
card({ id: 'c_echo', name: 'Azure Echo', color: 'C', cost: 1, type: 'skill', rarity: 'U',
  n: [['w', 3]], up: { n: [['w', 4]] }, text: 'Gain {0} Ward for each Cobalt pane in the window.',
  play(c) { c.ward(c.N(0) * c.count('C')); } });
card({ id: 'c_frozen', name: 'Frozen Moment', color: 'C', cost: 1, type: 'skill', rarity: 'R',
  n: [['x', 2], ['w', 6]], up: { n: [['x', 3], ['w', 9]] }, text: 'Apply {0} Dim to ALL. Gain {1} Ward.',
  play(c) { c.dimAll(c.N(0)); c.ward(c.N(1)); } });
card({ id: 'c_glacier', name: 'Glacier', color: 'C', cost: 1, type: 'skill', rarity: 'C',
  n: [['w', 7]], up: { n: [['w', 9]] }, text: 'Gain {0} Ward. After Cobalt, draw 2.',
  cond: (c) => c.prev === 'C',
  play(c) { c.ward(c.N(0)); if (c.prev === 'C') c.draw(2); } });
card({ id: 'c_bastion', name: 'Sapphire Bastion', color: 'C', cost: 2, type: 'power', rarity: 'R',
  n: [['x', 3]], up: { n: [['x', 4]] }, text: 'End of turn: gain {0} Ward per Cobalt pane set this turn.',
  play(c) { c.power('bastion', c.N(0)); } });
card({ id: 'c_mirror', name: 'Mirrorback', color: 'C', cost: 1, type: 'skill', rarity: 'C',
  n: [['w', 5]], up: { n: [['w', 7]] }, text: 'Gain {0} Ward. Draw 1.',
  play(c) { c.ward(c.N(0)); c.draw(1); } });

// ---------- AMBER: Light, cards, the window itself ----------
card({ id: 'a_shard', name: 'Amber Shard', color: 'A', cost: 0, type: 'skill', rarity: 'S',
  n: [['x', 1]], up: { n: [['x', 2]] }, text: 'Draw {0}.',
  play(c) { c.draw(c.N(0)); } });
card({ id: 'a_dawn', name: 'Dawn Pane', color: 'A', cost: 0, type: 'skill', rarity: 'C', shatter: true,
  n: [['x', 1]], up: { n: [['x', 2]] }, text: 'Gain {0} Light. Shatter.',
  play(c) { c.light(c.N(0)); } });
card({ id: 'a_insight', name: 'Gilded Insight', color: 'A', cost: 1, type: 'skill', rarity: 'C',
  n: [['x', 3]], up: { n: [['x', 4]] }, text: 'Draw {0}.',
  play(c) { c.draw(c.N(0)); } });
card({ id: 'a_halo', name: 'Halo Ring', color: 'A', cost: 1, type: 'attack', rarity: 'C',
  n: [['d', 4]], up: { n: [['d', 6]] }, text: 'Deal {0} to ALL. Draw 1.',
  play(c) { c.hitAll(c.N(0)); c.draw(1); } });
card({ id: 'a_flare', name: 'Solar Flare', color: 'A', cost: 2, type: 'attack', rarity: 'U',
  n: [['d', 3]], up: { n: [['d', 4]] }, text: 'Deal {0} to ALL for each color in the window.',
  play(c) { c.hitAll(c.N(0) * c.colors); } });
card({ id: 'a_leaf', name: 'Gold Leaf', color: 'A', cost: 0, type: 'skill', rarity: 'U', shatter: true,
  n: [], up: { shatter: false, text: 'The next pane\'s numbers are doubled.' }, text: 'The next pane\'s numbers are doubled. Shatter.',
  play(c) { c.goldLeaf(); } });
card({ id: 'a_sunbeam', name: 'Sunbeam', color: 'A', cost: 1, type: 'attack', rarity: 'C', target: true,
  n: [['d', 8]], up: { n: [['d', 11]] }, text: 'Deal {0}. After Ruby, gain 1 Light.',
  cond: (c) => c.prev === 'R',
  play(c) { c.hit(c.N(0)); if (c.prev === 'R') c.light(1); } });
card({ id: 'a_kindle', name: 'Kindle the Rose', color: 'A', cost: 1, type: 'power', rarity: 'R',
  n: [['x', 1]], up: { n: [['x', 2]] }, text: 'Radiance also gives 1 Light and draws {0}.',
  play(c) { c.power('kindle', c.N(0)); } });
card({ id: 'a_lantern', name: 'Lantern Bearer', color: 'A', cost: 1, type: 'power', rarity: 'U',
  n: [], up: { cost: 0 }, text: 'Draw 1 more card each turn.',
  play(c) { c.power('lantern', 1); } });
card({ id: 'a_gilt', name: 'Gilt Echo', color: 'A', cost: 1, type: 'skill', rarity: 'U',
  n: [], up: { cost: 0 }, text: 'Repeat the pane before it.',
  play(c) { c.echoPrev(); } });
card({ id: 'a_zenith', name: 'Zenith', color: 'A', cost: 2, type: 'skill', rarity: 'R',
  n: [], up: { cost: 1 }, text: 'Radiance now. The window stays.',
  play(c) { c.radianceNow(); } });
card({ id: 'a_kaleido', name: 'Kaleidoscope', color: 'A', cost: 1, type: 'skill', rarity: 'U', shatter: true,
  n: [], up: { cost: 0 }, text: 'Gain 1 Light for each color in the window. Shatter.',
  play(c) { c.light(c.colors); } });

// ---------- VERDANT: Ivy, healing, Thorns ----------
card({ id: 'v_shard', name: 'Verdant Shard', color: 'V', cost: 1, type: 'skill', rarity: 'S', target: true,
  n: [['v', 4]], up: { n: [['v', 6]] }, text: 'Apply {0} Ivy.',
  play(c) { c.ivy(c.N(0)); } });
card({ id: 'v_creep', name: 'Creeping Ivy', color: 'V', cost: 1, type: 'skill', rarity: 'C',
  n: [['v', 3]], up: { n: [['v', 4]] }, text: 'Apply {0} Ivy to ALL enemies.',
  play(c) { c.ivyAll(c.N(0)); } });
card({ id: 'v_thorn', name: 'Thornwall', color: 'V', cost: 1, type: 'skill', rarity: 'C',
  n: [['w', 5], ['t', 2]], up: { n: [['w', 7], ['t', 3]] }, text: 'Gain {0} Ward and {1} Thorns.',
  play(c) { c.ward(c.N(0)); c.thorns(c.N(1)); } });
card({ id: 'v_over', name: 'Overgrowth', color: 'V', cost: 1, type: 'skill', rarity: 'U', target: true,
  n: [], up: { cost: 0 }, text: 'Double the enemy\'s Ivy.',
  play(c) { if (c.target) c.ivy(c.target.ivy, true); } });
card({ id: 'v_bloom', name: 'Blossom', color: 'V', cost: 1, type: 'skill', rarity: 'C', shatter: true,
  n: [['h', 6]], up: { n: [['h', 9]] }, text: 'Heal {0}. Shatter.',
  play(c) { c.heal(c.N(0)); } });
card({ id: 'v_sapling', name: 'Sapling', color: 'V', cost: 0, type: 'skill', rarity: 'C', target: true,
  n: [['v', 2]], up: { n: [['v', 3]] }, text: 'Apply {0} Ivy. Draw 1.',
  play(c) { c.ivy(c.N(0)); c.draw(1); } });
card({ id: 'v_root', name: 'Rootbind', color: 'V', cost: 2, type: 'attack', rarity: 'C', target: true,
  n: [['d', 8], ['v', 4]], up: { n: [['d', 10], ['v', 6]] }, text: 'Deal {0}. Apply {1} Ivy.',
  play(c) { c.hit(c.N(0)); c.ivy(c.N(1)); } });
card({ id: 'v_wild', name: 'Wildgrowth', color: 'V', cost: 1, type: 'power', rarity: 'R',
  n: [['x', 2]], up: { n: [['x', 3]] }, text: 'Start of turn: apply {0} Ivy to ALL.',
  play(c) { c.power('wild', c.N(0)); } });
card({ id: 'v_wither', name: 'Wither', color: 'V', cost: 1, type: 'attack', rarity: 'U', target: true,
  n: [['d', 3]], up: { n: [['d', 6]] }, text: 'Deal {0} plus the enemy\'s Ivy.',
  play(c) { c.hit(c.N(0) + (c.target ? c.target.ivy : 0)); } });
card({ id: 'v_moss', name: 'Mossheart', color: 'V', cost: 1, type: 'power', rarity: 'U',
  n: [['x', 3]], up: { n: [['x', 4]] }, text: 'When you set a Verdant pane, gain {0} Ward.',
  play(c) { c.power('moss', c.N(0)); } });
card({ id: 'v_guard', name: 'Bramble Guard', color: 'V', cost: 1, type: 'skill', rarity: 'C', target: true,
  n: [['w', 5], ['v', 2]], up: { n: [['w', 7], ['v', 3]] }, text: 'Gain {0} Ward. Apply {1} Ivy.',
  play(c) { c.ward(c.N(0)); c.ivy(c.N(1)); } });
card({ id: 'v_seed', name: 'Seedfall', color: 'V', cost: 1, type: 'skill', rarity: 'U',
  n: [['v', 2]], up: { n: [['v', 3]] }, text: 'Apply {0} Ivy to a random enemy 3 times.',
  play(c) { for (let i = 0; i < 3; i++) c.ivyRandom(c.N(0)); } });

// ---------- CLEAR and SOOT ----------
card({ id: 'x_clear', name: 'Clear Pane', color: 'X', cost: 0, type: 'skill', rarity: 'U',
  n: [['x', 1]], up: { n: [['x', 2]] }, text: 'Draw {0}. Clear: the next pane Deepens.',
  play(c) { c.draw(c.N(0)); } });
card({ id: 's_soot', name: 'Soot Pane', color: 'S', cost: 1, type: 'status', rarity: 'X', shatter: true,
  n: [], text: 'Dark: no seams beside it. Shatter.',
  play() {} });

export const STARTER = ['r_shard', 'r_shard', 'r_shard', 'r_shard', 'c_shard', 'c_shard', 'c_shard', 'c_shard', 'a_shard', 'v_shard'];

export const REWARD_POOL = Object.values(CARDS).filter((c) => c.rarity === 'C' || c.rarity === 'U' || c.rarity === 'R').map((c) => c.id);

// Resolved view of a card instance (id + annealed flag).
export function cardStats(inst) {
  const d = CARDS[inst.id];
  const up = inst.up ? d.up : null;
  return {
    def: d,
    id: d.id,
    name: d.name + (inst.up ? '+' : ''),
    color: d.color,
    cost: up && up.cost !== undefined ? up.cost : d.cost,
    type: d.type,
    rarity: d.rarity,
    target: !!d.target,
    n: up && up.n ? up.n : d.n,
    text: up && up.text ? up.text : d.text,
    shatter: up && up.shatter !== undefined ? up.shatter : d.shatter,
    up: !!inst.up,
  };
}

export function canUpgrade(inst) {
  return !inst.up && CARDS[inst.id].type !== 'status';
}
