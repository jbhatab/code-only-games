// Everything drawn over the 3D view: the title, the aim label, noise rings, the touch controls,
// the puzzles, the journal and the endings.
import { G, playerNoises, clamp } from './state.js';
import { input, press, uiAction } from './input.js';
import { P } from './player.js';
import { H } from './hunter.js';
import { currentTarget, targetLabel, targetIcon, WIRING, LAMP_NAMES, HOURS } from './interact.js';
import { SYMBOLS, SAFE_ORDER } from './layout.js';

const $ = (id) => document.getElementById(id);
const el = {};
let touchUI = false;
let onStartCb = null, onRestartCb = null;

export const ICONS = {
  key: '<svg viewBox="0 0 24 24"><circle cx="7" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M11 12h11M18 12v3.5M21 12v2.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  door: '<svg viewBox="0 0 24 24"><path d="M6 21V3h12v18M3 21h18" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="15" cy="12" r="1.2" fill="currentColor"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="5" y="10.5" width="14" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
  hand: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/></svg>',
  eye: '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="2.8" fill="currentColor"/></svg>',
  note: '<svg viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9 11h7M9 14.5h7M9 18h5" stroke="currentColor" stroke-width="1.5"/></svg>',
  hide: '<svg viewBox="0 0 24 24"><rect x="5" y="2.5" width="14" height="19" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 2.5v19M8 8h2M8 10.5h2M8 13h2M14 8h2M14 10.5h2M14 13h2" stroke="currentColor" stroke-width="1.4"/></svg>',
  light: '<svg viewBox="0 0 24 24"><path d="M9 3h6v5l-1.5 3v10h-3V11L9 8z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M4 2l3 2.5M20 2l-3 2.5M12 0.5v2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  ring: '<svg viewBox="0 0 24 24"><circle cx="9" cy="9" r="5.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M13 13l7 7M17 17l2-2M19.5 19.5l1.5-1.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  breath: '<svg viewBox="0 0 24 24"><path d="M3 9h10a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  Shell: '<svg viewBox="0 0 40 40"><path d="M20 34L5 16a15 15 0 0 1 30 0z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 34L11 9M20 34L20 6M20 34l9-25M20 34L6 15M20 34l14-19" stroke="currentColor" stroke-width="1.3"/><path d="M15 34h10" stroke="currentColor" stroke-width="2"/></svg>',
  Gull: '<svg viewBox="0 0 40 40"><path d="M3 18c6-6 11-6 17 3 6-9 11-9 17-3" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M20 21v3" stroke="currentColor" stroke-width="2"/></svg>',
  Anchor: '<svg viewBox="0 0 40 40"><circle cx="20" cy="7" r="3.2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 10v24M13 16h14M7 24c1 7 7 10 13 10s12-3 13-10M7 24l-2 3M7 24l3 1M33 24l2 3M33 24l-3 1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  Wave: '<svg viewBox="0 0 40 40"><path d="M3 28c5 0 6-4 9-9 4-7 13-8 16-2 2 4-1 8-5 7-3-1-3-5 0-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M3 34c4-2 7 2 11 0s7 2 11 0 7 2 12 0" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
};

const KEY_NAMES = { suite7: 'Suite 7', manager: "Manager's", staff: 'Staff', master: 'Master', ballroom: 'Ballroom' };

const NOTES = {
  note_safe: `<p class="hand">Every clock in this house stopped the night the sea came in, and I have let them stand.</p>
    <p class="hand">I set the safe to their hours. Four marks, four clocks.</p>
    <p class="hand">Walk softly in the halls. It does not see. It listens.</p><p class="sig">A. Penhale, Manager</p>`,
  note_chart: '',
};

