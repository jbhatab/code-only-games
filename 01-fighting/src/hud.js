// The HUD and menus on a 2D canvas over the painting. Letterforms are set in a system serif and
// then inked: blurred, thresholded against noise for ragged brush edges, streaked and given wet rims.
// Health bars are generated brush strokes; seals are carved procedurally.

import { FIGHTERS, PLAYABLE, STAGES } from './data.js';
import { clamp, lerp, easeOut, Rng } from './util.js';

const INK = [23, 19, 15];
const RED = [190, 58, 34];
const PAPER = [238, 228, 207];
const SERIF = '"Palatino Linotype", Palatino, "Book Antiqua", "Iowan Old Style", "Hoefler Text", Georgia, serif';

// cheap 2D value noise for baking letterforms
function hash(x, y) {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function blur(a, w, h, r) {
  const t = new Float32Array(a.length);
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = -r; x <= r; x++) s += a[y * w + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      t[y * w + x] = s / (2 * r + 1);
      s += a[y * w + clamp(x + r + 1, 0, w - 1)] - a[y * w + clamp(x - r, 0, w - 1)];
    }
  }
  const o = new Float32Array(a.length);
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += t[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      o[y * w + x] = s / (2 * r + 1);
      s += t[clamp(y + r + 1, 0, h - 1) * w + x] - t[clamp(y - r, 0, h - 1) * w + x];
    }
  }
  return o;
}

export class Hud {
  constructor(canvas) {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.cache = new Map();
    this.w = 1; this.h = 1; this.dpr = 1;
    this.ghost = [1, 1];
    this.am = 1;
    this.buttons = [];
    this.safe = { top: 0, bottom: 0, left: 0, right: 0 };
    this.touchMode = false;
    this.hintT = 0;
  }

  resize(w, h, dpr) {
    this.w = w; this.h = h; this.dpr = Math.min(2, dpr);
    this.c.width = Math.round(w * this.dpr); this.c.height = Math.round(h * this.dpr);
    this.c.style.width = w + 'px'; this.c.style.height = h + 'px';
  }

