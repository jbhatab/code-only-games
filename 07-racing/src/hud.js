// Everything drawn on top: position, the storm clock, the co-driver's pace
// note cards, speed, the route strip, messages, title and result screens.
// Plain DOM and inline SVG. Values are only written when they change.
import { track } from './track.js';
import { NAMES, PLAYER } from './race.js';
import { buildNotes, nextNote } from './notes.js';
import { clamp } from './util.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const SEV_ANGLE = [180, 130, 105, 82, 60, 42, 26];

function arrowPath(dir, sev) {
  // integrate a short straight then an arc of the corner's angle
  const ang = (SEV_ANGLE[sev] * Math.PI) / 180;
  let x = 32, y = 58, h = -Math.PI / 2;
  const pts = [[x, y]];
  const straight = sev === 0 ? 16 : 18;
  y -= straight; pts.push([x, y]);
  const arcLen = sev === 0 ? 34 : 30;
  const steps = 16;
  for (let i = 0; i < steps; i++) {
    h += (dir * ang) / steps;
    x += Math.cos(h) * (arcLen / steps);
    y += Math.sin(h) * (arcLen / steps);
    pts.push([x, y]);
  }
  // arrow head
  const hx = Math.cos(h), hy = Math.sin(h);
  const px = -hy, py = hx;
  const tip = [x + hx * 7, y + hy * 7];
  const l = [x + px * 8 - hx * 1, y + py * 8 - hy * 1];
  const r = [x - px * 8 - hx * 1, y - py * 8 - hy * 1];
  const d = 'M' + pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L');
  const head = `M${l[0].toFixed(1)} ${l[1].toFixed(1)} L${tip[0].toFixed(1)} ${tip[1].toFixed(1)} L${r[0].toFixed(1)} ${r[1].toFixed(1)} Z`;
  return { d, head, minX: Math.min(...pts.map((p) => p[0]), tip[0]), maxX: Math.max(...pts.map((p) => p[0]), tip[0]) };
}

