// The HUD and screens: DOM elements updated from game state each drawn frame.
import { G, canCraft, basis } from './game.js';
import { RECIPES, SPECIES, MATERIALS, MAT_KEYS } from './config.js';
import { metres, zoneAt, ZONES, LANTERN } from './field.js';
import { W } from './world.js';
import { ICON, SPECIES_ICON } from './icons.js';
import { input } from './input.js';
import { isTouch } from './gfx.js';

const $ = (id) => document.getElementById(id);
const el = {};
let lastText = {};
function setText(id, t) { if (lastText[id] !== t) { lastText[id] = t; el[id].textContent = t; } }
function setHTML(id, t) { if (lastText[id] !== t) { lastText[id] = t; el[id].innerHTML = t; } }

export function initHud() {
  for (const id of ['hud', 'depthNum', 'depthReadout', 'zoneName', 'goal', 'o2Arc', 'o2Num', 'hullArc', 'hullNum', 'o2Gauge', 'hullGauge', 'depthSvg', 'scanRing', 'scanArc', 'scanLabel',
    'markers', 'toasts', 'pickups', 'warn', 'coach', 'bCraft', 'bSonar', 'bLamp', 'bFlare', 'bJet', 'bScan', 'craftBadge', 'flareCount', 'keysHint', 'vignette', 'hurt', 'craftPanel', 'inv', 'recipes',
    'speciesLog', 'title', 'end', 'endTitle', 'endText', 'endStats', 'endKicker', 'best', 'ctrlHint', 'reticle', 'buttons']) el[id] = $(id);
  for (const n of document.querySelectorAll('[data-icon]')) n.innerHTML = ICON[n.dataset.icon] || '';
  el.keysHint.innerHTML = isTouch ? '' : '<b>WASD</b> swim <b>Mouse</b> look <b>E</b> scan <b>Tab</b> craft <b>Space</b>/<b>C</b> up/down';
  el.ctrlHint.textContent = isTouch ? 'Hold to swim, slide to steer. Tap a creature to scan.' : 'WASD to swim where you look. Drag or click to look. E or right mouse to scan.';
  // depth bar: zones as coloured bands over world depth
  const H = 300, Y = (y) => (-y / 380) * H;
  const bands = ['#2f9aa8', '#1d5f94', '#0f2d55', '#0a1424'];
  let svg = '';
  ZONES.forEach((z, i) => { svg += `<rect x="9" y="${Y(z.top)}" width="6" height="${Math.min(H, Y(z.bottom)) - Y(z.top)}" fill="${bands[i]}" rx="2"/>`; });
  svg += `<line id="dbLimit" x1="2" x2="22" y1="0" y2="0" stroke="#ff5a5f" stroke-width="2" stroke-dasharray="3 2"/>`;
  svg += `<circle id="dbLantern" cx="12" cy="${Y(LANTERN.y)}" r="4" fill="#ffe6a0"/>`;
  svg += `<path id="dbMe" d="M0 -5 L8 0 L0 5 Z" fill="#e8fbff"/>`;
  el.depthSvg.innerHTML = svg;
  el.dbLimit = $('dbLimit'); el.dbLantern = $('dbLantern'); el.dbMe = $('dbMe');
  el.depthY = Y;
  // marker pool
  el.mk = [];
  for (let i = 0; i < 16; i++) {
    const d = document.createElement('div');
    d.className = 'mk hidden';
    d.innerHTML = '<span class="mi"></span><div class="md"></div>';
    el.markers.appendChild(d);
    el.mk.push({ d, icon: d.firstChild, label: d.lastChild, kind: '' });
  }
  $('bClose').addEventListener('click', () => input.actions.push('closeCraft'));
  el.craftPanel.addEventListener('click', (e) => { if (e.target === el.craftPanel) input.actions.push('closeCraft'); });
  el.recipes.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-id]');
    if (b && !b.disabled) input.actions.push('craft:' + b.dataset.id);
  });
}

