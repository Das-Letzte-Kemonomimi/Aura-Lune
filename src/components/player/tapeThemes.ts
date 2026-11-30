export type TapeType =
  | 'TYPE_I'
  | 'TYPE_II'
  | 'METAL'
  | 'NOIR_GOLD'
  | 'SAKURA_PINK'
  | 'SKY_C90'
  | 'MINT_90';

export const TAPE_TYPES: readonly TapeType[] = [
  'TYPE_I',
  'TYPE_II',
  'METAL',
  'NOIR_GOLD',
  'SAKURA_PINK',
  'SKY_C90',
  'MINT_90',
] as const;

export const TAPE_TYPE_LABELS: Record<TapeType, string> = {
  TYPE_I: 'FE-I',
  TYPE_II: 'CR-II',
  METAL: 'METAL',
  NOIR_GOLD: 'GOLD A',
  SAKURA_PINK: 'PINK 1',
  SKY_C90: 'SKY C90',
  MINT_90: 'MINT 90',
};

export interface TapeThemeClasses {
  border: string;
  glow: string;
  text: string;
  dot: string;
}

export const TAPE_THEME_CLASSES: Record<TapeType, TapeThemeClasses> = {
  TYPE_I: {
    border: 'border-accent-amber/40',
    glow: 'shadow-halo shadow-accent-amber/25',
    text: 'text-accent-amber',
    dot: 'bg-accent-amber shadow-halo-sm shadow-accent-amber',
  },
  TYPE_II: {
    border: 'border-accent-cyan/40',
    glow: 'shadow-halo shadow-accent-cyan/25',
    text: 'text-accent-cyan',
    dot: 'bg-accent-cyan shadow-halo-sm shadow-accent-cyan',
  },
  METAL: {
    border: 'border-accent-pink/40',
    glow: 'shadow-halo shadow-accent-pink/25',
    text: 'text-accent-pink',
    dot: 'bg-accent-pink shadow-halo-sm shadow-accent-pink',
  },
  NOIR_GOLD: {
    border: 'border-accent-amber/50',
    glow: 'shadow-halo shadow-accent-amber/30',
    text: 'text-accent-amber',
    dot: 'bg-accent-amber shadow-halo-sm shadow-accent-amber',
  },
  SAKURA_PINK: {
    border: 'border-accent-pink/55',
    glow: 'shadow-halo shadow-accent-pink/35',
    text: 'text-accent-pink',
    dot: 'bg-accent-pink shadow-halo-sm shadow-accent-pink',
  },
  SKY_C90: {
    border: 'border-accent-cyan/50',
    glow: 'shadow-halo shadow-accent-cyan/30',
    text: 'text-accent-cyan',
    dot: 'bg-accent-cyan shadow-halo-sm shadow-accent-cyan',
  },
  MINT_90: {
    border: 'border-accent-green/50',
    glow: 'shadow-halo shadow-accent-green/30',
    text: 'text-accent-green',
    dot: 'bg-accent-green shadow-halo-sm shadow-accent-green',
  },
};

export interface CassettePalette {
  shellTop: string;
  shellBottom: string;
  shellStroke: string;
  windowFill: string;
  /** Colour of the centre tape-meter ticks; must contrast with windowFill. */
  meterTick: string;
  labelFill?: string;
  labelStripe?: string;
  cogRing: string;
  cogHub: string;
  cogAccent: string;
  sideText: string;
  sideLabel: string;
  capacityLabel: string;
  eqBars?: readonly string[];
  translucent?: boolean;
}

export interface TapeVisualTheme {
  kind: 'reel' | 'cassette';
  name: string;
  biasShort: string;
  tapePackStart: string;
  tapePackMid: string;
  tapePackEnd: string;
  tapePath: string;
  spoolStart: string;
  spoolMid: string;
  spoolEnd: string;
  spoolHub: string;
  badgeBorder: string;
  accentColor: string;
  cassette?: CassettePalette;
}