function noteSVG(n) {
  let inner = '';
  if (n.kind === 'corner') {
    const a = arrowPath(n.dir, n.sev);
    // centre the drawing in the box
    const shift = 32 - (a.minX + a.maxX) / 2;
    inner = `<g transform="translate(${shift.toFixed(1)} 0)"><path d="${a.d}" class="ink" fill="none" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><path d="${a.head}" class="inkf"/></g>`;
  } else if (n.kind === 'jump') {
    inner = '<path d="M4 50 C20 50 22 26 32 26 C42 26 44 50 60 50" class="ink" fill="none" stroke-width="6" stroke-linecap="round"/><path d="M32 20 L32 6 M24 13 L32 5 L40 13" class="ink" fill="none" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>';
  } else if (n.kind === 'bridge') {
    inner = '<path d="M4 24 L60 24 M4 34 L60 34" class="ink" fill="none" stroke-width="5" stroke-linecap="round"/><path d="M12 34 L12 56 M52 34 L52 56 M12 56 C20 42 44 42 52 56" class="ink" fill="none" stroke-width="4" stroke-linecap="round"/>';
  }
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${inner}</svg>`;
}

function fmtTime(t) {
  if (!(t >= 0)) t = 0;
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
}
function fmtClock(t) {
  t = Math.max(0, t);
  if (t < 10) return t.toFixed(1);
  const m = Math.floor(t / 60), s = Math.floor(t - m * 60);
  return m + ':' + (s < 10 ? '0' : '') + s;
}
const ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th'];

function el(tag, cls, parent, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  if (parent) parent.appendChild(e);
  return e;
}

export class Hud {
  constructor(root) {
    this.root = root;
    this.notes = [];
    this.noteIdx = 0;
    this.cache = {};
    this.toasts = [];
    root.innerHTML = '';
    // in race
    this.play = el('div', 'play', root);
    const top = el('div', 'top', this.play);
    this.posBox = el('div', 'pos', top, '<span class="p">6</span><span class="of">/6</span>');
    this.posNum = this.posBox.querySelector('.p');
    this.notesBox = el('div', 'notes', top);
    this.cards = [];
    for (let i = 0; i < 2; i++) {
      const c = el('div', 'card' + (i ? ' second' : ''), this.notesBox);
      c.innerHTML = '<div class="sym"></div><div class="num"></div><div class="bar"><i></i></div>';
      this.cards.push({ el: c, sym: c.querySelector('.sym'), num: c.querySelector('.num'), bar: c.querySelector('.bar i'), id: -1 });
    }
    this.clockBox = el('div', 'clock', top, '<div class="lbl">STORM</div><div class="t">0:00</div><div class="cpd"></div>');
    this.clockT = this.clockBox.querySelector('.t');
    this.cpd = this.clockBox.querySelector('.cpd');
    this.speedBox = el('div', 'speed', this.play, '<div class="v">0</div><div class="u">km/h</div><div class="g">1</div><svg class="rev" viewBox="0 0 100 10" preserveAspectRatio="none"><rect class="rb" x="0" y="0" width="100" height="10"/><rect class="rf" x="0" y="0" width="0" height="10"/></svg>');
    this.speedV = this.speedBox.querySelector('.v');
    this.gearV = this.speedBox.querySelector('.g');
    this.revF = this.speedBox.querySelector('.rf');
    // the route strip
    this.route = el('div', 'route', this.play);

    this.big = el('div', 'big', root);
    this.toastBox = el('div', 'toasts', root);
    this.hint = el('div', 'hint', root);
    this.touchRing = el('div', 'ring', root, '<i></i><b>BRAKE</b>');
    this.ringDot = this.touchRing.querySelector('i');
    this.ringLbl = this.touchRing.querySelector('b');
    // title screen
    this.title = el('div', 'screen titlescr', root, `
      <div class="logo"><div class="l1">DUST</div><div class="l2"><span>TO</span></div><div class="l3">SNOW</div></div>
      <div class="tag">One car. One mountain. One storm coming in.</div>
      <div class="best"></div>
      <button class="go">TAP TO RACE</button>
      <div class="how"></div>`);
    this.titleBest = this.title.querySelector('.best');
    this.titleHow = this.title.querySelector('.how');
    this.goBtn = this.title.querySelector('.go');
    // result screen
    this.end = el('div', 'screen endscr', root, `<div class="endcard">
      <div class="res"><div class="place"></div><div class="head"></div><div class="sub"></div></div>
      <div class="rows"></div>
      <button class="go again">RACE AGAIN</button></div>`);
    this.endPlace = this.end.querySelector('.place');
    this.endHead = this.end.querySelector('.head');
    this.endSub = this.end.querySelector('.sub');
    this.endRows = this.end.querySelector('.rows');
    this.againBtn = this.end.querySelector('.again');
    // loading
    this.loading = el('div', 'screen loadscr', root, '<div class="lt">DUST TO SNOW</div><div class="lb"><i></i></div><div class="lm">Building the mountain</div>');
    this.loadBar = this.loading.querySelector('.lb i');
    this.loadMsg = this.loading.querySelector('.lm');
    // mute
    this.muteBtn = el('button', 'mute', root, '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path class="w" d="M16 8c1.5 1.2 1.5 6.8 0 8M18.5 5.5c3 2.5 3 10.5 0 13" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/><path class="x" d="M16 9l5 6M21 9l-5 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>');
    this.mode = '';
    this.setMode('loading');
  }

  // Called once the road exists: the route strip and the pace notes.
  initTrack() {
    this.notes = buildNotes();
    const secCols = ['#d9a066', '#a4492d', '#4e6b3a', '#7d7770', '#e8eef5'];
    let segs = '';
    for (let i = 0; i < track.sections.length; i++) {
      const sc = track.sections[i];
      segs += `<i style="left:${(sc.s0 / track.length) * 100}%;width:${((sc.s1 - sc.s0) / track.length) * 100}%;background:${secCols[i]}"></i>`;
    }
    for (const cp of track.checkpoints) segs += `<b class="cp" style="left:${(cp / track.length) * 100}%"></b>`;
    this.route.innerHTML = `<div class="rail">${segs}</div>`;
    this.rail = this.route.querySelector('.rail');
    this.dots = [];
    for (let i = 0; i < 6; i++) this.dots.push(el('u', i === PLAYER ? 'me' : 'riv', this.rail));
    this.ghostDot = el('u', 'gh', this.rail);
  }

  setLoading(f, msg) {
    this.loadBar.style.width = (f * 100).toFixed(0) + '%';
    if (msg) this.loadMsg.textContent = msg;
  }

  setMode(m) {
    if (m === this.mode) return;
    this.mode = m;
    this.root.dataset.mode = m;
  }

  setTouch(touch) {
    this.root.dataset.touch = touch ? '1' : '0';
    this.titleHow.innerHTML = touch
      ? '<div class="hw"><svg viewBox="0 0 40 40"><path d="M8 20h24M8 20l5-5M8 20l5 5M32 20l-5-5M32 20l-5 5" class="ink" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Slide to steer</span></div><div class="hw"><svg viewBox="0 0 40 40"><path d="M20 6v26M20 32l-6-6M20 32l6-6" class="ink" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Pull down to brake, further to slide</span></div><div class="hw"><svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="9" class="ink" fill="none" stroke-width="3"/></svg><span>The car drives itself forward</span></div>'
      : '<div class="hw"><kbd>&larr;</kbd><kbd>&rarr;</kbd><span>Steer</span></div><div class="hw"><kbd>&uarr;</kbd><kbd>&darr;</kbd><span>Gas, brake</span></div><div class="hw"><kbd class="w">Space</kbd><span>Handbrake slide</span></div><div class="hw"><kbd>R</kbd><span>Back to the road</span></div>';
  }

  showBest(best) {
    this.titleBest.textContent = best ? 'Best ' + fmtTime(best.time) + '  ·  ' + ORD[best.pos] + '  ·  ghost on the road' : 'Beat five rivals to the summit before the storm';
  }

  toast(text, cls) {
    const t = el('div', 'toast ' + (cls || ''), this.toastBox, text);
    this.toasts.push({ el: t, life: 1.8 });
    while (this.toasts.length > 3) { const o = this.toasts.shift(); o.el.remove(); }
  }

  bigMsg(text, cls, life = 1.0) {
    this.big.textContent = text;
    this.big.className = 'big show ' + (cls || '');
    this.bigLife = life;
  }

  set(key, elx, val, prop = 'textContent') {
    if (this.cache[key] === val) return;
    this.cache[key] = val;
    elx[prop] = val;
  }

  update(dt, g) {
    const race = g.race, P = race.player;
    // messages decay
    if (this.bigLife > 0) { this.bigLife -= dt; if (this.bigLife <= 0) this.big.className = 'big'; }
    for (let i = this.toasts.length - 1; i >= 0; i--) {
      const t = this.toasts[i];
      t.life -= dt;
      if (t.life < 0.3) t.el.style.opacity = Math.max(0, t.life / 0.3).toFixed(2);
      if (t.life <= 0) { t.el.remove(); this.toasts.splice(i, 1); }
    }
    if (this.mode !== 'play') return;
    // position and clock
    this.set('pos', this.posNum, String(race.phase === 'finished' || race.phase === 'over' ? race.finishPos || race.pos : race.pos));
    this.set('clock', this.clockT, fmtClock(race.clock));
    const low = race.clock < 10 && race.phase === 'racing';
    this.set('clockLow', this.clockBox, low ? 'clock low' : 'clock', 'className');
    // speed
    const kmh = Math.round(P.speed * 3.6);
    this.set('spd', this.speedV, String(kmh));
    this.set('gear', this.gearV, P.reverse ? 'R' : String(P.gear));
    const rw = (clamp((P.rpm - 0.12) / 0.9, 0, 1) * 100).toFixed(0);
    if (this.cache.rev !== rw) { this.revF.setAttribute('width', rw); this.cache.rev = rw; }
    // route
    const L = track.length;
    for (let i = 0; i < 6; i++) {
      const c = race.cars[i];
      const f = clamp(c.s / L, 0, 1);
      const v = (f * 100).toFixed(1);
      if (this.cache['dot' + i] !== v) { this.dots[i].style.left = v + '%'; this.cache['dot' + i] = v; }
    }
    const gs = g.ghostS;
    const gv = gs > 0 ? (clamp(gs / L, 0, 1) * 100).toFixed(1) : '';
    if (this.cache.gdot !== gv) {
      this.ghostDot.style.display = gv ? 'block' : 'none';
      if (gv) this.ghostDot.style.left = gv + '%';
      this.cache.gdot = gv;
    }
    // pace notes: the next two, called earlier at higher speed
    const s = P.s;
    this.noteIdx = nextNote(this.notes, s, this.noteIdx);
    const reach = 90 + P.speed * 3.4;
    for (let k = 0; k < 2; k++) {
      const n = this.notes[this.noteIdx + k];
      const card = this.cards[k];
      const show = n && n.s - s < reach * (k ? 1.25 : 1) && race.phase !== 'over';
      const id = show ? this.noteIdx + k : -1;
      if (card.id !== id) {
        card.id = id;
        if (show) {
          card.sym.innerHTML = noteSVG(n);
          let num = '';
          if (n.kind === 'corner') num = n.sev === 0 ? 'HAIRPIN' : String(n.sev);
          else if (n.kind === 'jump') num = 'CREST';
          else if (n.kind === 'bridge') num = 'BRIDGE';
          card.num.textContent = num;
          const tight = n.kind === 'corner' && n.sev <= 2;
          card.el.className = 'card show' + (k ? ' second' : '') + (tight ? ' tight' : '') + (n.long ? ' long' : '') + (n.wall ? ' drop' : '') + (n.into && k === 0 ? ' into' : '') + (n.kind === 'corner' && n.sev === 0 ? ' hp' : '');
          if (k === 0 && g.onNote) g.onNote(n);
        } else card.el.className = 'card' + (k ? ' second' : '');
      }
      if (show) {
        const f = clamp((n.s - s) / reach, 0, 1);
        const w = (f * 100).toFixed(0);
        if (card.barW !== w) { card.bar.style.width = w + '%'; card.barW = w; }
      }
    }
    // touch ring
    const t = g.input.touch;
    if (t.active && g.input.touchMode) {
      this.touchRing.style.transform = `translate(${t.x0}px, ${t.y0}px)`;
      const dx = clamp(g.input.steer, -1, 1) * 34, dy = clamp((t.y - t.y0) * 0.6, -10, 46);
      this.ringDot.style.transform = `translate(${dx.toFixed(0)}px, ${dy.toFixed(0)}px)`;
      const st = g.input.handbrake ? 'SLIDE' : g.input.brake > 0 ? 'BRAKE' : '';
      this.set('ringLbl', this.ringLbl, st);
      this.set('ringOn', this.touchRing, 'ring on', 'className');
    } else this.set('ringOn', this.touchRing, 'ring', 'className');
    // first seconds: how to drive
    const hintOn = race.phase === 'racing' && race.t < 7 && !g.input.botOn && g.showHints;
    this.set('hint', this.hint, hintOn ? (g.input.touchMode ? 'Slide to steer   ·   pull down to brake   ·   further to slide' : 'Arrows steer   ·   Space for a handbrake slide') : '');
    this.set('hintOn', this.hint, hintOn ? 'hint on' : 'hint', 'className');
  }

  showEnd(race, best, newBest) {
    this.bigLife = 0; this.big.className = 'big';
    for (const t of this.toasts) t.el.remove();
    this.toasts.length = 0;
    const pos = race.finishPos;
    const cars = race.cars;
    let head, sub, place;
    if (race.result === 'timeout') {
      place = '';
      head = 'THE STORM CAUGHT YOU';
      sub = 'Checkpoint arches add time. Keep it on the road.';
    } else if (pos === 1) {
      place = '1st';
      head = 'YOU TOOK THE SUMMIT';
      // the gap to the next car: its finish, or a guess from where it is now
      let gap = Infinity, who = -1;
      for (let i = 0; i < 6; i++) {
        if (i === PLAYER) continue;
        const c = cars[i];
        const g = c.finished ? c.finished - race.finishT : race.t - race.finishT + Math.max(0, race.finishS - c.s) / Math.max(12, c.speed);
        if (g < gap) { gap = g; who = i; }
      }
      sub = who >= 0 ? (cars[who].finished ? '' : 'About ') + gap.toFixed(1) + ' s clear of ' + NAMES[who] : 'Alone at the top';
    } else {
      place = ORD[pos];
      head = 'BEATEN TO THE SUMMIT';
      let winner = -1, wt = Infinity;
      for (let i = 0; i < 6; i++) if (cars[i].finished && cars[i].finished < wt) { wt = cars[i].finished; winner = i; }
      sub = winner >= 0 ? NAMES[winner] + ' won it by ' + (race.finishT - wt).toFixed(1) + ' s. Only first counts.' : 'Only first counts.';
    }
    this.endPlace.textContent = place;
    this.endHead.textContent = head;
    this.endSub.textContent = sub;
    this.end.dataset.win = pos === 1 && race.result !== 'timeout' ? '1' : '0';
    const st = race.stats;
    const rows = [];
    if (race.result === 'timeout') rows.push(['Reached', (Math.max(0, race.player.s) / 1000).toFixed(1) + ' of ' + (race.finishS / 1000).toFixed(1) + ' km']);
    if (race.result !== 'timeout') rows.push(['Time', fmtTime(race.finishT) + (newBest ? '  NEW BEST' : best ? '  (best ' + fmtTime(best.time) + ')' : '')]);
    rows.push(['Top speed', Math.round(st.top) + ' km/h']);
    if (st.air > 0.3) rows.push(['Longest jump', st.air.toFixed(1) + ' s in the air']);
    if (st.drift > 5) rows.push(['Sliding', Math.round(st.drift) + ' m sideways']);
    rows.push(['Overtakes', String(st.passes)]);
    if (st.resets > 0) rows.push(['Back on the road', st.resets + (st.resets === 1 ? ' time' : ' times')]);
    this.endRows.innerHTML = rows.map((r) => `<div><span>${r[0]}</span><b>${r[1]}</b></div>`).join('');
  }
}
