// One athlete: movement, the action state machine (dribble moves, shots, dunks, blocks,
// steals, falls) and the animation parameters it hands to the Animator each tick.
import { V3, clamp, lerp, smooth, wrapAngle } from './util.js';
import { ATHLETES, RIM, G, BALL_R, WALL } from './config.js';
import { RigInfo } from './rig.js';
import { Animator } from './anim.js';

const JUMP_G = 15.5;
const _v = new V3(), _w = new V3();

export class Input {
  constructor() { this.reset(); }
  reset() {
    this.mx = 0; this.mz = 0;          // world move vector, length <= 1
    this.shoot = false;                // held
    this.shootDown = false;            // pressed this tick
    this.auto = false;                 // a tapped shot that releases itself
    this.shootUp = false;              // released this tick
    this.cross = 0;                    // -1 / +1 crossover toward world -x / +x
    this.stepback = false;
    this.burst = false;
    this.steal = false;
  }
  clearEvents() { this.shootDown = false; this.shootUp = false; this.cross = 0; this.stepback = false; this.burst = false; this.steal = false; }
}

function animDefaults() {
  return {
    crouch: 0.05, lean: 0.04, bank: 0, twist: 0, chestPitch: 0, chestRoll: 0, hipYaw: 0, pelvisPitch: 0,
    look: new V3(0, 2, 0), legMode: 'ground', stanceW: 0.05, stagger: 0.05, leadSide: -1, toeOut: 0.12,
    stepLead: 0.05, cadence: 1, liftAdd: 0, fidget: 0.1, kneeUp: 0.1, kneeOut: 0.25,
    airLegs: { lead: 0.5, trail: 0.2 },
    ballMode: 'none', carry: { x: 0, y: 1, z: 0.3, followCrouch: 1 }, carryHz: 14, carryWorld: null, carrySnap: false,
    hand: -1, palmDir: new V3(0, -1, 0), fingerUp: new V3(0, 1, 0), guide: 0,
    armMode: 'run', armHz: 3.2, elbowMode: 'down', dribbleH: 0, dribbleRate: 1, pound: false, windUp: 0,
    crouchHz: 3.2, twistHz: 3,
  };
}

// a point at distance r from the rim on the athlete's side, kept out in front of the glass
function layupSpot(out, pos, r) {
  let dx = pos.x - RIM.x, dz = pos.z - RIM.z;
  const L = Math.hypot(dx, dz) || 1;
  dx /= L; dz /= L;
  if (dz < 0.35) { dz = 0.35; const n = Math.hypot(dx, dz); dx /= n; dz /= n; }
  out.set(RIM.x + dx * r, 0, RIM.z + dz * r);
  return out;
}

export class Athlete {
  constructor(id, key) {
    this.id = id;
    this.key = key;
    this.def = ATHLETES[key];
    this.rig = new RigInfo(this.def.body);
    this.anim = animDefaults();
    this.pos = new V3(0, 0, 6);
    this.vel = new V3();
    this.y = 0; this.vy = 0; this.air = false; this.landVy = 0; this.airT = 0;
    this.facing = Math.PI;
    this.state = 'move';
    this.stateT = 0;
    this.hasBall = false;
    this.input = new Input();
    this.heat = 0;
    this.heated = 0;           // seconds of HEATED left
    this.offBalance = 0;
    this.shot = null;          // current shot info
    this.radius = 0.34 * Math.sqrt(this.def.mass);
    this.animator = new Animator(this.rig, this);
    this.side = 0;             // 0 offense, 1 defense (set by game)
    this.cooldown = 0;
    this.lastMove = 0;
    this.celebrate = 'celebrate';
    this.stats = { pts: 0, fga: 0, fgm: 0, dunks: 0, blocks: 0, steals: 0, ankles: 0, pure: 0, twos: 0 };
  }

  setState(s) { this.state = s; this.stateT = 0; }

  get speedMax() {
    let s = this.def.speed;
    if (this.hasBall) s *= 0.94;
    if (this.heated > 0) s *= 1.08;
    if (this.offBalance > 0) s *= 0.45;
    return s;
  }

  teleport(x, z, yaw) {
    this.pos.set(x, 0, z); this.vel.set(0, 0, 0); this.y = 0; this.vy = 0; this.air = false;
    this.facing = yaw;
    this.animator.placeFeet();
    for (const h of this.animator.hands) h.init = false;
  }

  // world point this athlete looks toward and the yaw to face something
  yawTo(x, z) { return Math.atan2(x - this.pos.x, z - this.pos.z); }

