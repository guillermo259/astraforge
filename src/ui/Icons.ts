import type { BuildingType } from '../core/Types.ts';

const S = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';

export const ICONS = {
  arrow: `<svg ${S}><path d="M4 12h16m-7-7 7 7-7 7"/></svg>`,
  book: `<svg ${S}><path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5Q17 3 12 6v14"/></svg>`,
  settings: `<svg ${S}><path d="M3 7h3m5 0h10M3 17h10m5 0h3"/><circle cx="8.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/></svg>`,
  plus: `<svg ${S}><path d="M12 4v16M4 12h16"/></svg>`,
  target: `<svg ${S}><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/></svg>`,
  factory: `<svg ${S}><path d="M3 21V10l6-4v5l6-4v5l2-9h3l1 18ZM7 16h1m4 0h1m4 0h1"/></svg>`,
  rails: `<svg ${S}><path d="M4 4h16M4 20h16M7 4v16M17 4v16M4 9h16M4 15h16"/></svg>`,
  check: `<svg ${S}><path d="m4 12 5 5L20 6"/></svg>`,
  emblem: `<svg viewBox="0 0 48 44" fill="currentColor" aria-hidden="true"><path d="M1 41 21 3h6l20 38H36L24 16 12 41Z"/><path d="m17 41 7-14 7 14Z" fill="#ff9d36"/><path d="M6 5h8l-4 8zM34 5h8l-4 8z" opacity=".55"/></svg>`,
  sun: `<svg ${S}><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`,
  moon: `<svg ${S}><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
  bolt: `<svg ${S}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
  battery: `<svg ${S}><rect x="2" y="7" width="16" height="10" rx="2"/><line x1="22" y1="11" x2="22" y2="13"/><line x1="6" y1="10" x2="6" y2="14"/><line x1="10" y1="10" x2="10" y2="14"/></svg>`,
  play: `<svg ${S}><polygon points="6 4 20 12 6 20 6 4"/></svg>`,
  pause: `<svg ${S}><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>`,
  volume: `<svg ${S}><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`,
  mute: `<svg ${S}><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`,
  panel: `<svg ${S}><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="15" y1="3" x2="15" y2="21"/></svg>`,
  rotate: `<svg ${S}><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>`,
  trash: `<svg ${S}><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>`,
  undo: `<svg ${S}><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/></svg>`,
  blueprint: `<svg ${S}><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/></svg>`,
  wrench: `<svg ${S}><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>`,
  lock: `<svg ${S}><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,
  close: `<svg ${S}><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
  star: `<svg ${S}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  compass: `<svg ${S}><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>`,
  copy: `<svg ${S}><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
};

const silhouettes: Partial<Record<BuildingType, string>> = {
  rail: 'M3 7h18M3 17h18M6 5v14M12 5v14M18 5v14',
  rail_mk2: 'M3 5h18M3 19h18M6 9l4 3-4 3m7-6 4 3-4 3',
  splitter: 'M3 12h6l6-6h6m-6 12h6M9 12l6 6M18 3l3 3-3 3m0 6 3 3-3 3',
  merger: 'M3 5h4l7 7H21M3 19h4l7-7m4-3 3 3-3 3',
  bridge: 'M2 18h20M4 21V6m16 0v15M4 7q8 12 16 0m-12 5v6m8-6v6m-4-5v5',
  filter: 'M3 4h18v3l-7 7v5l-4 2v-7L3 7Z',
  silo: 'M5 6q7-6 14 0v13H5Zm0 4h14M8 19v3m8-3v3M9 15h6',
  extractor: 'M4 20 7 5h10l3 15M5 12h14M12 3v17m-3-3 3 4 3-4M3 21h3m12 0h3',
  extractor_mk2: 'M3 21 6 5h12l3 16M5 11h14M9 3v17m6-17v17M7 17l2 3 2-3m2 0 2 3 2-3',
  smelter: 'M3 21v-9l4-4V3h4v6l5-3v5l5-3v13ZM10 21q-4-4 2-9 0 3 3 4 2 2-1 5',
  press: 'M4 4h16v3H4ZM6 7v13m12-13v13M4 20h16M12 7v6m-3 0h6M9 17h6',
  solar: 'M6 4h12l4 12H2Zm-2 6h16M10 4 9 16m5-12 1 12m-3 0v5m-4 0h8',
  liquifier: 'M12 2Q4 12 5 16a7 7 0 0 0 14 0Q20 12 12 2Zm-3 13q0 3 3 3',
  reactor: 'M12 2 21 7v10l-9 5-9-5V7Zm0 5v5l5 3m-5-3-5 3',
  assembler: 'M6 6h12v12H6Zm4 4h4v4h-4ZM9 3v3m6-3v3m-6 12v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3',
  synthesizer: 'M3 12h4l3-9 4 18 3-9h4',
  refinery: 'M5 20V6l3-3 3 3v14m2 0V9l3-3 3 3v11M3 20h18M5 11h6m2 3h6',
  recycler: 'M4 10a8 8 0 0 1 15-2l1 2m-5 0h5V5M20 14a8 8 0 0 1-15 2l-1-2m5 0H4v5',
  vent: 'M3 19h18M5 15h14L12 5Zm7-10V2',
  overclocker: 'M4 13l8-8 8 8M4 20l8-8 8 8',
  relay: 'M6 21h12M12 21V9m-3 8h6M8 5a5 5 0 0 0 0 7M16 5a5 5 0 0 1 0 7M5 2a9 9 0 0 0 0 13M19 2a9 9 0 0 1 0 13',
  shield: 'M12 2 3 6v6q1 6 9 10 8-4 9-10V6Zm-4 9 3 3 5-5',
  drone_pad: 'M2 6h7m6 0h7M5 6v4l7 4 7-4V6M8 12v6h8v-6M3 21h18',
};

export function buildingIcon(type: BuildingType): string {
  if (type === 'battery') return ICONS.battery;
  if (type === 'starforge') return ICONS.star;
  return `<svg ${S} aria-hidden="true"><path d="${silhouettes[type]}"/></svg>`;
}
