// Shape helpers for stained glass designs. Everything works in a 200 x 200 "art space";
// the caller sets a transform that maps it into the target box.

export class Pen {
  constructor(design) {
    this.d = design;
    this.g = design.g;
  }
  get p() { return this.d.paint; }
  fill(path, color, opts) {
    this.g.fillStyle = this.d.P(color, opts);
    this.g.fill(path, 'evenodd');
    return this;
  }
  // a "lead line" drawn directly (any non-index color becomes a seam)
  lead(path, width = 2) {
    this.g.save();
    this.g.strokeStyle = '#000';
    this.g.lineWidth = width;
    this.g.stroke(path);
    this.g.restore();
  }
  paint(path, width = 2, alpha = 0.85) {
    const p = this.p;
    p.save();
    p.globalAlpha = alpha;
    p.strokeStyle = '#000';
    p.lineWidth = width;
    p.lineCap = 'round';
    p.lineJoin = 'round';
    p.stroke(path);
    p.restore();
  }
  paintFill(path, alpha = 0.7) {
    const p = this.p;
    p.save();
    p.globalAlpha = alpha;
    p.fillStyle = '#000';
    p.fill(path);
    p.restore();
  }
  bg(color, opts) { return this.fill(rect(-400, -400, 1000, 1000), color, opts); }
}

export function rect(x, y, w, h) { const p = new Path2D(); p.rect(x, y, w, h); return p; }
export function circle(x, y, r) { const p = new Path2D(); p.arc(x, y, r, 0, Math.PI * 2); p.closePath(); return p; }
export function ring(x, y, r1, r2) { const p = new Path2D(); p.arc(x, y, r2, 0, Math.PI * 2); p.closePath(); p.arc(x, y, r1, 0, Math.PI * 2, true); p.closePath(); return p; }
export function ellipse(x, y, rx, ry, rot = 0) { const p = new Path2D(); p.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2); p.closePath(); return p; }
export function poly(pts) {
  const p = new Path2D();
  p.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) p.lineTo(pts[i], pts[i + 1]);
  p.closePath();
  return p;
}
export function line(pts) {
  const p = new Path2D();
  p.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) p.lineTo(pts[i], pts[i + 1]);
  return p;
}
export function svg(d) { return new Path2D(d); }

// rotate/translate a list of points
export function xf(pts, cx, cy, ang, s = 1) {
  const c = Math.cos(ang), sn = Math.sin(ang);
  const out = [];
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i] * s, y = pts[i + 1] * s;
    out.push(cx + x * c - y * sn, cy + x * sn + y * c);
  }
  return out;
}

// pointed leaf from (x,y) along angle, length L, half width W
export function leaf(x, y, L, W, ang) {
  const p = new Path2D();
  const c = Math.cos(ang), s = Math.sin(ang);
  const P = (u, v) => [x + u * c - v * s, y + u * s + v * c];
  const a = P(0, 0), b = P(L, 0);
  const c1 = P(L * 0.3, -W * 1.3), c2 = P(L * 0.75, -W * 0.9);
  const c3 = P(L * 0.75, W * 0.9), c4 = P(L * 0.3, W * 1.3);
  p.moveTo(a[0], a[1]);
  p.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], b[0], b[1]);
  p.bezierCurveTo(c3[0], c3[1], c4[0], c4[1], a[0], a[1]);
  p.closePath();
  return p;
}
export function leafVein(x, y, L, ang) {
  const c = Math.cos(ang), s = Math.sin(ang);
  const p = new Path2D();
  p.moveTo(x, y);
  p.lineTo(x + L * 0.92 * c, y + L * 0.92 * s);
  for (let k = 1; k <= 3; k++) {
    const u = L * (0.22 * k);
    const bx = x + u * c, by = y + u * s;
    const side = L * 0.16;
    p.moveTo(bx, by); p.lineTo(bx + (u * 0.25 + side) * c - side * s, by + (u * 0.25 + side) * s + side * c);
    p.moveTo(bx, by); p.lineTo(bx + (u * 0.25 + side) * c + side * s, by + (u * 0.25 + side) * s - side * c);
  }
  return p;
}

// n-pointed star
export function star(x, y, r1, r2, n, rot = -Math.PI / 2) {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 ? r2 : r1;
    const a = rot + (i * Math.PI) / n;
    pts.push(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  return poly(pts);
}
export function sparkle(x, y, r) { return star(x, y, r, r * 0.28, 4); }

// wedges of a sunburst between radius r1 and r2
export function wedge(cx, cy, r1, r2, a0, a1) {
  const p = new Path2D();
  p.arc(cx, cy, r2, a0, a1);
  p.arc(cx, cy, r1, a1, a0, true);
  p.closePath();
  return p;
}

// petal shape for flowers and rosettes
export function petal(cx, cy, r0, r1, ang, width) {
  const c = Math.cos(ang), s = Math.sin(ang);
  const P = (u, v) => [cx + u * c - v * s, cy + u * s + v * c];
  const a = P(r0, 0), b = P(r1, 0);
  const c1 = P(r0 + (r1 - r0) * 0.3, -width), c2 = P(r1, -width * 0.6);
  const c3 = P(r1, width * 0.6), c4 = P(r0 + (r1 - r0) * 0.3, width);
  const p = new Path2D();
  p.moveTo(a[0], a[1]);
  p.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], b[0], b[1]);
  p.bezierCurveTo(c3[0], c3[1], c4[0], c4[1], a[0], a[1]);
  p.closePath();
  return p;
}

