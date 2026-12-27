// Three guns that play differently:
//   RIVET DRIVER  automatic, magazine, heat blooms the spread
//   SLAG CANNON   pump action spread of molten pellets, shells loaded one by one, kicks you in the air
//   ARC LANCE     hold to charge a piercing coolant beam, no ammo, managed by heat and venting

import { clamp } from '../core/util.js';

export const WEAPONS = [
  { id: 0, key: 'rivet', name: 'RIVET DRIVER', mag: 30, reserve: 150, maxReserve: 270, rate: 11.5, dmg: 12, reload: 1.55,
    spread: 0.006, heatShot: 0.028, cool: 0.6, range: 60, assistRange: 40 },
  { id: 1, key: 'cannon', name: 'SLAG CANNON', mag: 6, reserve: 30, maxReserve: 48, rate: 1 / 0.8, dmg: 9, pellets: 10,
    spread: 0.07, heatShot: 0.34, cool: 0.45, range: 30, assistRange: 13, reloadStart: 0.22, reloadShell: 0.4, reloadEnd: 0.26 },
  { id: 2, key: 'lance', name: 'ARC LANCE', mag: 0, rate: 1 / 0.32, dmg: 30, dmgCharge: 135, chargeTime: 0.78, heatShot: 0.2,
    heatCharge: 0.2, cool: 0.2, range: 80, assistRange: 60, vent: 0.95, overVent: 1.6 },
];

const DIR = [0, 0, 0];

export class Arsenal {
  constructor(game) { this.game = game; this.reset(); }

  reset() {
    this.cur = 0; this.want = 0; this.swapT = 0; this.swapPhase = 0;
    this.st = WEAPONS.map((w) => ({
      ammo: w.mag, reserve: w.reserve || 0, heat: 0, cd: 0, reloadT: 0, reloadStage: 0, shellsToLoad: 0,
      pumpT: 0, charge: 0, venting: 0, overheated: false, sinceShot: 9, shots: 0,
    }));
    this.punchP = 0; this.punchY = 0; this.punchVP = 0; this.punchVY = 0;
    this.fired = 0; this.hits = 0; this.wasFire = false;
    this.trigger = 0; // visual: trigger pull 0..1
  }

  get w() { return WEAPONS[this.cur]; }
  get s() { return this.st[this.cur]; }

  needsAmmo() { return this.st[0].reserve < WEAPONS[0].maxReserve || this.st[1].reserve < WEAPONS[1].maxReserve; }
  addAmmo() {
    this.st[0].reserve = Math.min(WEAPONS[0].maxReserve, this.st[0].reserve + 60);
    this.st[1].reserve = Math.min(WEAPONS[1].maxReserve, this.st[1].reserve + 8);
  }

  busy() { const s = this.s; return this.swapT > 0 || s.reloadT > 0 || s.venting > 0; }

