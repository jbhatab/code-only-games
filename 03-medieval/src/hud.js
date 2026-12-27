// The parts of the screen that are not the page: cards, the strength ribbon, notes and the
// title, pause and end leaves. Plain DOM, styled like a manuscript.
import { T_INF, T_ARCH, T_CAV, T_CREW } from './config.js';
import { R_FORMED } from './sim.js';
import { BATTLES } from './battles.js';
import { TURN } from './game.js';

const ICONS = {
  all: '<svg viewBox="0 0 48 48"><path d="M10 40 L10 14 L24 6 L38 14 L38 40 Z" fill="currentColor" opacity=".18"/><path d="M14 38 V12 M14 12 L30 16 L14 21" stroke="currentColor" stroke-width="3" fill="none" stroke-linejoin="round"/><path d="M26 38 V18 M26 18 L40 22 L26 27" stroke="currentColor" stroke-width="3" fill="none" stroke-linejoin="round"/></svg>',
  0: '<svg viewBox="0 0 48 48"><path d="M24 4 L30 14 L26 14 L26 44 L22 44 L22 14 L18 14 Z" fill="currentColor"/><path d="M14 20 h20 v4 h-20z" fill="currentColor"/></svg>',
  1: '<svg viewBox="0 0 48 48"><path d="M16 6 Q38 24 16 42" stroke="currentColor" stroke-width="4" fill="none"/><path d="M17 7 L17 41" stroke="currentColor" stroke-width="1.6"/><path d="M12 24 L42 24 M42 24 L35 20 M42 24 L35 28" stroke="currentColor" stroke-width="2.6" fill="none"/></svg>',
  2: '<svg viewBox="0 0 48 48"><path d="M12 44 L14 28 Q15 12 30 7 L32 2 L35 9 Q43 15 44 26 L39 29 L33 22 Q30 32 34 44 Z" fill="currentColor"/></svg>',
  3: '<svg viewBox="0 0 48 48"><path d="M10 42 L24 20 L38 42" stroke="currentColor" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M6 10 L42 28" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><rect x="34" y="26" width="10" height="10" fill="currentColor"/><circle cx="6" cy="10" r="4" fill="currentColor"/></svg>',
};

const CARD_DEF = [
  { k: 0, type: -1, name: 'All', icon: ICONS.all },
  { k: 1, type: T_INF, name: 'Spears', icon: ICONS[0] },
  { k: 2, type: T_ARCH, name: 'Bows', icon: ICONS[1] },
  { k: 3, type: T_CAV, name: 'Knights', icon: ICONS[2] },
  { k: 4, type: T_CREW, name: 'Engines', icon: ICONS[3] },
];