// a blade from hilt (x0,y0) to tip (x1,y1)
export function blade(x0, y0, x1, y1, w) {
  const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy);
  const nx = -dy / L, ny = dx / L;
  return poly([x0 + nx * w, y0 + ny * w, x0 + dx * 0.82 + nx * w * 0.9, y0 + dy * 0.82 + ny * w * 0.9, x1, y1,
    x0 + dx * 0.82 - nx * w * 0.9, y0 + dy * 0.82 - ny * w * 0.9, x0 - nx * w, y0 - ny * w]);
}
export function bar(x0, y0, x1, y1, w) {
  const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy);
  const nx = (-dy / L) * w, ny = (dx / L) * w;
  return poly([x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny]);
}

// flame tongue rising from (x,y)
export function flame(x, y, w, h, lean = 0) {
  const p = new Path2D();
  p.moveTo(x - w, y);
  p.bezierCurveTo(x - w * 1.1, y - h * 0.45, x - w * 0.2 + lean * 0.3, y - h * 0.55, x + lean, y - h);
  p.bezierCurveTo(x + w * 0.35 + lean * 0.4, y - h * 0.6, x + w * 1.2, y - h * 0.4, x + w, y);
  p.quadraticCurveTo(x, y + w * 0.5, x - w, y);
  p.closePath();
  return p;
}

// wavy band between y0 and y1 across [x0,x1]
export function waveBand(x0, x1, y0, y1, amp, freq, phase) {
  const p = new Path2D();
  const steps = 24;
  p.moveTo(x0, y0 + Math.sin(phase) * amp);
  for (let i = 1; i <= steps; i++) { const x = x0 + ((x1 - x0) * i) / steps; p.lineTo(x, y0 + Math.sin(phase + (x - x0) * freq) * amp); }
  for (let i = steps; i >= 0; i--) { const x = x0 + ((x1 - x0) * i) / steps; p.lineTo(x, y1 + Math.sin(phase + 1.3 + (x - x0) * freq) * amp); }
  p.closePath();
  return p;
}

export function hills(x0, x1, base, peaks) {
  const p = new Path2D();
  p.moveTo(x0, 400);
  p.lineTo(x0, base);
  for (const [x, y] of peaks) p.lineTo(x, y);
  p.lineTo(x1, base);
  p.lineTo(x1, 400);
  p.closePath();
  return p;
}

export function roundHills(x0, x1, y, bumps) {
  const p = new Path2D();
  p.moveTo(x0, 400);
  p.lineTo(x0, y);
  const step = (x1 - x0) / bumps.length;
  for (let i = 0; i < bumps.length; i++) {
    const xa = x0 + step * i, xb = xa + step;
    p.quadraticCurveTo((xa + xb) / 2, y - bumps[i], xb, y);
  }
  p.lineTo(x1, 400);
  p.closePath();
  return p;
}

// vine: a curve with leaves along it; returns {stem, leaves:[path]}
export function vine(pts, width, leafEvery, leafLen) {
  const stem = new Path2D();
  const leaves = [];
  // thick stem as polygon offset
  const left = [], right = [];
  for (let i = 0; i < pts.length; i += 2) {
    const i0 = Math.max(0, i - 2), i1 = Math.min(pts.length - 2, i + 2);
    const dx = pts[i1] - pts[i0], dy = pts[i1 + 1] - pts[i0 + 1];
    const L = Math.hypot(dx, dy) || 1;
    const t = 1 - (i / pts.length) * 0.6;
    left.push(pts[i] - (dy / L) * width * t, pts[i + 1] + (dx / L) * width * t);
    right.push(pts[i] + (dy / L) * width * t, pts[i + 1] - (dx / L) * width * t);
    if (i > 0 && (i / 2) % leafEvery === 0) {
      const side = (i / 2 / leafEvery) % 2 ? 1 : -1;
      const ang = Math.atan2(dy, dx) + side * 1.0;
      leaves.push({ x: pts[i], y: pts[i + 1], ang, len: leafLen * (0.8 + 0.4 * ((i * 7) % 5) / 5) });
    }
  }
  stem.moveTo(left[0], left[1]);
  for (let i = 2; i < left.length; i += 2) stem.lineTo(left[i], left[i + 1]);
  for (let i = right.length - 2; i >= 0; i -= 2) stem.lineTo(right[i], right[i + 1]);
  stem.closePath();
  return { stem, leaves };
}

export function archPath(x, y, w, h, spring) {
  // pointed (equilateral-ish) arch: straight sides from bottom to spring line, two arcs meeting at the apex
  const p = new Path2D();
  const sy = y + spring;
  p.moveTo(x, y + h);
  p.lineTo(x, sy);
  p.quadraticCurveTo(x, y + spring * 0.25, x + w / 2, y);
  p.quadraticCurveTo(x + w, y + spring * 0.25, x + w, sy);
  p.lineTo(x + w, y + h);
  p.closePath();
  return p;
}

export function roundRect(x, y, w, h, r) {
  const p = new Path2D();
  p.moveTo(x + r, y);
  p.lineTo(x + w - r, y); p.quadraticCurveTo(x + w, y, x + w, y + r);
  p.lineTo(x + w, y + h - r); p.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  p.lineTo(x + r, y + h); p.quadraticCurveTo(x, y + h, x, y + h - r);
  p.lineTo(x, y + r); p.quadraticCurveTo(x, y, x + r, y);
  p.closePath();
  return p;
}