  update(input, dt, game) {
    const p = game.player;
    // aim punch springs back to zero
    this.punchVP += (-this.punchP * 260 - this.punchVP * 26) * dt; this.punchP += this.punchVP * dt;
    this.punchVY += (-this.punchY * 260 - this.punchVY * 26) * dt; this.punchY += this.punchVY * dt;

    for (let i = 0; i < 3; i++) {
      const s = this.st[i], w = WEAPONS[i];
      s.sinceShot += dt; s.cd -= dt;
      const coolDelay = i === 0 ? 0.15 : 0.5;
      if (s.sinceShot > coolDelay && s.venting <= 0) s.heat = Math.max(0, s.heat - w.cool * dt * (i === this.cur ? 1 : 1.6));
      if (s.overheated && s.heat <= 0.35 && i !== 2) s.overheated = false;
    }

    // weapon selection
    let want = this.want;
    if (input.select >= 0 && input.select <= 2) want = input.select;
    if (input.cycle) want = (this.want + input.cycle + 3) % 3;
    if (want !== this.want) {
      this.want = want;
      if (this.swapT <= 0) { this.swapT = 0.36; this.swapPhase = 0; }
      game.emit('swap', 0, 0, 0, want, 0, 0, null);
      // switching interrupts reload / charge
      const s = this.s; s.charge = 0;
      if (s.reloadT > 0 && this.cur === 1) { s.reloadT = 0; s.reloadStage = 0; }
      if (s.reloadT > 0 && this.cur === 0) { s.reloadT = 0; }
    }
    if (this.swapT > 0) {
      this.swapT -= dt;
      if (this.swapT <= 0.2 && this.cur !== this.want) { this.cur = this.want; }
      if (this.swapT <= 0) this.swapT = 0;
      this.trigger = 0;
      return;
    }

    const w = this.w, s = this.s;
    // decide fire intent: button, or touch assist auto fire
    let fire = input.fire;
    let assistC = null;
    if (input.assist) {
      assistC = game.assistCandidate(p, w.key === 'cannon' ? 0.12 : 0.06, w.assistRange);
      if (assistC) fire = true;
      if (w.key === 'lance') fire = !!assistC && (s.charge < 1 || !assistC);
    }
    this.trigger += ((fire ? 1 : 0) - this.trigger) * Math.min(1, dt * 30);

    // reload request
    if (input.reload && s.reloadT <= 0) {
      if (w.key === 'rivet' && s.ammo < w.mag && s.reserve > 0) this.startReload(0);
      else if (w.key === 'cannon' && s.ammo < w.mag && s.reserve > 0) this.startReload(1);
      else if (w.key === 'lance' && s.heat > 0.15 && s.venting <= 0) { s.venting = w.vent; game.emit('vent', 0, 0, 0, 0, 0, 0, null); }
    }

    if (w.key === 'rivet') this.updRivet(input, dt, game, fire, assistC);
    else if (w.key === 'cannon') this.updCannon(input, dt, game, fire, assistC);
    else this.updLance(input, dt, game, fire, assistC);
    this.wasFire = fire;
  }

  startReload(i) {
    const s = this.st[i], w = WEAPONS[i];
    if (i === 0) { s.reloadT = w.reload; s.reloadDur = w.reload; this.game.emit('reload', 0, 0, 0, 0, 0, 0, null); }
    else {
      s.reloadStage = 1; s.reloadT = w.reloadStart; s.shellsToLoad = Math.min(w.mag - s.ammo, s.reserve);
      this.game.emit('reload', 0, 0, 0, 1, 0, 0, null);
    }
  }

  updRivet(input, dt, game, fire, assistC) {
    const w = WEAPONS[0], s = this.st[0];
    if (s.reloadT > 0) {
      s.reloadT -= dt;
      if (s.reloadT <= w.reload * 0.42 && !s.magIn) { s.magIn = true; game.emit('magin', 0, 0, 0, 0, 0, 0, null); }
      if (s.reloadT <= 0) {
        s.reloadT = 0; s.magIn = false;
        const n = Math.min(w.mag - s.ammo, s.reserve); s.ammo += n; s.reserve -= n;
        game.emit('reloaded', 0, 0, 0, 0, 0, 0, null);
      }
      return;
    }
    if (s.overheated) { if (fire && !this.wasFire) game.emit('dry', 0, 0, 0, 0, 0, 0, null); return; }
    if (fire && s.cd <= 0) {
      if (s.ammo <= 0) {
        if (s.reserve > 0) this.startReload(0); else if (!this.wasFire) game.emit('dry', 0, 0, 0, 0, 0, 0, null);
        return;
      }
      s.cd += 1 / w.rate; if (s.cd < 0) s.cd = 0;
      s.ammo--; s.sinceShot = 0; s.shots++;
      s.heat = Math.min(1, s.heat + w.heatShot);
      const p = game.player;
      const moving = Math.min(1, p.speedH / 9);
      const spread = w.spread + s.heat * 0.024 + moving * 0.008 + (p.grounded ? 0 : 0.012);
      game.fireRay(0, w.dmg, spread, 1, assistC, false);
      this.punchVP += 0.9 + Math.random() * 0.4; this.punchVY += (Math.random() - 0.5) * 1.2;
      game.emit('fire', 0, s.heat, 0, 0, 0, 0, null);
      if (s.heat >= 1) { s.overheated = true; game.emit('overheat', 0, 0, 0, 0, 0, 0, null); }
      if (s.ammo === 0 && s.reserve > 0) this.reloadSoon = 0.12;
    }
    if (s.cd < 0 && !fire) s.cd = 0;
    if (this.reloadSoon > 0) { this.reloadSoon -= dt; if (this.reloadSoon <= 0) this.startReload(0); }
  }