// ---------------------------------------------------------------------------
const toastQ = [];
export function clearToasts() { for (const o of toastQ) o.d.remove(); toastQ.length = 0; }
export function toast(html, cls = '') {
  const d = document.createElement('div');
  d.className = 'toast ' + cls;
  d.innerHTML = html;
  el.toasts.appendChild(d);
  toastQ.push({ d, t: 3.2 });
  while (toastQ.length > 2) { const o = toastQ.shift(); o.d.remove(); }
}
// pickups: one line per material, counting up while you keep collecting
const picks = {};
function pickup(mat) {
  let o = picks[mat];
  if (o && o.t > 0) {
    o.n++;
    o.t = 1.6;
    o.label.textContent = `+${o.n} ${MATERIALS[mat].name}`;
    o.d.classList.remove('bump'); void o.d.offsetWidth; o.d.classList.add('bump');
    return;
  }
  const d = document.createElement('div');
  d.className = 'pick';
  d.innerHTML = `${ICON[mat]}<span style="color:${MATERIALS[mat].color}">+1 ${MATERIALS[mat].name}</span>`;
  el.pickups.appendChild(d);
  picks[mat] = o = { d, label: d.querySelector('span'), n: 1, t: 1.6 };
  layoutPicks();
}
function layoutPicks() {
  let i = 0;
  for (const k in picks) { const o = picks[k]; if (o.t > 0) { o.d.style.top = (i * 26) + 'px'; i++; } }
}
function updatePicks(dt) {
  let changed = false;
  for (const k in picks) {
    const o = picks[k];
    if (o.t <= 0) continue;
    o.t -= dt;
    if (o.t < 0.35) o.d.classList.add('out');
    if (o.t <= 0) { o.d.remove(); changed = true; }
  }
  if (changed) layoutPicks();
}

export function hudEvent(ev) {
  switch (ev.type) {
    case 'pickup': pickup(ev.mat); break;
    case 'species': {
      const sp = SPECIES[ev.sp];
      toast(`${SPECIES_ICON[ev.sp]}<div><b>New species</b> ${sp.name} <span style="color:var(--dim)">${G.scannedCount}/${SPECIES.length}</span><br><span style="color:var(--ink2);font-size:13px">${sp.blurb}</span></div>`);
      break;
    }
    case 'crafted': {
      const r = RECIPES.find((x) => x.id === ev.id);
      toast(`${ICON[r.id] || ICON[r.icon]}<div><b>${r.name}</b> ${r.desc}</div>`, 'good');
      refreshCraft();
      break;
    }
    case 'zone': toast(`<div><b>${ZONES[ev.zone].name}</b> ${Math.round(metres(G.p.y))} m</div>`); break;
    case 'air': break;
    case 'openCraft': refreshCraft(); break;
    default: break;
  }
}

// ---------------------------------------------------------------------------
function costHTML(r) {
  let h = '';
  for (const k in r.cost) {
    const have = G.inv[k] || 0, need = r.cost[k];
    h += `<span class="${have < need ? 'miss' : ''}">${ICON[k]}${Math.min(have, need)}/${need}</span>`;
  }
  if (r.need) h += `<span class="${G.scannedCount < r.need ? 'miss' : ''}">${ICON.species}${Math.min(G.scannedCount, r.need)}/${r.need}</span>`;
  return h;
}
function rank(r) { return G.crafted[r.id] ? 2 : canCraft(r) ? 0 : 1; }
export function refreshCraft() {
  if (!G.inv) return;
  el.inv.innerHTML = MAT_KEYS.map((k) => `<span title="${MATERIALS[k].name}">${ICON[k]}${G.inv[k]}</span>`).join('');
  // what you can build now first, fitted upgrades last
  const order = RECIPES.slice().sort((a, b) => rank(a) - rank(b) || RECIPES.indexOf(a) - RECIPES.indexOf(b));
  el.recipes.innerHTML = order.map((r) => {
    const done = !!G.crafted[r.id];
    const ok = canCraft(r);
    return `<div class="rc ${done ? 'done' : ''} ${r.key ? 'key' : ''}"><div class="rh">${ICON[r.id] || ICON[r.icon]}<div><div class="rn">${r.name}</div><div class="rd">${r.desc}</div></div></div>
      <div class="rcost">${done ? '' : costHTML(r)}</div>
      <button data-id="${r.id}" ${done || !ok ? 'disabled' : ''}>${done ? 'Fitted' : 'Craft'}</button></div>`;
  }).join('');
  el.speciesLog.innerHTML = `<span style="color:var(--dim);letter-spacing:.1em;text-transform:uppercase">Species ${G.scannedCount}/${SPECIES.length}</span>` +
    SPECIES.map((s, i) => `<span class="sl ${G.scanned[i] ? 'got' : ''}">${G.scanned[i] ? s.name : '???'}</span>`).join('');
}

