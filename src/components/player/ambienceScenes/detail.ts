import type { AmbienceStage } from './stage';

/** How much work the particle effects may cost. */
export const AMBIENCE_DETAILS = ['light', 'balanced', 'rich'] as const;
export type AmbienceDetail = (typeof AMBIENCE_DETAILS)[number];

/** Most canvas pixels per detail level. Filling and compositing them is a cost that every scene pays. */
const PIXEL_BUDGET: Record<AmbienceDetail, number> = {
  light: 600_000,
  balanced: 2_100_000,
  // Every pixel of a 2560×1440 screen.
  rich: 3_700_000,
};
const DETAIL_DENSITY: Record<AmbienceDetail, number> = { light: 0.6, balanced: 1, rich: 1.5 };

/** One logical unit is this many CSS pixels wide. */
export const CSS_PX_PER_UNIT = 2;
/** The window that scene counts are written for: 1920×1080 CSS px, in units. */
const REFERENCE_AREA = 960 * 540;
const MIN_AREA_FACTOR = 0.5;
const MAX_AREA_FACTOR = 1.6;
/** No window size and detail level may ask for more than this many times the 1080p count. */
const MAX_COUNT_FACTOR = 2.5;

/** Canvas pixels per logical unit: as sharp as the screen, unless the pixel budget is smaller. */
export function resolutionFor(detail: AmbienceDetail, cssWidth: number, cssHeight: number, dpr: number): number {
  const units = (Math.max(1, cssWidth) * Math.max(1, cssHeight)) / CSS_PX_PER_UNIT ** 2;
  return Math.min(dpr * CSS_PX_PER_UNIT, Math.sqrt(PIXEL_BUDGET[detail] / units));
}

function areaFactor(width: number, height: number): number {
  return Math.min(MAX_AREA_FACTOR, Math.max(MIN_AREA_FACTOR, (width * height) / REFERENCE_AREA));
}

/** Particles relative to the 1080p count: the detail level times the window area (`width` and `height` in units). */
export function densityFor(detail: AmbienceDetail, width: number, height: number): number {
  return DETAIL_DENSITY[detail] * areaFactor(width, height);
}

/** Part (0 to 1) of a scene that fills the window by itself, such as columns, that may be drawn now. */
export function coverageFor({ density, width, height }: Pick<AmbienceStage, 'density' | 'width' | 'height'>): number {
  return Math.min(1, density / areaFactor(width, height));
}

/** How many particles a scene shows now; `base` is its count at 1080p. */
export function countFor(stage: Pick<AmbienceStage, 'density'>, base: number): number {
  return Math.round(base * Math.min(MAX_COUNT_FACTOR, stage.density));
}

/**
 * Creates particles until the pool holds `count`, and returns `count`. A pool never shrinks: a scene
 * draws only the first `count` particles, so a resize does not restart it.
 */
export function growPool<T>(pool: T[], count: number, create: () => T): number {
  while (pool.length < count) pool.push(create());
  return count;
}