  // ------------------------------------------------------------------ tick
  tick(dt, game) {
    const inp = this.input;
    this.stateT += dt;
    if (this.cooldown > 0) this.cooldown -= dt;
    if (this.offBalance > 0) this.offBalance -= dt;
    if (this.heated > 0) { this.heated -= dt; if (this.heated <= 0) { this.heated = 0; this.heat = 0.3; game.emit('cool', this); } }
    const an = this.anim;
    // defaults each tick, actions override
    an.carryWorld = null;
    an.twist = 0; an.chestPitch = 0; an.chestRoll = 0; an.hipYaw = 0; an.pelvisPitch = 0; an.bank = 0;
    an.legMode = 'ground'; an.elbowMode = 'down'; an.pound = false; an.liftAdd = 0; an.cadence = 1;
    an.crouchHz = 3.2; an.twistHz = 3; an.armHz = 3.2; an.kneeUp = 0.1; an.kneeOut = 0.25;
    an.dribbleH = 0; an.dribbleRate = 1 / (this.def.handle * 0.9 + 0.1);

    const fn = this['st_' + this.state];
    if (fn) fn.call(this, dt, game, inp);
    else this.st_move(dt, game, inp);

    // vertical
    if (this.air) {
      const hang = this.shot && this.shot.kind === 'dunk' && Math.abs(this.vy) < 1.6 ? 0.55 : 1;
      this.vy -= JUMP_G * hang * dt;
      this.y += this.vy * dt;
      this.airT += dt;
      if (this.y <= 0 && this.vy < 0) {
        this.y = 0; this.landVy = this.vy; this.vy = 0; this.air = false;
        this.onLand(game);
      }
    }
    // position
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    const r = this.radius;
    this.pos.x = clamp(this.pos.x, WALL.minX + r, WALL.maxX - r);
    this.pos.z = clamp(this.pos.z, WALL.minZ + 0.9 + r, WALL.maxZ - r);
    // keep out of the hoop pole
    const pz = -1.35;
    const dx = this.pos.x, dz = this.pos.z - pz;
    const dd = Math.hypot(dx, dz);
    if (dd < r + 0.2) { this.pos.x = dx / dd * (r + 0.2); this.pos.z = pz + dz / dd * (r + 0.2); }
  }

  // steering helpers
  steer(dt, tx, tz, maxS, accel) {
    _v.set(tx * maxS - this.vel.x, 0, tz * maxS - this.vel.z);
    const l = _v.length();
    const a = accel * dt;
    if (l > a) _v.multiplyScalar(a / l);
    this.vel.add(_v);
  }
  faceToward(yaw, rate, dt) {
    const d = wrapAngle(yaw - this.facing);
    const m = rate * dt;
    this.facing = wrapAngle(this.facing + clamp(d, -m, m));
  }

  // ------------------------------------------------------------------ states
  st_move(dt, game, inp) {
    const an = this.anim;
    const off = game.offense === this;
    const ball = game.ball;
    let mx = inp.mx, mz = inp.mz;
    const ml = Math.hypot(mx, mz);
    if (ml > 1) { mx /= ml; mz /= ml; }
    const defending = !off && game.live && ball.holder && ball.holder !== this;
    const maxS = this.speedMax * (defending ? 0.93 : 1);
    this.steer(dt, mx, mz, maxS, this.def.accel * (ml > 0.1 ? 1 : 1.25));
    const speed = Math.hypot(this.vel.x, this.vel.z);

    // facing
    if (this.hasBall) {
      const toHoop = this.yawTo(RIM.x, RIM.z);
      let want = toHoop;
      if (speed > 2.5) {
        const vy = Math.atan2(this.vel.x, this.vel.z);
        const away = Math.abs(wrapAngle(vy - toHoop));
        if (away > 1.2) want = lerp(toHoop, toHoop + wrapAngle(vy - toHoop), 0.75);
      }
      this.faceToward(want, 9, dt);
    } else if (defending) {
      const h = ball.holder;
      this.faceToward(this.yawTo(h.pos.x, h.pos.z), 11, dt);
    } else if (ball.holder == null && game.live) {
      const vy = speed > 1 ? Math.atan2(this.vel.x, this.vel.z) : this.yawTo(ball.pos.x, ball.pos.z);
      this.faceToward(vy, 9, dt);
    } else if (speed > 1) {
      this.faceToward(Math.atan2(this.vel.x, this.vel.z), 8, dt);
    } else {
      const o = game.other(this);
      this.faceToward(this.yawTo(o.pos.x, o.pos.z), 4, dt);
    }

    // posture
    if (this.hasBall) {
      an.ballMode = 'dribble';
      an.armMode = 'run';
      an.crouch = 0.13 + Math.min(speed, 6) * 0.012;
      an.lean = 0.12;
      an.stanceW = 0.08; an.stagger = 0.1;
      an.leadSide = -this.animator.dr.side;
      an.look.copy(game.other(this).pos).setY(1.5);
      if (speed < 1) an.look.set(RIM.x, 2.6, RIM.z);
      // protect the ball from a close defender: lower, quicker dribble
      const o = game.other(this);
      if (o.pos.distanceTo(this.pos) < 1.4) { an.pound = true; an.crouch += 0.04; an.dribbleH = -0.08; }
    } else if (defending) {
      an.ballMode = 'none';
      an.armMode = 'defense';
      an.crouch = 0.24; an.lean = 0.2; an.pelvisPitch = 0.12;
      an.stanceW = 0.2; an.stagger = 0.08;
      const h = ball.holder;
      // lead hand on the side of the ball
      const lx = (h.pos.x - this.pos.x) * Math.cos(this.facing) - (h.pos.z - this.pos.z) * Math.sin(this.facing);
      an.leadSide = lx > 0 ? 1 : -1;
      an.look.copy(h.pos).setY(1.2);
      an.cadence = 0.85;
    } else {
      an.ballMode = 'none';
      an.armMode = 'run';
      an.crouch = 0.07 + Math.min(speed, 6) * 0.008;
      an.lean = 0.06;
      an.stanceW = 0.06; an.stagger = 0.03;
      an.look.copy(ball.pos);
    }
    if (this.offBalance > 0) { an.bank = Math.sin(this.stateT * 20) * 0.15; an.crouch += 0.06; }

    // actions
    if (!game.live) return;
    if (this.hasBall) {
      if (inp.shootDown) return this.beginShot(game);
      if (inp.cross && this.cooldown <= 0) return this.beginCross(game, inp.cross);
      if (inp.stepback && this.cooldown <= 0) return this.beginStepback(game);
      if (inp.burst && this.cooldown <= 0) return this.beginBurst(game);
    } else {
      if (inp.shootDown) return this.beginJump(game);
      if ((inp.steal || inp.cross) && this.cooldown <= 0 && defending) return this.beginSteal(game);
    }
  }

