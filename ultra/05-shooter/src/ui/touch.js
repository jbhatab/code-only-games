// Touch controls. Left half: a floating stick that appears under the thumb. Right half: drag to look, with aim
// assist and auto fire when the reticle rests on a machine (AUTO can be switched off, then FIRE is manual).
// Buttons sit in a thumb arc at the bottom right; their layout follows the screen shape.

const $ = (id) => document.getElementById(id);

export class Touch {
  constructor(game, input, hud, view) {
    this.game = game; this.input = input; this.hud = hud; this.view = view;
    this.root = $('touch'); this.stick = $('stick'); this.knob = $('knob');
    this.zoneL = $('tzoneL'); this.zoneR = $('tzoneR');
    this.btn = { jump: $('tbJump'), dash: $('tbDash'), slide: $('tbSlide'), fire: $('tbFire'), reload: $('tbReload'), auto: $('tbAuto') };
    this.auto = true;
    this.botOn = false;
    this.stickId = -1; this.sx = 0; this.sy = 0;
    this.lookId = -1; this.lx = 0; this.ly = 0;
    this.R = 52;
    this.phase = '';
    input.assist = true;
    this.bind();
    this.layout();
    window.addEventListener('resize', () => this.layout());
    this.btn.auto.classList.toggle('on', this.auto);
  }

  live() { return this.game.phase === 'play' && !this.botOn; }

