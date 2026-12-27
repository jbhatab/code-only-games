// Staged moments for the test rig and for screenshots: real game states built by placing
// the athletes and running the simulation into the moment.
import { DT } from './config.js';

function stepN(game, s, hold) {
  const n = Math.round(s / DT);
  for (let i = 0; i < n; i++) { if (hold) hold(); game.tick(DT); }
}

function clean(ctx) {
  const { hud, fx } = ctx;
  hud.introT = 0;
  hud.el.intro.classList.add('hidden');
  hud.bannerT = 0;
  hud.el.banner.className = 'banner';
  for (const t of fx.texts) { t.on = false; t.mesh.visible = false; }
}

function setup(ctx, opp, score, sunset) {
  const { game, startGame, director } = ctx;
  startGame(opp);
  game.phase = 'live';
  game.live = true;
  game.score = score.slice();
  game.sunset = game.sunsetTarget = sunset;
  game.botOn = false;
  game.frozen[1] = true;
  clean(ctx);
  director.setMode('game');
  director.cut = true;
}

function giveBall(game, a, x, z, yaw) {
  const o = game.other(a);
  game.offense = a; game.defense = o;
  const b = game.ball;
  b.state = 'held'; b.holder = a; b.shooter = null; b.shot = null; b.passTo = null;
  for (const q of game.athletes) { q.hasBall = false; q.setState('move'); q.input.reset(); }
  a.hasBall = true;
  a.teleport(x, z, yaw);
  a.animator.ballPos.set(x - 0.3, 0.9, z - 0.3);
  a.animator.dr.active = false;
  game.needClear = false;
}

export function stage(name, ctx) {
  const { game, director, view, hud } = ctx;
  if (name === 'hero') {
    // a pull up jumper at the top of its rise, the defender a step late
    setup(ctx, 'wire', [6, 5], 0.42);
    const p = game.player, o = game.opp;
    giveBall(game, p, -1.6, 5.4, Math.atan2(1.6, -5.4));
    o.teleport(-0.9, 3.7, Math.atan2(-0.7, 1.7));
    stepN(game, 0.3);
    p.beginShot(game);
    stepN(game, 0.44, () => { p.input.shoot = true; });
    director.setMode('hero');
    // a tall screen pulls back and widens so the shooter, defender and rim all fit
    const tall = director.aspect < 1;
    view.heroPos.set(p.pos.x - (tall ? 3.6 : 2.7), tall ? 1.0 : 0.75, p.pos.z + (tall ? 2.6 : 0.7));
    view.heroLook.set(p.pos.x * 0.55, tall ? 2.2 : 2.45, p.pos.z * 0.62);
    view.heroFov = tall ? 72 : 52;
    director.heroUntil = game.time + 2;
    clean(ctx);
  } else if (name === 'action') {
    // a crossover at full speed with the defender caught leaning the wrong way
    setup(ctx, 'flicker', [4, 3], 0.3);
    const p = game.player, o = game.opp;
    giveBall(game, p, -1.0, 6.9, Math.atan2(1.0, -6.9));
    o.teleport(-0.75, 5.05, Math.atan2(-0.25, 1.85));
    stepN(game, 0.5, () => { p.input.mz = -0.15; });
    o.vel.set(-3.0, 0, 0);
    p.input.reset();
    p.beginCross(game, 1);
    stepN(game, 0.14);
    director.setMode('hero');
    const tall = director.aspect < 1;
    view.heroPos.set(p.pos.x - (tall ? 5.6 : 4.1), tall ? 1.5 : 1.0, (p.pos.z + o.pos.z) / 2 + (tall ? 2.0 : 1.3));
    view.heroLook.set((p.pos.x + o.pos.x) / 2 + 0.2, tall ? 1.25 : 1.05, (p.pos.z + o.pos.z) / 2 - 0.2);
    view.heroFov = tall ? 62 : 44;
    director.heroUntil = game.time + 2;
    clean(ctx);
  } else if (name === 'dunk') {
    // the same drive as the peak, left running live (for filming the motion)
    setup(ctx, 'mason', [10, 9], 0.97);
    const p = game.player, o = game.opp;
    p.heated = 20; p.heat = 1;
    game.heatLook = 1;
    giveBall(game, p, 2.6, 6.0, Math.atan2(-2.6, -6.0));
    o.teleport(4.2, 5.8, Math.atan2(-1.9, -1.6));
    director.cut = true;
    game.frozen[0] = true;
    game.scripted = (g) => {
      const a = g.player;
      if (a.state === 'move' && a.hasBall) {
        const d = Math.hypot(a.pos.x, a.pos.z);
        a.input.mx = -a.pos.x / d; a.input.mz = -a.pos.z / d;
        if (d < 2.4 && !a.input.shoot) { a.input.shoot = true; a.input.shootDown = true; }
      }
    };
  } else if (name === 'peak') {
    // HEATED, game point, the player throws it down and the replay picks it up from below
    setup(ctx, 'mason', [10, 9], 0.97);
    const p = game.player, o = game.opp;
    p.heated = 20; p.heat = 1;
    game.heatLook = 1;
    giveBall(game, p, 1.3, 3.2, Math.atan2(-1.3, -3.2));
    o.teleport(3.2, 4.8, Math.atan2(-1.9, -1.6));
    p.vel.set(-1.3, 0, -3.2).normalize().multiplyScalar(5.2);
    stepN(game, 0.08, () => { p.input.mx = -0.37; p.input.mz = -0.93; });
    p.beginShot(game);
    let guard = 0;
    while (!game.replay && guard++ < 400) game.tick(DT);
    if (game.replay) { director.setMode('replay'); stepN(game, 2.0); }
    clean(ctx);
  } else if (name === 'end') {
    // a real game with the bot playing, then the result screen
    ctx.startGame('flicker');
    game.botOn = true;
    let guard = 0;
    while (game.phase !== 'over' && guard++ < 60 * 900) game.tick(DT);
    stepN(game, 1.2);
    game.botOn = false;
    clean(ctx);
    hud.pendingEnd = 0;
    hud.showEnd();
  } else if (name === 'title') {
    ctx.toTitle();
  }
}