  updCannon(input, dt, game, fire, assistC) {
    const w = WEAPONS[1], s = this.st[1];
    if (s.pumpT > 0) s.pumpT -= dt;
    if (s.reloadStage > 0) {
      // fire interrupts the shell loading when something is loaded
      if (fire && s.ammo > 0 && s.reloadStage === 2 && !this.wasFire) { s.reloadStage = 0; s.reloadT = 0; }
      else {
        s.reloadT -= dt;
        if (s.reloadT <= 0) {
          if (s.reloadStage === 1) { s.reloadStage = 2; s.reloadT = w.reloadShell; }
          else if (s.reloadStage === 2) {
            s.ammo++; s.reserve--; s.shellsToLoad--;
            game.emit('shellin', 0, 0, 0, s.ammo, 0, 0, null);
            if (s.shellsToLoad > 0 && s.ammo < w.mag && s.reserve > 0) s.reloadT = w.reloadShell;
            else { s.reloadStage = 3; s.reloadT = w.reloadEnd; game.emit('pump', 0, 0, 0, 0, 0, 0, null); }
          } else { s.reloadStage = 0; s.reloadT = 0; }
        }
        return;
      }
    }
    if (fire && s.cd <= 0 && (!this.wasFire || input.assist || true)) {
      if (s.ammo <= 0) {
        if (s.reserve > 0) this.startReload(1); else if (!this.wasFire) game.emit('dry', 0, 0, 0, 0, 0, 0, null);
        return;
      }
      s.cd = 1 / w.rate; s.ammo--; s.sinceShot = 0; s.shots++; s.pumpT = 0.55;
      s.heat = Math.min(1, s.heat + w.heatShot);
      for (let i = 0; i < w.pellets; i++) game.fireRay(1, w.dmg, w.spread, 1, assistC, false, i);
      this.punchVP += 9; this.punchVY += (Math.random() - 0.5) * 3;
      game.emit('fire', 1, s.heat, 0, 0, 0, 0, null);
      // cannon jump: in the air the kick pushes you away from where you aim
      const p = game.player;
      if (!p.grounded) {
        p.forward(DIR);
        p.vx -= DIR[0] * 5.5; p.vz -= DIR[2] * 5.5; p.vy = Math.max(p.vy, p.vy - DIR[1] * 9.5);
      }
      if (s.ammo === 0 && s.reserve > 0) this.reloadSoonC = 0.55;
    }
    if (this.reloadSoonC > 0) { this.reloadSoonC -= dt; if (this.reloadSoonC <= 0 && s.reloadStage === 0) this.startReload(1); }
  }

  updLance(input, dt, game, fire, assistC) {
    const w = WEAPONS[2], s = this.st[2];
    if (s.venting > 0) {
      s.venting -= dt; s.charge = 0;
      s.heat = Math.max(0, s.heat - dt / (s.overheated ? w.overVent : w.vent) * 1.05);
      if (s.venting <= 0) { s.venting = 0; s.heat = 0; s.overheated = false; game.emit('vented', 0, 0, 0, 0, 0, 0, null); }
      return;
    }
    if (fire && s.cd <= 0) {
      if (s.charge === 0) game.emit('charge0', 0, 0, 0, 0, 0, 0, null);
      s.charge = Math.min(1, s.charge + dt / w.chargeTime);
      if (input.assist && assistC && s.charge >= 1) this.lanceFire(game, assistC);
    } else if (s.charge > 0) {
      // released
      this.lanceFire(game, assistC);
    }
  }

  lanceFire(game, assistC) {
    const w = WEAPONS[2], s = this.st[2];
    const c = s.charge;
    const dmg = w.dmg + w.dmgCharge * c * c;
    game.fireRay(2, dmg, 0.002, 1, assistC, true);
    s.heat = Math.min(1, s.heat + w.heatShot + w.heatCharge * c);
    s.charge = 0; s.cd = 1 / w.rate; s.sinceShot = 0; s.shots++;
    this.punchVP += 3 + c * 9; this.punchVY += (Math.random() - 0.5) * 2;
    game.emit('fire', 2, s.heat, c, 0, 0, 0, null);
    if (s.heat >= 0.999) { s.overheated = true; s.venting = w.overVent; game.emit('overheat', 2, 0, 0, 0, 0, 0, null); }
  }
}
