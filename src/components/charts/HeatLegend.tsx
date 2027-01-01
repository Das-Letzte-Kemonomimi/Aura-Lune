import { cn } from '../../utils/cn';
import { HEAT_OPACITY } from './chartTypes';

/** Words for the ends of the scale. */
export interface HeatLegendWords {
  less: string;
  more: string;
}

/** The shades of a heatmap from "less" to "more". */
export function HeatLegend({
  words,
  className,
  swatchClass = 'rounded-xs',
}: {
  words: HeatLegendWords;
  className?: string;
  swatchClass?: string;
}) {
  return (
    <div className={cn('flex items-center gap-1.5', className)} aria-hidden="true">
      <span className="text-fg-muted">{words.less}</span>
      {HEAT_OPACITY.map((opacity) => (
        <span key={opacity} className={cn('size-2.5 bg-current', swatchClass)} style={{ opacity }} />
      ))}
      <span className="text-fg-muted">{words.more}</span>
    </div>
  );
}