  bind() {
    const inp = this.input;
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
    // left: floating stick
    this.zoneL.addEventListener('pointerdown', (e) => {
      stop(e);
      if (!this.live() || this.stickId >= 0) return;
      this.stickId = e.pointerId; this.sx = e.clientX; this.sy = e.clientY;
      try { this.zoneL.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
      this.stick.style.left = this.sx + 'px'; this.stick.style.top = this.sy + 'px';
      this.stick.classList.add('on');
      this.setKnob(0, 0);
    });
    const moveL = (e) => {
      if (e.pointerId !== this.stickId) return;
      stop(e);
      let dx = e.clientX - this.sx, dy = e.clientY - this.sy;
      const d = Math.hypot(dx, dy);
      // the stick follows the thumb when it drifts far, so it never runs out of travel
      if (d > this.R * 1.4) { const k = (d - this.R * 1.4) / d; this.sx += dx * k; this.sy += dy * k; dx -= dx * k; dy -= dy * k; this.stick.style.left = this.sx + 'px'; this.stick.style.top = this.sy + 'px'; }
      const nx = dx / this.R, ny = dy / this.R;
      const m = Math.min(1, Math.hypot(nx, ny));
      const dead = 0.12;
      const k = m < dead ? 0 : (m - dead) / (1 - dead) / Math.max(m, 1e-4);
      if (this.live()) { inp.moveX = Math.max(-1, Math.min(1, nx * k)); inp.moveY = Math.max(-1, Math.min(1, -ny * k)); }
      this.setKnob(Math.max(-1, Math.min(1, nx)) * this.R * Math.min(1, 1 / Math.max(1, Math.hypot(nx, ny))), Math.max(-1, Math.min(1, ny)) * this.R * Math.min(1, 1 / Math.max(1, Math.hypot(nx, ny))));
    };
    const endL = (e) => {
      if (e.pointerId !== this.stickId) return;
      this.stickId = -1;
      if (!this.botOn) { inp.moveX = 0; inp.moveY = 0; }
      this.restStick();
    };
    this.zoneL.addEventListener('pointermove', moveL);
    this.zoneL.addEventListener('pointerup', endL);
    this.zoneL.addEventListener('pointercancel', endL);
    // right: look
    this.zoneR.addEventListener('pointerdown', (e) => {
      stop(e);
      if (!this.live() || this.lookId >= 0) return;
      this.lookId = e.pointerId; this.lx = e.clientX; this.ly = e.clientY;
      try { this.zoneR.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
      inp.lookActive = true;
    });
    const moveR = (e) => {
      if (e.pointerId !== this.lookId) return;
      stop(e);
      const dx = e.clientX - this.lx, dy = e.clientY - this.ly;
      this.lx = e.clientX; this.ly = e.clientY;
      if (!this.live()) return;
      // gentle acceleration for flicks, precise for small moves
      const sp = Math.hypot(dx, dy);
      const acc = 1 + Math.min(1, sp / 40) * 0.7;
      const s = 0.0068 * acc * (this.view.portrait ? 1.1 : 1);
      inp.lookDX += dx * s; inp.lookDY += dy * s * 0.85;
    };
    const endR = (e) => { if (e.pointerId !== this.lookId) return; this.lookId = -1; inp.lookActive = false; };
    this.zoneR.addEventListener('pointermove', moveR);
    this.zoneR.addEventListener('pointerup', endR);
    this.zoneR.addEventListener('pointercancel', endR);
    // buttons
    const hold = (el, down, up) => {
      el.addEventListener('pointerdown', (e) => { stop(e); if (!this.live()) return; try { el.setPointerCapture(e.pointerId); } catch (err) { /* fine */ } el.classList.add('down'); down(); });
      const end = (e) => { el.classList.remove('down'); if (up) up(); };
      el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    };
    hold(this.btn.jump, () => { inp.jump = true; inp.jumpHeld = true; }, () => { inp.jumpHeld = false; });
    hold(this.btn.dash, () => { inp.dash = true; });
    hold(this.btn.slide, () => { inp.slide = true; inp.slideHeld = true; }, () => { inp.slideHeld = false; });
    hold(this.btn.fire, () => { inp.fire = true; }, () => { inp.fire = false; });
    hold(this.btn.reload, () => { inp.reload = true; });
    this.btn.auto.addEventListener('pointerdown', (e) => {
      stop(e);
      this.auto = !this.auto;
      inp.assist = this.auto && !this.botOn;
      this.btn.auto.classList.toggle('on', this.auto);
    });
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  setKnob(x, y) { this.knob.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)'; }

  restStick() {
    this.stick.classList.remove('on');
    const W = window.innerWidth, H = window.innerHeight;
    const portrait = H > W;
    this.restX = portrait ? W * 0.24 : W * 0.13 + 30; this.restY = portrait ? H * 0.8 : H * 0.7;
    this.stick.style.left = this.restX + 'px'; this.stick.style.top = this.restY + 'px';
    this.setKnob(0, 0);
  }

  layout() {
    const W = window.innerWidth, H = window.innerHeight;
    const portrait = H > W;
    const place = (el, cx, cy) => { el.style.left = cx + 'px'; el.style.top = cy + 'px'; el.style.transform = 'translate(-50%, -50%)'; };
    const b = this.btn;
    if (portrait) {
      // two by two arc under the right thumb, small buttons above
      place(b.fire, W - 58, H - 200);
      place(b.jump, W - 58, H - 112);
      place(b.slide, W - 140, H - 150);
      place(b.dash, W - 140, H - 62);
      place(b.reload, W - 46, H - 278);
      place(b.auto, W - 104, H - 254);
      this.zoneL.style.width = '50%'; this.zoneR.style.width = '50%';
      this.zoneL.style.top = '34%'; this.zoneR.style.top = '22%';
    } else {
      place(b.fire, W - 70, H - 158);
      place(b.jump, W - 70, H - 70);
      place(b.slide, W - 156, H - 112);
      place(b.dash, W - 238, H - 58);
      place(b.reload, W - 40, H - 236);
      place(b.auto, W - 96, H - 232);
      this.zoneL.style.width = '42%'; this.zoneR.style.width = '58%';
      this.zoneL.style.top = '24%'; this.zoneR.style.top = '20%';
    }
    if (this.stickId < 0) this.restStick();
  }

  setBot(on) {
    this.botOn = on;
    this.input.assist = on ? false : this.auto;
    if (!on) { this.input.source = 'touch'; this.input.clearAll(); }
  }

  syncPhase() {
    const play = this.game.phase === 'play';
    this.root.classList.toggle('hidden', !play);
    if (!play) { this.stickId = -1; this.lookId = -1; this.restStick(); for (const k in this.btn) if (k !== 'auto') this.btn[k].classList.remove('down'); }
    if (!this.botOn) this.input.assist = this.auto;
    this.phase = this.game.phase;
  }

  update() {
    if (this.game.phase !== this.phase) this.syncPhase();
    if (this.botOn && this.game.phase === 'play') {
      // mirror what the bot does so recordings show the controls in use
      const inp = this.input;
      const m = Math.hypot(inp.moveX, inp.moveY);
      if (m > 0.05) { this.stick.classList.add('on'); this.setKnob(inp.moveX * this.R * 0.9, -inp.moveY * this.R * 0.9); }
      else { this.stick.classList.remove('on'); this.setKnob(0, 0); }
      this.btn.fire.classList.toggle('down', inp.fire);
    }
  }
}
