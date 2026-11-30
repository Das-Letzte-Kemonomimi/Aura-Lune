import React from 'react';
import type { Tone } from '../ui';
import { cn } from '../../utils/cn';
import { textTones, type ToneOrNeutral } from '../ui/tones';
import { ChartFrame } from './ChartFrame';
import { ChartLegend } from './ChartLegend';
import { ChartTable } from './ChartTable';
import { defaultFormat, type ChartBaseProps } from './chartTypes';
import { collapseSmall, ringSegmentPath, sliceAngles } from './scale';

export interface DonutDatum {
  label: string;
  value: number;
}

export interface DonutProps extends Omit<ChartBaseProps, 'tone'> {
  data: readonly DonutDatum[];
  /** Colours of the ranked slices in order (the merged remainder is always gray). */
  tones?: readonly Tone[];
  /** Short text in the middle of the ring (a total or a title). */
  centerLabel?: string;
  /** Name of the merged remainder; without it a long list is not merged and tones repeat. */
  otherLabel?: string;
  /** Formats a share (`0..1`) for the legend; defaults to a rounded percent ("<1%" for slivers). */
  formatShare?: (share: number) => string;
}

/** Five clearly different hues; red is left out because it is too close to pink to tell apart. */
const DEFAULT_TONES: readonly Tone[] = ['pink', 'purple', 'cyan', 'green', 'amber'];
const defaultShare = (share: number): string => (share > 0 && share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`);
const SIZE = 100;
const CENTER = SIZE / 2;

/**
 * Share of a whole: formats, genres. Every slice is listed in a legend with its value and share,
 * so nothing needs a hover; a long tail is merged into one "other" entry.
 */
export const Donut = React.memo(function Donut({
  label,
  tableHeaders,
  data,
  tones = DEFAULT_TONES,
  centerLabel,
  otherLabel,
  className,
  formatValue = defaultFormat,
  formatShare = defaultShare,
}: DonutProps) {
  const { items: shown, hasOther } = otherLabel
    ? collapseSmall(data, tones.length, otherLabel)
    : { items: data, hasOther: false };
  const slices = sliceAngles(shown.map((d) => d.value));
  // The merged remainder is neutral gray, so it never looks like one of the ranked slices.
  const toneOf = (index: number): ToneOrNeutral =>
    hasOther && index === shown.length - 1 ? 'neutral' : tones[index % tones.length];

  return (
    <ChartFrame className={cn('flex flex-col gap-4', className)}>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="mx-auto block h-auto w-full max-w-44" aria-hidden="true">
        {slices.length === 0 && (
          <circle cx={CENTER} cy={CENTER} r={34} fill="none" stroke="currentColor" strokeOpacity={0.15} strokeWidth={14} className="text-fg-muted" />
        )}
        {slices.map((slice) => {
          const datum = shown[slice.index];
          return (
            <path
              key={slice.index}
              d={ringSegmentPath(CENTER, CENTER, 27, 41, slice.startDeg, slice.endDeg)}
              fill="currentColor"
              className={textTones[toneOf(slice.index)]}
              data-tip={`${datum.label}: ${formatValue(datum.value)} (${formatShare(slice.fraction)})`}
            />
          );
        })}
        {centerLabel && (
          <text x={CENTER} y={CENTER} textAnchor="middle" dominantBaseline="middle" className="fill-fg" fontSize={9} fontWeight={700}>
            {centerLabel}
          </text>
        )}
      </svg>
      <ChartLegend
        items={slices.map((slice) => ({
          key: `${slice.index}-${shown[slice.index].label}`,
          label: shown[slice.index].label,
          value: formatValue(shown[slice.index].value),
          share: formatShare(slice.fraction),
          tone: toneOf(slice.index),
        }))}
      />
      <ChartTable caption={label} headers={tableHeaders} rows={data.map((d) => [d.label, formatValue(d.value)])} />
    </ChartFrame>
  );
});
