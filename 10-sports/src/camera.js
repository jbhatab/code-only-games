// The camera director: a broadcast view from behind the top of the key that keeps the
// play in the top two thirds of a tall phone, plus punch ins, shakes, the title orbit and
// the low dramatic angles for replays.
import * as THREE from 'three';
import { V3, clamp, lerp, smooth, sp, spring, springV } from './util.js';
import { RIM } from './config.js';

const _f = new V3(), _t = new V3(), _l = new V3(), _o = new V3();

export class Director {
  constructor(camera) {
    this.cam = camera;
    this.pos = new V3(0, 6, 16);
    this.vel = new V3();
    this.look = new V3(0, 1.5, 2);
    this.lookVel = new V3();
    this.mode = 'title';
    this.shakeAmt = 0;
    this.shakeT = 0;
    this.fovKick = sp(0);
    this.aspect = 16 / 9;
    this.modeT = 0;
    this.orbit = 0;
    this.focus = new V3(0, 1, 4);
    this.cut = true;
  }

  shake(a) { this.shakeAmt = Math.max(this.shakeAmt, a); }
  kick(a) { this.fovKick.v += a; }
  setMode(m) { if (m !== this.mode) { this.mode = m; this.modeT = 0; } }

  framing() {
    const a = this.aspect;
    // tall phone: higher and steeper; wide: lower and closer
    const k = clamp((a - 0.5) / (1.78 - 0.5), 0, 1);
    const F = this._F || (this._F = {});
    F.fov = lerp(62, 47, k); F.dist = lerp(7.3, 5.6, k); F.height = lerp(6.3, 3.3, k);
    F.lookY = lerp(0.95, 1.25, k); F.lookAhead = lerp(0.7, 1.0, k); F.xFollow = lerp(0.5, 0.48, k);
    return F;
  }