  // --- dribble moves
  beginCross(game, worldDir) {
    // which side (body local) is the move going: +1 left, -1 right
    const lx = worldDir * Math.cos(this.facing);
    const side = lx >= 0 ? 1 : -1;
    this.setState('cross');
    this.moveSide = side;
    this.cooldown = 0.42;
    const dr = this.animator.dr;
    const inOut = dr.side === side && dr.next === side;
    this.animator.crossover(false);
    if (inOut) { /* in and out: ball still crosses the body, reads as a hard cross */ }
    // a short dip against the move, then explode
    const c = Math.cos(this.facing), s = Math.sin(this.facing);
    this.crossDir = new V3(c * side, 0, -s * side);
    game.emit('move', { a: this, kind: 'cross' });
    game.checkAnkles(this, 'cross');
  }
  st_cross(dt, game, inp) {
    const an = this.anim;
    const t = this.stateT;
    const dur = 0.38;
    const sd = this.moveSide;
    an.ballMode = 'dribble'; an.armMode = 'run';
    an.crouch = 0.22; an.lean = 0.18; an.crouchHz = 5;
    // sell it the other way, then snap
    an.bank = t < 0.1 ? 0.22 * sd : -0.3 * sd;
    an.twist = t < 0.1 ? -0.25 * sd : 0.3 * sd;
    an.twistHz = 6;
    an.stanceW = 0.18; an.cadence = 0.7;
    an.look.copy(game.other(this).pos).setY(1.4);
    if (t > 0.08 && t < 0.24) {
      const sp = this.speedMax * 1.25;
      this.vel.lerp(_v.copy(this.crossDir).multiplyScalar(sp).addScaledVector(this.vel, 0.15), 0.35);
    } else {
      this.steer(dt, inp.mx, inp.mz, this.speedMax, this.def.accel * 0.6);
    }
    this.faceToward(this.yawTo(RIM.x, RIM.z), 5, dt);
    if (inp.shootDown && t > 0.12) return this.beginShot(game);
    if (t > dur) this.setState('move');
  }

