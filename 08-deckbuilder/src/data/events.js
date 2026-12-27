// Chapels and crypts between fights. Each option has a short label, an outcome line, and an apply(run, rng).
// Effects return a message shown after the choice.

export const EVENTS = [
  {
    id: 'font', title: 'The Cracked Font', art: 'font',
    text: 'Rain has pooled in a broken font. The water glows faintly blue.',
    options: [
      { label: 'Drink', detail: 'Heal 18', apply: (r) => { r.heal(18); return 'You feel whole again.'; } },
      { label: 'Fill a flask', detail: '+6 max health', apply: (r) => { r.maxHp += 6; r.hp += 6; return 'The flask hums at your belt.'; } },
    ],
  },
  {
    id: 'ghost', title: "The Glassblower's Ghost", art: 'ghost',
    text: 'A pale figure at a cold furnace offers to reheat your glass.',
    options: [
      { label: 'Let it work', detail: 'Anneal 2 random panes, lose 7 health', apply: (r, rng) => { r.damage(7); const n = r.upgradeRandom(2, rng); return n ? `${n} panes come out brighter.` : 'Nothing left to anneal.'; } },
      { label: 'Walk on', detail: 'Nothing happens', apply: () => 'The furnace stays cold.' },
    ],
  },
  {
    id: 'medallion', title: 'A Fallen Medallion', art: 'medallion',
    text: 'A medallion lies in the rubble, warm to the touch, crusted in soot.',
    options: [
      { label: 'Take it', detail: 'Gain a relic, add a Soot Pane', apply: (r, rng) => { const id = r.gainRandomRelic(rng); r.addCard('s_soot'); return id ? `You take the ${id}.` : 'It crumbles.'; } },
      { label: 'Leave it', detail: 'Nothing happens', apply: () => 'It is not yours to take.' },
    ],
  },
  {
    id: 'moths', title: 'Moths at the Lamp', art: 'moths',
    text: 'Dusk moths crowd a guttering lamp, wings whispering.',
    options: [
      { label: 'Shoo them', detail: 'Lose 6 health, remove a pane', apply: (r) => { r.damage(6); r.pendingRemove = 1; return 'They scatter into the dark.'; } },
      { label: 'Feed the lamp', detail: 'Pay 30 gold, gain a rare pane', needGold: 30, apply: (r, rng) => { r.gold -= 30; const id = r.addRandomCard(rng, 'R'); return `The flame shows you ${id}.`; } },
    ],
  },
  {
    id: 'mirror', title: 'The Mirror Crypt', art: 'mirror',
    text: 'A silvered pane shows your deck, but not quite as it is.',
    options: [
      { label: 'Gaze in', detail: 'Copy a random pane, lose 5 health', apply: (r, rng) => { r.damage(5); const id = r.duplicateRandom(rng); return id ? `A second ${id} steps out.` : 'Nothing looks back.'; } },
      { label: 'Smash it', detail: 'Gain 40 gold', apply: (r) => { r.gold += 40; return 'Silver scatters like coins.'; } },
    ],
  },
  {
    id: 'bell', title: 'The Bell Tower', art: 'bell',
    text: 'A great bell hangs still. The rope is within reach.',
    options: [
      { label: 'Ring it', detail: 'Anneal a random pane, gain 25 gold', apply: (r, rng) => { r.upgradeRandom(1, rng); r.gold += 25; return 'The note rolls through the nave.'; } },
      { label: 'Rest beneath it', detail: 'Heal 10', apply: (r) => { r.heal(10); return 'You sleep a while in the quiet.'; } },
    ],
  },
  {
    id: 'pilgrim', title: 'The Lamplighter', art: 'pilgrim',
    text: 'An old lamplighter offers trades for your road.',
    options: [
      { label: 'Trade', detail: 'Remove a pane, gain 20 gold', apply: (r) => { r.pendingRemove = 1; r.gold += 20; return 'Your pack feels lighter.'; } },
      { label: 'Accept gifts', detail: 'Gain 2 random panes', apply: (r, rng) => { const a = r.addRandomCard(rng); const b = r.addRandomCard(rng); return `You take ${a} and ${b}.`; } },
    ],
  },
];
