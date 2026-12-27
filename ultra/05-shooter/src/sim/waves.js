// The wave director: which machines come, from where, how many at once, and how the arena reshapes between waves.

export const WAVES = [
  { layout: 0, title: 'WAVE 1', sub: 'TEAR THE MACHINES APART BEFORE YOU MELT', mix: [['tick', 6], ['hornet', 2], ['tick', 3]], maxAlive: 7, gap: 0.9 },
  { layout: 1, title: 'WAVE 2', sub: 'PISTONS RISING', mix: [['tick', 4], ['welder', 2], ['hornet', 3], ['tick', 4], ['welder', 1]], maxAlive: 8, gap: 0.85 },
  { layout: 2, title: 'WAVE 3', sub: 'CHANNELS OPEN', mix: [['welder', 2], ['tick', 4], ['smelter', 1], ['hornet', 3], ['tick', 3], ['welder', 2]], maxAlive: 9, gap: 0.8 },
  { layout: 3, title: 'WAVE 4', sub: 'GO HIGH', mix: [['lancer', 2], ['tick', 5], ['hornet', 3], ['welder', 3], ['smelter', 1], ['tick', 3]], maxAlive: 10, gap: 0.75 },
  { layout: 4, title: 'WAVE 5', sub: 'EVERYTHING', mix: [['hornet', 3], ['welder', 3], ['lancer', 2], ['tick', 5], ['smelter', 1], ['hornet', 2], ['tick', 4], ['welder', 2], ['smelter', 1]], maxAlive: 12, gap: 0.7 },
  { layout: 5, title: 'THE FOUNDRY HEART', sub: 'BREAK THE VENTS, COOL THE CORE', boss: true, mix: [], maxAlive: 6, gap: 1 },
];

export class Director {
  constructor(game) { this.game = game; this.reset(); }

  reset() {
    this.wave = -1; this.queue = []; this.state = 'idle'; this.t = 0; this.spawnT = 0; this.spawned = 0; this.total = 0;
    this.banner = null; this.bannerT = 0;
  }

  begin() { this.nextWave(); }

  nextWave() {
    const g = this.game;
    this.wave++;
    if (this.wave >= WAVES.length) return;
    const W = WAVES[this.wave];
    this.queue = [];
    for (const [type, n] of W.mix) for (let i = 0; i < n; i++) this.queue.push(type);
    this.total = this.queue.length; this.spawned = 0;
    if (g.world.layoutTo !== W.layout) {
      g.world.startTransition(W.layout);
      this.state = 'reshape'; this.t = 0;
      g.emit('reshape', 0, 0, 0, W.layout, 0, 0, null);
    } else { this.state = 'fight'; this.t = 0; }
    this.banner = W; this.bannerT = 0;
    g.emit('wave', 0, 0, 0, this.wave, 0, 0, null);
  }

  update(dt) {
    const g = this.game, W = WAVES[this.wave];
    this.t += dt; this.bannerT += dt;
    if (!W) return;
    if (this.state === 'reshape') {
      if (!g.world.transitioning && this.t > 1.2) { this.state = 'fight'; this.t = 0; this.spawnT = 0.6; if (W.boss) g.startBoss(); }
      return;
    }
    if (this.state === 'fight') {
      this.spawnT -= dt;
      const alive = g.enemies.count - (g.boss && g.boss.alive ? 1 : 0);
      if (!W.boss && this.queue.length && this.spawnT <= 0 && alive < W.maxAlive) {
        const type = this.queue.shift();
        this.spawnOne(type);
        this.spawned++;
        this.spawnT = W.gap * (0.6 + Math.random() * 0.8);
      }
      if (W.boss) return; // the boss drives its own adds and the win
      if (!this.queue.length && g.enemies.count === 0) {
        this.state = 'clear'; this.t = 0;
        g.onWaveClear(this.wave);
      }
      return;
    }
    if (this.state === 'clear') {
      if (this.t > 2.6) this.nextWave();
    }
  }

  spawnOne(type) {
    const g = this.game, w = g.world, p = g.player;
    let list;
    if (type === 'hornet') list = w.spawns.air;
    else if (type === 'lancer') list = w.spawns.perch;
    else if (type === 'smelter') list = w.spawns.floor;
    else list = Math.random() < 0.35 ? w.spawns.balcony : w.spawns.floor;
    // prefer spots away from the player
    let best = null, bs = -1e9;
    for (const s of list) {
      const d = Math.hypot(s[0] - p.x, s[2] - p.z);
      let sc = Math.min(d, 22) + Math.random() * 10;
      if (d < 8) sc -= 30;
      if (type === 'lancer') for (const e of g.enemies.list) if (e.typeName === 'lancer' && Math.hypot(e.x - s[0], e.z - s[2]) < 3) sc -= 50;
      if (sc > bs) { bs = sc; best = s; }
    }
    if (type === 'lancer') {
      const e = g.enemies.spawn('lancer', best[0], best[1] + 7, best[2]);
      e.vy = -4; e.state = 'hop'; e.grounded = false;
      return e;
    }
    return g.enemies.spawn(type, best[0], best[1] + (type === 'hornet' ? 0 : 0.2), best[2]);
  }

  get remaining() {
    return this.queue.length + this.game.enemies.count - (this.game.boss && this.game.boss.alive ? 1 : 0);
  }
}
