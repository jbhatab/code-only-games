// Staged moments for the test rig: real play, fast forwarded with the built in commander.
import { REINFORCE, refill } from './battles.js';
import { M_FIGHT } from './sim.js';

function run(game, seconds, until) {
  const n = Math.round(seconds * 60);
  for (let i = 0; i < n; i++) {
    game.tick();
    if (until && until()) break;
  }
}

// Start a run and jump to a given battle with the army it would plausibly have.
function jump(game, index) {
  // the staged scenes play the same way every time
  game.fixedSeed = 7;
  game.start();
  game.fixedSeed = undefined;
  for (let i = 1; i <= index; i++) {
    refill(game.roster);
    for (const r of REINFORCE[i]) game.roster.push(Object.assign({}, r));
  }
  // the folios skipped over count as won
  game.stats.battlesWon = index;
  game.beginBattle(index);
}

export function stage(name, game, bot, input) {
  let frame = null;
  game.phase = 'title';
  bot.set(true);
  switch (name) {
    case 'hero': {
      jump(game, 0);
      run(game, 27);
      // lean in over the thick of the fight
      const s = game.sim;
      let x = 0, z = 0, n = 0;
      for (let i = 0; i < s.n; i++) if (s.mode[i] === M_FIGHT) { x += s.x[i]; z += s.z[i]; n++; }
      if (n > 20) frame = { zoom: 2.3, x: x / n, z: z / n };
      break;
    }
    case 'action': {
      jump(game, 1);
      run(game, 16, () => game.sim.regs.filter((R) => R.fighting > 10).length >= 4);
      run(game, 3);
      break;
    }
    case 'peak': {
      jump(game, 2);
      const gate = () => game.world.sections && game.world.sections.some((s) => s.kind === 'gate' && !s.alive);
      run(game, 95, gate);
      run(game, 5);
      break;
    }
    case 'end': {
      jump(game, 2);
      run(game, 240, () => game.phase === 'over');
      if (game.phase !== 'over') game.finish(game.sim.strength(0) > game.sim.strength(1));
      break;
    }
    case 'title': {
      bot.set(false);
      break;
    }
    default: {
      jump(game, 0);
      run(game, 10);
    }
  }
  if (input) input.syncSelected();
  return frame;
}
