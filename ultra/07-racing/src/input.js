// One input layer for keyboard, one thumb touch, mouse drag and the bot.
// Every source writes the same virtual controls: steer, throttle, brake,
// handbrake. The car reads only these.
import { clamp } from './util.js';

export class Input {
  constructor(el) {
    this.el = el;
    this.keys = new Set();
    this.steer = 0; this.throttle = 0; this.brake = 0; this.handbrake = 0;
    this.touch = { id: -1, x0: 0, y0: 0, x: 0, y: 0, active: false, used: false };
    this.touchMode = false;
    this.botOn = false;
    this.bot = { steer: 0, throttle: 0, brake: 0, handbrake: 0 };
    this.onAction = null; // (name) => void for restart, mute, reset
    this.enabled = true;
    this.kSteer = 0;
    this.lastTouchSteer = 0;
    this.flick = 0;
    this.bind();
  }

  bind() {
    const down = (e) => {
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(k)) e.preventDefault();
      if (!this.keys.has(k)) {
        if (k === 'r' && this.onAction) this.onAction('reset');
        if (k === 'm' && this.onAction) this.onAction('mute');
        if ((k === 'Enter' || k === ' ') && this.onAction) this.onAction('primary');
        if (k === 'Escape' && this.onAction) this.onAction('escape');
      }
      this.keys.add(k);
      this.touchMode = false;
    };
    const up = (e) => {
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      this.keys.delete(k);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', () => this.keys.clear());

    const el = this.el;
    el.addEventListener('pointerdown', (e) => {
      if (this.touch.active) return;
      this.touch.id = e.pointerId;
      this.touch.x0 = this.touch.x = e.clientX;
      this.touch.y0 = this.touch.y = e.clientY;
      this.touch.active = true;
      this.touch.used = true;
      this.touch.t0 = performance.now();
      if (e.pointerType === 'touch') this.touchMode = true;
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
      e.preventDefault();
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.touch.id) return;
      this.touch.x = e.clientX; this.touch.y = e.clientY;
      e.preventDefault();
    });
    const end = (e) => {
      if (e.pointerId !== this.touch.id) return;
      this.touch.active = false;
      this.touch.id = -1;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // Called once per tick: turn raw sources into the four controls.
  update(dt, speed) {
    if (this.botOn) {
      this.steer = this.bot.steer; this.throttle = this.bot.throttle;
      this.brake = this.bot.brake; this.handbrake = this.bot.handbrake;
      return;
    }
    const K = this.keys;
    const left = K.has('ArrowLeft') || K.has('a'), right = K.has('ArrowRight') || K.has('d');
    const up = K.has('ArrowUp') || K.has('w'), down = K.has('ArrowDown') || K.has('s');
    const hb = K.has(' ');
    // keyboard steering eases in, faster back to centre
    const want = (right ? 1 : 0) - (left ? 1 : 0);
    const rate = want === 0 ? 6 : Math.sign(want) !== Math.sign(this.kSteer) && this.kSteer !== 0 ? 8 : 3.2;
    this.kSteer += clamp(want - this.kSteer, -rate * dt, rate * dt);
    let steer = this.kSteer, throttle = up ? 1 : 0, brake = down ? 1 : 0, handbrake = hb ? 1 : 0;
    // one thumb: slide sideways to steer, slide down to brake, further for the handbrake
    const t = this.touch;
    const W = window.innerWidth, H = window.innerHeight;
    if (t.active) {
      const span = Math.max(60, Math.min(W, H) * 0.2);
      // past full lock the anchor follows the thumb, so sliding back
      // straightens the wheels at once
      const over = (t.x - t.x0) / span;
      if (over > 1.1) t.x0 = t.x - span * 1.1;
      else if (over < -1.1) t.x0 = t.x + span * 1.1;
      const dx = (t.x - t.x0) / span;
      const dy = (t.y - t.y0) / Math.max(50, Math.min(W, H) * 0.13);
      const sx = Math.abs(dx) < 0.06 ? 0 : (dx - Math.sign(dx) * 0.06) / 0.94;
      steer = clamp(sx, -1, 1);
      if (dy > 0.45) brake = clamp((dy - 0.45) / 0.6, 0, 1);
      if (dy > 1.05) handbrake = 1;
      throttle = brake > 0.3 ? 0 : 1;
      this.lastTouchSteer = steer;
    } else if (this.touchMode) {
      // thumb lifted: keep driving, wheel returns to centre
      throttle = 1;
      steer = 0;
    }
    this.steer = clamp(steer, -1, 1);
    this.throttle = throttle;
    this.brake = brake;
    this.handbrake = handbrake;
    void speed;
  }

  apply(car) {
    car.input.steer = this.enabled ? this.steer : 0;
    car.input.throttle = this.enabled ? this.throttle : 0;
    car.input.brake = this.enabled ? this.brake : 0;
    car.input.handbrake = this.enabled ? this.handbrake : 0;
  }
}
