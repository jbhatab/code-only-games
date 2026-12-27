// The one input layer. Keyboard and mouse, touch controls and the bot all write here; the simulation only reads here.

export class Input {
  constructor() {
    this.moveX = 0; // strafe, -1 left .. 1 right
    this.moveY = 0; // -1 back .. 1 forward
    this.lookDX = 0; // radians of yaw to apply (accumulated between ticks)
    this.lookDY = 0; // radians of pitch to apply
    this.fire = false; // held
    this.jump = false; // edge, consumed by the tick
    this.jumpHeld = false;
    this.dash = false; // edge
    this.slide = false; // edge
    this.slideHeld = false;
    this.reload = false; // edge
    this.select = -1; // weapon slot asked for, -1 none
    this.cycle = 0; // +1 / -1 next or previous weapon
    this.assist = false; // touch aim assist and auto fire
    this.source = 'kb';
    this.lookActive = false; // a finger or the mouse is actively looking (for assist)
  }
  consumeEdges() {
    this.jump = false; this.dash = false; this.slide = false; this.reload = false;
    this.select = -1; this.cycle = 0; this.lookDX = 0; this.lookDY = 0;
  }
  clearAll() {
    this.moveX = 0; this.moveY = 0; this.fire = false; this.jumpHeld = false; this.slideHeld = false;
    this.consumeEdges();
  }
}

// keyboard and mouse
export function bindDesktop(input, canvas, opts) {
  const keys = new Set();
  const sens = () => opts.sensitivity * 0.0022;
  const upd = () => {
    if (input.source === 'bot') return;
    input.moveX = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    input.moveY = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    input.slideHeld = keys.has('ControlLeft') || keys.has('KeyC') || keys.has('ControlRight');
    input.jumpHeld = keys.has('Space');
  };
  window.addEventListener('keydown', (e) => {
    if (opts.isPlaying() && ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    if (input.source !== 'bot') input.source = 'kb';
    keys.add(e.code);
    if (input.source === 'bot') return;
    input.assist = false;
    switch (e.code) {
      case 'Space': input.jump = true; break;
      case 'ShiftLeft': case 'ShiftRight': case 'KeyE': input.dash = true; break;
      case 'ControlLeft': case 'ControlRight': case 'KeyC': input.slide = true; break;
      case 'KeyR': input.reload = true; break;
      case 'Digit1': input.select = 0; break;
      case 'Digit2': input.select = 1; break;
      case 'Digit3': input.select = 2; break;
      case 'KeyQ': input.cycle = -1; break;
      case 'Escape': opts.onPause && opts.onPause(); break;
    }
    upd();
  });
  window.addEventListener('keyup', (e) => { keys.delete(e.code); upd(); });
  window.addEventListener('blur', () => { keys.clear(); upd(); if (input.source !== 'bot') input.fire = false; });

  let dragging = false, lastX = 0, lastY = 0;
  canvas.addEventListener('mousedown', (e) => {
    if (input.source === 'bot' || !opts.isPlaying()) return;
    input.assist = false;
    if (e.button === 0) input.fire = true;
    if (e.button === 2) input.reload = true;
    dragging = true; lastX = e.clientX; lastY = e.clientY;
    if (!document.pointerLockElement && opts.wantLock()) {
      try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (err) { /* refused */ }
    }
  });
  window.addEventListener('mouseup', (e) => { if (e.button === 0 && input.source !== 'bot') input.fire = false; dragging = false; });
  window.addEventListener('mousemove', (e) => {
    if (input.source === 'bot' || !opts.isPlaying()) return;
    if (document.pointerLockElement === canvas) {
      input.lookDX += e.movementX * sens(); input.lookDY += e.movementY * sens(); input.lookActive = true;
    } else if (dragging) {
      input.lookDX += (e.clientX - lastX) * sens() * 1.4; input.lookDY += (e.clientY - lastY) * sens() * 1.4;
      lastX = e.clientX; lastY = e.clientY; input.lookActive = true;
    }
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('wheel', (e) => {
    if (input.source === 'bot' || !opts.isPlaying()) return;
    input.cycle = e.deltaY > 0 ? 1 : -1;
  }, { passive: true });
  return { keys };
}