// what to do next, in one line, until the player has the hang of it
let coachLast = '', shell1At = -1;
const placed = new Float32Array(32);
let placedN = 0;
function coachText() {
  const p = G.p;
  if (G.ending || G.crafted.shell2 || G.warn) return '';
  const key = RECIPES.find((r) => r.key && !G.crafted[r.id]);
  if (key && canCraft(key)) return isTouch ? `Tap Craft and build the ${key.name}.` : `Press Tab and build the ${key.name}.`;
  if (G.crafted.shell1) {
    if (shell1At < 0) shell1At = G.playTime;
    if (G.playTime - shell1At < 10) return 'The trench is open to 1000\u00a0m. Bubble columns on the slope refill your air.';
    return '';
  }
  shell1At = -1;
  let have = 0;
  for (const k of MAT_KEYS) have += G.inv[k] || 0;
  if (have < 2) return 'Swim into the scrap and shells on the sand to collect them.';
  if (G.scannedCount < 2) return isTouch ? 'Tap a creature to scan it.' : 'Face a creature and hold E to scan it.';
  if (p.o2 < p.o2Max * 0.45) return 'Air comes from the bubbles around the wreck.';
  return 'Collect what the Depth Shell needs: see the top left.';
}

// next goal: the next depth shell, or the light itself
function lanternLabel() {
  const p = G.p;
  const dm = metres(LANTERN.y) - metres(p.y);
  if (dm > 40) return Math.round(dm).toLocaleString('en-US') + ' m down';
  return Math.round(Math.hypot(LANTERN.x - p.x, LANTERN.y - p.y, LANTERN.z - p.z)) + ' m';
}
function goalHTML() {
  const key = RECIPES.find((r) => r.key && !G.crafted[r.id]);
  if (!key) return `<span class="gchip ok">${ICON.lantern}<span class="gname">Reach the light</span></span><span class="gchip">${lanternLabel()}</span>`;
  let h = `<span class="gchip ${canCraft(key) ? 'ok' : ''}">${ICON.shell_up}<span class="gname">${key.name}</span></span>`;
  for (const k in key.cost) {
    const have = G.inv[k] || 0, need = key.cost[k];
    h += `<span class="gchip ${have >= need ? 'ok' : ''}">${ICON[k]}${Math.min(have, need)}/${need}</span>`;
  }
  if (key.need) h += `<span class="gchip ${G.scannedCount >= key.need ? 'ok' : ''}">${ICON.scan}${Math.min(G.scannedCount, key.need)}/${key.need}</span>`;
  return h;
}