export function initHud(onStart, onRestart) {
  onStartCb = onStart; onRestartCb = onRestart;
  touchUI = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  const hud = $('hud');
  hud.innerHTML = `
    <canvas id="hudc"></canvas>
    <div id="obj"></div>
    <div id="msg"></div>
    <div id="aim"><div class="dot"></div><div id="lab"><span class="ico"></span><span class="txt"></span><span class="kb">E</span></div></div>
    <button id="bNotes" class="tbtn small" aria-label="Keys and notes">${ICONS.ring}</button>
    <button id="bLight" class="tbtn small" aria-label="Flashlight">${ICONS.light}<i id="batt"><b></b></i></button>
    <button id="bUse" class="tbtn big" aria-label="Use"><span class="ico"></span><span class="txt"></span></button>
    <button id="bBreath" class="tbtn big" aria-label="Hold breath">${ICONS.breath}<span class="txt">HOLD BREATH</span></button>
    <div id="hint"></div>`;
  for (const id of ['hudc', 'obj', 'msg', 'aim', 'lab', 'bNotes', 'bLight', 'bUse', 'bBreath', 'hint', 'batt', 'title', 'panel', 'end', 'fade']) el[id] = $(id);
  el.ctx = el.hudc.getContext('2d');
  el.labIco = el.lab.querySelector('.ico'); el.labTxt = el.lab.querySelector('.txt'); el.labKb = el.lab.querySelector('.kb');
  el.useIco = el.bUse.querySelector('.ico'); el.useTxt = el.bUse.querySelector('.txt');
  el.battBar = el.batt.querySelector('b');

  const tap = (node, fn) => {
    node.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); input.lastDevice = e.pointerType === 'mouse' ? 'mouse' : 'touch'; fn(e); });
  };
  tap(el.bUse, () => press('use'));
  tap(el.bLight, () => press('light'));
  tap(el.bNotes, () => press('notes'));
  el.bBreath.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); input.breathTouch = true; input.breath = true; });
  const rel = (e) => { input.breathTouch = false; input.breath = false; };
  el.bBreath.addEventListener('pointerup', rel); el.bBreath.addEventListener('pointercancel', rel); el.bBreath.addEventListener('pointerleave', rel);

  // title
  el.title.innerHTML = `
    <div class="tinner">
      <div class="year">MCMLXII</div>
      <h1><span class="the">The</span>Saltglass<span class="hotel">Hotel</span></h1>
      <div class="rule"></div>
      <p class="pitch">The power is out. Something in the building<br>only moves when it hears you.</p>
      <div class="enter"><span>${touchUI ? 'Tap to enter' : 'Click to enter'}</span></div>
      <p class="phones">Headphones. Lights low.</p>
      <p class="controls">${touchUI ? 'Left thumb: move, a light push creeps. Right thumb: look.' : 'WASD move &middot; Mouse look &middot; Shift run &middot; C creep &middot; E use &middot; F light &middot; Space hold breath'}</p>
    </div>`;
  el.title.addEventListener('pointerdown', (e) => { e.preventDefault(); if (G.phase === 'title' && onStartCb) onStartCb(); });

  el.panel.addEventListener('pointerdown', (e) => e.stopPropagation());
  el.end.addEventListener('pointerdown', (e) => e.stopPropagation());
  resizeHud();
}

export function resizeHud() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  el.hudc.width = Math.round(window.innerWidth * dpr); el.hudc.height = Math.round(window.innerHeight * dpr);
  el.dpr = dpr;
}

export function showTitle(on) { el.title.style.display = on ? 'flex' : 'none'; document.body.classList.toggle('playing', !on); }

