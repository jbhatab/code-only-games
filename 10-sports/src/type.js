// Letterforms: system fonts pushed through canvas into a print treatment (offset second
// color, thick ink stroke, halftone inside the letters). Used for the words that slam
// onto the court and for the title logo.

export const PHRASES = [
  'SLAM!', 'POSTERIZED', 'HEAT CHECK', 'BUCKET', 'SWISH', 'SPLASH', 'FROM DEEP', 'KISSED IN', 'PURE',
  'REJECTED', 'PICKED', 'ANKLES!', 'HEATED', 'SHOT CLOCK', 'TURNOVER', 'CLEAR IT', 'FIRST TO 11',
  'BLOCK LIT', 'LIGHTS OUT', 'GAME POINT',
];

export const FONT_STACK = "Impact, Haettenschweiler, 'Arial Narrow Bold', 'Franklin Gothic Heavy', 'Helvetica Neue', 'Arial Black', sans-serif";

import * as THREE from 'three';

export function makeAtlas() {
  const W = 1024, RH = 112;
  const rows = PHRASES.length;
  const c = document.createElement('canvas');
  c.width = W; c.height = RH * rows;
  const g = c.getContext('2d');
  const index = {}, widths = [];
  PHRASES.forEach((p, i) => {
    index[p] = i;
    const y0 = (rows - 1 - i) * RH; // texture v goes up, canvas y goes down
    g.save();
    g.font = `900 ${Math.round(RH * 0.78)}px ${FONT_STACK}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    let w = g.measureText(p).width;
    const maxW = W - 60;
    const sx = Math.min(1, maxW / w);
    g.translate(W / 2, y0 + RH / 2 + 2);
    g.scale(sx, 1);
    g.transform(1, 0, -0.12, 1, 0, 0);
    g.lineJoin = 'round';
    // offset second color
    g.fillStyle = '#0000ff';
    g.fillText(p, 7, 5);
    // ink
    g.strokeStyle = '#000000';
    g.lineWidth = 14;
    g.strokeText(p, 0, 0);
    // fill
    g.fillStyle = '#00ff00';
    g.fillText(p, 0, 0);
    // halftone in the lower part of the letters
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = '#008c00';
    const cell = 7;
    for (let yy = -RH / 2; yy < RH / 2; yy += cell) {
      const f = (yy + RH / 2) / RH;
      const r = Math.max(0, (f - 0.45) * 1.6) * cell * 0.62;
      if (r < 0.4) continue;
      for (let xx = -W / 2; xx < W / 2; xx += cell) {
        g.beginPath();
        g.arc(xx + ((yy / cell) % 2 ? cell / 2 : 0), yy, r, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.restore();
    widths.push(Math.min(1, (w * sx + 40) / W));
  });
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return { texture, rows, index, widths, rowAspect: RH / W };
}

// the title logo, drawn into a canvas the HUD shows
export function drawLogo(canvas, w, h) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);
  g.clearRect(0, 0, w, h);
  const lines = [['LIGHT', 0.46], ['THE BLOCK', 0.42]];
  let y = h * 0.06;
  const ink = '#1b1530';
  for (let li = 0; li < lines.length; li++) {
    const [txt, frac] = lines[li];
    const size = h * frac;
    g.save();
    g.font = `900 ${size}px ${FONT_STACK}`;
    g.textAlign = 'center';
    g.textBaseline = 'top';
    const tw = g.measureText(txt).width;
    const sx = Math.min(1.25, (w * 0.96) / tw);
    g.translate(w / 2, y);
    g.scale(sx, 1);
    g.transform(1, 0, -0.14, 1, 0, 0);
    g.lineJoin = 'round';
    // offset print in coral, then magenta
    g.fillStyle = '#b83b7e';
    g.fillText(txt, size * 0.09, size * 0.08);
    g.fillStyle = '#f2545b';
    g.fillText(txt, size * 0.05, size * 0.045);
    g.strokeStyle = ink;
    g.lineWidth = Math.max(4, size * 0.07);
    g.strokeText(txt, 0, 0);
    const grad = g.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, '#fff1d6');
    grad.addColorStop(0.55, '#ffd23f');
    grad.addColorStop(1, '#ff7a2f');
    g.fillStyle = grad;
    g.fillText(txt, 0, 0);
    // halftone
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = 'rgba(242,84,91,0.85)';
    const cell = Math.max(4, size / 14);
    for (let yy = 0; yy < size; yy += cell) {
      const f = yy / size;
      const r = Math.max(0, (f - 0.5) * 1.9) * cell * 0.6;
      if (r < 0.3) continue;
      for (let xx = -tw; xx < tw; xx += cell) {
        g.beginPath();
        g.arc(xx + ((yy / cell) % 2 ? cell / 2 : 0), yy, r, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.restore();
    y += size * 0.98;
  }
}
