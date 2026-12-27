// Where everything sits, in CSS pixels, for any screen shape. Pure functions of size and state,
// shared by drawing, hit testing and the bot, so all three always agree.

import { clamp } from '../util/math.js';

export function computeLayout(W, H, safe) {
  safe = safe || { t: 0, r: 0, b: 0, l: 0 };
  const L = { W, H, safe };
  const aspect = W / H;
  L.mode = aspect < 0.85 ? 'portrait' : H < 560 ? 'wide' : 'desktop';
  const iw = W - safe.l - safe.r;
  const ih = H - safe.t - safe.b;
  const left = safe.l, top = safe.t, right = W - safe.r, bottom = H - safe.b;
  L.inner = { x: left, y: top, w: iw, h: ih };

  if (L.mode === 'portrait') {
    const u = clamp(Math.min(iw / 390, ih / 760), 0.8, 1.9);
    L.u = u;
    L.top = { x: left, y: top, w: iw, h: 50 };
    const slotW = Math.min(64 * u, (iw - 44) / 5.6), slotH = slotW * 1.72, gap = slotW * 0.14;
    L.lancet = lancet(W / 2, top + 58, slotW, slotH, gap);
    L.horizon = L.lancet.y + L.lancet.h + 34 * u;
    L.card = { w: Math.min(112 * u, iw * 0.3), h: 0 };
    L.card.h = L.card.w * 1.42;
    L.handTop = bottom - L.card.h * 0.95;
    L.handBase = bottom + 6;
    L.handX = [left + 6, right - 6];
    const rowY = L.handTop - 40 * u;
    L.orb = { x: left + 42 * u, y: rowY, r: 31 * u };
    L.endTurn = { x: right - 12 - 108 * u, y: rowY - 25 * u, w: 108 * u, h: 50 * u };
    L.plate = { x: L.orb.x + L.orb.r + 12, y: rowY - 15 * u, w: L.endTurn.x - (L.orb.x + L.orb.r + 12) - 12, h: 30 * u };
    L.drawPile = { x: left + 8, y: rowY - 96 * u, w: 46 * u, h: 46 * u };
    L.discardPile = { x: right - 8 - 46 * u, y: rowY - 96 * u, w: 46 * u, h: 46 * u };
    L.enemyArea = { x: left + 58 * u, y: L.horizon - 40 * u, w: iw - 116 * u, h: (rowY - 36 * u) - (L.horizon - 40 * u) };
    L.liftScale = 1.55;
  } else if (L.mode === 'wide') {
    const u = clamp(Math.min(iw / 780, ih / 380), 0.75, 1.6);
    L.u = u;
    const slotW = 50 * u, slotH = slotW * 1.66, gap = 7 * u;
    L.lancet = lancet(W / 2, top + 6, slotW, slotH, gap);
    L.top = { x: left, y: top, w: iw, h: 46 };
    L.horizon = L.lancet.y + L.lancet.h + 22 * u;
    L.card = { w: 86 * u, h: 86 * u * 1.42 };
    L.handTop = bottom - L.card.h * 0.72;
    L.handBase = bottom + 4;
    L.handX = [left + 150 * u, right - 150 * u];
    L.orb = { x: left + 56 * u, y: bottom - 46 * u, r: 32 * u };
    L.endTurn = { x: right - 12 - 112 * u, y: bottom - 72 * u, w: 112 * u, h: 50 * u };
    L.plate = { x: left + 10, y: bottom - 132 * u, w: 128 * u, h: 28 * u };
    L.drawPile = { x: left + 10, y: bottom - 190 * u, w: 46 * u, h: 46 * u };
    L.discardPile = { x: right - 10 - 46 * u, y: bottom - 132 * u, w: 46 * u, h: 46 * u };
    L.enemyArea = { x: left + 150 * u, y: L.horizon - 26 * u, w: iw - 300 * u, h: L.handTop - 4 - (L.horizon - 26 * u) };
    L.liftScale = 1.5;
  } else {
    const u = clamp(Math.min(iw / 1280, ih / 720), 0.6, 2.2);
    L.u = u;
    L.top = { x: left, y: top, w: iw, h: 52 };
    const slotW = 84 * u, slotH = slotW * 1.72, gap = 12 * u;
    L.lancet = lancet(W / 2, top + 60 * u, slotW, slotH, gap);
    L.horizon = L.lancet.y + L.lancet.h + 50 * u;
    L.card = { w: 146 * u, h: 146 * u * 1.42 };
    L.handTop = bottom - L.card.h * 0.86;
    L.handBase = bottom + 8;
    L.handX = [left + 250 * u, right - 250 * u];
    L.orb = { x: left + 120 * u, y: bottom - 92 * u, r: 46 * u };
    L.endTurn = { x: right - 40 * u - 150 * u, y: bottom - 120 * u, w: 150 * u, h: 58 * u };
    L.plate = { x: left + 30 * u, y: bottom - 210 * u, w: 210 * u, h: 32 * u };
    L.drawPile = { x: left + 30 * u, y: bottom - 64 * u, w: 52 * u, h: 52 * u };
    L.discardPile = { x: right - 30 * u - 52 * u, y: bottom - 64 * u, w: 52 * u, h: 52 * u };
    L.enemyArea = { x: left + 250 * u, y: L.horizon - 40 * u, w: iw - 500 * u, h: L.handTop - 10 - (L.horizon - 40 * u) };
    L.liftScale = 1.3;
  }
  // the play zone: anything above this line takes a dragged card
  L.playLine = L.handTop - (L.mode === 'portrait' ? 18 : 10) * L.u;
  return L;
}

