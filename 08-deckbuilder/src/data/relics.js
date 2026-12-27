// Relics: small leaded treasures that bend the rules for the whole run.
export const RELICS = {
  loupe: { name: "Glazier's Loupe", text: 'The first Blend each turn fires twice.', color: 'A', icon: 'eye' },
  spool: { name: 'Lead Spool', text: 'Start each fight with 8 Ward.', color: 'C', icon: 'spool' },
  sundial: { name: 'Sundial', text: 'Gain 1 extra Light on your first turn.', color: 'A', icon: 'sun' },
  prism: { name: 'Prism Shard', text: 'Radiance needs only 4 panes.', color: 'X', icon: 'prism' },
  emberlens: { name: 'Ember Lens', text: 'Ember Blends deal 3 more.', color: 'R', icon: 'flame' },
  bead: { name: 'Cold Bead', text: 'Keep up to 6 Ward between turns.', color: 'C', icon: 'bead' },
  seed: { name: 'Ivy Seed', text: 'Ivy you apply is 1 higher.', color: 'V', icon: 'leaf' },
  grozing: { name: 'Grozing Iron', text: 'Deepen doubles numbers instead of x1.5.', color: 'X', icon: 'tool' },
  coal: { name: 'Kiln Coal', text: 'Heal 5 after each fight.', color: 'R', icon: 'coal' },
  rosemed: { name: 'Rose Medallion', text: 'Radiance deals 2 more per color.', color: 'R', icon: 'rose' },
  clapper: { name: 'Bell Clapper', text: 'Every 8th pane you set deals 8 to all enemies.', color: 'A', icon: 'bell' },
  diamond: { name: 'Diamond Cutter', text: 'Start each fight with 1 Temper.', color: 'X', icon: 'diamond' },
  heart: { name: 'Leaded Heart', text: '12 more max health.', color: 'R', icon: 'heart' },
  shell: { name: 'Tide Shell', text: 'Tide Blends heal 2 more.', color: 'V', icon: 'shell' },
  gilthalo: { name: 'Gilt Halo', text: 'Halo Blends give 3 more Ward.', color: 'A', icon: 'halo' },
  violet: { name: 'Violet Thread', text: 'Violet Blends apply 2 Crack.', color: 'C', icon: 'thread' },
  purse: { name: "Cutter's Purse", text: 'Shop prices are 20% lower.', color: 'A', icon: 'coin' },
  briarpin: { name: 'Briar Pin', text: 'Briar Blends apply 2 more Ivy.', color: 'V', icon: 'thorn' },
};

export const RELIC_POOL = Object.keys(RELICS);