export class Hud {
  constructor(root, game, input, hooks) {
    this.game = game;
    this.input = input;
    this.hooks = hooks;
    this.root = root;
    root.innerHTML = `
      <div id="top" class="hud-bar">
        <div class="folio"><span class="folio-n"></span><span class="folio-name"></span></div>
        <div class="ribbon" aria-hidden="true">
          <div class="rib-a"></div><div class="rib-b"></div><div class="rib-pin"></div>
        </div>
        <div class="capture"><div class="cap-fill"></div><span>Keep</span></div>
        <div class="btns">
          <button class="btn icon" id="b-sound" aria-label="Sound">&#9835;</button>
          <button class="btn icon" id="b-pause" aria-label="Pause">&#10074;&#10074;</button>
        </div>
      </div>
      <div id="cards"></div>
      <div id="note"></div>
      <div id="hint"><div class="hint-text"></div></div>
      <div id="banner"><div class="b-folio"></div><div class="b-rule"></div><div class="b-name"></div></div>
      <div id="title" class="leaf">
        <div class="t-inner">
          <div class="t-kicker">An illuminated war in three folios</div>
          <h1 class="t-title"><span class="t-cap">M</span>arginalia</h1>
          <div class="t-sub">Paper Siege</div>
          <button class="btn big" id="b-start">Open the Book</button>
          <div class="t-help"><span>Draw a line to form up</span><span>Sweep to charge</span></div>
          <div class="t-best"></div>
        </div>
      </div>
      <div id="pause" class="leaf hidden">
        <div class="t-inner small">
          <h2>Paused</h2>
          <button class="btn" id="b-resume">Resume</button>
          <button class="btn" id="b-restart">Begin again</button>
          <div class="p-help">
            <p><b>Tap</b> a card or a banner to choose who obeys.</p>
            <p><b>Draw</b> a slow line on the page: they form up on it.</p>
            <p><b>Sweep</b> quickly toward the enemy: they charge.</p>
            <p><b>Tap</b> the page to march, an enemy to attack.</p>
            <p class="p-mouse"><b>Wheel</b> zooms, <b>right drag</b> moves the page, <b>1 to 5</b> pick a card, <b>C</b> charges.</p>
            <p class="p-touch"><b>Pinch</b> to zoom, <b>two fingers</b> move the page.</p>
          </div>
        </div>
      </div>
      <div id="end" class="leaf hidden">
        <div class="t-inner">
          <div class="e-kicker"></div>
          <h2 class="e-title"></h2>
          <div class="e-score"></div>
          <div class="e-stats"></div>
          <button class="btn big" id="b-again">Turn the Page Again</button>
        </div>
      </div>`;
    this.$ = (sel) => root.querySelector(sel);
    this.cards = [];
    const cardsEl = this.$('#cards');
    for (const c of CARD_DEF) {
      const el = document.createElement('button');
      el.className = 'card';
      el.innerHTML = `<span class="c-icon">${c.icon}</span><span class="c-name">${c.name}</span><span class="c-count">0</span><span class="c-bar"><i></i></span>`;
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.hooks.unlockAudio(); input.card(c.k); });
      cardsEl.appendChild(el);
      this.cards.push({ def: c, el, count: el.querySelector('.c-count'), bar: el.querySelector('.c-bar i'), last: '' });
    }
    const tap = (id, fn) => this.$(id).addEventListener('click', (e) => { e.stopPropagation(); this.hooks.unlockAudio(); fn(); });
    tap('#b-start', () => hooks.start());
    this.$('#title').addEventListener('click', () => { this.hooks.unlockAudio(); hooks.start(); });
    tap('#b-pause', () => hooks.pause(true));
    tap('#b-resume', () => hooks.pause(false));
    tap('#b-restart', () => hooks.restart());
    tap('#b-again', () => hooks.restart());
    tap('#b-sound', () => hooks.toggleSound());
    for (const id of ['#top', '#cards', '#title', '#pause', '#end']) {
      this.$(id).addEventListener('pointerdown', (e) => e.stopPropagation());
    }
    input.on((t, d) => {
      if (t === 'charge') this.swept = true;
      if (t === 'select' && d !== null && d !== undefined) this.carded = true;
    });
    this.noteSeen = 0;
    this.noteT = -99;
    this.bannerFor = -1;
    this.hintStage = 0;
    this.lastPhase = '';
    this.paused = false;
  }

  setSound(on) { this.$('#b-sound').classList.toggle('off', !on); }

  showPause(on) {
    this.paused = on;
    this.$('#pause').classList.toggle('hidden', !on);
  }

  layout(view) {
    // tell the view how much of the screen the bars take
    const top = this.$('#top').getBoundingClientRect();
    const cardsEl = this.$('#cards');
    const cards = cardsEl.getBoundingClientRect();
    const column = getComputedStyle(cardsEl).flexDirection === 'column';
    if (column) view.setHud({ top: Math.round(top.height) + 2, bottom: 0, right: Math.round(cards.width) + 2, left: 0 });
    else view.setHud({ top: Math.round(top.height) + 2, bottom: Math.round(cards.height) + 6, right: 0, left: 0 });
  }

  startAt() {
    const b = this.$('#b-start').getBoundingClientRect();
    const h = window.innerHeight || 1;
    return Math.min(0.95, Math.max(0.05, (b.top + b.height / 2) / h));
  }

  update() {
    const g = this.game, s = g.sim;
    const phase = g.phase;
    if (phase !== this.lastPhase) {
      this.$('#title').classList.toggle('hidden', phase !== 'title');
      this.$('#end').classList.toggle('hidden', phase !== 'over');
      this.root.classList.toggle('playing', phase === 'play');
      if (phase === 'over') this.fillEnd();
      if (phase === 'title') this.$('.t-best').textContent = g.best ? 'Best score ' + g.best : '';
      this.lastPhase = phase;
    }
    if (phase !== 'play') return;
    // folio name: the page on show, so it changes as the new page lands, not before it turns
    const shown = g.sub === 'turn' && g.turnT >= 0 && g.turnT < TURN.fold + TURN.curl * 0.6 ? Math.max(0, g.nextSpread - 1) : g.battle;
    const B = BATTLES[shown];
    const fn = this.$('.folio-n'), nm = this.$('.folio-name');
    if (fn.textContent !== B.folio) { fn.textContent = B.folio; nm.textContent = B.name; }
    // strength ribbon
    const a = s.strength(0), b = s.strength(1);
    const f = a + b > 0 ? a / (a + b) : 0.5;
    const pct = (f * 100).toFixed(1) + '%';
    if (this.ribLast !== pct) {
      this.$('.rib-a').style.width = pct;
      this.$('.rib-b').style.width = (100 - f * 100).toFixed(1) + '%';
      this.$('.rib-pin').style.left = pct;
      this.ribLast = pct;
    }
    const cap = this.$('.capture');
    const showCap = !!g.world.capture && g.sub !== 'turn';
    cap.style.display = showCap ? '' : 'none';
    if (showCap) {
      const cp = Math.round(g.capture * 100);
      if (cp !== this.capLast) {
        this.capLast = cp;
        this.$('.cap-fill').style.width = cp + '%';
        this.$('.capture span').textContent = cp > 0 ? 'Keep ' + cp + '%' : 'Keep';
      }
    }
    // cards
    const sel = this.input.sel;
    const regs = s.regs;
    for (const c of this.cards) {
      let n = 0, m = 0, k = 0;
      for (const R of regs) {
        if (R.team !== 0 || R.state !== R_FORMED || R.alive <= 0) continue;
        if (c.def.type >= 0 && R.type !== c.def.type) continue;
        n += R.alive; m += R.morale * R.alive; k++;
      }
      const active = c.def.type < 0 ? sel.kind === 'all' : sel.type === c.def.type && sel.kind !== 'all';
      const which = sel.kind === 'reg' && sel.type === c.def.type ? ' ' + (sel.reg.label || '').split(' ').pop() : '';
      const label = n + which;
      if (c.last !== label) { c.count.textContent = label; c.last = label; }
      const mor = n ? Math.round(m / n) : 0;
      if (c.mor !== mor) { c.bar.style.width = Math.max(0, Math.min(100, mor)) + '%'; c.bar.classList.toggle('low', mor < 40); c.mor = mor; }
      c.el.classList.toggle('on', active);
      c.el.classList.toggle('empty', k === 0);
    }
    // notes
    const notes = g.notes;
    const nt = notes.length ? notes[notes.length - 1] : null;
    if (nt && nt.id === this.noteSeen && nt.text !== this.noteText) {
      // the same note, reworded (two flank rides become one warning)
      this.$('#note').textContent = nt.text;
      this.noteText = nt.text;
    } else if (nt && nt.id !== this.noteSeen) {
      this.noteSeen = nt.id;
      this.noteText = nt.text;
      const el = this.$('#note');
      el.textContent = nt.text;
      el.className = 'show ' + nt.kind;
      void el.offsetWidth;
      el.classList.add('write');
      this.noteT = nt.t;
    }
    if (g.time - this.noteT > 4.2) this.$('#note').classList.remove('show');
    // the folio banner while a battle opens
    const banner = this.$('#banner');
    const showBanner = g.sub === 'intro';
    if (showBanner && this.bannerFor !== g.battle) {
      this.bannerFor = g.battle;
      this.$('.b-folio').textContent = B.folio;
      this.$('.b-name').textContent = B.name;
    }
    banner.classList.toggle('show', showBanner);
    // teaching, first battle only
    this.updateHint();
  }

  updateHint() {
    const g = this.game, inp = this.input;
    let text = '';
    if (g.battle === 0 && (g.sub === 'battle' || g.sub === 'intro')) {
      if (inp.lastCmd < 0) text = 'Draw a line on the page to form your army';
      else if (!this.swept) {
        const close = g.sim.regs.some((R) => R.team === 1 && R.state === R_FORMED && R.cx < 4);
        if (close && g.battleTime > 6) text = 'Quick sweep toward the enemy to charge';
      }
      if (!text && !this.carded && g.battleTime > 30 && g.battleTime < 44) text = 'Tap a card below to command only Spears, Bows or Knights';
    }
    if (g.battle === 2 && g.sub === 'battle' && g.battleTime < 9) text = 'Your engines batter the gate. Keep his knights off them.';
    const el = this.$('#hint');
    if (this.hintText !== text) {
      this.hintText = text;
      if (text) el.querySelector('.hint-text').textContent = text;
      el.classList.toggle('show', !!text);
    }
  }

  fillEnd() {
    const g = this.game, st = g.state();
    this.$('.e-kicker').textContent = g.win ? 'Explicit liber' : 'Folio ' + ['I', 'II', 'III'][g.battle] + ' lost';
    this.$('.e-title').textContent = g.win ? 'The Castle Is Taken' : 'The Margins Fall';
    this.$('.e-score').innerHTML = `<span>${g.score}</span><small>${g.score >= g.best && g.score > 0 ? 'a new best' : 'best ' + g.best}</small>`;
    const mins = Math.floor(g.time / 60), secs = Math.floor(g.time % 60);
    this.$('.e-stats').innerHTML = `
      <div><b>${g.stats.battlesWon} of 3</b><span>folios won</span></div>
      <div><b>${st.kills}</b><span>foes struck down</span></div>
      <div><b>${st.lost}</b><span>of yours fallen</span></div>
      <div><b>${mins}:${String(secs).padStart(2, '0')}</b><span>time</span></div>`;
  }
}
