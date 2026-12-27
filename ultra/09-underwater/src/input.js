// One input layer for keyboard + mouse, touch, and the built in bot.
// Everything a player can do ends up as fields on `input`, which the simulation reads each tick.
import { isTouch } from './gfx.js';

export const input = {
  move: { x: 0, y: 0, z: 0 },   // strafe, rise, forward (-1..1)
  steer: { x: 0, y: 0 },        // continuous turn rate (-1..1), from the touch swim pad
  look: { x: 0, y: 0 },         // accumulated look deltas in radians, consumed each tick
  scan: false,                  // scan held
  tap: null,                    // {x, y} screen point to lock a scan target
  actions: [],                  // 'craft:id', 'sonar', 'flare', 'jet', 'lamp', 'openCraft', 'closeCraft'
  source: isTouch ? 'touch' : 'keys',
  botOn: false,
  lastUser: 0,
};

const keys = new Set();
const scanSrc = { key: false, mouse: false, btn: false };
function syncScan() { if (!input.botOn) input.scan = scanSrc.key || scanSrc.mouse || scanSrc.btn; }
let dragging = false, dragX = 0, dragY = 0, dragMoved = 0, dragStart = 0;
let locked = false;
const LOOK_K = 0.0042;

export function attachInput(canvas, hooks) {
  // ---------------- keyboard ----------------
  window.addEventListener('keydown', (e) => {
    if (e.repeat) { if (e.code === 'Tab') e.preventDefault(); return; }
    keys.add(e.code);
    input.source = 'keys';
    if (hooks.userActive) hooks.userActive();
    switch (e.code) {
      case 'Tab': e.preventDefault(); input.actions.push('toggleCraft'); break;
      case 'KeyQ': input.actions.push('sonar'); break;
      case 'KeyF': input.actions.push('flare'); break;
      case 'KeyL': input.actions.push('lamp'); break;
      case 'ShiftLeft': case 'ShiftRight': input.actions.push('jet'); break;
      case 'Escape': input.actions.push('closeCraft'); break;
      case 'Enter': case 'Space': if (hooks.onEnter) hooks.onEnter(e.code); break;
      default: break;
    }
    updateKeys();
  });
  window.addEventListener('keyup', (e) => { keys.delete(e.code); updateKeys(); });
  window.addEventListener('blur', () => { keys.clear(); scanSrc.key = scanSrc.mouse = scanSrc.btn = false; updateKeys(); });

  // ---------------- mouse ----------------
  canvas.addEventListener('mousedown', (e) => {
    if (input.source === 'touch' && e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents) return;
    if (hooks.userActive) hooks.userActive();
    if (e.button === 2 || (locked && e.button === 0)) { scanSrc.mouse = true; syncScan(); return; }
    if (e.button === 0) {
      dragging = true; dragX = e.clientX; dragY = e.clientY; dragMoved = 0; dragStart = performance.now();
    }
  });
  window.addEventListener('mousemove', (e) => {
    if (locked) {
      input.look.x -= e.movementX * LOOK_K * 0.8;
      input.look.y -= e.movementY * LOOK_K * 0.8;
      return;
    }
    if (!dragging) return;
    const dx = e.clientX - dragX, dy = e.clientY - dragY;
    dragX = e.clientX; dragY = e.clientY;
    dragMoved += Math.abs(dx) + Math.abs(dy);
    input.look.x -= dx * LOOK_K;
    input.look.y -= dy * LOOK_K;
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button === 2 || locked) { scanSrc.mouse = false; syncScan(); }
    if (e.button === 0 && dragging) {
      dragging = false;
      if (dragMoved < 6 && performance.now() - dragStart < 350) {
        input.tap = { x: e.clientX, y: e.clientY };
        // a click also asks for pointer lock on desktop; refusal is fine
        if (hooks.wantLock && hooks.wantLock()) {
          try {
            const p = canvas.requestPointerLock && canvas.requestPointerLock();
            if (p && p.catch) p.catch(() => {});
          } catch (err) { /* refused */ }
        }
      }
    }
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('pointerlockchange', () => { locked = document.pointerLockElement === canvas; });

  // ---------------- touch ----------------
  // First finger: swim pad (hold to swim, slide to steer). Other fingers: drag to look.
  // A short still tap picks a creature to scan.
  const touches = new Map();
  let padId = null;
  const pad = document.getElementById('swimPad');
  const dot = document.getElementById('padDot');
  canvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    input.source = 'touch';
    if (hooks.userActive) hooks.userActive();
    for (const t of e.changedTouches) {
      const rec = { x0: t.clientX, y0: t.clientY, x: t.clientX, y: t.clientY, t0: performance.now(), moved: 0, pad: false };
      if (padId === null) { padId = t.identifier; rec.pad = true; }
      touches.set(t.identifier, rec);
    }
  }, { passive: false });
  canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      const r = touches.get(t.identifier);
      if (!r) continue;
      const dx = t.clientX - r.x, dy = t.clientY - r.y;
      r.moved += Math.abs(dx) + Math.abs(dy);
      r.x = t.clientX; r.y = t.clientY;
      if (!r.pad) {
        input.look.x -= dx * LOOK_K * 1.15;
        input.look.y -= dy * LOOK_K * 1.15;
      }
    }
  }, { passive: false });
  const end = (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      const r = touches.get(t.identifier);
      if (!r) continue;
      if (r.moved < 14 && performance.now() - r.t0 < 260) input.tap = { x: r.x, y: r.y };
      touches.delete(t.identifier);
      if (t.identifier === padId) padId = null;
    }
  };
  canvas.addEventListener('touchend', end, { passive: false });
  canvas.addEventListener('touchcancel', end, { passive: false });

  // called every tick by the game to turn the held pad into swim + steer
  input.pollTouch = () => {
    if (padId === null) {
      if (input.source === 'touch' && !input.botOn) { input.move.z = 0; input.steer.x = 0; input.steer.y = 0; }
      pad.classList.add('hidden');
      return;
    }
    const r = touches.get(padId);
    if (!r) return;
    const held = performance.now() - r.t0;
    const dx = r.x - r.x0, dy = r.y - r.y0;
    const R = 54;
    const ax = Math.max(-1, Math.min(1, dx / R)), ay = Math.max(-1, Math.min(1, dy / R));
    const active = held > 140 || r.moved > 14;
    if (active) {
      input.move.z = 1;
      const dz = (v) => (Math.abs(v) < 0.12 ? 0 : (v - Math.sign(v) * 0.12) / 0.88);
      input.steer.x = -dz(ax) * Math.abs(dz(ax));
      input.steer.y = -dz(ay) * Math.abs(dz(ay));
      pad.classList.remove('hidden');
      pad.style.transform = `translate(${r.x0}px, ${r.y0}px)`;
      dot.style.transform = `translate(${ax * R}px, ${ay * R}px)`;
    }
  };

  // ---------------- on-screen buttons ----------------
  const hold = (id, on, off) => {
    const el = document.getElementById(id);
    const down = (e) => { e.preventDefault(); e.stopPropagation(); el.classList.add('press'); if (hooks.userActive) hooks.userActive(); on(); };
    const up = (e) => { e.preventDefault(); el.classList.remove('press'); if (off) off(); };
    el.addEventListener('touchstart', down, { passive: false });
    el.addEventListener('touchend', up, { passive: false });
    el.addEventListener('touchcancel', up, { passive: false });
    el.addEventListener('mousedown', (e) => { if (e.button === 0) down(e); });
    el.addEventListener('mouseup', up);
    el.addEventListener('mouseleave', (e) => { if (el.classList.contains('press')) up(e); });
  };
  hold('bScan', () => { scanSrc.btn = true; syncScan(); }, () => { scanSrc.btn = false; syncScan(); });
  hold('bCraft', () => input.actions.push('toggleCraft'));
  hold('bSonar', () => input.actions.push('sonar'));
  hold('bLamp', () => input.actions.push('lamp'));
  hold('bFlare', () => input.actions.push('flare'));
  hold('bJet', () => input.actions.push('jet'));
}

function updateKeys() {
  if (input.botOn) return;
  const k = (c) => keys.has(c);
  input.move.z = (k('KeyW') || k('ArrowUp') ? 1 : 0) - (k('KeyS') || k('ArrowDown') ? 1 : 0);
  input.move.x = (k('KeyD') || k('ArrowRight') ? 1 : 0) - (k('KeyA') || k('ArrowLeft') ? 1 : 0);
  input.move.y = (k('Space') ? 1 : 0) - (k('KeyC') || k('ControlLeft') ? 1 : 0);
  scanSrc.key = k('KeyE');
  syncScan();
}

export function clearInput() {
  input.move.x = input.move.y = input.move.z = 0;
  input.steer.x = input.steer.y = 0;
  input.look.x = input.look.y = 0;
  input.scan = false; input.tap = null; input.actions.length = 0;
}
export function isLocked() { return locked; }
