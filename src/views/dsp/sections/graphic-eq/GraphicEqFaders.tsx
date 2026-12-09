import React from 'react';
import { Badge, RangeSlider } from '../../../../components/ui';
import { cn } from '../../../../utils/cn';
import { EQUALIZER_BANDS } from '../../../../types/equalizer';
import { GRAPHIC_EQ_MAX_DB, GRAPHIC_EQ_MIN_DB } from '../../../../utils/graphicEqResponse';

const formatGain = (gain: number) => `${gain > 0 ? '+' : ''}${gain.toFixed(1)}`;

export interface GraphicEqFadersProps {
  /** Gains of the ten bands in dB. */
  bands: readonly number[];
  onBandChange: (bandIndex: number, gainDb: number) => void | Promise<void>;
  className?: string;
}

/** Ten vertical band faders, low to high, with the gain above and the frequency below each one. */
export const GraphicEqFaders: React.FC<GraphicEqFadersProps> = React.memo(({ bands, onBandChange, className }) => (
  <div className={cn('grid grid-cols-10 gap-1 sm:gap-2', className)} data-testid="graphic-eq-faders">
    {EQUALIZER_BANDS.map((band, idx) => {
      const gain = bands[idx] ?? 0;
      return (
        <div
          key={band.freq}
          title={`${band.freq} (${band.label})`}
          className="flex min-w-0 flex-col items-center gap-2 rounded-lg border border-line bg-black/20 px-0.5 py-2"
        >
          <Badge mono size="xs" className="px-1" tone={gain > 0 ? 'pink' : gain < 0 ? 'cyan' : 'neutral'}>
            {formatGain(gain)}
          </Badge>
          <div className="flex h-36 items-center justify-center">
            <RangeSlider
              orientation="vertical"
              aria-label={`${band.freq} (${band.label})`}
              min={GRAPHIC_EQ_MIN_DB}
              max={GRAPHIC_EQ_MAX_DB}
              step={0.5}
              value={gain}
              onChange={(v) => onBandChange(idx, v)}
            />
          </div>
          <span className="text-xs font-bold text-fg">{band.short}</span>
        </div>
      );
    })}
  </div>
));

GraphicEqFaders.displayName = 'GraphicEqFaders';
