/** Colours of the waveform, taken from the theme (a canvas needs literal colours, not CSS variables). */
import { rgba, type Rgb } from './canvasArt';

/** What bass, mids and treble look like. */
export interface BandPalette {
  low: Rgb;
  mid: Rgb;
  high: Rgb;
}

export interface WaveColors {
  /** The played part runs from the start to the end colour. */
  start: string;
  end: string;
  /** The A-B loop. */
  loop: string;
  /** Bookmarks. */
  marks: string;
  bands: BandPalette;
}

/** Reads `#rgb`, `#rrggbb` and `rgb()` / `rgba()` (opacity ignored); null for anything else. */
export function parseRgb(color: string): Rgb | null {
  const text = color.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    const value = Number.parseInt(full, 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  }
  const parts = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(text);
  return parts ? [Number(parts[1]), Number(parts[2]), Number(parts[3])] : null;
}

type Accents = Record<'pink' | 'purple' | 'cyan' | 'amber', Rgb>;

const DEFAULT_ACCENTS: Accents = {
  pink: [244, 63, 94],
  purple: [168, 85, 247],
  cyan: [6, 182, 212],
  amber: [245, 158, 11],
};

function waveColors({ pink, purple, cyan, amber }: Accents): WaveColors {
  return {
    start: rgba(pink, 1),
    end: rgba(purple, 1),
    loop: rgba(cyan, 1),
    marks: rgba(amber, 1),
    bands: { low: pink, mid: purple, high: cyan },
  };
}

export const DEFAULT_WAVE_COLORS = waveColors(DEFAULT_ACCENTS);

/** The accents of the active theme; a default for one that cannot be read, because a gradient throws on it. */
export function resolveWaveColors(): WaveColors {
  const root = getComputedStyle(document.documentElement);
  const accent = (name: keyof Accents) => parseRgb(root.getPropertyValue(`--accent-${name}`)) ?? DEFAULT_ACCENTS[name];
  return waveColors({ pink: accent('pink'), purple: accent('purple'), cyan: accent('cyan'), amber: accent('amber') });
}