  beginStepback(game) {
    this.setState('stepback');
    this.cooldown = 0.6;
    const away = new V3(this.pos.x - RIM.x, 0, this.pos.z - RIM.z).normalize();
    this.sbDir = away;
    this.vel.copy(away).multiplyScalar(4.8);
    this.vy = 2.2; this.air = true; this.airT = 0;
    game.emit('move', { a: this, kind: 'stepback' });
    game.checkAnkles(this, 'stepback');
  }
  st_stepback(dt, game, inp) {
    const an = this.anim;
    const t = this.stateT;
    an.ballMode = 'hold';
    an.carry.x = 0.12 * this.animator.dr.side; an.carry.y = this.rig.pelvisY + 0.12; an.carry.z = 0.3; an.carry.followCrouch = 1;
    an.carryHz = 16;
    an.armMode = 'run';
    an.crouch = 0.16; an.lean = -0.05;
    an.airLegs.lead = 0.35; an.airLegs.trail = 0.35;
    an.stanceW = 0.14;
    an.look.set(RIM.x, 2.6, RIM.z);
    this.faceToward(this.yawTo(RIM.x, RIM.z), 10, dt);
    if (!this.air) this.vel.multiplyScalar(Math.exp(-dt * 9));
    if (inp.shootDown || (inp.shoot && t > 0.1 && !this.air)) { this.quickShot = true; return this.beginShot(game); }
    if (t > 0.46 && !this.air) { this.animator.startDribble(this.animator.dr.side); this.animator.dr.active = false; this.setState('move'); }
  }

  beginBurst(game) {
    this.setState('burst');
    this.cooldown = 0.7;
    game.emit('move', { a: this, kind: 'burst' });
  }
  st_burst(dt, game, inp) {
    const an = this.anim;
    an.ballMode = 'dribble'; an.armMode = 'run'; an.pound = true;
    an.crouch = 0.2; an.lean = 0.32;
    let mx = inp.mx, mz = inp.mz;
    if (Math.hypot(mx, mz) < 0.2) { mx = RIM.x - this.pos.x; mz = RIM.z - this.pos.z; const l = Math.hypot(mx, mz) || 1; mx /= l; mz /= l; }
    this.steer(dt, mx, mz, this.speedMax * 1.3, this.def.accel * 1.8);
    this.faceToward(this.yawTo(RIM.x, RIM.z), 8, dt);
    an.look.set(RIM.x, 2.6, RIM.z);
    if (inp.shootDown) return this.beginShot(game);
    if (this.stateT > 0.42) this.setState('move');
  }

  // --- shooting
  beginShot(game) {
    const dRim = Math.hypot(this.pos.x - RIM.x, this.pos.z - RIM.z);
    const speed = Math.hypot(this.vel.x, this.vel.z);
    _v.set(RIM.x - this.pos.x, 0, RIM.z - this.pos.z).normalize();
    const toward = (this.vel.x * _v.x + this.vel.z * _v.z);
    const heatBonus = this.heated > 0 ? 0.6 : 0;
    const reach = this.rig.reach;
    // a running start, the build and the heat decide who can throw it down
    const canDunk = reach + 0.95 * this.def.jump * this.def.dunk + (toward > 2.2 ? 0.2 : 0) + (this.heated > 0 ? 0.5 : 0) > RIM.y + 0.05;
    const dunkRange = 2.7 + heatBonus + (this.def.dunk - 1) * 0.8;
    if (canDunk && dRim < dunkRange && dRim > 0.6 && (toward > 1.6 || dRim < 1.6)) return this.beginDunk(game, dRim);
    if (dRim < 3.0 && (toward > 1.2 || dRim < 1.8)) return this.beginLayup(game, dRim);
    this.setState('shoot');
    this.shot = { kind: 'jumper', t: 0, takeoff: -1, apex: 0, released: false, rel: -1, quick: !!this.quickShot, from: this.pos.clone() };
    this.quickShot = false;
    this.cooldown = 0;
    game.emit('gather', { a: this });
  }
  shotTimes() {
    const s = this.shot;
    const gather = s.quick ? 0.03 : 0.09, dip = s.quick ? 0.08 : 0.11;
    return { gather, dip, takeoff: gather + dip };
  }
  st_shoot(dt, game, inp) {
    const an = this.anim, s = this.shot, rig = this.rig;
    s.t += dt;
    const T = this.shotTimes();
    const yaw = this.yawTo(RIM.x, RIM.z);
    this.faceToward(yaw, 14, dt);
    an.look.set(RIM.x, RIM.y, RIM.z);
    an.armMode = 'run';
    an.hand = -1;
    an.stanceW = 0.11; an.stagger = 0.08; an.leadSide = -1;
    const headTop = rig.headY + 0.22;
    if (!s.released) {
      if (s.t < T.gather) {
        an.ballMode = 'hold';
        an.carry.x = -0.02; an.carry.y = rig.chestY + 0.02; an.carry.z = 0.3; an.carry.followCrouch = 1; an.carryHz = 30;
        this.vel.multiplyScalar(Math.exp(-dt * 10));
        an.crouch = 0.12;
      } else if (s.t < T.takeoff) {
        an.ballMode = 'hold';
        an.carry.x = -0.04; an.carry.y = rig.chestY - 0.06; an.carry.z = 0.28; an.carryHz = 25;
        an.crouch = 0.24; an.crouchHz = 6;
        this.vel.multiplyScalar(Math.exp(-dt * 12));
      } else {
        if (s.takeoff < 0) {
          s.takeoff = s.t;
          this.vy = 4.1 * (0.9 + 0.1 * this.def.jump);
          this.air = true; this.airT = 0;
          s.apex = s.takeoff + this.vy / JUMP_G;
          // drift: a little fade if moving away
          this.vel.multiplyScalar(0.35);
          game.emit('takeoff', { a: this, kind: 'jumper' });
        }
        an.ballMode = 'shoot';
        an.elbowMode = 'under';
        an.guide = 1;
        // ball rises to the set point just above the forehead
        const u = smooth((s.t - s.takeoff) / Math.max(0.05, s.apex - s.takeoff - 0.03));
        an.carry.x = lerp(-0.05, -0.09, u);
        an.carry.y = lerp(rig.chestY + 0.05, headTop + 0.06, u);
        an.carry.z = lerp(0.3, 0.12, u);
        an.carry.followCrouch = 1;
        an.carryHz = 40;
        an.crouch = -0.02; an.crouchHz = 8;
        an.airLegs.lead = 0.15; an.airLegs.trail = 0.1;
        an.chestPitch = -0.08;
      }
      // release when the button comes up (or late, forced)
      const forced = this.air && this.vy < 0 && this.y < 0.12;
      const autoRel = inp.auto && s.takeoff >= 0 && s.t >= s.apex - 0.07;
      if ((!inp.auto && (!inp.shoot || inp.shootUp) && s.t > 0.02) || autoRel || forced) {
        if (inp.auto) { inp.auto = false; inp.shoot = false; }
        if (s.takeoff < 0) {
          // let go before the jump: a set shot, releases at takeoff
          s.early = true;
        } else {
          this.releaseShot(game, forced);
        }
      }
      if (s.early && s.takeoff >= 0 && s.t > s.takeoff + 0.06) this.releaseShot(game, false);
    } else {
      an.ballMode = 'none';
      an.armMode = 'follow';
      an.hand = -1;
      an.armHz = 6;
      an.chestPitch = -0.06;
      an.airLegs.lead = 0.1; an.airLegs.trail = 0.05;
    }
  }