  // ---------------------------------------------------------------- baked ink
  inkText(text, px, o = {}) {
    const key = text + '|' + px + '|' + (o.color || 'ink') + '|' + (o.weight || 700) + '|' + (o.italic ? 1 : 0) + '|' + (o.spacing || 0) + '|' + (o.rough ?? 1);
    let c = this.cache.get(key);
    if (c) return c;
    const s = Math.max(1, Math.round(px * this.dpr));
    const font = `${o.italic ? 'italic ' : ''}${o.weight || 700} ${s}px ${SERIF}`;
    const m = document.createElement('canvas').getContext('2d');
    m.font = font;
    const sp = (o.spacing || 0) * s;
    let tw = 0;
    for (const ch of text) tw += m.measureText(ch).width + sp;
    tw -= sp;
    const pad = Math.ceil(s * 0.25);
    const W = Math.max(4, Math.ceil(tw + pad * 2)), H = Math.ceil(s * 1.45 + pad * 2);
    c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.font = font; g.textBaseline = 'middle'; g.fillStyle = '#000';
    let x = pad;
    for (const ch of text) { g.fillText(ch, x, H / 2); x += g.measureText(ch).width + sp; }
    const img = g.getImageData(0, 0, W, H);
    const d = img.data;
    const A = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) A[i] = d[i * 4 + 3] / 255;
    const rough = o.rough ?? 1;
    const B = blur(A, W, H, Math.max(1, Math.round(s * 0.035)));
    const col = o.color === 'red' ? RED : o.color === 'paper' ? PAPER : INK;
    const k1 = 6 / s, k2 = 22 / s;
    const seed = text.length * 13.1;
    for (let y = 0; y < H; y++) {
      for (let x2 = 0; x2 < W; x2++) {
        const i = y * W + x2;
        const b = B[i];
        if (b < 0.02) { d[i * 4 + 3] = 0; continue; }
        const n = vnoise(x2 * k1 + seed, y * k1) * 0.6 + vnoise(x2 * k2, y * k2 + seed) * 0.4;
        const thr = 0.5 + (n - 0.5) * 0.45 * rough;
        let a = clamp((b - thr + 0.12) / 0.24, 0, 1);
        // dry brush streaks run along a slanted grain
        const st = vnoise((x2 + y * 0.6) * 0.04 + seed, (y - x2 * 0.25) * (36 / s));
        a *= 0.78 + 0.26 * st;
        if (st < 0.22 && b < 0.85) a *= 0.35;
        // wet rim
        if (b > 0.3 && b < 0.62) a = Math.min(1, a * 1.12);
        d[i * 4] = col[0]; d[i * 4 + 1] = col[1]; d[i * 4 + 2] = col[2]; d[i * 4 + 3] = a * 245;
      }
    }
    g.putImageData(img, 0, 0);
    c.cw = W / this.dpr; c.ch = H / this.dpr;
    this.cache.set(key, c);
    if (this.cache.size > 160) this.cache.delete(this.cache.keys().next().value);
    return c;
  }

  // a horizontal brush stroke bitmap
  brushBar(w, h, seed, color = INK) {
    const key = 'bar|' + w + '|' + h + '|' + seed + '|' + color[0];
    let c = this.cache.get(key);
    if (c) return c;
    const W = Math.max(4, Math.round(w * this.dpr)), H = Math.max(4, Math.round(h * this.dpr));
    c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    const img = g.createImageData(W, H);
    const d = img.data;
    for (let x = 0; x < W; x++) {
      const t = x / W;
      const press = t < 0.04 ? 0.75 + t / 0.04 * 0.25 : t > 0.93 ? 1 - (t - 0.93) / 0.07 * 0.55 : 1;
      const half = (H / 2) * press * (0.84 + 0.16 * vnoise(x * 0.02 + seed, 1));
      for (let y = 0; y < H; y++) {
        const i = (y * W + x) * 4;
        const dy = Math.abs(y - H / 2 + (vnoise(x * 0.01, seed) - 0.5) * H * 0.12);
        const edge = half - dy + (vnoise(x * 0.25, y * 0.3 + seed) - 0.5) * H * 0.22;
        let a = clamp(edge / 1.5, 0, 1);
        const st = vnoise(x * 0.012 + seed, y * 0.9);
        a *= 0.72 + 0.34 * st;
        if (t > 0.6 && st < (t - 0.6) * 0.9) a *= 0.3;
        if (edge < 2.5 && edge > 0) a = Math.min(1, a * 1.25);
        d[i] = color[0]; d[i + 1] = color[1]; d[i + 2] = color[2]; d[i + 3] = a * 240;
      }
    }
    g.putImageData(img, 0, 0);
    this.cache.set(key, c);
    return c;
  }

  // a carved square seal
  seal(size, text, seed = 3) {
    const key = 'seal|' + size + '|' + text + '|' + seed;
    let c = this.cache.get(key);
    if (c) return c;
    const S = Math.round(size * this.dpr);
    c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    g.fillStyle = `rgb(${RED})`;
    g.fillRect(S * 0.06, S * 0.06, S * 0.88, S * 0.88);
    g.globalCompositeOperation = 'destination-out';
    g.strokeStyle = '#000';
    g.lineWidth = Math.max(1, S * 0.05);
    g.strokeRect(S * 0.15, S * 0.15, S * 0.7, S * 0.7);
    g.font = `700 ${Math.round(S * (text.length > 2 ? 0.26 : 0.42))}px ${SERIF}`;
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#000';
    if (text.length > 2) {
      const half = Math.ceil(text.length / 2);
      g.fillText(text.slice(0, half), S / 2, S * 0.38);
      g.fillText(text.slice(half), S / 2, S * 0.64);
    } else g.fillText(text, S / 2, S * 0.52);
    // worn stone: speckle the edges and the field
    const r = new Rng(seed * 101);
    for (let i = 0; i < S * 1.4; i++) {
      const edge = r.next() < 0.6;
      const x = edge ? (r.next() < 0.5 ? r.range(0, S * 0.12) : r.range(S * 0.88, S)) : r.range(0, S);
      const y = r.range(0, S);
      const rr = r.range(0.4, edge ? 2.6 : 1.3) * this.dpr;
      g.beginPath(); g.arc(edge && r.next() < 0.5 ? y : x, edge && r.next() < 0.5 ? x : y, rr, 0, 6.283); g.fill();
    }
    this.cache.set(key, c);
    return c;
  }

  put(img, x, y, ax = 0.5, ay = 0.5, alpha = 1, scale = 1) {
    if (!img) return;
    const w = (img.cw || img.width / this.dpr) * scale, h = (img.ch || img.height / this.dpr) * scale;
    const g = this.g;
    g.globalAlpha = alpha * this.am;
    g.drawImage(img, x - w * ax, y - h * ay, w, h);
    g.globalAlpha = 1;
  }

  text(t, x, y, px, o = {}) {
    const g = this.g;
    g.font = `${o.italic ? 'italic ' : ''}${o.weight || 600} ${px}px ${SERIF}`;
    g.textAlign = o.align || 'center'; g.textBaseline = 'middle';
    const col = o.color === 'red' ? RED : o.color === 'paper' ? PAPER : INK;
    g.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${(o.alpha ?? 1) * this.am})`;
    if (o.spacing) { try { g.letterSpacing = o.spacing + 'px'; } catch (e) { /* older engines */ } }
    g.fillText(t, x, y);
    if (o.spacing) { try { g.letterSpacing = '0px'; } catch (e) { /* ignored */ } }
  }

  // an enso ring, painted once into a small canvas and reused
  enso(x, y, r, alpha = 1, red = false, seed = 1, lw = 0.16) {
    const key = 'enso' + Math.round(r) + (red ? 'r' : 'k') + seed + '_' + lw + '_' + this.dpr;
    let c = this.cache.get(key);
    if (!c) {
      const R = Math.round(r);
      const size = Math.ceil((R * 2 + R * lw * 2 + 6) * this.dpr);
      c = document.createElement('canvas');
      c.width = c.height = size;
      const cg = c.getContext('2d');
      cg.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      const keep = this.g;
      this.g = cg;
      this.ensoRaw(size / this.dpr / 2, size / this.dpr / 2, R, 1, red, seed, lw);
      this.g = keep;
      c.cw = size / this.dpr; c.ch = size / this.dpr;
      this.cache.set(key, c);
      if (this.cache.size > 160) this.cache.delete(this.cache.keys().next().value);
    }
    this.put(c, x, y, 0.5, 0.5, alpha);
  }

  ensoRaw(x, y, r, alpha = 1, red = false, seed = 1, lw = 0.16) {
    const g = this.g;
    const col = red ? RED : INK;
    const n = 56;
    const start = -1.9 + seed * 0.3;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const a0 = start + t * 5.9, a1 = start + (t + 1 / n) * 5.9 + 0.02;
      const press = Math.sin(Math.min(1, t * 1.1 + 0.1) * Math.PI * 0.95) * (1 - t * 0.55);
      const w = r * lw * (0.35 + press);
      const wob = 1 + (vnoise(t * 7 + seed, seed) - 0.5) * 0.06;
      g.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${alpha * (0.62 + 0.38 * vnoise(t * 19, seed + 2)) * (t > 0.8 ? 1 - (t - 0.8) * 2.5 : 1)})`;
      g.lineWidth = w;
      g.lineCap = 'round';
      g.beginPath();
      g.arc(x, y, r * wob, a0, a1);
      g.stroke();
    }
  }

  // ---------------------------------------------------------------- frame
  draw(game, view, input, dt) {
    const g = this.g;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.w, this.h);
    this.buttons.length = 0;
    this.touchMode = input.lastKind === 'touch' || (input.lastKind === 'none' && view.phone);
    if (game.phase === 'title') this.drawTitle(game, view);
    else if (game.phase === 'play') {
      if (game.sub === 'ladder') this.drawLadder(game);
      else this.drawFight(game, view, input, dt);
    } else this.drawOver(game, view);
    this.drawTouches(input);
  }

  // ---------------------------------------------------------------- title
  drawTitle(game, view) {
    const w = this.w, h = this.h, st = this.safe.top;
    const portrait = w / h < 0.9;
    const short = h < 520;
    const tsize = Math.round(Math.min(w * (portrait ? 0.14 : 0.1), 104, h * 0.15));
    const title = this.inkText('Last Stroke', tsize, { spacing: 0.02 });
    const ty = st + (portrait ? h * 0.11 : h * 0.13);
    const sealS = Math.round(tsize * 0.5);
    // the title and its seal are centred together, so the seal never leaves the sheet
    const tx = w / 2 - sealS * 0.4;
    this.put(title, tx, ty);
    this.put(this.seal(sealS, 'INK', 7), Math.min(w - sealS - 6, tx + title.cw / 2 + sealS * 0.12), ty - tsize * 0.2, 0, 0.5, 0.95);
    this.text('two warriors of living ink, one sheet of paper', w / 2, ty + tsize * 0.62, Math.max(13, Math.round(tsize * 0.2)), { italic: true, weight: 400, alpha: 0.75 });
    // names under each fighter
    for (const f of game.titleF) {
      const [sx] = view.toScreen(f.x, 0);
      const [, gy] = view.toScreen(0, -0.05);
      const sel = f.id === game.pick;
      const nm = this.inkText(f.def.name, sel ? 26 : 21, { color: 'ink' });
      this.put(nm, sx, gy + 22, 0.5, 0.5, sel ? 1 : 0.62);
      if (sel) {
        const bar = this.brushBar(Math.round(nm.cw * 0.9), 5, 4, RED);
        this.g.drawImage(bar, sx - nm.cw * 0.45, gy + 36, nm.cw * 0.9, 5);
      }
      if (!short || sel) this.text(f.def.title, sx, gy + 50, 13, { italic: true, weight: 400, alpha: sel ? 0.85 : 0.5 });
      const [, top] = view.toScreen(0, 2.6);
      this.buttons.push({ x: sx - Math.min(w / 6, 110), y: top, w: Math.min(w / 3, 220), h: gy + 60 - top, act: 'pick:' + f.id });
    }
    const def = FIGHTERS[game.pick];
    const [, gy] = view.toScreen(0, -0.05);
    if (!short) this.text(def.blurb, w / 2, gy + 78, 14, { weight: 400, alpha: 0.8 });
    // begin
    const by = h * game.startAt;
    const br = Math.min(46, h * 0.07);
    this.enso(w / 2, by, br, 0.95, false, 2);
    this.put(this.inkText('Begin', 22), w / 2, by + 1);
    this.buttons.push({ x: w / 2 - br * 1.6, y: by - br * 1.3, w: br * 3.2, h: br * 2.6, act: 'start' });
    // controls and best
    const cy = Math.min(h - this.safe.bottom - 16, by + br + (portrait ? 34 : 26));
    const line = this.touchMode ? 'left thumb: hold to guard, drag to move   right thumb: tap, swipe' : 'A D move   S guard   J light   K heavy   L special   I throw';
    this.text(line, w / 2, cy, 13, { weight: 400, alpha: 0.7 });
    if (game.best > 0) this.text('best ' + game.best, w - 16 - this.safe.right, st + 18, 13, { align: 'right', weight: 400, alpha: 0.7 });
    // sound toggle
    const sx = 16 + this.safe.left, sy = st + 8;
    this.drawSpeaker(sx + 14, sy + 14, game.audio.muted);
    this.buttons.push({ x: sx - 6, y: sy - 6, w: 48, h: 48, act: 'mute' });
  }

  drawSpeaker(x, y, muted) {
    const g = this.g;
    g.fillStyle = `rgba(${INK},0.8)`;
    g.beginPath(); g.moveTo(x - 9, y - 4); g.lineTo(x - 4, y - 4); g.lineTo(x + 2, y - 9); g.lineTo(x + 2, y + 9); g.lineTo(x - 4, y + 4); g.lineTo(x - 9, y + 4); g.closePath(); g.fill();
    g.strokeStyle = `rgba(${muted ? RED : INK},0.8)`; g.lineWidth = 2;
    if (muted) { g.beginPath(); g.moveTo(x + 6, y - 5); g.lineTo(x + 14, y + 5); g.moveTo(x + 14, y - 5); g.lineTo(x + 6, y + 5); g.stroke(); }
    else { g.beginPath(); g.arc(x + 3, y, 6, -0.9, 0.9); g.stroke(); g.beginPath(); g.arc(x + 3, y, 11, -0.9, 0.9); g.stroke(); }
  }

  // ---------------------------------------------------------------- ladder
  drawLadder(game) {
    const w = this.w, h = this.h;
    const u = clamp(game.subT / 30, 0, 1);
    const g = this.g;
    const cx = w / 2;
    // a soft pool of bare paper behind the list keeps it clear of the scenery
    const rg = g.createRadialGradient(cx, h * 0.45, 10, cx, h * 0.45, Math.max(w, h) * 0.55);
    rg.addColorStop(0, `rgba(${PAPER},${0.82 * u})`); rg.addColorStop(0.55, `rgba(${PAPER},${0.6 * u})`); rg.addColorStop(1, `rgba(${PAPER},0)`);
    g.fillStyle = rg; g.fillRect(0, 0, w, h);
    const top = h * 0.2;
    const step = Math.min(h * 0.2, 120);
    const head = this.inkText(game.fight === 2 ? 'The Rival' : 'Duel ' + ['One', 'Two', 'Three'][game.fight], Math.min(54, w * 0.12));
    this.put(head, cx, top - step * 0.25, 0.5, 0.5, u);
    for (let i = 0; i < 3; i++) {
      const id = game.ladder[i];
      const y = top + step * (i + 0.7);
      const done = i < game.fight, cur = i === game.fight;
      const a = (cur ? 1 : 0.55) * u;
      const name = this.inkText(FIGHTERS[id].name, cur ? 34 : 24);
      this.put(name, cx + 8, y, 0, 0.5, a);
      const sub = i === 2 ? 'the rival' : STAGES[i].name;
      this.text(cur ? STAGES[i].name : sub, cx + 10, y + (cur ? 26 : 20), 13, { align: 'left', italic: true, weight: 400, alpha: a * 0.85 });
      const ss = cur ? 44 : 32;
      if (done) this.put(this.seal(ss, 'WON', i + 2), cx - 14, y, 1, 0.5, u);
      else this.enso(cx - 14 - ss / 2, y, ss * 0.42, a, cur && i === 2, i + 1, 0.14);
      if (cur && i === 2 && game.subT > 40) {
        const k = easeOut(clamp((game.subT - 40) / 20, 0, 1));
        this.put(this.seal(ss, 'II', 9), cx - 14 - ss / 2, y, 0.5, 0.5, k, 1.4 - 0.4 * k);
      }
    }
    const me = FIGHTERS[game.pick];
    this.text('you are ' + me.name, cx, top + step * 3.45, 14, { italic: true, weight: 400, alpha: 0.7 * u });
  }

  // ---------------------------------------------------------------- fight
  drawFight(game, view, input, dt) {
    const m = game.match;
    if (!m) return;
    const w = this.w, h = this.h, st = this.safe.top;
    const [A, B] = m.f;
    // during the last stroke the bars fade so the painting stands alone
    const hudA = m.phase === 'finish' ? clamp(1 - (m.pt - 20) / 30, 0, 1) : m.phase === 'done' ? 0 : 1;
    const g0 = this.g;
    if (hudA <= 0) { this.drawFinish(game, m); return; }
    this.am = hudA;
    // a pale wash behind the top bar keeps it readable over any scenery
    const grad = g0.createLinearGradient(0, 0, 0, st + 96);
    grad.addColorStop(0, `rgba(${PAPER},0.78)`); grad.addColorStop(0.6, `rgba(${PAPER},0.5)`); grad.addColorStop(1, `rgba(${PAPER},0)`);
    g0.globalAlpha = hudA; g0.fillStyle = grad; g0.fillRect(0, 0, w, st + 96); g0.globalAlpha = 1;
    const barW = Math.round(Math.min(w * 0.38, 400));
    const barH = Math.round(clamp(h * 0.024, 13, 20));
    const gap = w / 2 - barW - Math.min(46, w * 0.09);
    const y = st + 34;
    for (let i = 0; i < 2; i++) {
      const p = m.f[i];
      const frac = clamp(p.hp / p.maxHp, 0, 1);
      this.ghost[i] = this.ghost[i] < frac ? frac : lerp(this.ghost[i], frac, p.state === 'hit' || p.state === 'fall' ? 0.01 : 0.06);
      const left = i === 0;
      const x0 = left ? Math.max(gap, 12 + this.safe.left) : w - Math.max(gap, 12 + this.safe.right) - barW;
      const bg = this.brushBar(barW, barH, 11 + i, INK);
      const red = this.brushBar(barW, barH, 11 + i, RED);
      const g = this.g;
      // faint full stroke
      g.globalAlpha = 0.14 * hudA; g.drawImage(bg, x0, y, barW, barH); g.globalAlpha = 1;
      const clip = (f0, f1, img, a) => {
        const sx0 = left ? f0 : 1 - f1, sx1 = left ? f1 : 1 - f0;
        if (sx1 <= sx0) return;
        g.globalAlpha = a * hudA;
        g.drawImage(img, sx0 * img.width, 0, (sx1 - sx0) * img.width, img.height, x0 + sx0 * barW, y, (sx1 - sx0) * barW, barH);
        g.globalAlpha = 1;
      };
      clip(frac, this.ghost[i], red, 0.9);
      clip(0, frac, bg, 1);
      // name, rounds, meter
      const nm = this.inkText(p.def.name + (p.form === 2 ? ' Unbound' : ''), 17);
      this.put(nm, left ? x0 : x0 + barW, y - 12, left ? 0 : 1, 0.5);
      for (let k = 0; k < 2; k++) {
        const sx = left ? x0 + barW - 14 - k * 16 : x0 + 14 + k * 16;
        const won = m.rounds[i] > k;
        if (won) this.put(this.seal(13, '', k + i * 2), sx, y + barH + 11, 0.5, 0.5);
        else { g.strokeStyle = `rgba(${INK},0.45)`; g.lineWidth = 1.2; g.strokeRect(sx - 5, y + barH + 6, 10, 10); }
      }
      // ink meter: two pools
      for (let k = 0; k < 2; k++) {
        const fill = clamp((p.meter - k * 50) / 50, 0, 1);
        const mx = left ? x0 + 8 + k * 22 : x0 + barW - 8 - k * 22;
        const my = y + barH + 12;
        g.beginPath(); g.arc(mx, my, 6.5, 0, 6.283);
        g.strokeStyle = `rgba(${INK},0.4)`; g.lineWidth = 1.2; g.stroke();
        if (fill > 0) {
          g.beginPath(); g.arc(mx, my, 6.5 * Math.sqrt(fill), 0, 6.283);
          g.fillStyle = `rgba(${INK},${fill >= 1 ? 0.95 : 0.45})`; g.fill();
        }
      }
    }
    // timer
    const secs = Math.ceil(Math.max(0, m.timer) / 60);
    const tx = w / 2, ty = y + barH / 2 + 2;
    this.enso(tx, ty, 21, 0.55, secs <= 10 && m.phase === 'fight', 5, 0.12);
    this.put(this.inkText(String(secs), 22, { rough: 0.6 }), tx, ty + 1);
    this.am = 1;
    // the computer has read you
    if (game.whisper) {
      const a = clamp(game.whisper.t * 3, 0, 1) * clamp((3.2 - game.whisper.t) * 2, 0, 1);
      const tw = this.inkText(game.whisper.text, 16, { italic: true, weight: 500, rough: 0.7 });
      const wx = w - Math.max(gap, 12 + this.safe.right), wy = y + barH + 34;
      this.put(tw, wx, wy, 1, 0.5, a);
      this.drawEye(wx - tw.cw - 14, wy, a);
    }
    // popups
    for (const p of game.popups) {
      const [sx, sy0] = view.toScreen(p.x, p.y);
      const sy = Math.max(sy0, st + 108);
      const a = 1 - clamp((p.t - 0.5) / 0.4, 0, 1);
      const img = this.inkText(p.text, p.red ? 24 : 18, { color: p.red ? 'red' : 'ink', rough: 0.7 });
      this.put(img, sx, sy - p.t * 30, 0.5, 0.5, a, 0.9 + easeOut(clamp(p.t * 6, 0, 1)) * 0.1);
    }
    // big words
    for (const msg of game.msgs) {
      if (!msg.text) continue;
      const k = msg.t / msg.life;
      const a = clamp(k * 6, 0, 1) * clamp((1 - k) * 4, 0, 1);
      const size = Math.round(Math.min(w * (w / h < 0.9 ? 0.14 : 0.09), 84, h * 0.13));
      const img = this.inkText(msg.text, size, { spacing: 0.03 });
      const L = view.layout();
      const cy = L.portrait ? L.top + (L.bottom - L.top) * 0.3 : Math.max(this.safe.top + 96 + size * 0.5, h * 0.25);
      this.put(img, w / 2, cy, 0.5, 0.5, a, 1.08 - 0.08 * easeOut(clamp(k * 4, 0, 1)));
    }
    // finishing stroke: name and seal
    if (m.phase === 'finish' || (m.phase === 'done')) this.drawFinish(game, m);
    if (this.touchMode) this.drawHints(game, input, dt);
    else this.drawKeyHints(game, dt);
  }

  // keyboard players get one quiet line of keys through the first duel
  drawKeyHints(game, dt) {
    if (game.fight > 0 || !game.match) return;
    this.keyHintT = (this.keyHintT || 0) + dt;
    const a = 0.75 * clamp(1 - (this.keyHintT - 30) / 3, 0, 1);
    if (a <= 0) return;
    const y = this.h - this.safe.bottom - 22;
    const g = this.g;
    const grad = g.createLinearGradient(0, y - 50, 0, this.h);
    grad.addColorStop(0, `rgba(${PAPER},0)`); grad.addColorStop(0.45, `rgba(${PAPER},${0.7 * a})`); grad.addColorStop(1, `rgba(${PAPER},${0.7 * a})`);
    g.fillStyle = grad; g.fillRect(0, y - 50, this.w, this.h - y + 50);
    this.text('A D move    S guard    J light    K heavy    L special    I throw', this.w / 2, y - 22, 14, { weight: 500, alpha: a });
    this.text('guard just as a blow lands to parry, then strike back', this.w / 2, y, 14, { italic: true, weight: 400, alpha: a });
  }

  drawEye(x, y, a) {
    const g = this.g;
    g.globalAlpha = a;
    g.strokeStyle = `rgb(${INK})`; g.lineWidth = 1.6;
    g.beginPath(); g.moveTo(x - 9, y); g.quadraticCurveTo(x, y - 7, x + 9, y); g.quadraticCurveTo(x, y + 7, x - 9, y); g.stroke();
    g.fillStyle = `rgb(${RED})`; g.beginPath(); g.arc(x, y, 2.6, 0, 6.283); g.fill();
    g.globalAlpha = 1;
  }

  drawFinish(game, m) {
    const fz = m.finish;
    if (!fz) return;
    const t = m.phase === 'done' ? 300 : m.pt;
    const w = this.w, h = this.h;
    const win = m.f[fz.winner];
    const portrait = w / h < 0.9;
    // the name is signed on the floor below the painting, the seal pressed beside it
    const nm = this.inkText(win.def.name, Math.round(Math.min(w * 0.13, 72)), { spacing: 0.04 });
    const s = Math.round(Math.min(w, h) * (portrait ? 0.16 : 0.13));
    // portrait: on the floor below the fighters; landscape: where the bars were, above the painting
    const y = portrait ? h * 0.72 : this.safe.top + Math.max(54, h * 0.11);
    const x = w / 2 - (portrait ? 0 : s * 0.45);
    if (t > 60) {
      const k = clamp((t - 60) / 25, 0, 1);
      this.put(nm, x, y, 0.5, 0.5, k);
      this.text(fz.winner === 0 ? 'the last stroke is yours' : 'the last stroke is theirs', x, y + nm.ch * 0.58, 15, { italic: true, weight: 400, alpha: k * 0.8 });
    }
    if (t > 95) {
      const k = easeOut(clamp((t - 95) / 10, 0, 1));
      const sx = portrait ? w / 2 + nm.cw * 0.5 + s * 0.2 : x + nm.cw * 0.5 + s * 0.7;
      const sy = portrait ? y - nm.ch * 0.9 : y - s * 0.05;
      if (!this.sealSound && t < 110) { this.sealSound = true; game.audio.sfx('seal'); }
      this.put(this.seal(s, 'LAST', 5), Math.min(w - s * 0.6, sx), sy, 0.5, 0.5, Math.min(1, k * 1.2), 1.5 - 0.5 * k);
    } else this.sealSound = false;
  }

  drawHints(game, input, dt) {
    const m = game.match;
    if (!m) return;
    const w = this.w, h = this.h;
    const portrait = w / h < 0.9;
    const by = h - this.safe.bottom - (portrait ? h * 0.16 : 58);
    if (game.fight === 0) this.hintT += dt;
    const fade = game.fight > 0 ? 0 : clamp(1 - (this.hintT - 26) / 3, 0, 1);
    if (fade <= 0) {
      // after the lesson, two faint marks keep the thumbs' places: a ring for the stance, a dot of ink for the brush
      if (!portrait) return;
      const lx = w * 0.25, rx = w * 0.75;
      this.enso(lx, by, 26, 0.16, false, 3, 0.1);
      this.enso(rx, by, 26, 0.16, true, 6, 0.1);
      return;
    }
    const used = input.used;
    const a = 0.62 * fade;
    // left: the stance
    const lx = portrait ? w * 0.25 : w * 0.13 + this.safe.left;
    this.enso(lx, by, 26, a * 0.8, false, 3, 0.1);
    this.text('hold: guard', lx, by - 46, 14, { alpha: a });
    this.text('drag: move', lx, by + 46, 14, { alpha: a });
    this.text('touch as a blow lands: parry', lx, by - 70, 13, { italic: true, weight: 400, alpha: a * 0.9 });
    this.arrow(lx - 40, by, -1, a); this.arrow(lx + 40, by, 1, a);
    // right: the brush
    const rx = portrait ? w * 0.75 : w * 0.87 - this.safe.right;
    this.text('swipe up: special', rx, by - 46, 14, { alpha: a * (used.swipeU ? 0.5 : 1) });
    this.text('tap: cut', rx, by - 16, 14, { alpha: a });
    this.text('swipe down: heavy', rx, by + 14, 14, { alpha: a * (used.swipeF ? 0.5 : 1) });
    this.text('swipe back: throw', rx, by + 44, 14, { alpha: a * (used.swipeB ? 0.5 : 1) });
  }

  arrow(x, y, d, a) {
    const g = this.g;
    g.strokeStyle = `rgba(${INK},${a})`; g.lineWidth = 2;
    g.beginPath(); g.moveTo(x - d * 8, y); g.lineTo(x + d * 8, y); g.moveTo(x + d * 2, y - 6); g.lineTo(x + d * 8, y); g.lineTo(x + d * 2, y + 6); g.stroke();
  }

  // ---------------------------------------------------------------- over
  drawOver(game, view) {
    const w = this.w, h = this.h;
    const r = game.result || { won: false };
    const k = clamp(game.subT / 40, 0, 1);
    const g = this.g;
    const portrait = w / h < 0.9;
    // a paper card so the words read over the painting
    const cw = Math.min(w * 0.86, 460), ch = Math.min(h * (portrait ? 0.42 : 0.62), 330);
    const cx = w / 2, cy = portrait ? h * 0.5 : h * 0.5;
    g.globalAlpha = 0.94 * k;
    g.fillStyle = `rgb(${PAPER})`;
    g.beginPath();
    const x0 = cx - cw / 2, y0 = cy - ch / 2 - (portrait ? 20 : 10);
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      g.lineTo(x0 + cw * t, y0 + (vnoise(t * 12, 3) - 0.5) * 8);
    }
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      g.lineTo(x0 + cw + (vnoise(t * 12, 5) - 0.5) * 8, y0 + ch * t);
    }
    for (let i = 0; i <= 40; i++) {
      const t = 1 - i / 40;
      g.lineTo(x0 + cw * t, y0 + ch + (vnoise(t * 12, 7) - 0.5) * 8);
    }
    for (let i = 0; i <= 40; i++) {
      const t = 1 - i / 40;
      g.lineTo(x0 + (vnoise(t * 12, 9) - 0.5) * 8, y0 + ch * t);
    }
    g.fill();
    g.globalAlpha = 1;
    const title = r.won ? 'The Painting is Finished' : 'Felled by ' + FIGHTERS[r.opponent || 'hollow'].name;
    const ts = Math.round(Math.min(cw * 0.1, 40));
    this.put(this.inkText(title, ts, { color: r.won ? 'ink' : 'ink' }), cx, y0 + ch * 0.15, 0.5, 0.5, k);
    const sc = this.inkText(String(game.score), Math.round(ts * 1.4), { color: 'red' });
    this.put(sc, cx, y0 + ch * 0.36, 0.5, 0.5, k);
    this.text(r.newBest ? 'a new best' : 'best ' + game.best, cx, y0 + ch * 0.36 + sc.ch * 0.48, 13, { italic: true, weight: 400, alpha: 0.75 * k });
    const T = game.totals || {};
    const line = `${T.hits || 0} hits   ${T.parries || 0} parries   ${T.counters || 0} counters   ${T.throws || 0} throws`;
    this.text(line, cx, y0 + ch * 0.58, 14, { weight: 400, alpha: 0.85 * k });
    const sub = r.won ? 'Hollow is painted over. The sheet keeps every stain.' : (r.fight === 2 ? 'The rival still stands. Try again.' : 'Duel ' + (r.fight + 1) + ' of 3. Try again.');
    this.text(sub, cx, y0 + ch * 0.68, 13, { italic: true, weight: 400, alpha: 0.75 * k });
    // buttons: again sits where the title's begin sits, so one tap restarts
    const by = h * game.startAt;
    const br = Math.min(42, h * 0.07);
    this.enso(cx, by, br, k, true, 4);
    this.put(this.inkText('Again', 21), cx, by + 1, 0.5, 0.5, k);
    this.buttons.push({ x: cx - br * 1.6, y: by - br * 1.3, w: br * 3.2, h: br * 2.6, act: 'again' });
    const fx = cx + Math.min(cw * 0.36, 150), fy = by;
    this.text('warriors', fx, fy - 3, 15, { alpha: 0.85 * k });
    const ul = this.brushBar(64, 4, 8, INK);
    g.globalAlpha = 0.6 * k; g.drawImage(ul, fx - 32, fy + 9, 64, 4); g.globalAlpha = 1;
    this.buttons.push({ x: fx - 50, y: fy - 26, w: 100, h: 52, act: 'title' });
  }

  // ---------------------------------------------------------------- touches
  drawTouches(input) {
    const g = this.g;
    for (const r of input.rings) {
      const k = r.t / 0.5;
      g.strokeStyle = r.guard ? `rgba(${INK},${0.5 * (1 - k)})` : `rgba(${INK},${0.55 * (1 - k)})`;
      g.lineWidth = 3 * (1 - k) + 1;
      g.beginPath(); g.arc(r.x, r.y, 14 + k * 26, 0, 6.283); g.stroke();
    }
    for (const t of input.trails) {
      const p = t.pts;
      const n = p.length / 2;
      if (n < 2) continue;
      const fade = t.live ? 1 : 1 - t.t / 0.45;
      for (let i = 1; i < n; i++) {
        const u = i / n;
        g.strokeStyle = `rgba(${INK},${0.6 * fade * u})`;
        g.lineWidth = 2 + 10 * u * fade;
        g.lineCap = 'round';
        g.beginPath(); g.moveTo(p[i * 2 - 2], p[i * 2 - 1]); g.lineTo(p[i * 2], p[i * 2 + 1]); g.stroke();
      }
    }
    if (input.touchL) {
      const t = input.touchL;
      g.strokeStyle = `rgba(${INK},0.35)`; g.lineWidth = 2;
      g.beginPath(); g.arc(t.ax, t.y0, 30, 0, 6.283); g.stroke();
      g.fillStyle = `rgba(${INK},0.35)`;
      g.beginPath(); g.arc(t.x, t.y0, 12, 0, 6.283); g.fill();
    }
  }

  hit(x, y) {
    for (let i = this.buttons.length - 1; i >= 0; i--) {
      const b = this.buttons[i];
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return b.act;
    }
    return null;
  }
}
