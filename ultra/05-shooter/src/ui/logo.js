// The title lettering: an angular stencil face drawn as SVG polygons, cut by stencil bridges,
// "CRUCIBLE" poured in molten metal, "COLD" frosted above it.

const NS = 'http://www.w3.org/2000/svg';

// Glyphs on a 10 x 14 grid (I is 3 wide). Each glyph: outline polygons (even-odd) and stencil cuts [x, y, w, h].
const G = {
  C: { w: 10, p: [[3, 0, 10, 0, 10, 3, 4.2, 3, 3, 4.2, 3, 9.8, 4.2, 11, 10, 11, 10, 14, 3, 14, 0, 11, 0, 3]], cut: [[5.6, -1, 0.8, 4.5], [5.6, 10.5, 0.8, 4.5]] },
  O: { w: 10, p: [[3, 0, 7, 0, 10, 3, 10, 11, 7, 14, 3, 14, 0, 11, 0, 3], [4.2, 3, 5.8, 3, 7, 4.2, 7, 9.8, 5.8, 11, 4.2, 11, 3, 9.8, 3, 4.2]], cut: [[4.6, -1, 0.8, 4.5], [4.6, 10.5, 0.8, 4.5]] },
  L: { w: 9, p: [[0, 0, 3, 0, 3, 11, 9, 11, 9, 14, 2, 14, 0, 12]], cut: [[-1, 9.8, 4.5, 0.8]] },
  D: { w: 10, p: [[0, 0, 7, 0, 10, 3, 10, 11, 7, 14, 0, 14], [3, 3, 6, 3, 7, 4, 7, 10, 6, 11, 3, 11]], cut: [[3, -1, 0.8, 4.5], [3, 10.5, 0.8, 4.5]] },
  R: { w: 10, p: [[0, 0, 7, 0, 10, 3, 10, 5.6, 8.4, 7.2, 10, 8.8, 10, 14, 7, 14, 7, 9.6, 6, 8.6, 3, 8.6, 3, 14, 0, 14], [3, 3, 6.4, 3, 7, 3.6, 7, 5, 6.4, 5.6, 3, 5.6]], cut: [[3, -1, 0.8, 4.5], [3, 5.2, 0.8, 3.8]] },
  U: { w: 10, p: [[0, 0, 3, 0, 3, 11, 7, 11, 7, 0, 10, 0, 10, 11, 7, 14, 3, 14, 0, 11]], cut: [[4.6, 10.5, 0.8, 4.5]] },
  I: { w: 3, p: [[0, 0, 3, 0, 3, 14, 0, 14]], cut: [[-1, 6.6, 5, 0.8]] },
  B: { w: 10, p: [[0, 0, 7, 0, 10, 3, 10, 5.6, 8.8, 7, 10, 8.4, 10, 11, 7, 14, 0, 14], [3, 3, 6.4, 3, 7, 3.6, 7, 5, 6.4, 5.6, 3, 5.6], [3, 8.4, 6.4, 8.4, 7, 9, 7, 10.4, 6.4, 11, 3, 11]], cut: [[3, -1, 0.8, 4.5], [3, 5.2, 0.8, 3.6], [3, 10.5, 0.8, 4.5]] },
  E: { w: 9.5, p: [[2, 0, 9.5, 0, 9.5, 3, 3, 3, 3, 5.6, 8, 5.6, 8, 8.4, 3, 8.4, 3, 11, 9.5, 11, 9.5, 14, 0, 14, 0, 2]], cut: [[3, -1, 0.8, 4.5], [3, 5.2, 0.8, 3.6], [3, 10.5, 0.8, 4.5]] },
};

function el(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}

function word(text, x0, y0, s, track) {
  // returns { d, cuts, width }
  let x = x0, d = '';
  const cuts = [];
  for (const ch of text) {
    const g = G[ch];
    for (const poly of g.p) {
      d += 'M';
      for (let i = 0; i < poly.length; i += 2) d += (x + poly[i] * s).toFixed(2) + ' ' + (y0 + poly[i + 1] * s).toFixed(2) + (i + 2 < poly.length ? ' L' : '');
      d += 'Z ';
    }
    for (const c of g.cut) cuts.push([x + c[0] * s, y0 + c[1] * s, c[2] * s, c[3] * s]);
    x += (g.w + track) * s;
  }
  return { d, cuts, width: x - x0 - track * s };
}