  releaseShot(game, forced) {
    const s = this.shot;
    s.released = true;
    s.rel = s.t;
    s.err = s.rel - s.apex;
    this.hasBall = false;
    game.shoot(this, s, forced);
  }

  beginLayup(game, dRim) {
    this.setState('layup');
    const side = (this.pos.x - RIM.x) >= 0 ? 1 : -1;
    this.shot = { kind: 'layup', t: 0, takeoff: -1, apex: 0, released: false, hand: side * 1, dRim };
    // the outside hand lays it in (left side of the rim uses the left hand)
    const lx = (RIM.x - this.pos.x);
    this.shot.hand = lx > 0 ? 1 : -1;
    game.emit('gather', { a: this });
  }
  st_layup(dt, game, inp) {
    const an = this.anim, s = this.shot, rig = this.rig;
    s.t += dt;
    const yaw = this.yawTo(RIM.x, RIM.z);
    this.faceToward(yaw, 10, dt);
    an.look.set(RIM.x, RIM.y + 0.3, RIM.z);
    const gather = 0.16;
    an.hand = s.hand;
    if (s.t < gather) {
      an.ballMode = 'hold';
      an.carry.x = 0.05 * s.hand; an.carry.y = rig.chestY; an.carry.z = 0.32; an.carryHz = 25; an.carry.followCrouch = 1;
      an.crouch = 0.2; an.lean = 0.2;
      an.armMode = 'run';
      // long gather step to a takeoff spot in front of the rim, never under it
      layupSpot(_w, this.pos, 1.75);
      _v.set(_w.x - this.pos.x, 0, _w.z - this.pos.z);
      const d = _v.length();
      if (d > 0.01) _v.multiplyScalar(1 / d);
      this.vel.lerp(_v.multiplyScalar(Math.min(4.5, Math.max(1.5, d * 6))), 0.25);
      return;
    }
    if (s.takeoff < 0) {
      s.takeoff = s.t;
      this.vy = 4.7 * (0.92 + 0.08 * this.def.jump);
      this.air = true; this.airT = 0;
      s.apex = s.takeoff + this.vy / JUMP_G;
      // float to a release point about a meter out from the rim
      layupSpot(_w, this.pos, 0.95);
      _v.set(_w.x - this.pos.x, 0, _w.z - this.pos.z);
      const d = _v.length();
      if (d > 0.01) _v.multiplyScalar(1 / d);
      this.vel.copy(_v).multiplyScalar(clamp(d / (s.apex - s.takeoff + 0.06), 0, 4.2));
      an.leadSide = s.hand;
      game.emit('takeoff', { a: this, kind: 'layup' });
    }
    an.airLegs.lead = 0.95; an.airLegs.trail = 0.25;
    an.leadSide = -s.hand;
    if (!s.released) {
      const u = smooth((s.t - s.takeoff) / Math.max(0.05, s.apex - s.takeoff - 0.04));
      an.ballMode = 'one';
      an.palmDir.set(0, -1, 0);
      _v.set(Math.sin(this.facing), 0, Math.cos(this.facing));
      an.fingerUp.copy(_v);
      an.guide = 1 - u;
      an.elbowMode = 'under';
      an.carry.x = lerp(0.06, 0.16, u) * s.hand; an.carry.y = lerp(rig.chestY + 0.1, rig.headY + 0.5, u); an.carry.z = lerp(0.3, 0.25, u);
      an.carryHz = 40;
      an.armMode = 'run';
      if (s.t >= s.apex - 0.02) {
        s.released = true;
        s.err = 0;
        this.hasBall = false;
        game.shoot(this, s, false);
      }
    } else {
      an.ballMode = 'none';
      an.armMode = 'layupFollow';
      an.armHz = 5;
    }
  }

