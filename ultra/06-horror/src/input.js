// One input layer for keyboard and mouse, touch, and the built in bot.
// Everything that moves the player reads from `input`; nothing reads devices directly.

export const input = {
  moveX: 0, moveY: 0,          // strafe right, forward. -1..1
  speed: 1,                    // 0..1 analog scale (touch stick); keyboard is 1
  lookDX: 0, lookDY: 0,        // radians accumulated since the last tick
  run: false, creep: false,
  breath: false,
  pressed: new Set(),          // one shot actions: use, light, notes, back
  ui: [],                      // puzzle actions: 'dial:0:+1', 'lever:2', 'close'
  stick: { active: false, id: -1, bx: 0, by: 0, x: 0, y: 0, r: 56 },
  look: { id: -1, x: 0, y: 0 },
  lastDevice: 'mouse',
  pointerLocked: false,
  botOn: false,
  enabled: true,
};

const keys = new Set();
let creepToggle = false;
let dragLook = null;

export function press(action) { input.pressed.add(action); }
export function uiAction(a) { input.ui.push(a); }

export function consumeTick() {
  input.lookDX = 0; input.lookDY = 0;
  input.pressed.clear();
}

export function readKeyboard() {
  if (input.botOn) return;
  if (input.lastDevice === 'touch' && input.stick.active) { input.breath = !!input.breathTouch; return; }
  let x = 0, y = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) y += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) y -= 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
  if (input.lastDevice !== 'touch') {
    input.moveX = x; input.moveY = y; input.speed = 1;
    input.run = keys.has('ShiftLeft') || keys.has('ShiftRight');
    input.creep = creepToggle || keys.has('ControlLeft') || keys.has('ControlRight');
  }
  input.breath = keys.has('Space') || !!input.breathTouch;
}

export function initInput(canvas, touchLayer, onFirstGesture) {
  const isTyping = () => false;
  window.addEventListener('keydown', (e) => {
    if (isTyping()) return;
    input.lastDevice = 'key';
    onFirstGesture && onFirstGesture();
    if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    keys.add(e.code);
    if (e.code === 'KeyE' || e.code === 'Enter') press('use');
    if (e.code === 'KeyF') press('light');
    if (e.code === 'KeyC') creepToggle = !creepToggle;
    if (e.code === 'Tab' || e.code === 'KeyN' || e.code === 'KeyJ') press('notes');
    if (e.code === 'Escape' || e.code === 'KeyQ') press('back');
    if (e.code === 'KeyR') press('restart');
    if (e.code.startsWith('Digit')) uiAction('key:' + e.code.slice(5));
  });
  window.addEventListener('keyup', (e) => { keys.delete(e.code); });
  window.addEventListener('blur', () => { keys.clear(); });

  document.addEventListener('pointerlockchange', () => {
    input.pointerLocked = document.pointerLockElement === canvas || document.pointerLockElement === touchLayer;
  });

  touchLayer.addEventListener('contextmenu', (e) => e.preventDefault());

  touchLayer.addEventListener('pointerdown', (e) => {
    onFirstGesture && onFirstGesture();
    if (e.pointerType === 'touch' || e.pointerType === 'pen') {
      input.lastDevice = 'touch';
      e.preventDefault();
      const w = window.innerWidth;
      if (e.clientX < w * 0.45 && !input.stick.active) {
        const s = input.stick;
        s.active = true; s.id = e.pointerId; s.bx = e.clientX; s.by = e.clientY; s.x = e.clientX; s.y = e.clientY;
        s.r = Math.max(46, Math.min(70, Math.min(w, window.innerHeight) * 0.13));
      } else if (input.look.id < 0) {
        input.look.id = e.pointerId; input.look.x = e.clientX; input.look.y = e.clientY;
      }
      try { touchLayer.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
      return;
    }
    // mouse
    input.lastDevice = 'mouse';
    if (e.button === 0) {
      if (input.pointerLocked) { press('use'); return; }
      dragLook = { x: e.clientX, y: e.clientY, moved: 0 };
      tryLock(touchLayer);
    }
  });

  touchLayer.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' || e.pointerType === 'pen') {
      e.preventDefault();
      const s = input.stick;
      if (s.active && e.pointerId === s.id) {
        s.x = e.clientX; s.y = e.clientY;
        updateStick();
      } else if (e.pointerId === input.look.id) {
        const k = 0.0058;
        input.lookDX -= (e.clientX - input.look.x) * k;
        input.lookDY -= (e.clientY - input.look.y) * k;
        input.look.x = e.clientX; input.look.y = e.clientY;
      }
      return;
    }
    if (input.pointerLocked) {
      input.lookDX -= e.movementX * 0.0022;
      input.lookDY -= e.movementY * 0.0022;
    } else if (dragLook) {
      const dx = e.clientX - dragLook.x, dy = e.clientY - dragLook.y;
      dragLook.moved += Math.abs(dx) + Math.abs(dy);
      input.lookDX -= dx * 0.004; input.lookDY -= dy * 0.004;
      dragLook.x = e.clientX; dragLook.y = e.clientY;
    }
  }, { passive: false });

  const end = (e) => {
    if (e.pointerType === 'touch' || e.pointerType === 'pen') {
      const s = input.stick;
      if (e.pointerId === s.id) { s.active = false; s.id = -1; input.moveX = 0; input.moveY = 0; input.run = false; input.creep = false; }
      if (e.pointerId === input.look.id) input.look.id = -1;
      return;
    }
    if (dragLook && dragLook.moved < 6 && !input.pointerLocked) press('use');
    dragLook = null;
  };
  touchLayer.addEventListener('pointerup', end);
  touchLayer.addEventListener('pointercancel', end);
}

function updateStick() {
  const s = input.stick;
  let dx = (s.x - s.bx) / s.r, dy = (s.y - s.by) / s.r;
  const m = Math.hypot(dx, dy);
  // the base follows the thumb if it slides far past the ring
  if (m > 1.6) { const k = (m - 1.6) / m; s.bx += (s.x - s.bx) * k; s.by += (s.y - s.by) * k; dx = (s.x - s.bx) / s.r; dy = (s.y - s.by) / s.r; }
  const mm = Math.min(1, Math.hypot(dx, dy));
  const dead = 0.12;
  if (mm < dead) { input.moveX = 0; input.moveY = 0; input.speed = 0; input.run = false; input.creep = false; return; }
  const l = Math.hypot(dx, dy) || 1;
  input.moveX = dx / l; input.moveY = -dy / l;
  input.speed = mm;
  input.creep = mm < 0.62;
  input.run = Math.hypot(dx, dy) > 1.25;
}

function tryLock(el) {
  try {
    const p = el.requestPointerLock && el.requestPointerLock();
    if (p && p.catch) p.catch(() => {});
  } catch (err) { /* refused: drag to look still works */ }
}

export function releaseLock() {
  try { if (document.pointerLockElement) document.exitPointerLock(); } catch (err) { /* fine */ }
}