function lancet(cx, y, sw, sh, gap) {
  const w = sw * 5 + gap * 4;
  const x = cx - w / 2;
  const slots = [];
  for (let i = 0; i < 5; i++) slots.push({ x: x + i * (sw + gap), y, w: sw, h: sh });
  return { x, y, w, h: sh, sw, sh, gap, slots };
}

// Hand card resting places for k cards.
export function handSlots(L, k) {
  const out = [];
  if (k <= 0) return out;
  const cw = L.card.w;
  const [x0, x1] = L.handX;
  const span = x1 - x0;
  const step = k > 1 ? Math.min(cw * 0.98, (span - cw) / (k - 1)) : 0;
  const total = cw + step * (k - 1);
  const start = (x0 + x1) / 2 - total / 2 + cw / 2;
  for (let i = 0; i < k; i++) {
    const off = k > 1 ? (i - (k - 1) / 2) / Math.max(1, (k - 1) / 2) : 0;
    const x = start + i * step;
    const y = L.handTop + L.card.h / 2 + off * off * 10 * L.u;
    out.push({ x, y, rot: off * 0.07, step });
  }
  return out;
}

// Which hand card is under (x, y)? Prefers the card whose center column is nearest, like a scrub.
export function handIndexAt(L, k, x, y, loose) {
  if (k <= 0) return -1;
  const slots = handSlots(L, k);
  if (!loose && y < L.handTop - 6) return -1;
  let best = -1, bd = 1e9;
  for (let i = 0; i < k; i++) {
    const s = slots[i];
    const half = L.card.w / 2;
    if (x < s.x - half - 4 || x > s.x + half + 4) continue;
    // later cards overlap earlier ones, so favour the right-most hit unless clearly nearer another center
    const d = Math.abs(x - (s.x + (i < k - 1 ? -s.step * 0.25 : 0)));
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

// Enemy figure rectangles for a list of display enemies (alive or dying).
export function enemyRects(L, list) {
  const n = list.length;
  const A = L.enemyArea;
  const out = [];
  if (!n) return out;
  const barH = 50 * L.u;
  const floorY = A.y + A.h - barH;
  const maxH = A.h - barH - 34 * L.u;
  const slotW = A.w / n;
  // in a narrow room three enemies stand staggered: the middle one a step back, so all three can be larger
  const stagger = n === 3 && L.mode === 'portrait';
  for (let i = 0; i < n; i++) {
    const e = list[i];
    const sz = e.def.size;
    const back = stagger && i === 1;
    let h = maxH * Math.min(1, sz[1] / 1.15) * (n >= 3 ? 0.92 : 1) * (back ? 0.9 : 1);
    let w = h * (sz[0] / sz[1]);
    const maxW = slotW * (stagger ? 1.22 : 0.96);
    if (w > maxW) { h *= maxW / w; w = maxW; }
    const minH = 60 * L.u;
    if (h < minH && n < 4) { w *= minH / h; h = minH; }
    const cx = A.x + slotW * (i + 0.5) + (stagger ? (i - 1) * -slotW * 0.04 : 0);
    const fy = floorY - (back ? 40 * L.u : 0);
    out.push({ x: cx - w / 2, y: fy - h, w, h, cx, floorY: fy });
  }
  return out;
}

export function inRect(r, x, y, pad = 0) {
  return x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;
}