  beginDunk(game, dRim) {
    this.setState('dunk');
    const lx = (RIM.x - this.pos.x) * Math.cos(this.facing) - (RIM.z - this.pos.z) * Math.sin(this.facing);
    const style = game.rng.next();
    this.shot = {
      kind: 'dunk', t: 0, takeoff: -1, apex: 0, released: false, slammed: false,
      hand: lx > 0 ? 1 : -1, two: style < 0.4 || this.def.dunk > 1.2, windmill: style > 0.85 && this.def.dunk >= 1,
      dRim, hangT: 0,
    };
    game.emit('gather', { a: this, dunk: true });
  }
  st_dunk(dt, game, inp) {
    const an = this.anim, s = this.shot, rig = this.rig;
    s.t += dt;
    const yaw = this.yawTo(RIM.x, RIM.z);
    if (!s.slammed) this.faceToward(yaw, 12, dt);
    an.look.set(RIM.x, RIM.y, RIM.z);
    an.hand = s.hand;
    const gather = 0.2;
    if (s.t < gather) {
      // plant and load
      an.ballMode = 'hold';
      an.carry.x = 0; an.carry.y = rig.chestY - 0.05; an.carry.z = 0.32; an.carryHz = 22; an.carry.followCrouch = 1;
      an.crouch = 0.3; an.lean = 0.25; an.crouchHz = 5;
      an.armMode = 'wind'; an.windUp = 0;
      _v.set(RIM.x - this.pos.x, 0, RIM.z - this.pos.z).normalize();
      this.vel.lerp(_w.copy(_v).multiplyScalar(3.2), 0.15);
      an.stanceW = 0.12;
      return;
    }
    if (s.takeoff < 0) {
      s.takeoff = s.t;
      // jump high enough that the hand clears the rim
      const need = Math.max(0.55, RIM.y + 0.45 - rig.reach);
      this.vy = Math.sqrt(2 * JUMP_G * 0.82 * need) + 0.4;
      this.air = true; this.airT = 0;
      const tUp = this.vy / (JUMP_G * 0.8);
      s.apex = s.takeoff + tUp;
      _v.set(RIM.x - this.pos.x, 0, RIM.z - this.pos.z);
      const d = Math.max(0, _v.length() - 0.55);
      _v.normalize();
      s.dir = _v.clone();
      this.vel.copy(_v).multiplyScalar(clamp(d / tUp, 0.3, 6.5));
      game.emit('takeoff', { a: this, kind: 'dunk' });
    }
    an.airLegs.lead = 1.0; an.airLegs.trail = 0.35;
    an.leadSide = -s.hand;
    an.kneeUp = 0.3;
    if (!s.slammed) {
      const u = smooth((s.t - s.takeoff) / Math.max(0.05, s.apex - s.takeoff - 0.06));
      // cock the ball back behind the head, then throw it down
      // cock it back over the head, then the last part of the rise reaches out over the rim
      const reachOut = smooth((u - 0.55) / 0.45);
      const rimFwd = Math.hypot(RIM.x - this.pos.x, RIM.z - this.pos.z);
      const rimUp = RIM.y + 0.22 - this.y;
      if (s.two) {
        an.ballMode = 'hold';
        an.carry.x = 0;
        an.carry.y = lerp(lerp(rig.chestY + 0.1, rig.headY + 0.42, u), rimUp, reachOut);
        an.carry.z = lerp(lerp(0.3, -0.1, u), rimFwd - 0.05, reachOut);
        an.elbowMode = 'out';
      } else {
        an.ballMode = 'one';
        an.palmDir.set(0, 0, 0).addScaledVector(_v.set(Math.sin(this.facing), 0, Math.cos(this.facing)), -1).add(_w.set(0, 0.35 + reachOut, 0)).normalize();
        an.fingerUp.set(0, 1, 0);
        an.guide = 1 - u;
        an.carry.x = 0.12 * s.hand * (1 - u * 0.6);
        an.carry.y = lerp(lerp(rig.chestY + 0.15, rig.headY + 0.48, u), rimUp, reachOut);
        an.carry.z = lerp(lerp(0.3, -0.12, u), rimFwd - 0.05, reachOut);
        an.elbowMode = 'out';
      }
      an.chestPitch = -0.25 * u; an.carryHz = 30;
      an.armMode = 'run';
      // slam when the hand gets to the rim
      const t = s.t - s.takeoff;
      if (s.t >= s.apex - 0.04 || this.vy < 0.2) {
        s.slammed = true;
        s.slamT = s.t;
        this.hasBall = false;
        game.slam(this, s);
      }
    } else {
      // hang on the rim
      an.ballMode = 'none';
      s.hangT += dt;
      const hangDur = 0.42;
      if (s.hangT < hangDur && !s.noHang) {
        an.armMode = 'hang';
        an.chestPitch = 0.1;
        this.vel.multiplyScalar(Math.exp(-dt * 12));
        // hold height so the hands stay on the rim
        const want = RIM.y + 0.02 - (rig.shoulderY + rig.upper + rig.fore * 0.95);
        this.y = lerp(this.y, Math.max(0.2, want), 0.4);
        this.vy = 0;
        an.airLegs.lead = 0.2 + Math.sin(s.hangT * 9) * 0.25; an.airLegs.trail = 0.1;
      } else {
        an.armMode = this.heated > 0 ? 'flex' : 'celebrate';
        an.armHz = 4;
        an.airLegs.lead = 0.2; an.airLegs.trail = 0.15;
        if (!s.dropped) { s.dropped = true; this.vy = -0.5; this.vel.set(-s.dir.x * 0.8, 0, -s.dir.z * 0.8); }
      }
    }
  }

