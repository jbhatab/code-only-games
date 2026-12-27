// Little hand drawn icons as inline SVG strings, soft and lumpy like the clay world.

const wob = (cx, cy, r, n, amp, seed) => {
  let d = '';
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = r * (1 + amp * Math.sin(a * 3 + seed) + amp * 0.6 * Math.cos(a * 5 + seed * 2));
    const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
    d += (i ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2);
  }
  return d + 'Z';
};

let gid = 0;
function grad(c1, c2) {
  const id = 'g' + (gid++);
  return [id, `<radialGradient id="${id}" cx="38%" cy="32%" r="75%"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></radialGradient>`];
}

export function icon(kind) {
  switch (kind) {
    case 'gold': case 'dark': {
      const [g1, d1] = kind === 'gold' ? grad('#ffd27a', '#d98a22') : grad('#a8653a', '#4a2412');
      const [g2, d2] = grad('#f4ece0', '#c9bda9');
      return `<svg viewBox="0 0 32 32"><defs>${d1}${d2}</defs>
        <path d="M3 13 Q16 34 29 13 Z" fill="url(#${g2})" stroke="#3a4f8a" stroke-width="1.6" stroke-linejoin="round"/>
        <ellipse cx="16" cy="13" rx="13" ry="4.2" fill="url(#${g1})" stroke="#3a4f8a" stroke-width="1.6"/>
        <path d="M9 12.5 q3 -2 6 0 t6 0" stroke="#fff3c4" stroke-width="1" fill="none" opacity=".7"/>
        <path d="M11 7 q-2 -3 0 -5 M16 7 q-2 -3 0 -5 M21 7 q-2 -3 0 -5" stroke="#fff" stroke-width="1.3" fill="none" stroke-linecap="round" opacity=".75"/></svg>`;
    }
    case 'egg': {
      const [g, d] = grad('#ffffff', '#ead9bd');
      const [y, dy] = grad('#ffc04a', '#e07a10');
      return `<svg viewBox="0 0 32 32"><defs>${d}${dy}</defs>
        <path d="${wob(16, 17, 12, 28, 0.03, 1)}" fill="url(#${g})" stroke="#c9b48e" stroke-width="1"/>
        <path d="${wob(16, 17.5, 6.6, 24, 0.05, 2)}" fill="url(#${y})"/>
        <ellipse cx="13.6" cy="14.6" rx="2" ry="1.3" fill="#fff" opacity=".8"/></svg>`;
    }
    case 'scallion': {
      const ring = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#86c34e" stroke="#3f7a22" stroke-width="1.4"/><circle cx="${x}" cy="${y}" r="${r * 0.45}" fill="#d6f0a8"/>`;
      return `<svg viewBox="0 0 32 32">${ring(11, 12, 6)}${ring(21.5, 13, 5.5)}${ring(15.5, 22, 6)}</svg>`;
    }
    case 'pork': {
      const [g, d] = grad('#f0b48a', '#b56a3e');
      return `<svg viewBox="0 0 32 32"><defs>${d}</defs>
        <path d="${wob(16, 16, 13, 30, 0.035, 3)}" fill="#7a3d1e"/>
        <path d="${wob(16, 16, 10.5, 30, 0.035, 4)}" fill="url(#${g})"/>
        <path d="M16 16 m-1 0 a2 2 0 1 1 3 1 a4.5 4.5 0 1 1 -7 -3 a7 7 0 1 1 11 5" stroke="#f8dcc4" stroke-width="1.5" fill="none" opacity=".85"/></svg>`;
    }
    case 'fishcake': {
      let teeth = '';
      for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; teeth += (i ? 'L' : 'M') + (16 + Math.cos(a) * 13.5).toFixed(1) + ' ' + (16 + Math.sin(a) * 13.5).toFixed(1) + 'L' + (16 + Math.cos(a + 0.2) * 12).toFixed(1) + ' ' + (16 + Math.sin(a + 0.2) * 12).toFixed(1); }
      return `<svg viewBox="0 0 32 32"><path d="${teeth}Z" fill="#fbf6ee" stroke="#d8cbb8" stroke-width="1"/>
        <path d="M16 16 m0 -1.5 a1.5 1.5 0 1 1 -1.6 1.8 a3.6 3.6 0 1 1 4.6 2.8 a6 6 0 1 1 -8.6 -6.4" stroke="#ef7f9b" stroke-width="2.3" fill="none" stroke-linecap="round"/></svg>`;
    }
    case 'nori':
      return `<svg viewBox="0 0 32 32"><path d="M8 4 L25 5.5 L24 28 L7 27 Z" fill="#263a2c" stroke="#13201a" stroke-width="1.2" stroke-linejoin="round"/>
        <path d="M10 9 L22 10 M10 15 L22 15.6 M9.6 21 L21.6 21.6" stroke="#3f5c45" stroke-width="1.2" opacity=".9"/></svg>`;
    case 'chili': {
      const [g, d] = grad('#ff7a4a', '#b8200c');
      return `<svg viewBox="0 0 32 32"><defs>${d}</defs>
        <path d="M16 3 C 21 11, 26 16, 26 21 A 10 10 0 0 1 6 21 C 6 16, 11 11, 16 3 Z" fill="url(#${g})" stroke="#7d1606" stroke-width="1.2"/>
        <ellipse cx="12.5" cy="19" rx="2.2" ry="3.2" fill="#ffd0b0" opacity=".7"/></svg>`;
    }
    case 'noodles':
      return `<svg viewBox="0 0 32 32"><path d="M5 12 q4 6 0 12 M10 10 q4 7 0 14 M15 9 q4 8 0 16 M20 10 q4 7 0 14 M25 11 q4 6 0 12" stroke="#f3d88a" stroke-width="2.6" fill="none" stroke-linecap="round"/></svg>`;
    case 'coin':
      return `<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" fill="#f2c14e" stroke="#a8741a" stroke-width="2"/><circle cx="16" cy="16" r="7" fill="none" stroke="#c9922a" stroke-width="1.6"/><rect x="13.5" y="13.5" width="5" height="5" rx="1" fill="#a8741a"/></svg>`;
    case 'lantern': case 'lanternOff': {
      const on = kind === 'lantern';
      const [g, d] = on ? grad('#ffe2a0', '#e2502c') : grad('#6a5560', '#2e2430');
      return `<svg viewBox="0 0 32 32"><defs>${d}</defs><rect x="13" y="2" width="6" height="3" rx="1" fill="#2a1d18"/>
        <path d="${wob(16, 16.5, 10.5, 26, 0.02, 1)}" fill="url(#${g})" stroke="${on ? '#8c2a16' : '#241a22'}" stroke-width="1.2"/>
        <path d="M9 12 Q16 10 23 12 M7.5 17 Q16 15 24.5 17 M9 22 Q16 20 23 22" stroke="${on ? '#b8401e' : '#3a2e36'}" stroke-width="1" fill="none"/>
        <rect x="13" y="27" width="6" height="3" rx="1" fill="#2a1d18"/></svg>`;
    }
    case 'basket':
      return `<svg viewBox="0 0 32 32"><path d="M7 9 L25 9 L23 26 Q16 29 9 26 Z" fill="#c9a36a" stroke="#6a4a24" stroke-width="1.5"/><path d="M8 14 L24 14 M8.5 19 L23.5 19 M12 9 L12.6 27 M16 9 L16 28 M20 9 L19.4 27" stroke="#7a5a30" stroke-width="1"/><path d="M16 9 L16 3" stroke="#4a2f22" stroke-width="2.2" stroke-linecap="round"/></svg>`;
    case 'ladle':
      return `<svg viewBox="0 0 32 32"><path d="M24 3 L15 18" stroke="#8a5a3b" stroke-width="3" stroke-linecap="round"/><path d="M6 17 Q16 15 22 18 Q20 28 13 28 Q6 27 6 17 Z" fill="#b9bcc4" stroke="#5c6270" stroke-width="1.5"/><path d="M8 19 Q15 18 20 20" stroke="#e8a73c" stroke-width="2" fill="none"/><path d="M8 13 L22 13" stroke="#e0b050" stroke-width="1.4" stroke-dasharray="2 2"/></svg>`;
    case 'knife':
      return `<svg viewBox="0 0 32 32"><path d="M4 22 L22 7 Q27 5 26 10 L9 26 Z" fill="#d8dde6" stroke="#5c6270" stroke-width="1.4"/><path d="M20 12 L28 4" stroke="#4a2f22" stroke-width="4" stroke-linecap="round"/><path d="M6 24 L20 11" stroke="#fff" stroke-width="1" opacity=".8"/></svg>`;
    case 'bowl':
      return `<svg viewBox="0 0 32 32"><path d="M3 13 Q16 34 29 13 Z" fill="#efe6d6" stroke="#3a4f8a" stroke-width="1.8"/><ellipse cx="16" cy="13" rx="13" ry="4" fill="#d9cbb3" stroke="#3a4f8a" stroke-width="1.8"/><path d="M24 4 L24 10 M21 7 L27 7" stroke="#f2c14e" stroke-width="2.4" stroke-linecap="round"/></svg>`;
    case 'tea':
      return `<svg viewBox="0 0 32 32"><path d="M6 12 L24 12 L22 26 Q15 29 8 26 Z" fill="#7fae8a" stroke="#2f5a3a" stroke-width="1.5"/><path d="M24 15 Q30 16 26 22" stroke="#2f5a3a" stroke-width="2" fill="none"/><path d="M11 9 q-2 -3 0 -6 M16 9 q-2 -3 0 -6" stroke="#fff" stroke-width="1.3" fill="none" opacity=".8"/></svg>`;
    case 'lid':
      return `<svg viewBox="0 0 32 32"><ellipse cx="16" cy="20" rx="13" ry="6" fill="#5a4a40" stroke="#2a1d18" stroke-width="1.5"/><ellipse cx="16" cy="18" rx="12" ry="4.5" fill="#7a6658"/><rect x="13" y="10" width="6" height="7" rx="2" fill="#2a1d18"/></svg>`;
    case 'radio':
      return `<svg viewBox="0 0 32 32"><rect x="4" y="11" width="24" height="16" rx="4" fill="#c8402c" stroke="#6a1d12" stroke-width="1.5"/><circle cx="12" cy="19" r="4.5" fill="#f3e3c8" stroke="#6a1d12"/><rect x="19" y="15" width="6" height="2" rx="1" fill="#f3e3c8"/><rect x="19" y="20" width="6" height="2" rx="1" fill="#f3e3c8"/><path d="M8 11 L20 4" stroke="#2a1d18" stroke-width="1.6"/><path d="M27 6 q2 2 0 4 M29 4 q3 4 0 8" stroke="#f2c14e" stroke-width="1.4" fill="none"/></svg>`;
    case 'bell':
      return `<svg viewBox="0 0 32 32"><path d="M8 22 Q8 9 16 8 Q24 9 24 22 Z" fill="#f2c14e" stroke="#8a5a10" stroke-width="1.5"/><rect x="6" y="21" width="20" height="3.5" rx="1.7" fill="#d9a02a" stroke="#8a5a10"/><circle cx="16" cy="27" r="2.3" fill="#8a5a10"/><path d="M16 8 L16 5" stroke="#8a5a10" stroke-width="2"/></svg>`;
    case 'stir':
      return `<svg viewBox="0 0 32 32"><path d="M16 5 A11 11 0 1 1 5.6 12.5" stroke="#fff3e0" stroke-width="3.4" fill="none" stroke-linecap="round"/><path d="M2 9 L6 14 L11 10" stroke="#fff3e0" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    case 'cat':
      return `<svg viewBox="0 0 32 32"><path d="${wob(16, 18, 10, 24, 0.03, 2)}" fill="#e8a35a"/><path d="M8 12 L9 3 L15 9 Z M24 12 L23 3 L17 9 Z" fill="#e8a35a"/><circle cx="12.5" cy="17" r="1.6" fill="#2a1d18"/><circle cx="19.5" cy="17" r="1.6" fill="#2a1d18"/><path d="M14.5 21 q1.5 1.5 3 0" stroke="#2a1d18" stroke-width="1.2" fill="none"/></svg>`;
    case 'sound': case 'mute':
      return `<svg viewBox="0 0 32 32"><path d="M5 12 L11 12 L18 6 L18 26 L11 20 L5 20 Z" fill="#fff3e0"/>${kind === 'sound' ? '<path d="M22 11 q4 5 0 10 M25 7 q7 9 0 18" stroke="#fff3e0" stroke-width="2.4" fill="none" stroke-linecap="round"/>' : '<path d="M22 11 L29 21 M29 11 L22 21" stroke="#fff3e0" stroke-width="2.6" stroke-linecap="round"/>'}</svg>`;
    case 'hand':
      return `<svg viewBox="0 0 64 64"><g fill="#f4cfa8" stroke="#8c5a3a" stroke-width="2.4" stroke-linejoin="round">
        <path d="M22 30 L22 9 Q22 4 26.5 4 Q31 4 31 9 L31 26 L31 22 Q31 18 35 18 Q39 18 39 22 L39 27 Q39 23.5 43 23.5 Q47 23.5 47 27.5 L47 31 Q47 28 50.5 28 Q54 28 54 32 L54 44 Q54 58 40 60 L32 60 Q22 60 17 50 L10 38 Q8 34 11.5 32.5 Q15 31 18 35 L22 41 Z"/></g>
        <path d="M24.5 7 q2 -1.5 4 0" stroke="#fff" stroke-width="1.6" fill="none" opacity=".7"/></svg>`;
  }
  return '';
}
