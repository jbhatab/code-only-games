// One input layer for keyboard and mouse, touch, and the built in bot.
// Devices only record raw events; sample() turns them into a clean per tick state the game reads.

const BUTTONS = ['strike', 'heavy', 'roll', 'hook'];

const ICONS = {
  strike: '<svg viewBox="0 0 48 48"><path d="M10 38 L34 14 L38 10 L36 16 L14 40 Z" fill="currentColor"/><path d="M8 34 L14 40 M12 32 L18 38" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
  heavy: '<svg viewBox="0 0 48 48"><path d="M24 4 L28 30 L24 36 L20 30 Z" fill="currentColor"/><path d="M14 31 H34" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><path d="M24 36 V44" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><path d="M8 12 Q4 24 10 34 M40 12 Q44 24 38 34" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round"/></svg>',
  roll: '<svg viewBox="0 0 48 48"><path d="M36 14 A15 15 0 1 0 39 30" stroke="currentColor" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M33 6 L37 15 L28 17" stroke="currentColor" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  hook: '<svg viewBox="0 0 48 48"><circle cx="32" cy="14" r="7" stroke="currentColor" stroke-width="4" fill="none"/><path d="M27 19 L10 36" stroke="currentColor" stroke-width="3" stroke-dasharray="4 3"/><path d="M8 32 L8 40 L16 40" stroke="currentColor" stroke-width="4" fill="none" stroke-linecap="round"/></svg>',
};
const LABELS = { strike: 'Strike', heavy: 'Heavy', roll: 'Roll', hook: 'Hook' };

export class Input {
  constructor(canvas, ui) {
    this.canvas = canvas;
    this.ui = ui;
    this.move = { x: 0, y: 0 };
    this.look = { x: 0, y: 0 };
    this.held = {};
    this.pressed = {};
    this.released = {};
    this.heldTime = {};
    this.anyPress = false;
    this.hookTarget = -1;
    this.touchMode = false;
    this.enabled = true;
    this.botOn = false;
    this.bot = { mx: 0, my: 0, lookX: 0, lookY: 0 };
    this.botHeld = {};
    this._prevBot = {};
    this._down = {};
    this._presses = {};
    this._releases = {};
    this._anyPress = 0;
    this._keys = new Set();
    this._look = { x: 0, y: 0 };
    this._mouse = { down: false, x: 0, y: 0, dragged: 0, btn: -1 };
    this._stick = { id: -1, ox: 0, oy: 0, x: 0, y: 0 };
    this._lookTouch = { id: -1, x: 0, y: 0 };
    this._btnPointers = new Map();
    this.pointerLocked = false;
    this.wantPointerLock = false;
    for (const b of BUTTONS) {
      this.held[b] = this.pressed[b] = this.released[b] = false;
      this._down[b] = false;
      this._presses[b] = 0;
      this._releases[b] = 0;
      this.heldTime[b] = 0;
      this.botHeld[b] = false;
      this._prevBot[b] = false;
    }
    this._buildTouch();
    this._listen();
  }

  _buildTouch() {
    const root = document.createElement('div');
    root.id = 'touch';
    root.innerHTML = `
      <div id="stick"><div id="stickKnob"></div></div>
      <div id="tbtns">
        ${BUTTONS.map((b) => `<div class="tbtn" id="tb_${b}" data-b="${b}">${ICONS[b]}<span>${LABELS[b]}</span></div>`).join('')}
      </div>`;
    this.ui.appendChild(root);
    this.touchRoot = root;
    this.stickEl = root.querySelector('#stick');
    this.knobEl = root.querySelector('#stickKnob');
    this.btnEls = {};
    for (const b of BUTTONS) this.btnEls[b] = root.querySelector('#tb_' + b);
    if (matchMedia('(pointer: coarse)').matches) this.setTouchMode(true);
  }

  setTouchMode(on) {
    if (this.touchMode === on) return;
    this.touchMode = on;
    document.body.classList.toggle('touch', on);
  }

  setHookReady(on) {
    if (this._hookReady === on) return;
    this._hookReady = on;
    this.btnEls.hook.classList.toggle('ready', on);
  }

  setClimbing(on) {
    if (this._climbing === on) return;
    this._climbing = on;
    this.btnEls.roll.querySelector('span').textContent = on ? 'Leap' : 'Roll';
  }