  // defender jump (block / rebound / contest)
  beginJump(game) {
    if (this.air || this.cooldown > 0) return;
    this.setState('block');
    const b = game.ball;
    this.vy = 4.5 * (0.9 + 0.1 * this.def.jump) * (this.heated > 0 ? 1.06 : 1);
    this.air = true; this.airT = 0;
    this.cooldown = 0.5;
    // drift toward the ball
    _v.set(b.pos.x - this.pos.x, 0, b.pos.z - this.pos.z);
    const d = _v.length();
    if (d > 0.01) { _v.multiplyScalar(Math.min(1.6, d * 1.5) / d); this.vel.lerp(_v, 0.6); }
    this.blockSide = 1;
    game.emit('takeoff', { a: this, kind: 'block' });
  }
  st_block(dt, game, inp) {
    const an = this.anim;
    const b = game.ball;
    const lx = (b.pos.x - this.pos.x) * Math.cos(this.facing) - (b.pos.z - this.pos.z) * Math.sin(this.facing);
    an.leadSide = lx >= 0 ? 1 : -1;
    an.armMode = b.holder || b.state === 'flight' ? 'block' : 'rebound';
    an.armHz = 7;
    an.ballMode = 'none';
    an.airLegs.lead = 0.3; an.airLegs.trail = 0.15;
    an.look.copy(b.pos);
    this.faceToward(this.yawTo(b.pos.x, b.pos.z), 8, dt);
    if (!this.air && this.stateT > 0.1) this.setState('move');
  }

  beginSteal(game) {
    this.setState('steal');
    this.cooldown = 0.75;
    const b = game.ball;
    const lx = (b.pos.x - this.pos.x) * Math.cos(this.facing) - (b.pos.z - this.pos.z) * Math.sin(this.facing);
    this.stealSide = lx >= 0 ? 1 : -1;
    this.stealDone = false;
    _v.set(b.pos.x - this.pos.x, 0, b.pos.z - this.pos.z).normalize();
    this.vel.addScaledVector(_v, 2.2);
    game.emit('move', { a: this, kind: 'steal' });
  }
  st_steal(dt, game, inp) {
    const an = this.anim;
    an.armMode = 'steal'; an.armHz = 9;
    an.leadSide = this.stealSide;
    an.crouch = 0.3; an.lean = 0.35; an.crouchHz = 6;
    an.twist = this.stealSide * 0.3;
    an.stanceW = 0.18;
    an.look.copy(game.ball.pos);
    this.vel.multiplyScalar(Math.exp(-dt * 4));
    if (!this.stealDone && this.stateT > 0.1 && this.stateT < 0.26) game.trySteal(this);
    if (this.stateT > 0.36) {
      if (!this.stealDone) this.offBalance = 0.3;
      this.setState('move');
    }
  }