// ---------------------------------------------------------------- per frame
let lastLabel = '', lastObj = '', lastMsg = '', lastUI = '', lastEnd = '', lastUseIcon = '', objShownAt = -99;
export function updateHud() {
  const playing = G.phase === 'play';
  touchUI = touchUI || input.lastDevice === 'touch';
  document.body.classList.toggle('touch', touchUI);
  el.title.style.display = G.phase === 'title' ? 'flex' : 'none';
  document.body.classList.toggle('playing', playing);

  // aim label
  const t = playing && !G.ui && !P.caughtT && H.state !== 'found' ? currentTarget() : null;
  const label = t ? targetLabel(t) : '';
  const icon = t ? targetIcon(t) : '';
  if (label + icon !== lastLabel) {
    lastLabel = label + icon;
    el.labTxt.textContent = label;
    el.labIco.innerHTML = icon ? ICONS[icon] || '' : '';
    el.lab.classList.toggle('on', !!label);
    el.useTxt.textContent = label;
    el.useIco.innerHTML = icon ? ICONS[icon] || '' : '';
  }
  el.bUse.classList.toggle('on', playing && !!label && !G.ui);
  el.bBreath.classList.toggle('on', playing && !!P.hidden && P.hideDir === 0 && !G.ui);
  el.bBreath.classList.toggle('held', P.holding);
  el.aim.style.opacity = playing && !G.ui && P.caughtT === 0 ? 1 : 0;
  el.bLight.classList.toggle('off', !P.light);
  el.battBar.style.width = Math.round(P.battery * 100) + '%';
  el.batt.classList.toggle('low', P.battery < 0.22);

  // objective: visible for a while after it changes, and always while the journal is open
  if (G.objective !== lastObj) { lastObj = G.objective; el.obj.textContent = G.objective; objShownAt = G.time; el.obj.classList.add('show'); }
  const objAge = G.time - objShownAt;
  el.obj.classList.toggle('show', playing && (objAge < 7 || G.time < 9));

  // messages
  const m = G.messages.length ? G.messages[G.messages.length - 1] : null;
  const mt = m && G.time - m.t < m.d ? m.text : '';
  if (mt !== lastMsg) { lastMsg = mt; el.msg.textContent = mt; el.msg.classList.toggle('show', !!mt); }

  // hints in the first seconds
  let hint = '';
  if (playing && G.time < 14 && !G.ui && !P.hidden) {
    if (touchUI) hint = G.time < 7 ? 'Push the left side gently to creep. Further to walk.' : 'Every step makes noise. Listen for the clicking.';
    else hint = G.time < 7 ? 'WASD to move. Hold C or Ctrl to creep quietly.' : 'Every step makes noise. Listen for the clicking.';
  } else if (playing && P.hidden && P.hideDir === 0 && G.hides <= 2) hint = touchUI ? 'Hold the breath button when it comes close.' : 'Hold Space to hold your breath when it comes close.';
  // on a phone a message and a hint would sit on top of each other: the message wins
  if (touchUI && mt) hint = '';
  if (el.hint._t !== hint) { el.hint._t = hint; el.hint.textContent = hint; el.hint.classList.toggle('show', !!hint); }

  drawCanvas();
  updatePanel();
  updateEnd();
}