// ---------------------------------------------------------------------------
const C = 169.6, CS = 213.6;
let markerT = 0;
export function updateHud(dt, project, cam) {
  if (G.phase === 'title') return;
  const p = G.p;
  updatePicks(dt);
  // toasts
  for (let i = toastQ.length - 1; i >= 0; i--) {
    const o = toastQ[i];
    o.t -= dt;
    if (o.t < 0.4 && !o.d.classList.contains('out')) o.d.classList.add('out');
    if (o.t <= 0) { o.d.remove(); toastQ.splice(i, 1); }
  }
  const m = Math.round(metres(p.y));
  setText('depthNum', m.toLocaleString('en-US'));
  el.depthReadout.classList.toggle('over', p.y < p.rating);
  setText('zoneName', ZONES[zoneAt(p.y)].name);
  setHTML('goal', goalHTML());
  // gauges
  const o2f = Math.max(0, p.o2 / p.o2Max), hf = Math.max(0, p.hull / p.hullMax);
  el.o2Arc.style.strokeDashoffset = (C * (1 - o2f)).toFixed(1);
  el.hullArc.style.strokeDashoffset = (C * (1 - hf)).toFixed(1);
  setText('o2Num', String(Math.ceil(p.o2)));
  setText('hullNum', String(Math.ceil(p.hull)));
  el.o2Gauge.classList.toggle('low', o2f < 0.25 && !p.inAir);
  el.hullGauge.classList.toggle('low', hf < 0.3);
  // depth bar
  el.dbMe.setAttribute('transform', `translate(0 ${el.depthY(p.y).toFixed(1)})`);
  el.dbLimit.setAttribute('transform', `translate(0 ${Math.min(300, el.depthY(p.rating)).toFixed(1)})`);
  el.dbLimit.style.display = p.rating < -400 ? 'none' : '';
  el.dbLantern.setAttribute('opacity', (Math.sin(G.time * 5) > 0.3 ? 1 : 0.35).toFixed(2));
  // the coach: one plain line about what to do next, early in the dive only
  const c = coachText();
  if (c !== coachLast) { coachLast = c; if (c) setText('coach', c); el.coach.classList.toggle('hidden', !c); }
  // warnings
  let w = '', red = false;
  if (G.warn === 'crush') { w = 'Hull crushing, rise'; red = true; }
  else if (G.warn === 'limit') w = 'Suit depth limit';
  else if (G.warn === 'air') { w = 'Low air'; red = p.o2 < p.o2Max * 0.12; }
  if (G.ending) w = '';
  el.warn.classList.toggle('hidden', !w);
  el.warn.classList.toggle('red', red);
  setText('warn', w);
  el.hurt.style.opacity = Math.min(1, p.hurtT * 0.9 + (G.warn === 'crush' ? 0.25 + Math.sin(G.time * 10) * 0.1 : 0)).toFixed(2);
  el.vignette.style.opacity = (1 + (o2f < 0.25 ? (0.25 - o2f) * 3 : 0)).toFixed(2);
  // buttons
  el.bSonar.classList.toggle('hidden', !G.crafted.sonar);
  el.bFlare.classList.toggle('hidden', !(G.crafted.flares && p.flares > 0));
  el.bJet.classList.toggle('hidden', !G.crafted.jet);
  el.bJet.classList.toggle('cool', p.jetCd > 0);
  el.bSonar.classList.toggle('cool', p.sonarCd > 0);
  el.bLamp.classList.toggle('on', p.lampOn);
  setText('flareCount', 'Flare ' + p.flares);
  const any = RECIPES.some((r) => canCraft(r));
  el.craftBadge.classList.toggle('hidden', !any);
  el.bCraft.classList.toggle('ready', any);
  el.craftPanel.classList.toggle('hidden', !G.craftOpen);
  el.hud.classList.toggle('hidden', G.phase === 'over' || (!!G.ending && G.ending.t > 1.5));
  el.buttons.style.display = G.ending ? 'none' : '';
  // scan ring
  const sc = G.scan;
  if (sc.active && sc.sp >= 0) {
    const s = project(sc.x, sc.y, sc.z);
    if (s) {
      el.scanRing.classList.remove('hidden');
      // keep the ring and its name on screen
      const sx = Math.min(window.innerWidth - 64, Math.max(64, s.x)), sy = Math.min(window.innerHeight - 70, Math.max(70, s.y));
      el.scanRing.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
      el.scanArc.style.strokeDashoffset = (CS * (1 - Math.min(1, sc.prog))).toFixed(1);
      const known = !!G.scanned[sc.sp];
      el.scanRing.classList.toggle('known', known);
      const name = sc.sp === 99 ? 'The light' : known ? SPECIES[sc.sp].name : (sc.inRange ? 'Scanning' : 'Move closer');
      setText('scanLabel', name);
    } else el.scanRing.classList.add('hidden');
  } else if (sc.flash > 0) {
    // keep the completed ring a moment
  } else el.scanRing.classList.add('hidden');
  // markers: sonar reveals, low air guidance, the light below
  markerT -= dt;
  if (markerT <= 0) { markerT = 0.05; updateMarkers(project); }
}

