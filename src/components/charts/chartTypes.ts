import type { Tone } from '../ui';

/** Props every chart shares. Colours come from `tone` through `currentColor`. */
export interface ChartBaseProps {
  /** Accessible name; also the caption of the screen-reader table. */
  label: string;
  /** Column headings of the screen-reader table: `[category, value]`. */
  tableHeaders: [string, string];
  tone?: Tone;
  className?: string;
  /** Formats a value for the native tooltip and the table; defaults to the plain number. */
  formatValue?: (value: number) => string;
}

export const defaultFormat = (value: number): string => String(value);

/** Fill opacity per heat level, `0` being an empty cell. */
export const HEAT_OPACITY = [0.08, 0.3, 0.5, 0.75, 1] as const;