export function buildLogo() {
  const big = word('CRUCIBLE', 0, 0, 1, 2.2);
  const W = big.width;
  const sm = 0.5;
  const coldW = word('COLD', 0, 0, sm, 5).width;
  const cy = -14 * sm - 3.2;
  const cold = word('COLD', (W - coldW) / 2, cy, sm, 5);
  const pad = 3;
  const svg = el('svg', { viewBox: `${-pad} ${cy - pad} ${W + pad * 2} ${14 - cy + pad * 2 + 2}`, role: 'img', 'aria-label': 'Cold Crucible' });
  const defs = el('defs', {}, svg);
  const molten = el('linearGradient', { id: 'lgMolten', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  for (const [o, c] of [[0, '#fff1d6'], [0.28, '#ffb347'], [0.62, '#ff5a1f'], [1, '#7a1606']]) el('stop', { offset: o, 'stop-color': c }, molten);
  const frost = el('linearGradient', { id: 'lgFrost', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  for (const [o, c] of [[0, '#ffffff'], [0.45, '#a8dcff'], [1, '#3fa9ff']]) el('stop', { offset: o, 'stop-color': c }, frost);
  // a slow bright band of heat crawling across the letters
  const sheen = el('linearGradient', { id: 'lgSheen', x1: 0, y1: 0, x2: 1, y2: 0.25, gradientUnits: 'objectBoundingBox' }, defs);
  el('stop', { offset: 0, 'stop-color': '#fff1d6', 'stop-opacity': 0 }, sheen);
  const s1 = el('stop', { offset: 0.45, 'stop-color': '#fff1d6', 'stop-opacity': 0 }, sheen);
  const s2 = el('stop', { offset: 0.5, 'stop-color': '#ffffff', 'stop-opacity': 0.75 }, sheen);
  const s3 = el('stop', { offset: 0.55, 'stop-color': '#fff1d6', 'stop-opacity': 0 }, sheen);
  el('stop', { offset: 1, 'stop-color': '#fff1d6', 'stop-opacity': 0 }, sheen);
  for (const [st, base] of [[s1, -0.05], [s2, 0], [s3, 0.05]]) {
    el('animate', { attributeName: 'offset', values: `${-0.2 + base};${1.2 + base};${1.2 + base}`, keyTimes: '0;0.55;1', dur: '5s', repeatCount: 'indefinite' }, st);
  }
  // glow filters
  const fHot = el('filter', { id: 'fHot', x: '-20%', y: '-60%', width: '140%', height: '220%' }, defs);
  el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: 1.6, result: 'b' }, fHot);
  el('feColorMatrix', { in: 'b', type: 'matrix', values: '1 0 0 0 0.1  0 0.45 0 0 0  0 0 0.1 0 0  0 0 0 0.9 0', result: 'g' }, fHot);
  const m1 = el('feMerge', {}, fHot);
  el('feMergeNode', { in: 'g' }, m1); el('feMergeNode', { in: 'SourceGraphic' }, m1);
  const fCold = el('filter', { id: 'fCold', x: '-20%', y: '-80%', width: '140%', height: '260%' }, defs);
  el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: 0.9, result: 'b' }, fCold);
  el('feColorMatrix', { in: 'b', type: 'matrix', values: '0.2 0 0 0 0  0 0.6 0 0 0.05  0 0 1 0 0.1  0 0 0 0.8 0', result: 'g' }, fCold);
  const m2 = el('feMerge', {}, fCold);
  el('feMergeNode', { in: 'g' }, m2); el('feMergeNode', { in: 'SourceGraphic' }, m2);
  // stencil cuts as a mask
  const mask = el('mask', { id: 'mStencil', maskUnits: 'userSpaceOnUse', x: -pad, y: cy - pad, width: W + pad * 2, height: 40 }, defs);
  el('rect', { x: -pad, y: cy - pad, width: W + pad * 2, height: 40, fill: '#fff' }, mask);
  for (const c of [...big.cuts, ...cold.cuts]) el('rect', { x: c[0].toFixed(2), y: c[1].toFixed(2), width: c[2].toFixed(2), height: c[3].toFixed(2), fill: '#000' }, mask);
  // scored horizontal lines inside the big letters, like a cast surface
  const pat = el('pattern', { id: 'pScore', width: 4, height: 1.4, patternUnits: 'userSpaceOnUse' }, defs);
  el('rect', { x: 0, y: 1.1, width: 4, height: 0.12, fill: '#7a1606', opacity: 0.55 }, pat);

  const g = el('g', { mask: 'url(#mStencil)' }, svg);
  // shadow plate offset
  el('path', { d: big.d, 'fill-rule': 'evenodd', fill: '#0b1622', transform: 'translate(0.7 0.9)', opacity: 0.85 }, g);
  el('path', { d: big.d, 'fill-rule': 'evenodd', fill: 'url(#lgMolten)', filter: 'url(#fHot)' }, g);
  el('path', { d: big.d, 'fill-rule': 'evenodd', fill: 'url(#pScore)' }, g);
  el('path', { d: big.d, 'fill-rule': 'evenodd', fill: 'url(#lgSheen)' }, g);
  el('path', { d: big.d, 'fill-rule': 'evenodd', fill: 'none', stroke: '#fff1d6', 'stroke-width': 0.16, opacity: 0.6 }, g);
  el('path', { d: cold.d, 'fill-rule': 'evenodd', fill: '#0b1622', transform: 'translate(0.4 0.5)', opacity: 0.85 }, g);
  el('path', { d: cold.d, 'fill-rule': 'evenodd', fill: 'url(#lgFrost)', filter: 'url(#fCold)' }, g);
  // rules either side of COLD
  const ry = cy + 14 * sm / 2;
  const x0 = (W - coldW) / 2;
  el('rect', { x: 0, y: ry - 0.25, width: x0 - 3, height: 0.5, fill: '#3fa9ff', opacity: 0.7 }, svg);
  el('rect', { x: x0 + coldW + 3, y: ry - 0.25, width: W - (x0 + coldW + 3), height: 0.5, fill: '#3fa9ff', opacity: 0.7 }, svg);
  el('rect', { x: 0, y: ry - 1.2, width: 1.2, height: 2.4, fill: '#a8dcff' }, svg);
  el('rect', { x: W - 1.2, y: ry - 1.2, width: 1.2, height: 2.4, fill: '#a8dcff' }, svg);
  return svg;
}
