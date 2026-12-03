import React from 'react';
import type { Tone } from '../ui';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';
import { textTones, type ToneOrNeutral } from '../ui/tones';
import { ChartFrame } from './ChartFrame';
import { ChartLegend } from './ChartLegend';
import { ChartTable } from './ChartTable';
import { defaultFormat, type ChartBaseProps } from './chartTypes';
import { collapseSmall, polarToCartesian, ringSegmentPath, sliceAngles } from './scale';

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
  /** Share not listed in `data`, added to the merged remainder (needs `otherLabel`). */
  otherValue?: number;
  /** Formats a share (`0..1`) for the legend; defaults to a rounded percent ("<1%" for slivers). */
  formatShare?: (share: number) => string;
  /** Draw callout labels next to ring segments that are large enough to read. */
  sliceLabels?: boolean;
}

/** Five clearly different hues; red is left out because it is too close to pink to tell apart. */
const DEFAULT_TONES: readonly Tone[] = ['pink', 'purple', 'cyan', 'green', 'amber'];
const defaultShare = (share: number): string => (share > 0 && share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`);
const SIZE = 100;
const CENTER = SIZE / 2;
const MIN_LABEL_FRACTION = 0.06;

function truncateLabel(text: string, max = 11): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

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
  otherValue = 0,
  className,
  formatValue = defaultFormat,
  formatShare = defaultShare,
  sliceLabels = false,
}: DonutProps) {
  const { items: shown, hasOther } = otherLabel
    ? collapseSmall(data, tones.length, otherLabel, otherValue)
    : { items: data, hasOther: false };
  const tableData = otherLabel && otherValue > 0 ? [...data, { label: otherLabel, value: otherValue }] : data;
  const slices = sliceAngles(shown.map((d) => d.value));
  // The merged remainder is neutral gray, so it never looks like one of the ranked slices.
  const toneOf = (index: number): ToneOrNeutral =>
    hasOther && index === shown.length - 1 ? 'neutral' : tones[index % tones.length];

  const innerRadius = sliceLabels ? 30 : 27;
  const outerRadius = sliceLabels ? 46 : 41;

  const callouts = sliceLabels
    ? (() => {
        let lastRightY = -Infinity;
        let lastLeftY = Infinity;
        return slices
          .filter((slice) => slice.fraction >= MIN_LABEL_FRACTION)
          .flatMap((slice) => {
            const midDeg = (slice.startDeg + slice.endDeg) / 2;
            const anchor = polarToCartesian(CENTER, CENTER, outerRadius + 0.5, midDeg);
            const elbow = polarToCartesian(CENTER, CENTER, outerRadius + 4, midDeg);
            const isRight = midDeg < 180;
            if (isRight) {
              if (elbow.y - lastRightY < 8) return [];
              lastRightY = elbow.y;
            } else {
              if (lastLeftY - elbow.y < 8) return [];
              lastLeftY = elbow.y;
            }
            return [{ slice, datum: shown[slice.index], anchor, elbow, isRight }];
          });
      })()
    : [];

  return (
    <ChartFrame className={cn('flex flex-col gap-3', className)}>
      <svg
        viewBox={sliceLabels ? `-52 -6 ${SIZE + 104} ${SIZE + 12}` : `0 0 ${SIZE} ${SIZE}`}
        className={cn('mx-auto block h-auto w-full', sliceLabels ? 'max-w-lg' : 'max-w-44')}
        style={cssVars({ '--chart-origin': `${CENTER}px ${CENTER}px`, '--stagger': '60ms' })}
        aria-hidden="true"
      >
        {slices.length === 0 && (
          <circle cx={CENTER} cy={CENTER} r={34} fill="none" stroke="currentColor" strokeOpacity={0.15} strokeWidth={14} className="text-fg-muted" />
        )}
        {slices.map((slice) => {
          const datum = shown[slice.index];
          return (
            <path
              key={slice.index}
              d={ringSegmentPath(CENTER, CENTER, innerRadius, outerRadius, slice.startDeg, slice.endDeg)}
              fill="currentColor"
              className={cn('chart-mark chart-mark-radial', textTones[toneOf(slice.index)])}
              style={cssVars({ '--i': slice.index })}
              data-tip={`${datum.label}: ${formatValue(datum.value)} (${formatShare(slice.fraction)})`}
            />
          );
        })}
        {centerLabel && (
          <text x={CENTER} y={CENTER} textAnchor="middle" dominantBaseline="middle" className="fill-fg" fontSize={9} fontWeight={700}>
            {centerLabel}
          </text>
        )}
        {callouts.map(({ slice, datum, anchor, elbow, isRight }) => {
          const toneClass = textTones[toneOf(slice.index)];
          return (
            <g key={`label-${slice.index}`} className="chart-mark chart-mark-fade" style={cssVars({ '--i': slices.length + slice.index })}>
              <line
                x1={anchor.x}
                y1={anchor.y}
                x2={elbow.x}
                y2={elbow.y}
                stroke="currentColor"
                strokeOpacity={0.7}
                strokeWidth={0.9}
                className={toneClass}
              />
              <text
                x={isRight ? elbow.x + 2 : elbow.x - 2}
                y={elbow.y}
                textAnchor={isRight ? 'start' : 'end'}
                dominantBaseline="middle"
                fontSize={5.8}
                className="fill-fg-secondary"
              >
                <tspan>{truncateLabel(datum.label)} </tspan>
                <tspan fontWeight={700} className="fill-fg">
                  {formatShare(slice.fraction)}
                </tspan>
              </text>
            </g>
          );
        })}
      </svg>
      <ChartLegend
        compact={sliceLabels}
        items={slices.map((slice) => ({
          key: `${slice.index}-${shown[slice.index].label}`,
          label: shown[slice.index].label,
          value: formatValue(shown[slice.index].value),
          share: formatShare(slice.fraction),
          tone: toneOf(slice.index),
        }))}
      />
      <ChartTable caption={label} headers={tableHeaders} rows={tableData.map((d) => [d.label, formatValue(d.value)])} />
    </ChartFrame>
  );
});
