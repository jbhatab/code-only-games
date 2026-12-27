// Inline SVG icons for materials, upgrades, buttons and species.
const S = (body, vb = '0 0 24 24') => `<svg viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICON = {
  scrap: S('<path d="M3.5 15.5 9 6.5l10.5 2.5-2 8.5L3.5 15.5Z" fill="rgba(201,211,214,0.25)" stroke="#c9d3d6"/><circle cx="9" cy="10" r="0.9" fill="#c9d3d6"/><circle cx="15.5" cy="11.5" r="0.9" fill="#c9d3d6"/><path d="M8 15l3-4" stroke="#f0b13c"/>'),
  kelp: S('<path d="M12 21c-1-6 0-11 5-17-1 6-2 10-5 17Z" fill="rgba(200,214,106,0.3)" stroke="#c8d66a"/><path d="M12 21c-2-4-5-6-8-7 3 0 6 1 8 3" stroke="#c8d66a"/><circle cx="13.5" cy="12" r="1.4" fill="#d8c450" stroke="none"/>'),
  shell: S('<path d="M12 20 4 10c2-4 5-6 8-6s6 2 8 6l-8 10Z" fill="rgba(242,184,160,0.3)" stroke="#f2b8a0"/><path d="M12 20V5M12 20 7.5 7M12 20l4.5-13M12 20 4.8 10.5M12 20l7.2-9.5" stroke="#f2b8a0" stroke-width="1"/>'),
  glow: S('<path d="M12 4c3 4 5 7 5 10a5 5 0 0 1-10 0c0-3 2-6 5-10Z" fill="rgba(111,247,255,0.35)" stroke="#6ff7ff"/><circle cx="10.5" cy="14" r="1.6" fill="#e8fbff" stroke="none"/>'),
  nodule: S('<path d="M6 9l5-4 6 2 3 6-4 6-7 0-4-5 1-5Z" fill="rgba(180,156,255,0.3)" stroke="#b49cff"/><path d="M11 5l1 7 5 1M12 12l-5 2M12 12l1 7" stroke="#b49cff" stroke-width="1"/>'),
  fins: S('<path d="M8 3v8l-4 9h7l1-9V3" stroke="#ffd23f"/><path d="M16 3v8l4 9h-7" stroke="#ffd23f"/>'),
  tank: S('<rect x="6" y="6" width="5" height="15" rx="2.5" stroke="#6ff7ff"/><rect x="13" y="6" width="5" height="15" rx="2.5" stroke="#6ff7ff"/><path d="M8.5 6V3.5h7V6" stroke="#6ff7ff"/>'),
  shell_up: S('<circle cx="12" cy="11" r="7" stroke="#ffe6a0"/><path d="M8 11a4 4 0 0 1 8 0v2H8v-2Z" fill="rgba(255,230,160,0.25)" stroke="#ffe6a0"/><path d="M5 20h14" stroke="#ffe6a0"/><path d="M12 2v2M3 11h2M19 11h2" stroke="#ffe6a0"/>'),
  sonar: S('<circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M7.5 7.5a6.4 6.4 0 0 0 0 9M16.5 7.5a6.4 6.4 0 0 1 0 9M4.5 4.5a10.6 10.6 0 0 0 0 15M19.5 4.5a10.6 10.6 0 0 1 0 15"/>'),
  lamp: S('<path d="M4 9h5l2-3h2v12h-2l-2-3H4V9Z"/><path d="M16 8l5-2M16 12h5M16 16l5 2" stroke="#ffe6a0"/>'),
  jet: S('<path d="M4 7l6 5-6 5M11 7l6 5-6 5"/><path d="M19 9v6"/>'),
  weave: S('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="M12 3v18M4 7.5l16 9M20 7.5l-16 9" stroke-width="1"/>'),
  flare: S('<path d="M7 20l8-12" stroke-width="2.6" stroke="#ff7a4a"/><path d="M16 7l1-3M17.5 8.5l3-1M15.5 4.5l-.5-2.5M18.5 5.5l2-2" stroke="#ffd27a"/>'),
  craft: S('<path d="M14.5 6.5a3.5 3.5 0 0 0-4.6 4.4L4 16.8 7.2 20l5.9-5.9a3.5 3.5 0 0 0 4.4-4.6l-2.2 2.2-2.4-.6-.6-2.4 2.2-2.2Z"/>'),
  scan: S('<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/><circle cx="12" cy="12" r="3.2"/><path d="M12 6.5v1.5M12 16v1.5M6.5 12H8M16 12h1.5" stroke-width="1.2"/>'),
  air: S('<circle cx="9" cy="14" r="4" stroke="#bff8ff"/><circle cx="15" cy="7.5" r="2.6" stroke="#bff8ff"/><circle cx="17" cy="15" r="1.6" stroke="#bff8ff"/>'),
  lantern: S('<circle cx="12" cy="12" r="4" fill="#ffe6a0" stroke="#ffe6a0"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2 2M16.4 16.4l2 2M5.6 18.4l2-2M16.4 7.6l2-2" stroke="#ffe6a0"/>'),
  species: S('<path d="M3 12c3-4 8-6 12-4l5-3-1 7 1 7-5-3c-4 2-9 0-12-4Z" fill="rgba(111,247,255,0.15)"/><circle cx="8" cy="11" r="1" fill="currentColor"/>'),
};
ICON.shell1 = ICON.shell_up; ICON.shell2 = ICON.shell_up; ICON.shell3 = ICON.shell_up;

const F = (d, extra = '') => `<svg viewBox="0 0 48 24" fill="rgba(111,247,255,0.18)" stroke="#6ff7ff" stroke-width="1.4" stroke-linejoin="round">${d}${extra}</svg>`;
export const SPECIES_ICON = [
  F('<path d="M6 12c6-6 18-7 26-2l8-5-2 7 2 7-8-5c-8 5-20 4-26-2Z"/><circle cx="12" cy="11" r="1.2" fill="#6ff7ff"/><path d="M12 13h18" stroke="#ffe6a0"/>'),
  F('<path d="M2 12l8-2c8-2 18-2 26 0l8-5-2 7 2 7-8-5c-8 2-18 2-26 0L2 12Z"/><path d="M20 9l3-4 4 4"/>'),
  F('<path d="M24 22V10c0-4 3-6 5-5" stroke-width="2.2"/><path d="M14 22V12c0-3 2-5 4-4" stroke-width="2.2"/><path d="M34 22V14c0-3 2-4 3-3" stroke-width="2.2"/><path d="M4 22h40"/>'),
  F('<path d="M6 13c6-6 12-8 18-8s12 2 18 8c-6 3-12 4-18 4S12 16 6 13Z"/><path d="M24 17v6"/>'),
  F('<circle cx="22" cy="12" r="8"/><path d="M30 12l6-4v8l-6-4ZM16 5l-2-2M22 3.5V1M28 5l2-2M16 19l-2 2M22 20.5V23M28 19l2 2"/><circle cx="18" cy="10" r="1.2" fill="#6ff7ff"/>'),
  F('<path d="M24 8c-6 0-14 2-21 6 7 0 13 1 18 3h6c5-2 11-3 18-3-7-4-15-6-21-6Z"/><path d="M24 17v6"/>'),
  F('<path d="M12 12a12 9 0 0 1 24 0Z"/><path d="M14 12c0 5-2 8-1 11M20 12c0 4 1 7 0 11M28 12c0 4-1 7 0 11M34 12c0 5 2 8 1 11"/>'),
  F('<path d="M8 12c4-7 14-9 22-6l8-3-1 9 1 9-8-3c-8 3-18 1-22-6Z"/><path d="M14 16h14" stroke="#7ff2ff" stroke-dasharray="2 2"/>'),
  F('<path d="M2 12c6-4 10 4 16 0s10-4 16 0 8 2 12 0c-4 3-8 4-12 2s-10 4-16 2-10-2-16-4Z"/><circle cx="6" cy="11" r="1" fill="#ff8a5a"/>'),
  F('<circle cx="6" cy="12" r="2.4"/><circle cx="13" cy="12" r="2.4"/><circle cx="20" cy="12" r="2.4"/><circle cx="27" cy="12" r="2.4"/><circle cx="34" cy="12" r="2.4"/><circle cx="41" cy="12" r="2.4"/>'),
  F('<path d="M2 12c4-6 14-8 26-6 6 1 12 4 18 6-6 2-12 5-18 6-12 2-22 0-26-6Z"/><circle cx="8" cy="11" r="1.2" fill="#ffe6a0"/><path d="M14 9h2M20 8h2M26 8h2M32 9h2" stroke="#7ff2ff"/>'),
  F('<path d="M8 16c0-7 6-11 14-11 6 0 12 4 14 8l8-3-2 6 2 6-8-3c-2 3-7 5-12 5-9 0-16-3-16-8Z"/><path d="M14 6c0-4 4-5 6-3" /><circle cx="20" cy="3" r="1.6" fill="#ffe6a0"/><path d="M8 16l3 2 3-2 3 2 3-2" stroke="#e8fbff"/>'),
  F('<path d="M8 16c2-7 8-10 16-10s14 3 16 10H8Z"/><path d="M12 16l-3 5M18 16l-2 5M24 16v5M30 16l2 5M36 16l3 5M14 11h20" />'),
];