function drawCanvas() {
  const c = el.ctx, d = el.dpr;
  const W = el.hudc.width, Hh = el.hudc.height;
  c.clearRect(0, 0, W, Hh);
  if (G.phase !== 'play') return;
  const cx = W / 2, cy = Hh / 2;
  const unit = Math.min(W, Hh) * 0.022;
  // noise rings: every sound you make, sized by how far it carries; rust red when it was heard
  for (const n of playerNoises) {
    const age = G.time - n.t;
    if (age > 1.1 || n.label === 'breath') continue;
    const k = age / 1.1;
    const rad = (0.15 + 0.85 * Math.sqrt(k)) * n.r * unit;
    const a = (1 - k) * Math.min(0.6, 0.12 + n.r / 25);
    c.strokeStyle = n.heard ? `rgba(196,70,40,${a + 0.15})` : `rgba(232,224,208,${a})`;
    c.lineWidth = (n.heard ? 2.2 : 1.3) * d;
    c.beginPath(); c.arc(cx, cy, rad, 0, Math.PI * 2); c.stroke();
  }
  // breath meter while hidden
  if (P.hidden && P.hideT > 0.9) {
    const r = 34 * d;
    c.lineWidth = 3 * d;
    c.strokeStyle = 'rgba(232,224,208,0.15)';
    c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = P.air < 0.3 ? 'rgba(200,80,50,0.9)' : 'rgba(232,224,208,0.75)';
    c.beginPath(); c.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * P.air); c.stroke();
  }
  // touch stick
  const s = input.stick;
  if (touchUI && s.active && !input.botOn) {
    c.lineWidth = 1.5 * d;
    c.strokeStyle = 'rgba(232,224,208,0.22)';
    c.beginPath(); c.arc(s.bx * d, s.by * d, s.r * d, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = 'rgba(232,224,208,0.1)';
    c.beginPath(); c.arc(s.bx * d, s.by * d, s.r * 0.62 * d, 0, Math.PI * 2); c.stroke();
    let kx = s.x - s.bx, ky = s.y - s.by; const l = Math.hypot(kx, ky), mx = s.r * 1.3;
    if (l > mx) { kx *= mx / l; ky *= mx / l; }
    c.fillStyle = input.run ? 'rgba(196,90,50,0.55)' : input.creep ? 'rgba(232,224,208,0.25)' : 'rgba(232,224,208,0.4)';
    c.beginPath(); c.arc((s.bx + kx) * d, (s.by + ky) * d, 22 * d, 0, Math.PI * 2); c.fill();
    c.font = `${13 * d}px Georgia, serif`; c.textAlign = 'center';
    c.fillStyle = 'rgba(232,224,208,0.6)';
    c.fillText(input.run ? 'RUN' : input.creep ? 'CREEP' : 'WALK', s.bx * d, (s.by - s.r - 12) * d);
  } else if (touchUI && !input.botOn && G.time < 20 && !P.hidden) {
    // ghost of the stick where the thumb goes
    const gx = W * 0.2, gy = Hh * 0.78;
    c.strokeStyle = 'rgba(232,224,208,0.12)'; c.lineWidth = 1.5 * d;
    c.beginPath(); c.arc(gx, gy, 52 * d, 0, Math.PI * 2); c.stroke();
    c.fillStyle = 'rgba(232,224,208,0.08)';
    c.beginPath(); c.arc(gx, gy, 20 * d, 0, Math.PI * 2); c.fill();
  }
  // fear: a slow dark pulse at the edges with the heartbeat
  if (P.fear > 0.15) {
    const beat = Math.pow(Math.max(0, Math.sin(G.time * (4 + P.fear * 5))), 8);
    const g = c.createRadialGradient(cx, cy, Math.min(W, Hh) * 0.25, cx, cy, Math.max(W, Hh) * 0.75);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(20,0,0,${(P.fear - 0.15) * 0.45 * (0.6 + 0.4 * beat)})`);
    c.fillStyle = g; c.fillRect(0, 0, W, Hh);
  }
}

// ---------------------------------------------------------------- puzzles and notes
function updatePanel() {
  const key = G.phase === 'play' && G.ui ? G.ui + ':' + (G.ui === 'note' ? G.note : '') : '';
  if (key !== lastUI) {
    lastUI = key;
    el.panel.className = key ? 'show ' + G.ui : '';
    el.panel.innerHTML = key ? buildPanel(G.ui) : '';
    wirePanel();
  }
  if (G.ui === 'safe') {
    el.panel.querySelectorAll('.dial').forEach((d, i) => { d.querySelector('.val').textContent = HOURS[G.dials[i]]; });
    el.panel.classList.toggle('open', !!G.safeOpen);
  }
  if (G.ui === 'breaker') {
    el.panel.querySelectorAll('.lamp').forEach((l, i) => l.classList.toggle('lit', G.lamps[i]));
    el.panel.querySelectorAll('.lever').forEach((l, i) => l.classList.toggle('down', G.breakers[i]));
    el.panel.classList.toggle('solved', G.breakerSolved);
    const th = el.panel.querySelector('.throws'); if (th) th.textContent = G.breakerThrows ? 'Throws: ' + G.breakerThrows : '';
  }
}

function buildPanel(ui) {
  const back = `<button class="close" data-a="close">Back</button>`;
  if (ui === 'safe') {
    const dials = SAFE_ORDER.map((sym, i) => {
      const seen = G.clocksSeen[sym];
      return `<div class="dial"><div class="sym">${ICONS[SYMBOLS[sym]]}</div><div class="nm">${SYMBOLS[sym]}</div>
        <button class="up" data-a="dial:${i}:1">&#9650;</button><div class="val">${HOURS[G.dials[i]]}</div><button class="dn" data-a="dial:${i}:-1">&#9660;</button>
        <div class="seen">${seen ? 'clock: ' + HOURS[G.clockHours[sym]] : 'clock: ?'}</div></div>`;
    }).join('');
    G.safeSeen = true;
    return `<div class="card safe"><div class="ttl">The Manager's Safe</div><div class="dials">${dials}</div>
      <div class="sub">Set each mark to the hour its clock stopped.</div>${back}</div>`;
  }
  if (ui === 'breaker') {
    const lamps = LAMP_NAMES.map((n) => `<div class="lamp"><i></i><span>${n}</span></div>`).join('');
    const levers = [0, 1, 2, 3].map((i) => `<button class="lever" data-a="lever:${i}"><b></b><span>${['I', 'II', 'III', 'IV'][i]}</span></button>`).join('');
    const chart = WIRING.map((w, i) => `<div><b>${['I', 'II', 'III', 'IV'][i]}</b> ${w.map(k => LAMP_NAMES[k]).join(' + ')}</div>`).join('');
    return `<div class="card breaker"><div class="ttl">Breaker Board</div><div class="lamps">${lamps}</div><div class="levers">${levers}</div>
      <div class="chart"><div class="ch">Wiring chart, pinned beside the board. Each lever flips its lamps.</div>${chart}</div>
      <div class="sub warn">Every throw is a loud clunk. Light every lamp in as few as you can.</div><div class="throws"></div>${back}</div>`;
  }
  if (ui === 'note') {
    if (G.note === 'note_chart') {
      const chart = WIRING.map((w, i) => `<div><b>${['I', 'II', 'III', 'IV'][i]}</b> ${w.map(k => LAMP_NAMES[k]).join(' + ')}</div>`).join('');
      return `<div class="card paper"><div class="ttl">Wiring Chart</div><div class="chart big">${chart}</div><p class="hand">Each lever flips the lamps it feeds.</p>${back}</div>`;
    }
    return `<div class="card paper">${NOTES[G.note] || ''}${back}</div>`;
  }
  if (ui === 'notes') {
    const keys = [...G.keys].map(k => `<span class="chip">${ICONS.key}${KEY_NAMES[k] || k}</span>`).join('') || '<span class="none">No keys yet.</span>';
    const rec = G.record ? `<span class="chip">${ICONS.note}Record</span>` : '';
    const clocks = [0, 1, 2, 3].map(s => `<div class="cl">${ICONS[SYMBOLS[s]]}<span>${SYMBOLS[s]}</span><b>${G.clocksSeen[s] ? HOURS[G.clockHours[s]] : '?'}</b></div>`).join('');
    return `<div class="card journal"><div class="ttl">Keys and Notes</div><div class="obj2">${G.objective}</div>
      <div class="keys">${keys}${rec}</div><div class="clocks">${clocks}</div>${back}</div>`;
  }
  return '';
}

function wirePanel() {
  el.panel.querySelectorAll('[data-a]').forEach((b) => {
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); uiAction(b.dataset.a); });
  });
}

// ---------------------------------------------------------------- endings
const ENDINGS = {
  caught: ['It Found You', 'A wet hand in the dark, and then nothing. The hotel is quiet again.'],
  storm: ['Into the Storm', 'You ran into the rain and did not look back. Behind you, the Saltglass went on listening.'],
  waltz: ['The Last Waltz', 'It sways beneath the chandelier to a song from 1962. It will dance until the tide comes in.'],
};
function updateEnd() {
  const key = G.phase === 'over' ? G.ending + G.score : '';
  if (key) el.end.style.opacity = clamp(((G.overClock || 0) - (G.ending === 'caught' ? 0.2 : 0.6)) / 1.4, 0, 1).toFixed(3);
  if (key === lastEnd) return;
  lastEnd = key;
  if (!key) { el.end.className = ''; el.end.innerHTML = ''; return; }
  const [t, line] = ENDINGS[G.ending] || ENDINGS.caught;
  const mins = Math.floor(G.time / 60), secs = Math.floor(G.time % 60);
  el.end.className = 'show ' + G.ending;
  el.end.innerHTML = `<div class="einner">
    <div class="ek">${G.ending === 'caught' ? 'The night ends' : 'An ending'}</div>
    <h2>${t}</h2><div class="rule"></div><p>${line}</p>
    <div class="stats"><div><b>${mins}:${String(secs).padStart(2, '0')}</b><span>time</span></div>
    <div><b>${G.clocksSeen.filter(Boolean).length}/4</b><span>clocks</span></div>
    <div><b>${G.heardPlayer || 0}</b><span>heard you</span></div>
    <div><b>${G.score}</b><span>score</span></div></div>
    ${G.best ? `<div class="best">Best ${G.best}</div>` : ''}
    <button id="again">${G.ending === 'caught' ? 'Try again' : 'Play again'}</button></div>`;
  const b = $('again');
  b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); if (onRestartCb) onRestartCb(); });
}

export function hudCanvasSize() { resizeHud(); }
