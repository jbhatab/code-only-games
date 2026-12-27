// A built in commander that plays through the same input layer as a person:
// it taps cards, taps the page, draws lines and sweeps, with human-ish timing.
import { T_INF, T_ARCH, T_CAV, T_CREW, FIELD } from './config.js';
import { R_FORMED, O_ATTACK, O_HOLD, M_DEAD, M_GONE } from './sim.js';
import { WALL_X0, WALL_X1 } from './world.js';

export class Bot {
  constructor(game, input, view) {
    this.game = game;
    this.input = input;
    this.view = view;
    this.on = false;
    this.queue = [];   // {at, fn}
    this.think = 0;
    this.memo = {};
    this.battleSeen = -1;
    this.sp = [0, 0];
  }

  set(on) {
    this.on = !!on;
    this.queue.length = 0;
    this.think = 0.4;
    this.battleSeen = -1;
  }

  now() { return this.game.time * 1000; }

  // ---- low level gestures ----------------------------------------------------------------------
  screen(x, z) {
    const p = this.sp;
    this.view.toScreen(x, this.game.world.height(x, z), z, p);
    return [p[0], p[1]];
  }

  push(delay, fn) {
    const last = this.queue.length ? this.queue[this.queue.length - 1].at : this.now();
    this.queue.push({ at: Math.max(last, this.now()) + delay, fn });
  }

  card(k, delay = 120) { this.push(delay, () => this.input.card(k)); }

  tap(x, z, delay = 150) {
    this.push(delay, () => {
      const [sx, sy] = this.screen(x, z);
      this.input.down(77, sx, sy, this.now());
    });
    this.push(70, () => {
      const [sx, sy] = this.screen(x, z);
      this.input.up(77, sx, sy, this.now());
    });
  }