  _press(b) {
    if (!this._down[b]) {
      this._down[b] = true;
      this._presses[b]++;
    }
    this._anyPress++;
  }
  _release(b) {
    if (this._down[b]) {
      this._down[b] = false;
      this._releases[b]++;
    }
  }

  _keyButton(code) {
    switch (code) {
      case 'KeyJ': return 'strike';
      case 'KeyK': return 'heavy';
      case 'Space': case 'KeyL': case 'ShiftLeft': case 'ShiftRight': return 'roll';
      case 'KeyE': case 'KeyF': case 'KeyQ': return 'hook';
    }
    return null;
  }

  _listen() {
    const c = this.canvas;
    window.addEventListener('keydown', (e) => {
      if (e.repeat) { if (e.code === 'Space') e.preventDefault(); return; }
      this.setTouchMode(false);
      this._keys.add(e.code);
      const b = this._keyButton(e.code);
      if (b) this._press(b);
      else this._anyPress++;
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => {
      this._keys.delete(e.code);
      const b = this._keyButton(e.code);
      if (b) this._release(b);
    });
    window.addEventListener('blur', () => {
      this._keys.clear();
      for (const b of BUTTONS) this._release(b);
      this._stick.id = -1;
      this._lookTouch.id = -1;
    });
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === c;
    });
    c.addEventListener('contextmenu', (e) => e.preventDefault());

