// Staged moments for the review pictures: hero, action, peak, end (and title).

import { WALL_H } from './sim/world.js';

function fresh(game, hud, layout) {
  game.bot.setOn(false);
  game.enemies.frozen = false;
  game.startRun();
  hud.onStart();
  game.world.setLayoutNow(layout);
  game.enemies.reset(); game.projectiles.reset(); game.pickups.reset();
  game.director.state = 'scene';
  game.director.wave = Math.min(game.director.wave, 4);
}

function face(p, x, y, z) {
  const dx = x - p.x, dz = z - p.z, dy = y - (p.y + p.eye);
  p.yaw = Math.atan2(-dx, -dz);
  p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
}

export function stageScene(name, game, view, hud) {
  const p = game.player, en = game.enemies, ar = game.arsenal;
  if (name === 'title') {
    game.bot.setOn(false);
    game.resetRun(); game.phase = 'title';
    hud.showTitle();
    return;
  }
  if (name === 'hero') {
    fresh(game, hud, 2);
    game.director.wave = 2;
    p.x = 3.2; p.y = 0; p.z = 12.5; p.vx = p.vy = p.vz = 0;
    const w = en.spawn('welder', 2.4, 0, 7.4);
    const s = en.spawn('smelter', -4.5, 0, -1.5);
    const h = en.spawn('hornet', 6.5, 4.6, 3.5); h.hoverY = 4.6;
    const t1 = en.spawn('tick', -1.2, 0, 9.0);
    const t2 = en.spawn('tick', 4.8, 0, 6.2);
    for (const e of en.list) { e.state = 'move'; e.t = 0; e.vy = 0; }
    w.yaw = Math.atan2(p.x - w.x, p.z - w.z); w.state = 'windup'; w.glow = 1;
    s.yaw = Math.atan2(p.x - s.x, p.z - s.z) + 0.5;
    t1.yaw = Math.atan2(p.x - t1.x, p.z - t1.z); t2.yaw = Math.atan2(p.x - t2.x, p.z - t2.z);
    ar.cur = ar.want = 1;
    ar.st[1].heat = 0.55;
    face(p, 2.2, 1.25, 6.0);
    p.yaw += 0.12;
    en.frozen = true;
    for (let i = 0; i < 40; i++) game.tick(1 / 60);
    face(p, 2.2, 1.2, 6.0); p.yaw += 0.1;
    // a shot in flight: the cannon has just fired
    game.input.fire = true;
    for (let i = 0; i < 2; i++) game.tick(1 / 60);
    game.input.fire = false;
    for (const e of en.list) e.flash.fill(0);
    face(p, 2.2, 1.2, 6.0); p.yaw += 0.1;
    return;
  }
  if (name === 'action') {
    fresh(game, hud, 1);
    game.director.wave = 1;
    game.director.state = 'fight';
    game.director.queue = ['tick', 'hornet', 'welder', 'tick'];
    p.x = 0; p.z = 10;
    en.spawn('welder', -3, 0, 2);
    en.spawn('tick', 3, 0, 3);
    en.spawn('tick', 5, 0, 1);
    const h = en.spawn('hornet', 0, 5, -2); h.hoverY = 4.5;
    en.spawn('hornet', -6, 5.5, 0);
    game.bot.setOn(true);
    for (let i = 0; i < 60 * 4; i++) { game.tick(1 / 60); if (p.temp > 60) p.temp = 40; }
    return;
  }
  if (name === 'peak') {
    fresh(game, hud, 5);
    game.director.wave = 5; game.director.state = 'fight';
    p.x = 0; p.z = 12;
    const b = game.bossCtl;
    game.boss = b.spawn();
    const e = game.boss;
    // skip the descent, break three vents, leave one
    b.t = 6; e.intro = false; e.y = 9.2;
    for (let k = 0; k < 4; k++) {
      const gname = 'vent' + k;
      if (k === 3) continue;
      e.groups[gname].alive = false; e.groups[gname].hp = -1;
      for (let i = 0; i < e.n; i++) if (e.T.parts[i].group === gname) e.attached[i] = 0;
    }
    b.toPhase2(e);
    game.bot.setOn(true);
    for (let i = 0; i < 60 * 3.2; i++) { game.tick(1 / 60); if (p.temp > 50) p.temp = 30; }
    b.beamOn = true; b.beamT = 0.5;
    for (let i = 0; i < 30; i++) { game.tick(1 / 60); if (p.temp > 50) p.temp = 30; }
    return;
  }
  if (name === 'end') {
    fresh(game, hud, 5);
    game.director.wave = 5;
    game.playTime = 287.4;
    game.score = 48620;
    Object.assign(game.stats, { kills: 74, parts: 213, shots: 1880, hits: 1205, taken: 412, maxTemp: 91, pickups: 22 });
    game.endRun('win');
    game.overT = 5;
    for (let i = 0; i < 20; i++) game.tick(1 / 60);
    return;
  }
}