  drawLine(x0, z0, x1, z1, delay = 180) {
    const steps = 9;
    this.push(delay, () => { const [sx, sy] = this.screen(x0, z0); this.input.down(78, sx, sy, this.now()); });
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      this.push(70, () => { const [sx, sy] = this.screen(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t); this.input.move(78, sx, sy, this.now()); });
    }
    this.push(60, () => { const [sx, sy] = this.screen(x1, z1); this.input.up(78, sx, sy, this.now()); });
  }

  sweep(x0, z0, x1, z1, delay = 160) {
    // a quick flick of about a third of the way
    const ex = x0 + (x1 - x0) * 0.45, ez = z0 + (z1 - z0) * 0.45;
    this.push(delay, () => { const [sx, sy] = this.screen(x0, z0); this.input.down(79, sx, sy, this.now()); });
    this.push(50, () => { const [sx, sy] = this.screen((x0 + ex) / 2, (z0 + ez) / 2); this.input.move(79, sx, sy, this.now()); });
    this.push(50, () => { const [sx, sy] = this.screen(ex, ez); this.input.move(79, sx, sy, this.now()); });
    this.push(30, () => { const [sx, sy] = this.screen(ex, ez); this.input.up(79, sx, sy, this.now()); });
  }

  // choose one regiment by tapping its card until it is the chosen one
  choose(R) {
    const k = [T_INF, T_ARCH, T_CAV, T_CREW].indexOf(R.type) + 1;
    this.push(100, () => {
      const inp = this.input;
      if (R.state !== R_FORMED || R.alive <= 0) return;
      let guard = 0;
      while (!(inp.sel.kind === 'reg' && inp.sel.reg === R) && guard++ < 12) inp.card(k);
    });
  }

  chooseType(type) {
    const k = [T_INF, T_ARCH, T_CAV, T_CREW].indexOf(type) + 1;
    this.push(100, () => {
      const inp = this.input;
      if (!this.game.playerRegs().some((R) => R.type === type)) return;
      let guard = 0;
      while (!(inp.sel.kind === 'type' && inp.sel.type === type) && guard++ < 12) inp.card(k);
    });
  }

  chooseAll() { this.card(0, 100); }

  // a point on an enemy regiment far from our own men, so the tap reads as "attack"
  enemyPoint(T) {
    const s = this.game.sim;
    let best = -1, bs = -1;
    for (let k = 0; k < T.members.length; k += 3) {
      const i = T.members[k];
      if (s.mode[i] === M_DEAD || s.mode[i] === M_GONE) continue;
      const [, d] = s.nearestReg(s.x[i], s.z[i], 0, 3);
      const sc = Math.min(d, 3) - Math.hypot(s.x[i] - T.cx, s.z[i] - T.cz) * 0.2;
      if (sc > bs) { bs = sc; best = i; }
    }
    return best >= 0 ? [s.x[best], s.z[best]] : [T.cx, T.cz];
  }

  // ---- the brain -------------------------------------------------------------------------------
  update(dt) {
    const g = this.game;
    if (g.phase !== 'play') { this.queue.length = 0; return; }
    // in test stepping nothing draws, so keep the camera where a frame would put it
    if (this.view.follow) this.view.follow(g);
    while (this.queue.length && this.queue[0].at <= this.now()) this.queue.shift().fn();
    if (this.queue.length) return;
    if (g.sub !== 'battle' && g.sub !== 'intro') return;
    if (this.battleSeen !== g.sim._deployStamp) {
      this.battleSeen = g.sim._deployStamp;
      this.memo = { opened: false, busy: new Map(), last: {} };
      this.think = 1.0;
    }
    this.think -= dt;
    if (this.think > 0) return;
    this.think = 0.9;
    const sim = g.sim;
    const mine = g.playerRegs();
    const foes = sim.regs.filter((R) => R.team === 1 && R.state === R_FORMED && R.alive > 0);
    if (!mine.length) return;
    if (g.world.sections) this.castle(mine, foes);
    else this.field(mine, foes);
  }

  cooled(key, t) {
    const last = this.memo.last[key] ?? -99;
    if (this.game.time - last < t) return false;
    this.memo.last[key] = this.game.time;
    return true;
  }

  near(R, list, f) {
    let best = null, bd = 1e9;
    for (const T of list) {
      if (f && !f(T)) continue;
      const d = Math.hypot(T.cx - R.cx, T.cz - R.cz);
      if (d < bd) { bd = d; best = T; }
    }
    return [best, bd];
  }

  field(mine, foes) {
    const g = this.game;
    const M = this.memo;
    const lineX = g.battle === 0 ? -5.0 : -3.6;
    if (!M.opened) {
      M.opened = true;
      this.chooseAll();
      this.drawLine(lineX, -8.4, lineX, 8.4, 300);
      return;
    }
    const spears = mine.filter((R) => R.type === T_INF);
    const knights = mine.filter((R) => R.type === T_CAV);
    const fKnights = foes.filter((R) => R.type === T_CAV);

    // 1. enemy knights near our soft units: the closest free spears turn on them
    for (const K of fKnights) {
      const threat = mine.some((R) => (R.type === T_ARCH || R.type === T_CREW) && Math.hypot(R.cx - K.cx, R.cz - K.cz) < 7);
      if (!threat || !this.cooled('guard' + K.id, 6)) continue;
      const [S] = this.near(K, spears, (R) => R.fighting < 6);
      if (S) {
        this.choose(S);
        const [ex, ez] = this.enemyPoint(K);
        this.tap(ex, ez);
        this.chooseAll();
        return;
      }
    }
    // remember where the line stood; spears that chased riders off walk back to it
    if (!M.home && g.battleTime > 8) {
      M.home = new Map();
      for (const R of mine) M.home.set(R.id, [R.ax, R.az]);
    }
    if (M.home && !M.pushed) {
      for (const S of spears) {
        const h = M.home.get(S.id);
        if (!h || S.fighting > 0 || S.order !== O_HOLD || S.state !== R_FORMED) continue;
        if (Math.hypot(S.cx - h[0], S.cz - h[1]) < 2.2 || !this.cooled('home' + S.id, 8)) continue;
        this.choose(S);
        this.tap(h[0], h[1]);
        this.chooseAll();
        return;
      }
    }
    // 2. our knights ride round a flank and fall on bows, engines or busy spears
    if (this.knights(knights, foes)) return;
    // 3. when the enemy has thinned, the spears go in
    const ours = g.sim.strength(0), theirs = g.sim.strength(1);
    const [, gap] = spears.length ? this.near(this.centerReg(spears), foes) : [null, 99];
    // only steady men go in, and nobody wades a river into a held bank without a clear edge
    const steady = spears.filter((S) => S.morale > 55 && S.state === R_FORMED);
    const edge = g.world.river && g.battleTime < 60 ? 0.7 : 0.85;
    if (steady.length && steady.length * 2 >= spears.length && (theirs < ours * edge || g.battleTime > 70) && gap < 10 && this.cooled('push', 9)) {
      M.pushed = true;
      for (const S of steady) {
        const [F] = this.near(S, foes);
        if (!F) continue;
        this.choose(S);
        this.sweep(S.cx, S.cz, F.cx, F.cz);
      }
      this.chooseAll();
      return;
    }
    // 4. nobody coming: walk the line forward
    const [, far] = this.near(this.centerReg(mine), foes);
    if (far > 15 && g.battleTime > 16 && this.cooled('advance', 9)) {
      const c = this.center(spears.length ? spears : mine);
      const nx = Math.min(c[0] + 4, 9);
      M.pushed = true;
      this.chooseAll();
      this.drawLine(nx, -8.4, nx, 8.4);
    }
  }

  // knights: wait, ride wide, strike from the side or behind, regroup when shaken
  knights(knights, foes) {
    const g = this.game, M = this.memo;
    M.kn = M.kn || {};
    const fSpears = foes.filter((R) => R.type === T_INF);
    const engaged = g.sim.regs.some((R) => R.team === 0 && R.type === T_INF && R.fighting > 8);
    for (const K of knights) {
      const st = M.kn[K.id] || (M.kn[K.id] = { state: 'wait', t: 0 });
      st.t -= 0.9;
      if (K.morale < 38 && st.state !== 'regroup') {
        st.state = 'regroup'; st.t = 6;
        this.choose(K);
        this.tap(Math.max(-13, K.cx - 6), Math.max(-8.5, Math.min(8.5, K.cz)));
        this.chooseAll();
        return true;
      }
      if (st.state === 'regroup') {
        if (K.morale > 72 && st.t <= 0) st.state = 'wait';
        continue;
      }
      // what is worth hitting: never a target sheltered by fresh spears, never across the river
      // while he is still strong
      const strong = g.sim.strength(1) > g.sim.strength(0) * 0.75;
      let best = null, bs = 1e9;
      for (const F of foes) {
        if (F.garrison) continue;
        if (g.world.river && strong && F.cx > 1.3) continue;
        if (F.type !== T_INF && fSpears.some((S) => S.fighting < 4 && Math.hypot(S.cx - F.cx, S.cz - F.cz) < 3.6)) continue;
        let sc = Math.hypot(F.cx - K.cx, F.cz - K.cz);
        if (F.type === T_ARCH) sc -= 8;
        else if (F.type === T_CREW) sc -= 9;
        else if (F.type === T_INF) sc += F.fighting > 8 ? 0 : 30;
        else if (F.type === T_CAV) sc += 4;
        if (sc < bs) { bs = sc; best = F; }
      }
      if (!best) continue;
      if (st.state === 'wait') {
        const soft = best.type === T_ARCH || best.type === T_CREW;
        if (!(engaged || (soft && Math.hypot(best.cx - K.cx, best.cz - K.cz) < 9) || g.battleTime > 40)) continue;
        // ride wide: out to the page edge on our side of the field, level with the target
        const side = K.cz >= 0 ? 1 : -1;
        const blockers = fSpears.filter((F) => F.fighting < 6 && Math.abs(F.cz - side * 8.6) < 3 && F.cx < best.cx + 1);
        const wz = side * (blockers.length ? 9.2 : 8.4);
        const wx = Math.min(13.5, best.cx + 1.6);
        const direct = Math.abs(best.cz - K.cz) < 3 && !foes.some((F) => F !== best && (F.type === T_INF || F.type === T_CAV) && Math.abs(F.cz - K.cz) < 3.5 && F.cx > K.cx - 1 && F.cx < best.cx);
        st.target = best.id;
        if (direct || Math.hypot(best.cx - K.cx, best.cz - K.cz) < 4) {
          st.state = 'strike';
        } else {
          st.state = 'ride'; st.t = 7;
          st.wx = wx; st.wz = wz;
          this.choose(K);
          this.tap(wx, wz);
          this.chooseAll();
          return true;
        }
      }
      if (st.state === 'ride') {
        const d = Math.hypot(K.cx - st.wx, K.cz - st.wz);
        if (d > 2.2 && st.t > 0 && K.fighting < 4) continue;
        st.state = 'strike';
      }
      if (st.state === 'strike') {
        if (K.order === O_ATTACK && K.target && K.target.state === R_FORMED) continue;
        if (!this.cooled('strike' + K.id, 2.5)) continue;
        this.choose(K);
        const [ex, ez] = this.enemyPoint(best);
        this.tap(ex, ez);
        this.chooseAll();
        st.strikes = (st.strikes || 0) + 1;
        if (st.strikes % 2 === 0) st.state = 'wait';
        return true;
      }
    }
    return false;
  }

  castle(mine, foes) {
    const g = this.game, W = g.world, M = this.memo;
    const spears = mine.filter((R) => R.type === T_INF);
    const knights = mine.filter((R) => R.type === T_CAV);
    const engines = mine.filter((R) => R.type === T_CREW);
    const fKnights = foes.filter((R) => R.type === T_CAV);
    const gate = W.sections.find((s) => s.kind === 'gate');
    if (!M.opened) {
      M.opened = true;
      this.chooseAll();
      this.drawLine(-3.6, -6.8, -3.6, 6.8, 300);
      if (engines.length) {
        this.chooseType(T_CREW);
        this.tap((WALL_X0 + WALL_X1) / 2, 0, 400);
      }
      this.chooseAll();
      return;
    }
    // sallying knights: spears and knights turn on them
    for (const K of fKnights) {
      if (K.cx > WALL_X0) continue;
      if (!this.cooled('guard' + K.id, 5)) continue;
      const [S] = this.near(K, spears, (R) => R.fighting < 6);
      if (S) {
        this.choose(S);
        const [ex, ez] = this.enemyPoint(K);
        this.tap(ex, ez);
      }
      const [C] = this.near(K, knights);
      if (C && C.morale > 45) {
        this.choose(C);
        this.sweep(C.cx, C.cz, K.cx, K.cz);
      }
      this.chooseAll();
      return;
    }
    const open = W.openings(0);
    // engines: once the gate is down, open a second breach beside it
    if (engines.length && gate && !gate.alive && this.cooled('bombard2', 14)) {
      const next = W.sections.filter((s) => s.alive && s.kind === 'wall').sort((a, b) => Math.abs((a.z0 + a.z1) / 2) - Math.abs((b.z0 + b.z1) / 2))[0];
      if (next) {
        this.chooseType(T_CREW);
        this.tap((WALL_X0 + WALL_X1) / 2, (next.z0 + next.z1) / 2);
        this.chooseAll();
        return;
      }
    }
    // bows walk up and shoot over the wall at whoever guards the breach
    const bows = mine.filter((R) => R.type === T_ARCH);
    if (bows.length && this.cooled('bows', 10)) {
      const guards = foes.filter((F) => !F.garrison && F.cx > WALL_X0 && F.cx < WALL_X0 + 5);
      const tgt = guards.length ? guards : foes.filter((F) => F.garrison);
      if (tgt.length) {
        const [T] = this.near(this.centerReg(bows), tgt);
        this.chooseType(T_ARCH);
        const [ex, ez] = this.enemyPoint(T);
        this.tap(ex, ez);
        this.chooseAll();
        return;
      }
    }
    if (open.length) {
      // storm the breach, then hold the keep yard
      const opened = M.openAt ?? (M.openAt = g.battleTime);
      if (g.battleTime - opened > 4 && this.cooled('storm', 7)) {
        const C = W.capture;
        const inside = foes.filter((F) => F.cx > WALL_X0 && !F.garrison);
        this.chooseType(T_INF);
        if (inside.length) {
          const c = this.center(spears);
          const e = this.center(inside);
          this.sweep(c[0], c[1], e[0], e[1]);
        } else this.tap(C.x, C.z);
        this.chooseType(T_CAV);
        if (inside.length) {
          const c = this.center(knights.length ? knights : spears);
          const e = this.center(inside);
          this.sweep(c[0], c[1], e[0], e[1]);
        } else this.tap(C.x - 1.5, C.z + 1.5);
        this.chooseAll();
      }
      return;
    }
    // no way in yet and the engines are gone: hack at the gate
    if (!engines.length && gate && gate.alive && this.cooled('ram', 12)) {
      this.chooseType(T_INF);
      this.tap(WALL_X0 - 0.2, 0);
      this.chooseAll();
    }
  }

  center(list) {
    let x = 0, z = 0, n = 0;
    for (const R of list) { x += R.cx * R.alive; z += R.cz * R.alive; n += R.alive; }
    return n ? [x / n, z / n] : [0, 0];
  }

  centerReg(list) {
    const [x, z] = this.center(list);
    return { cx: x, cz: z };
  }
}
