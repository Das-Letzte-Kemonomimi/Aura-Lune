import React from 'react';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { cssVars } from '../../../utils/cssVars';
import { fmt } from '../../../utils/fmt';
import { PEQ_BAND_COLORS, type ParametricBandDto } from '../../../utils/parametricEqMath';
import { Button, Checkbox, IconButton, RangeSlider, Select, TextField } from '../../ui';
import { Plus, Trash2 } from '../../ui/icons';

const MAX_BANDS = 32;

interface PeqBandRackProps {
  loc: Translations;
  bands: ParametricBandDto[];
  selectedBandId: string | null;
  onSelectBand: (id: string) => void;
  onAddBand: () => void;
  onUpdateBand: (id: string, patch: Partial<ParametricBandDto>) => void;
  onDeleteBand: (id: string) => void;
}

export const PeqBandRack: React.FC<PeqBandRackProps> = ({
  loc,
  bands,
  selectedBandId,
  onSelectBand,
  onAddBand,
  onUpdateBand,
  onDeleteBand,
}) => (
  <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-6 py-4">
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2">
        <span className="text-sm font-bold">{fmt(loc.parametricEq.filterBands, bands.length)}</span>
        <span className="text-xs text-fg-muted">{loc.parametricEq.filterBandsSubtitle}</span>
      </div>

      <Button variant="secondary" size="sm" onClick={onAddBand} disabled={bands.length >= MAX_BANDS}>
        <Plus />
        {loc.parametricEq.addBand}
      </Button>
    </div>

    {/* Band list */}
    <div className="flex flex-col gap-1.5">
      {bands.map((band, idx) => {
        const color = PEQ_BAND_COLORS[idx % PEQ_BAND_COLORS.length];
        const isSelected = band.id === selectedBandId;

        return (
          <div
            key={band.id}
            onClick={() => onSelectBand(band.id)}
            className={cn(
              'flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-3 py-2 transition-colors duration-150',
              isSelected ? 'border-(--band) bg-white/8' : 'border-white/5 bg-white/2',
            )}
            style={cssVars({ '--band': color })}
          >
            {/* Band activity */}
            <Checkbox
              checked={band.enabled}
              onChange={(e) => onUpdateBand(band.id, { enabled: e.target.checked })}
              onClick={(e) => e.stopPropagation()}
              aria-label={`${loc.parametricEq.enabled} #${idx + 1}`}
            />

            {/* Band number with its colour */}
            <div className="flex size-5 shrink-0 items-center justify-center rounded-full bg-(--band) text-xxs font-extrabold text-fg">
              {idx + 1}
            </div>

            {/* Filter type */}
            {/* Choosing a type must not also select the band row. */}
            <span onClick={(e) => e.stopPropagation()}>
              <Select<ParametricBandDto['filter_type']>
                size="sm"
                aria-label={`#${idx + 1}`}
                value={band.filter_type}
                options={[
                  { value: 'peak', label: loc.parametricEq.peakBell },
                  { value: 'low-shelf', label: loc.parametricEq.lowShelf },
                  { value: 'high-shelf', label: loc.parametricEq.highShelf },
                ]}
                onChange={(filter_type) => onUpdateBand(band.id, { filter_type })}
                className="w-auto"
              />
            </span>

            {/* Frequency (Hz) */}
            <div className="flex w-37.5 items-center gap-1.5">
              <span className="text-xxs text-fg-muted">Freq:</span>
              <TextField
                type="number"
                size="sm"
                mono
                min="20"
                max="20000"
                step="1"
                value={band.freq}
                onChange={(e) => onUpdateBand(band.id, { freq: parseFloat(e.target.value) || 20 })}
                onClick={(e) => e.stopPropagation()}
                aria-label={loc.parametricEq.freqHzLabel}
                className="w-20 text-right"
              />
              <span className="text-xxs text-fg-muted">Hz</span>
            </div>

            {/* Gain (dB) */}
            <div className="flex w-52.5 items-center gap-1.5">
              <span className="text-xxs text-fg-muted">Gain:</span>
              <RangeSlider
                aria-label={loc.parametricEq.gainDbLabel}
                min={-24}
                max={12}
                step={0.5}
                value={band.gain_db}
                onChange={(v) => onUpdateBand(band.id, { gain_db: v })}
                onClick={(e) => e.stopPropagation()}
                className="w-25"
              />
              <span
                className={cn(
                  'w-14 text-right font-mono text-xs font-bold',
                  band.gain_db > 0 ? 'text-accent-cyan' : band.gain_db < 0 ? 'text-accent-pink' : 'text-fg-muted',
                )}
              >
                {band.gain_db > 0 ? `+${band.gain_db.toFixed(1)}` : band.gain_db.toFixed(1)} dB
              </span>
            </div>

            {/* Q factor */}
            <div className="flex w-35 items-center gap-1.5">
              <span className="text-xxs text-fg-muted">Q:</span>
              <TextField
                type="number"
                size="sm"
                mono
                min="0.1"
                max="10.0"
                step="0.05"
                value={band.q}
                onChange={(e) => onUpdateBand(band.id, { q: parseFloat(e.target.value) || 0.1 })}
                onClick={(e) => e.stopPropagation()}
                aria-label="Q"
                className="w-20 text-right"
              />
            </div>

            {/* Delete */}
            <IconButton
              size="sm"
              label={loc.parametricEq.deleteBand}
              onClick={(e) => {
                e.stopPropagation();
                onDeleteBand(band.id);
              }}
              className="ml-auto hover:text-accent-red"
            >
              <Trash2 />
            </IconButton>
          </div>
        );
      })}
    </div>
  </div>
);