  // ankles broken: legs cross, hits the floor, gets back up
  fall(dir) {
    this.setState('fall');
    this.fallDir = dir;
    this.hasBallBefore = this.hasBall;
    this.vel.multiplyScalar(0.4);
  }
  st_fall(dt, game, inp) {
    const an = this.anim;
    const t = this.stateT;
    const dur = 1.05;
    an.legMode = t < 0.75 ? 'fall' : 'ground';
    an.armMode = t < 0.8 ? 'fall' : 'run';
    an.crouch = t < 0.65 ? lerp(0.25, 0.62, smooth(t / 0.3)) : lerp(0.62, 0.08, smooth((t - 0.65) / 0.35));
    an.crouchHz = 4;
    an.bank = (t < 0.7 ? 0.5 : 0.1) * this.fallDir;
    an.lean = t < 0.7 ? -0.2 : 0.1;
    an.kneeOut = 0.7;
    an.look.copy(game.ball.pos);
    this.vel.multiplyScalar(Math.exp(-dt * 6));
    if (t > dur) this.setState('move');
  }

  st_land(dt, game, inp) {
    const an = this.anim;
    an.crouch = 0.12; an.armMode = 'run'; an.ballMode = this.hasBall ? 'hold' : 'none';
    this.vel.multiplyScalar(Math.exp(-dt * 8));
    if (this.stateT > 0.16) this.setState('move');
  }

  // dead ball poses
  st_celebrate(dt, game, inp) {
    const an = this.anim;
    an.armMode = this.celebrate; an.ballMode = 'none';
    an.crouch = 0.02; an.lean = -0.05; an.chestPitch = -0.12;
    this.vel.multiplyScalar(Math.exp(-dt * 3));
    an.look.copy(game.cam ? game.camPos : an.look);
  }
  st_sad(dt, game, inp) {
    const an = this.anim;
    an.armMode = 'sad'; an.ballMode = 'none';
    an.crouch = 0.08; an.lean = 0.2; an.chestPitch = 0.15;
    this.vel.multiplyScalar(Math.exp(-dt * 4));
    an.look.set(this.pos.x, 0, this.pos.z + 1.5);
  }
  // walk to a spot (dead ball resets)
  st_walk(dt, game, inp) {
    const an = this.anim;
    const tx = this.walkTo.x - this.pos.x, tz = this.walkTo.z - this.pos.z;
    const d = Math.hypot(tx, tz);
    const sp = d > 0.1 ? Math.min(1, d / 1.4) : 0;
    this.steer(dt, d > 0 ? tx / d * sp : 0, d > 0 ? tz / d * sp : 0, 4.8, 14);
    if (d > 0.4) this.faceToward(Math.atan2(this.vel.x, this.vel.z), 6, dt);
    else this.faceToward(this.walkYaw, 5, dt);
    an.armMode = 'run';
    an.ballMode = this.hasBall ? 'hold' : 'none';
    an.carry.x = 0.18; an.carry.y = this.rig.pelvisY + 0.05; an.carry.z = 0.12; an.carryHz = 10; an.carry.followCrouch = 1;
    an.crouch = 0.04; an.lean = 0.02;
    an.look.set(this.walkTo.x, 1.6, this.walkTo.z - 3);
  }
  // check ball: hold at the chest, then the bounce pass
  st_check(dt, game, inp) {
    const an = this.anim;
    an.ballMode = this.hasBall ? 'hold' : 'none';
    an.armMode = this.hasBall ? 'run' : 'pass';
    an.carry.x = 0; an.carry.y = this.rig.chestY - 0.02; an.carry.z = 0.32; an.carryHz = 12; an.carry.followCrouch = 1;
    an.crouch = 0.08; an.lean = 0.05;
    this.vel.multiplyScalar(Math.exp(-dt * 8));
    const o = game.other(this);
    this.faceToward(this.yawTo(o.pos.x, o.pos.z), 6, dt);
    an.look.copy(o.pos).setY(1.6);
  }

  onLand(game) {
    game.emit('land', { a: this, vy: this.landVy });
    if (this.state === 'shoot' || this.state === 'layup' || this.state === 'block' || this.state === 'stepback') {
      if (this.state === 'shoot' && !this.shot.released) this.releaseShot(game, true);
      if (this.state !== 'stepback') this.setState('land');
    } else if (this.state === 'dunk') {
      this.setState(game.live ? 'land' : 'celebrate');
      if (this.state === 'celebrate') this.celebrate = this.heated > 0 ? 'flex' : 'celebrate';
    }
  }
}
