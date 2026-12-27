// The glass that fights back. Each enemy has moves (their intents) and a way to choose the next one.
// Move fields: dmg + hits (attack), ward, temper (self), allyTemper, heal (lowest ally),
// dim / crack / ivy (on you), soot (seams smothered), shade (no Radiance), sootCards, summon.

export const ENEMIES = {};
function enemy(def) { ENEMIES[def.id] = def; }

function cycle(list) {
  return (e) => list[(e.moveCount) % list.length];
}
function randomNoRepeat(weights, maxRepeat = 2) {
  return (e, c, rng) => {
    const keys = Object.keys(weights);
    let choice;
    for (let tries = 0; tries < 20; tries++) {
      choice = rng.weighted(keys, (k) => weights[k]);
      const h = e.history;
      let rep = 0;
      for (let i = h.length - 1; i >= 0 && h[i] === choice; i--) rep++;
      if (rep < maxRepeat) break;
    }
    return choice;
  };
}

enemy({ id: 'mite', name: 'Shard Mite', hp: [13, 16], size: [0.86, 0.7], gold: 6,
  moves: {
    nip: { name: 'Nip', dmg: 5 },
    scatter: { name: 'Scatter', dmg: 3, hits: 2 },
  },
  ai: randomNoRepeat({ nip: 1, scatter: 1 }) });

enemy({ id: 'toad', name: 'Leadback Toad', hp: [40, 44], size: [0.95, 0.72], gold: 10,
  moves: {
    tongue: { name: 'Tongue Lash', dmg: 8 },
    puff: { name: 'Puff Up', ward: 8, dmg: 4 },
    slam: { name: 'Belly Slam', dmg: 12 },
  },
  ai: cycle(['tongue', 'puff', 'slam']) });

enemy({ id: 'moth', name: 'Dusk Moth', hp: [30, 34], size: [1.0, 0.8], gold: 9,
  moves: {
    wing: { name: 'Wingbeat', dmg: 6 },
    eclipse: { name: 'Eclipse', shade: 1, ward: 5 },
    dust: { name: 'Dusk Powder', dmg: 3, dim: 2 },
  },
  first: 'eclipse',
  ai: randomNoRepeat({ wing: 2, eclipse: 1, dust: 1.2 }, 1) });

enemy({ id: 'serpent', name: 'Grisaille Serpent', hp: [44, 48], size: [1.0, 1.05], gold: 12,
  moves: {
    spit: { name: 'Soot Spit', dmg: 5, soot: 2 },
    bite: { name: 'Bite', dmg: 9 },
    coil: { name: 'Coil', temper: 2, ward: 6 },
  },
  ai: cycle(['spit', 'bite', 'coil', 'bite']) });

enemy({ id: 'wraith', name: 'Bell Wraith', hp: [46, 50], size: [0.8, 1.0], gold: 12,
  moves: {
    toll: { name: 'Toll', dmg: 5, grows: 4 },
    hum: { name: 'Hum', ward: 9 },
  },
  ai: cycle(['toll', 'toll', 'hum']) });

enemy({ id: 'hound', name: 'Mirror Hound', hp: [38, 42], size: [1.05, 0.78], gold: 11,
  moves: {
    snap: { name: 'Snap', dmg: 5, hits: 2 },
    glare: { name: 'Glare', dmg: 4, crack: 2 },
    lunge: { name: 'Lunge', dmg: 11 },
  },
  ai: randomNoRepeat({ snap: 2, glare: 1, lunge: 1.5 }, 1) });

enemy({ id: 'sprite', name: 'Candle Sprite', hp: [18, 21], size: [0.5, 0.72], gold: 7,
  moves: {
    kindle: { name: 'Kindle', allyTemper: 2 },
    spark: { name: 'Spark', dmg: 4 },
    mend: { name: 'Mend', heal: 8 },
  },
  ai: (e, c, rng) => {
    const hurt = c.enemies.some((o) => o.alive && o !== e && o.hp < o.maxHp * 0.6);
    if (hurt && e.history[e.history.length - 1] !== 'mend') return 'mend';
    return e.history[e.history.length - 1] === 'kindle' ? 'spark' : rng.pick(['kindle', 'spark']);
  } });

