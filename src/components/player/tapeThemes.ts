export const TAPE_TYPES = [
  'TYPE_I',
  'TYPE_II',
  'METAL',
  'NOIR_GOLD',
  'SAKURA_PINK',
  'SKY_C90',
  'MINT_90',
] as const;
export type TapeType = (typeof TAPE_TYPES)[number];

/** In inches per second. */
export type TapeSpeed = '7.5' | '3.75';

export const TAPE_TYPE_LABELS: Record<TapeType, string> = {
  TYPE_I: 'FE-I',
  TYPE_II: 'CR-II',
  METAL: 'METAL',
  NOIR_GOLD: 'GOLD A',
  SAKURA_PINK: 'PINK 1',
  SKY_C90: 'SKY C90',
  MINT_90: 'MINT 90',
};

interface TapeThemeClasses {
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
  labelFill: string;
  cogRing: string;
  cogHub: string;
  cogAccent: string;
  sideText: string;
  sideLabel: string;
  capacityLabel: string;
  /** A large label with equalizer bars and a stripe; without it there is a strip to write the song on. */
  eq?: { bars: readonly string[]; stripe: string };
  translucent?: boolean;
}

interface TapeTheme {
  biasShort: string;
  tapePackStart: string;
  tapePackMid: string;
  tapePackEnd: string;
  tapePath: string;
  accentColor: string;
}

export interface ReelTheme extends TapeTheme {
  kind: 'reel';
  spoolStart: string;
  spoolMid: string;
  spoolEnd: string;
  spoolHub: string;
  badgeBorder: string;
}

export interface CassetteTheme extends TapeTheme {
  kind: 'cassette';
  cassette: CassettePalette;
}

export type TapeVisualTheme = ReelTheme | CassetteTheme;

export const TAPE_VISUAL_THEMES: Record<TapeType, TapeVisualTheme> = {
  TYPE_I: {
    kind: 'reel',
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
    biasShort: 'A • 90',
    tapePackStart: '#261409',
    tapePackMid: '#3f2210',
    tapePackEnd: '#593118',
    tapePath: '#593118',
    accentColor: '#facc15',
    cassette: {
      shellTop: '#26272e',
      shellBottom: '#18191e',
      shellStroke: '#3f3f46',
      windowFill: '#e4e4e7',
      meterTick: '#52525b',
      labelFill: '#facc15',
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
    biasShort: 'SIDE 1',
    tapePackStart: '#2b131e',
    tapePackMid: '#461e31',
    tapePackEnd: '#5f2943',
    tapePath: '#5f2943',
    accentColor: '#f472b6',
    cassette: {
      shellTop: '#db2777',
      shellBottom: '#f472b6',
      shellStroke: '#fbcfe8',
      windowFill: '#3b0724',
      meterTick: 'rgba(255,255,255,0.6)',
      labelFill: '#ffffff',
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
    biasShort: 'C90 • B',
    tapePackStart: '#23162b',
    tapePackMid: '#3a2448',
    tapePackEnd: '#523466',
    tapePath: '#523466',
    accentColor: '#38bdf8',
    cassette: {
      shellTop: '#d8b4fe',
      shellBottom: '#c084fc',
      shellStroke: '#e9d5ff',
      windowFill: '#f8fafc',
      meterTick: '#0284c7',
      labelFill: '#38bdf8',
      cogRing: '#ffffff',
      cogHub: '#ffffff',
      cogAccent: '#9333ea',
      sideText: '#ffffff',
      sideLabel: 'C90',
      capacityLabel: 'B',
      eq: {
        bars: ['#ffffff', '#e0f2fe', '#bae6fd', '#ffffff', '#e0f2fe', '#bae6fd', '#ffffff', '#e0f2fe', '#bae6fd'],
        stripe: '#e0f2fe',
      },
      translucent: true,
    },
  },
  MINT_90: {
    kind: 'cassette',
    biasShort: 'B • 90',
    tapePackStart: '#27170e',
    tapePackMid: '#402617',
    tapePackEnd: '#5a3621',
    tapePath: '#5a3621',
    accentColor: '#4ade80',
    cassette: {
      shellTop: '#22c55e',
      shellBottom: '#16a34a',
      shellStroke: '#86efac',
      windowFill: '#14532d',
      meterTick: 'rgba(255,255,255,0.6)',
      labelFill: '#f8fafc',
      cogRing: '#ffffff',
      cogHub: '#ffffff',
      cogAccent: '#ef4444',
      sideText: '#ef4444',
      sideLabel: 'B',
      capacityLabel: '90',
      eq: {
        bars: ['#f43f5e', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#f43f5e'],
        stripe: '#f59e0b',
      },
    },
  },
};

/** The open-reel tapes, as buttons. `title` is a key of the player translations. */
export const STUDIO_TAPES = [
  { type: 'TYPE_I', tone: 'amber', title: 'tapeTypeFerric' },
  { type: 'TYPE_II', tone: 'cyan', title: 'tapeTypeChrome' },
  { type: 'METAL', tone: 'pink', title: 'tapeTypeMetal' },
] as const;

export const CASSETTE_SWATCHES = [
  { type: 'NOIR_GOLD', label: 'Noir Gold (A)', swatchClass: 'bg-linear-to-br from-zinc-800 via-zinc-900 to-amber-400' },
  { type: 'SAKURA_PINK', label: 'Sakura Pink (1)', swatchClass: 'bg-linear-to-br from-pink-400 to-rose-600' },
  { type: 'SKY_C90', label: 'Sky Lavender (C90)', swatchClass: 'bg-linear-to-br from-purple-300 to-sky-400' },
  { type: 'MINT_90', label: 'Mint Retro (90)', swatchClass: 'bg-linear-to-br from-emerald-400 to-amber-300' },
] as const;

interface Point {
  x: number;
  y: number;
}

/** Centres of the two reels and the rollers below them, in the deck's viewBox. */
const LEFT_REEL: Point = { x: 65, y: 60 };
const RIGHT_REEL: Point = { x: 175, y: 60 };
const LEFT_ROLLER: Point = { x: 84, y: 117 };
const RIGHT_ROLLER: Point = { x: 156, y: 117 };

/** Where the tape leaves a pack of radius `r`: `side` 1 on the left reel, -1 on the right one. */
function reelTangent(reel: Point, r: number, roller: Point, side: 1 | -1): Point {
  const dx = roller.x - reel.x;
  const dy = roller.y - reel.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= r) return { x: reel.x, y: reel.y + r };
  const angle = Math.atan2(dy, dx) + side * Math.acos(r / dist);
  return { x: reel.x + r * Math.cos(angle), y: reel.y + r * Math.sin(angle) };
}

/**
 * SVG path for the magnetic tape running from the left reel tangent, over the rollers/head, to the right reel
 * tangent. Each end starts `inset` (fraction of the radius) inside the pack, toward the hub.
 */
export function tapePathD(radii: { left: number; right: number }, inset = 0): string {
  const end = (reel: Point, tangent: Point) => {
    const x = reel.x + (tangent.x - reel.x) * (1 - inset);
    const y = reel.y + (tangent.y - reel.y) * (1 - inset);
    return `${x.toFixed(1)} ${y.toFixed(1)}`;
  };
  const left = end(LEFT_REEL, reelTangent(LEFT_REEL, radii.left, LEFT_ROLLER, 1));
  const right = end(RIGHT_REEL, reelTangent(RIGHT_REEL, radii.right, RIGHT_ROLLER, -1));
  return `M ${left} L 84 117 L 120 115 L 156 117 L ${right}`;
}