const tmpList = [];
function updateMarkers(project) {
  const p = G.p;
  tmpList.length = 0;
  if (G.sonar) {
    for (const n of W.nodes) {
      if (!n.alive) continue;
      const d = Math.hypot(n.x - p.x, n.y - p.y, n.z - p.z);
      if (d < 110) tmpList.push({ x: n.x, y: n.y, z: n.z, d, icon: n.type });
    }
  }
  const lowAir = p.o2 < p.o2Max * 0.4 || G.sonar;
  if (lowAir) {
    let best = null, bd = 1e9;
    for (const a of W.air) {
      if (a.kind === 'pod' && a.cd > 0) continue;
      const d = Math.hypot(a.x - p.x, a.y - p.y, a.z - p.z);
      if (d < bd) { bd = d; best = a; }
      if (G.sonar && d < 110) tmpList.push({ x: a.x, y: a.y + 2, z: a.z, d, icon: 'air' });
    }
    if (best && !G.sonar) tmpList.push({ x: best.x, y: best.y + 2, z: best.z, d: bd, icon: 'air', force: true });
  }
  if (G.crafted.shell3 || p.y < -280) {
    const d = Math.hypot(LANTERN.x - p.x, LANTERN.y - p.y, LANTERN.z - p.z);
    tmpList.push({ x: LANTERN.x, y: LANTERN.y + 3, z: LANTERN.z, d, icon: 'lantern', force: true });
  }
  tmpList.sort((a, b) => (b.force ? 1 : 0) - (a.force ? 1 : 0) || a.d - b.d);
  const W0 = window.innerWidth, H0 = window.innerHeight;
  placedN = 0;
  for (let i = 0; i < el.mk.length; i++) {
    const mk = el.mk[i];
    const it = tmpList[i];
    if (!it || G.ending) { mk.d.classList.add('hidden'); continue; }
    const s = project(it.x, it.y, it.z, true);
    if (!s) { mk.d.classList.add('hidden'); continue; }
    // keep markers off the gauges, the buttons and the key hints
    const L = 44, R = W0 - 104, T = 96, B = H0 - 104;
    if (s.behind || s.x < L || s.y < T || s.x > R || s.y > B) {
      if (!it.force) { mk.d.classList.add('hidden'); continue; }
      // pin to the edge of that safe box, in the marker's direction
      const cx = (L + R) / 2, cy = (T + B) / 2;
      let dx = s.x - cx, dy = s.y - cy;
      if (s.behind) { dx = -dx; dy = Math.abs(dy) + 40; }
      const k = Math.min((R - L) / 2 / Math.abs(dx || 1e-3), (B - T) / 2 / Math.abs(dy || 1e-3));
      s.x = cx + dx * k; s.y = cy + dy * k;
    }
    // never stack two markers on one spot
    for (let j = 0; j < placedN; j++) {
      if (Math.abs(placed[j * 2] - s.x) < 70 && Math.abs(placed[j * 2 + 1] - s.y) < 44) s.y += s.y > (T + B) / 2 ? -46 : 46;
    }
    placed[placedN * 2] = s.x; placed[placedN * 2 + 1] = s.y; placedN++;
    mk.d.classList.remove('hidden');
    if (mk.kind !== it.icon) { mk.kind = it.icon; mk.icon.innerHTML = ICON[it.icon]; }
    mk.d.style.transform = `translate(${s.x.toFixed(0)}px, ${s.y.toFixed(0)}px)`;
    const t = it.icon === 'lantern' ? lanternLabel() : Math.round(it.d) + ' m';
    if (mk.label.textContent !== t) mk.label.textContent = t;
  }
}

export function showTitle(on) {
  el.title.classList.toggle('hidden', !on);
}
export function showEnd() {
  el.end.classList.remove('hidden');
  el.end.classList.toggle('win', G.win);
  el.end.classList.toggle('lose', !G.win);
  el.hud.classList.add('hidden');
  const m = Math.round(G.maxDepthM).toLocaleString('en-US');
  if (G.win) {
    el.endKicker.textContent = 'Signal answered';
    el.endTitle.textContent = 'You reached the light';
    el.endText.textContent = 'The Lantern was never a beacon for you. It was calling the deep, and now the whole trench knows your light.';
  } else {
    el.endKicker.textContent = 'Signal lost';
    el.endTitle.textContent = G.cause === 'air' ? 'Out of air' : G.cause === 'crush' ? 'Crushed by the deep' : 'Hull breached';
    el.endText.textContent = G.cause === 'air' ? 'Find bubble vents, kelp bladders or the wreck before the tank runs dry.' : G.cause === 'crush' ? 'Every depth shell has a limit. The red line on the left shows yours.' : 'Hunters in the dark follow light. Try the lamp off, or a flare.';
  }
  const mins = Math.floor(G.playTime / 60), secs = Math.floor(G.playTime % 60);
  el.endStats.innerHTML = [
    ['Deepest', m + ' m'], ['Species', `${G.scannedCount} / ${SPECIES.length}`], ['Upgrades', `${G.craftedCount} / ${RECIPES.length}`],
    ['Time', `${mins}:${String(secs).padStart(2, '0')}`], ['Score', G.score.toLocaleString('en-US')], ['Best', G.best.toLocaleString('en-US')],
  ].map(([k, v]) => `<div class="k">${k}</div><div class="v">${v}</div>`).join('');
}
export function hideEnd() { el.end.classList.add('hidden'); }
export function showHud(on) { el.hud.classList.toggle('hidden', !on); }
export function setBest(b) { el.best.textContent = b > 0 ? 'Best score ' + b.toLocaleString('en-US') : ''; }