enemy({ id: 'briar', name: 'Thorn Briar', hp: [50, 54], size: [1.0, 0.92], gold: 12, thorns: 3,
  moves: {
    lash: { name: 'Lash', dmg: 8 },
    seed: { name: 'Seed Pod', ivy: 3, dmg: 3 },
    overgrow: { name: 'Overgrow', ward: 10, temper: 1 },
  },
  ai: cycle(['seed', 'lash', 'overgrow', 'lash']) });

enemy({ id: 'petal', name: 'Petal Shard', hp: [12, 12], size: [0.5, 0.55], gold: 0,
  moves: { cut: { name: 'Cut', dmg: 5 } },
  ai: () => 'cut' });

// ---------- elites ----------
enemy({ id: 'knight', name: 'Lancet Knight', hp: [86, 90], size: [0.95, 1.25], gold: 30, elite: true,
  moves: {
    guard: { name: 'Shield Wall', ward: 10, dmg: 6 },
    cleave: { name: 'Cleave', dmg: 15 },
    oath: { name: 'Oath of Lead', temper: 3 },
  },
  ai: cycle(['guard', 'cleave', 'oath', 'cleave']) });

enemy({ id: 'warden', name: 'Iron Warden', hp: [100, 106], size: [1.2, 1.2], gold: 32, elite: true,
  moves: {
    molten: { name: 'Molten Lead', dmg: 8, sootCards: 2 },
    solder: { name: 'Solder', ward: 16 },
    anvil: { name: 'Anvil', dmg: 19 },
  },
  ai: cycle(['molten', 'solder', 'anvil']) });

enemy({ id: 'choir', name: 'Choir Face', hp: [30, 33], size: [0.62, 0.66], gold: 11, elite: true,
  moves: {
    chord: { name: 'Chord', dmg: 5 },
    hymn: { name: 'Hymn', dmg: 3, dim: 1 },
    swell: { name: 'Swell', allyTemper: 1, temper: 1 },
  },
  ai: (e) => ['chord', 'hymn', 'swell'][(e.moveCount + e.slot) % 3] });

// ---------- boss ----------
enemy({ id: 'eye', name: 'The Rose Eye', hp: [300, 300], size: [1.55, 1.55], gold: 0, boss: true,
  moves: {
    gaze: { name: 'Gaze', dmg: 13 },
    storm: { name: 'Petal Storm', dmg: 4, hits: 4 },
    eclipse: { name: 'Eclipse', shade: 1, ward: 15 },
    bloom: { name: 'Bloom', summon: ['petal', 'petal'] },
    unblink: { name: 'Unblinking', temper: 3, ward: 10 },
  },
  ai: (e, c) => {
    if (e.hp <= e.maxHp * 0.5 && !e.flags.half) { e.flags.half = true; return 'unblink'; }
    const alive = c.enemies.filter((o) => o.alive && o !== e).length;
    const seq = ['gaze', 'storm', 'eclipse', 'bloom', 'gaze', 'storm'];
    let m = seq[e.moveCount % seq.length];
    if (m === 'bloom' && alive >= 2) m = 'gaze';
    return m;
  } });

// ---------- encounters by tier ----------
export const ENCOUNTERS = {
  easy: [['mite', 'mite'], ['toad'], ['moth'], ['sprite', 'mite'], ['hound']],
  mid: [['serpent'], ['mite', 'mite', 'mite'], ['wraith'], ['moth', 'mite'], ['briar'], ['toad', 'sprite'], ['hound', 'mite']],
  hard: [['wraith', 'sprite'], ['serpent', 'mite'], ['hound', 'hound'], ['briar', 'sprite'], ['toad', 'moth'], ['serpent', 'moth'], ['wraith', 'mite', 'mite']],
  elite: [['knight'], ['warden'], ['choir', 'choir', 'choir']],
  boss: [['eye']],
};