export const TAPE_VISUAL_THEMES: Record<TapeType, TapeVisualTheme> = {
  TYPE_I: {
    kind: 'reel',
    name: 'FE-I',
    biasShort: '120µs',
    tapePackStart: '#200e07',
    tapePackMid: '#38190c',
    tapePackEnd: '#542614',
    tapePath: '#6b3119',
    spoolStart: '#94a3b8',
    spoolMid: '#cbd5e1',
    spoolEnd: '#64748b',
    spoolHub: '#334155',
    badgeBorder: '#b45309',
    accentColor: '#f59e0b',
  },
  TYPE_II: {
    kind: 'reel',
    name: 'CR-II',
    biasShort: '70µs',
    tapePackStart: '#050912',
    tapePackMid: '#0e1726',
    tapePackEnd: '#1b2a42',
    tapePath: '#263a59',
    spoolStart: '#475569',
    spoolMid: '#94a3b8',
    spoolEnd: '#1e293b',
    spoolHub: '#0f172a',
    badgeBorder: '#0284c7',
    accentColor: '#06b6d4',
  },
  METAL: {
    kind: 'reel',
    name: 'METAL',
    biasShort: 'IV 70µs',
    tapePackStart: '#14121a',
    tapePackMid: '#24202e',
    tapePackEnd: '#3d374d',
    tapePath: '#4c4463',
    spoolStart: '#b45309',
    spoolMid: '#fde047',
    spoolEnd: '#78350f',
    spoolHub: '#451a03',
    badgeBorder: '#eab308',
    accentColor: '#eab308',
  },
  NOIR_GOLD: {
    kind: 'cassette',
    name: 'GOLD A',
    biasShort: 'A • 90',
    tapePackStart: '#261409',
    tapePackMid: '#3f2210',
    tapePackEnd: '#593118',
    tapePath: '#593118',
    spoolStart: '#eab308',
    spoolMid: '#fde047',
    spoolEnd: '#a16207',
    spoolHub: '#18181b',
    badgeBorder: '#eab308',
    accentColor: '#facc15',
    cassette: {
      shellTop: '#26272e',
      shellBottom: '#18191e',
      shellStroke: '#3f3f46',
      windowFill: '#e4e4e7',
      meterTick: '#52525b',
      labelFill: '#facc15',
      labelStripe: '#fde047',
      cogRing: '#facc15',
      cogHub: '#ffffff',
      cogAccent: '#eab308',
      sideText: '#facc15',
      sideLabel: 'A',
      capacityLabel: '▲',
    },
  },
  SAKURA_PINK: {
    kind: 'cassette',
    name: 'PINK 1',
    biasShort: 'SIDE 1',
    tapePackStart: '#2b131e',
    tapePackMid: '#461e31',
    tapePackEnd: '#5f2943',
    tapePath: '#5f2943',
    spoolStart: '#f472b6',
    spoolMid: '#ffffff',
    spoolEnd: '#db2777',
    spoolHub: '#9d174d',
    badgeBorder: '#ec4899',
    accentColor: '#f472b6',
    cassette: {
      shellTop: '#db2777',
      shellBottom: '#f472b6',
      shellStroke: '#fbcfe8',
      windowFill: '#3b0724',
      meterTick: 'rgba(255,255,255,0.6)',
      labelFill: '#ffffff',
      labelStripe: '#fbcfe8',
      cogRing: '#ffffff',
      cogHub: '#ffffff',
      cogAccent: '#ef4444',
      sideText: '#ffffff',
      sideLabel: '▲',
      capacityLabel: '1',
      translucent: true,
    },
  },
  SKY_C90: {
    kind: 'cassette',
    name: 'SKY C90',
    biasShort: 'C90 • B',
    tapePackStart: '#23162b',
    tapePackMid: '#3a2448',
    tapePackEnd: '#523466',
    tapePath: '#523466',
    spoolStart: '#c084fc',
    spoolMid: '#f3e8ff',
    spoolEnd: '#9333ea',
    spoolHub: '#581c87',
    badgeBorder: '#38bdf8',
    accentColor: '#38bdf8',
    cassette: {
      shellTop: '#d8b4fe',
      shellBottom: '#c084fc',
      shellStroke: '#e9d5ff',
      windowFill: '#f8fafc',
      meterTick: '#0284c7',
      labelFill: '#38bdf8',
      labelStripe: '#e0f2fe',
      cogRing: '#ffffff',
      cogHub: '#ffffff',
      cogAccent: '#9333ea',
      sideText: '#ffffff',
      sideLabel: 'C90',
      capacityLabel: 'B',
      eqBars: ['#ffffff', '#e0f2fe', '#bae6fd', '#ffffff', '#e0f2fe', '#bae6fd', '#ffffff', '#e0f2fe', '#bae6fd'],
      translucent: true,
    },
  },
  MINT_90: {
    kind: 'cassette',
    name: 'MINT 90',
    biasShort: 'B • 90',
    tapePackStart: '#27170e',
    tapePackMid: '#402617',
    tapePackEnd: '#5a3621',
    tapePath: '#5a3621',
    spoolStart: '#4ade80',
    spoolMid: '#ffffff',
    spoolEnd: '#16a34a',
    spoolHub: '#14532d',
    badgeBorder: '#22c55e',
    accentColor: '#4ade80',
    cassette: {
      shellTop: '#22c55e',
      shellBottom: '#16a34a',
      shellStroke: '#86efac',
      windowFill: '#14532d',
      meterTick: 'rgba(255,255,255,0.6)',
      labelFill: '#f8fafc',
      labelStripe: '#f59e0b',
      cogRing: '#ffffff',
      cogHub: '#ffffff',
      cogAccent: '#ef4444',
      sideText: '#ef4444',
      sideLabel: 'B',
      capacityLabel: '90',
      eqBars: ['#f43f5e', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#f43f5e'],
    },
  },
};

export interface CassetteSwatchMeta {
  type: 'NOIR_GOLD' | 'SAKURA_PINK' | 'SKY_C90' | 'MINT_90';
  label: string;
  swatchClass: string;
}

export const CASSETTE_SWATCHES: readonly CassetteSwatchMeta[] = [
  { type: 'NOIR_GOLD', label: 'Noir Gold (A)', swatchClass: 'bg-linear-to-br from-zinc-800 via-zinc-900 to-amber-400' },
  { type: 'SAKURA_PINK', label: 'Sakura Pink (1)', swatchClass: 'bg-linear-to-br from-pink-400 to-rose-600' },
  { type: 'SKY_C90', label: 'Sky Lavender (C90)', swatchClass: 'bg-linear-to-br from-purple-300 to-sky-400' },
  { type: 'MINT_90', label: 'Mint Retro (90)', swatchClass: 'bg-linear-to-br from-emerald-400 to-amber-300' },
] as const;

function reelTangent(cx: number, cy: number, r: number, px: number, py: number, side: 'left' | 'right'): [number, number] {
  const dx = px - cx;
  const dy = py - cy;
  const dist = Math.hypot(dx, dy);
  if (dist <= r) return [cx, cy + r];
  const alpha = Math.atan2(dy, dx);
  const beta = Math.acos(r / dist);
  const theta = side === 'left' ? alpha + beta : alpha - beta;
  return [cx + r * Math.cos(theta), cy + r * Math.sin(theta)];
}

/** SVG path for the magnetic tape running from the left reel tangent, over the rollers/head, to the right reel tangent. */
export function tapePathD(leftRadius: number, rightRadius: number, reelInset = 0): string {
  const [tlx, tly] = reelTangent(65, 60, leftRadius, 84, 117, 'left');
  const [trx, tryy] = reelTangent(175, 60, rightRadius, 156, 117, 'right');
  // Optionally start each end `reelInset` (fraction of the radius) inside the pack, toward the hub.
  const keep = 1 - reelInset;
  const lx = 65 + (tlx - 65) * keep;
  const ly = 60 + (tly - 60) * keep;
  const rx = 175 + (trx - 175) * keep;
  const ry = 60 + (tryy - 60) * keep;
  return `M ${lx.toFixed(1)} ${ly.toFixed(1)} L 84 117 L 120 115 L 156 117 L ${rx.toFixed(1)} ${ry.toFixed(1)}`;
}