    c.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') { this._touchDown(e); return; }
      this.setTouchMode(false);
      this._mouse.down = true;
      this._mouse.btn = e.button;
      this._mouse.x = e.clientX;
      this._mouse.y = e.clientY;
      this._mouse.dragged = 0;
      if (e.button === 0) this._press('strike');
      else if (e.button === 2) this._press('heavy');
      else if (e.button === 1) this._press('hook');
      if (this.wantPointerLock && !this.pointerLocked && c.requestPointerLock) {
        try {
          const p = c.requestPointerLock();
          if (p && p.catch) p.catch(() => {});
        } catch (err) { /* refused: drag to look instead */ }
      }
      try { c.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    c.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') { this._touchMove(e); return; }
      if (this.pointerLocked) {
        this._look.x += e.movementX * 0.0032;
        this._look.y += e.movementY * 0.0032;
      } else if (this._mouse.down) {
        const dx = e.clientX - this._mouse.x, dy = e.clientY - this._mouse.y;
        this._mouse.dragged += Math.abs(dx) + Math.abs(dy);
        this._look.x += dx * 0.006;
        this._look.y += dy * 0.006;
      }
      this._mouse.x = e.clientX;
      this._mouse.y = e.clientY;
    });
    const mouseUp = (e) => {
      if (e.pointerType === 'touch') { this._touchUp(e); return; }
      this._mouse.down = false;
      if (e.button === 0) this._release('strike');
      else if (e.button === 2) this._release('heavy');
      else if (e.button === 1) this._release('hook');
    };
    c.addEventListener('pointerup', mouseUp);
    c.addEventListener('pointercancel', mouseUp);

    // Touch buttons.
    for (const b of BUTTONS) {
      const el = this.btnEls[b];
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.setTouchMode(true);
        this._btnPointers.set(e.pointerId, b);
        el.classList.add('down');
        this._press(b);
        try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      });
      const up = (e) => {
        if (this._btnPointers.get(e.pointerId) !== b) return;
        this._btnPointers.delete(e.pointerId);
        el.classList.remove('down');
        this._release(b);
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('lostpointercapture', up);
    }
    document.addEventListener('touchmove', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    document.addEventListener('gesturestart', (e) => e.preventDefault());
  }

  _touchDown(e) {
    e.preventDefault();
    this.setTouchMode(true);
    this._anyPress++;
    const w = window.innerWidth;
    if (e.clientX < w * 0.46 && this._stick.id < 0) {
      const s = this._stick;
      s.id = e.pointerId;
      s.ox = s.x = e.clientX;
      s.oy = s.y = e.clientY;
      this.stickEl.style.transform = `translate(${s.ox}px, ${s.oy}px)`;
      this.knobEl.style.transform = 'translate(0px, 0px)';
      this.stickEl.classList.add('on');
    } else if (this._lookTouch.id < 0) {
      this._lookTouch.id = e.pointerId;
      this._lookTouch.x = e.clientX;
      this._lookTouch.y = e.clientY;
    }
    try { this.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  }
  _touchMove(e) {
    const s = this._stick;
    if (e.pointerId === s.id) {
      s.x = e.clientX;
      s.y = e.clientY;
      let dx = s.x - s.ox, dy = s.y - s.oy;
      const R = 56, d = Math.hypot(dx, dy);
      if (d > R) {
        // the stick base follows the thumb so it never runs out of room
        s.ox += (dx / d) * (d - R);
        s.oy += (dy / d) * (d - R);
        dx = s.x - s.ox;
        dy = s.y - s.oy;
        this.stickEl.style.transform = `translate(${s.ox}px, ${s.oy}px)`;
      }
      this.knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
    } else if (e.pointerId === this._lookTouch.id) {
      const l = this._lookTouch;
      this._look.x += (e.clientX - l.x) * 0.0085;
      this._look.y += (e.clientY - l.y) * 0.0085;
      l.x = e.clientX;
      l.y = e.clientY;
    }
  }
  _touchUp(e) {
    if (e.pointerId === this._stick.id) {
      this._stick.id = -1;
      this.stickEl.classList.remove('on');
    }
    if (e.pointerId === this._lookTouch.id) this._lookTouch.id = -1;
  }

  // Called once at the start of every simulation tick.
  sample(dt) {
    let mx = 0, my = 0;
    if (this.botOn) {
      mx = this.bot.mx;
      my = this.bot.my;
      this.look.x = this.bot.lookX;
      this.look.y = this.bot.lookY;
      this.bot.lookX = this.bot.lookY = 0;
      for (const b of BUTTONS) {
        const h = !!this.botHeld[b];
        this.pressed[b] = h && !this._prevBot[b];
        this.released[b] = !h && this._prevBot[b];
        this.held[b] = h;
        this._prevBot[b] = h;
      }
      this.anyPress = false;
      for (const b of BUTTONS) {
        this._presses[b] = this._releases[b] = 0;
      }
      this._anyPress = 0;
      this._look.x = this._look.y = 0;
    } else {
      const k = this._keys;
      if (k.has('KeyW')) my += 1;
      if (k.has('KeyS')) my -= 1;
      if (k.has('KeyA')) mx -= 1;
      if (k.has('KeyD')) mx += 1;
      if (this._stick.id >= 0) {
        const s = this._stick;
        mx = (s.x - s.ox) / 56;
        my = -(s.y - s.oy) / 56;
        const d = Math.hypot(mx, my);
        if (d < 0.12) { mx = 0; my = 0; }
      }
      let lx = this._look.x, ly = this._look.y;
      if (k.has('ArrowLeft')) lx -= 2.2 * dt;
      if (k.has('ArrowRight')) lx += 2.2 * dt;
      if (k.has('ArrowUp')) ly -= 1.4 * dt;
      if (k.has('ArrowDown')) ly += 1.4 * dt;
      this.look.x = lx;
      this.look.y = ly;
      this._look.x = this._look.y = 0;
      for (const b of BUTTONS) {
        this.pressed[b] = this._presses[b] > 0;
        this.released[b] = this._releases[b] > 0;
        this.held[b] = this._down[b] || this.pressed[b];
        this._presses[b] = 0;
        this._releases[b] = 0;
      }
      this.anyPress = this._anyPress > 0;
      this._anyPress = 0;
    }
    const d = Math.hypot(mx, my);
    if (d > 1) { mx /= d; my /= d; }
    this.move.x = mx;
    this.move.y = my;
    for (const b of BUTTONS) this.heldTime[b] = this.held[b] ? this.heldTime[b] + dt : 0;
    if (!this.enabled) {
      this.move.x = this.move.y = 0;
      for (const b of BUTTONS) this.pressed[b] = false;
    }
  }

  clearAll() {
    for (const b of BUTTONS) {
      this._presses[b] = this._releases[b] = 0;
      this.pressed[b] = this.released[b] = false;
      this.botHeld[b] = false;
    }
    this._anyPress = 0;
  }
}