  update(dt, game, view) {
    this.modeT += dt;
    const cam = this.cam;
    const F = this.framing();
    let fov = F.fov;
    const b = game.ball;
    let snap = this.cut;
    this.cut = false;
    if (this.mode === 'game' || this.mode === 'title') {
      // focus between the ball, the athletes and the rim
      const o = game.offense, d = game.defense;
      _f.copy(b.pos).multiplyScalar(0.45).addScaledVector(o.pos, 0.35).addScaledVector(d.pos, 0.2);
      _f.y = 0;
      if (snap) this.focus.copy(_f); else this.focus.lerp(_f, 1 - Math.exp(-dt * 3));
      const fx = clamp(this.focus.x, -6.5, 6.5), fz = clamp(this.focus.z, 0.5, 9.0);
      if (this.mode === 'title') {
        this.orbit += dt * 0.06;
        const r = 15.5;
        _t.set(Math.sin(this.orbit) * r * 0.55, 4.2 + Math.sin(this.orbit * 0.7) * 0.8, 4 + Math.cos(this.orbit) * r * 0.7 + 3);
        _l.set(0, 2.2, -0.5);
        fov = F.fov + 2;
      } else {
        // out on a wing the camera slides with the play and backs off a little
        const wide = smooth((Math.abs(fx) - 2.5) / 3.5);
        _t.set(fx * lerp(F.xFollow, 0.6, wide), F.height + wide * 0.5, fz + F.dist + wide * 1.1);
        _l.set(fx * lerp(F.xFollow + 0.26, 1.0, wide), F.lookY, fz - F.lookAhead);
        // then turn just enough that both bodies and the ball stay inside the frame
        const half = Math.atan(Math.tan(fov * Math.PI / 360) * this.aspect) * (this.aspect < 1 ? 0.7 : 0.8);
        const lx = _l.x - _t.x, lz = _l.z - _t.z, L = Math.hypot(lx, lz);
        const yaw = Math.atan2(lx, -lz);
        let lo = 0, hi = 0;
        for (let i = 0; i < 3; i++) {
          const p = i < 2 ? game.athletes[i].pos : b.pos;
          // measured from where the camera is now, since it trails its target
          const d = Math.atan2(p.x - this.pos.x, -(p.z - this.pos.z)) - yaw;
          if (d - half > hi) hi = d - half;
          if (d + half < lo) lo = d + half;
        }
        const turn = hi > 0 && lo < 0 ? 0 : hi + lo;
        if (hi > 0 && lo < 0) fov += Math.min(14, (hi - lo) * 40);
        if (turn !== 0) { const ny = yaw + turn; _l.x = _t.x + Math.sin(ny) * L; _l.z = _t.z - Math.cos(ny) * L; }
        // dunks: drop a little and push in
        let dunker = null;
        for (const a of game.athletes) if (a.state === 'dunk' && a.air) dunker = a;
        if (dunker) {
          // push in on the rim and drop low so the slam fills the frame
          const k = clamp(dunker.airT / 0.35, 0, 1);
          _t.x = lerp(_t.x, dunker.pos.x * 0.6, k); _t.y -= 1.3 * k; _t.z = lerp(_t.z, dunker.pos.z + 4.6, k);
          _l.set(lerp(_l.x, dunker.pos.x * 0.4, k), lerp(_l.y, 2.6, k), lerp(_l.z, dunker.pos.z * 0.5, k));
          fov -= 4 * k;
        }
        if (game.phase === 'score' && game.lastScore) {
          // drift toward the scorer
          _t.z -= Math.min(1.5, game.phaseT * 1.2);
          _l.y += Math.min(0.6, game.phaseT * 0.5);
        }
      }
      if (snap) { this.pos.copy(_t); this.look.copy(_l); this.vel.set(0, 0, 0); this.lookVel.set(0, 0, 0); }
      springV(this.pos, this.vel, _t, 0.9, dt);
      springV(this.look, this.lookVel, _l, 1.1, dt);
    } else if (this.mode === 'replay') {
      const r = game.replay;
      const a = view.replayAthPos || _o.set(0, 0, 2);
      const t = this.modeT;
      // sweep from a low wide angle behind the dunker to under the rim looking up
      // sweep around the dunker from low and wide to tight under the rim looking up
      const side = a.x >= 0 ? 1 : -1;
      const ang = side * lerp(1.25, 0.35, smooth(t / 3.2));
      const rad = lerp(4.6, 3.0, smooth(t / 3.0));
      const cx = lerp(a.x, RIM.x, 0.6), cz = lerp(a.z, RIM.z, 0.6);
      _t.set(cx + Math.sin(ang) * rad, lerp(1.1, 0.5, smooth(t / 2.5)), cz + 0.4 + Math.cos(ang) * rad);
      _l.set(cx, lerp(2.3, 2.75, smooth(t / 2)), cz);
      fov = 52 - smooth(t / 3) * 6;
      if (this.modeT < 0.05) snap = true;
      if (snap) { this.pos.copy(_t); this.look.copy(_l); this.vel.set(0, 0, 0); this.lookVel.set(0, 0, 0); }
      springV(this.pos, this.vel, _t, 1.6, dt);
      springV(this.look, this.lookVel, _l, 2.2, dt);
    } else if (this.mode === 'end') {
      const w = view.endAth || game.player;
      const t = this.modeT;
      const ang = 0.4 + t * 0.12;
      _t.set(w.pos.x + Math.sin(ang) * 3.6, 1.2 + Math.min(0.6, t * 0.1), w.pos.z + Math.cos(ang) * 3.6);
      _l.set(w.pos.x, 1.45, w.pos.z);
      fov = 44;
      if (this.modeT < 0.05) snap = true;
      if (snap) { this.pos.copy(_t); this.look.copy(_l); this.vel.set(0, 0, 0); this.lookVel.set(0, 0, 0); }
      springV(this.pos, this.vel, _t, 0.8, dt);
      springV(this.look, this.lookVel, _l, 1.2, dt);
    } else if (this.mode === 'hero') {
      if (this.heroUntil !== undefined && game.time > this.heroUntil) { this.setMode('game'); this.heroUntil = undefined; }
      // fixed dramatic angle for staged shots
      this.pos.copy(view.heroPos);
      this.look.copy(view.heroLook);
      fov = view.heroFov || 50;
    }
    // shake
    this.shakeAmt *= Math.exp(-dt * 7);
    this.shakeT += dt;
    const s = this.shakeAmt;
    spring(this.fovKick, 0, 2.5, dt);
    cam.position.copy(this.pos);
    if (s > 0.001) {
      cam.position.x += Math.sin(this.shakeT * 53) * s * 0.12;
      cam.position.y += Math.sin(this.shakeT * 61 + 1) * s * 0.1;
    }
    cam.fov = fov * (1 - this.fovKick.x * 0.08);
    cam.updateProjectionMatrix();
    cam.lookAt(this.look);
  }
}
