import React from 'react';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { cssVars } from '../../../utils/cssVars';
import { fmt } from '../../../utils/fmt';
import { PEQ_BAND_COLORS, type ParametricBandDto } from '../../../utils/parametricEqMath';
import {
  Button,
  CardOpenButton,
  Checkbox,
  IconButton,
  LeavingList,
  RangeSlider,
  SectionHeader,
  Select,
  TextField,
} from '../../ui';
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
  <div className="flex flex-col gap-3 px-6 py-4">
    <SectionHeader
      title={loc.parametricEq.filterBands}
      count={bands.length}
      description={loc.parametricEq.filterBandsSubtitle}
      actions={
        <Button size="sm" onClick={onAddBand} disabled={bands.length >= MAX_BANDS}>
          <Plus /> {loc.parametricEq.addBand}
        </Button>
      }
    />

    {/* The number is part of the item, so a band that is leaving keeps its own. */}
    <LeavingList items={bands.map((band, idx) => ({ band, idx }))} keyOf={({ band }) => band.id} gap="0.375rem">
      {({ band, idx }) => (
        <div
          className={cn(
            'relative flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-3 py-2 transition-colors hover:bg-white/8',
            band.id === selectedBandId ? 'border-(--band) bg-white/8' : 'border-white/5 bg-white/2',
          )}
          style={cssVars({ '--band': PEQ_BAND_COLORS[idx % PEQ_BAND_COLORS.length] })}
        >
          <CardOpenButton
            label={fmt(loc.parametricEq.selectBand, idx + 1)}
            aria-pressed={band.id === selectedBandId}
            onClick={() => onSelectBand(band.id)}
          />

          <Checkbox
            checked={band.enabled}
            onChange={(e) => onUpdateBand(band.id, { enabled: e.target.checked })}
            aria-label={`${loc.parametricEq.enabled} #${idx + 1}`}
            className="relative z-2"
          />

          {/* Band number with its colour */}
          <div className="flex size-5 shrink-0 items-center justify-center rounded-full bg-(--band) text-xxs font-extrabold text-fg">
            {idx + 1}
          </div>

          {/* Lifted while its list is open, or the controls of the next rows would cover it. */}
          <span className="relative z-2 has-aria-expanded:z-50">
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

          <div className="flex items-center gap-1.5">
            <span className="text-xxs text-fg-muted">{loc.parametricEq.freqHzLabel}</span>
            <TextField
              type="number"
              size="sm"
              mono
              min="20"
              max="20000"
              step="1"
              value={band.freq}
              onChange={(e) => onUpdateBand(band.id, { freq: parseFloat(e.target.value) || 20 })}
              aria-label={loc.parametricEq.freqHzLabel}
              className="relative z-2 w-20 text-right"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-xxs text-fg-muted">{loc.parametricEq.gainDbLabel}</span>
            <RangeSlider
              aria-label={loc.parametricEq.gainDbLabel}
              min={-24}
              max={12}
              step={0.5}
              value={band.gain_db}
              onChange={(v) => onUpdateBand(band.id, { gain_db: v })}
              className="relative z-2 w-25"
            />
            <span
              className={cn(
                'w-11 text-right font-mono text-xs font-bold',
                band.gain_db > 0 ? 'text-accent-cyan' : band.gain_db < 0 ? 'text-accent-pink' : 'text-fg-muted',
              )}
            >
              {band.gain_db > 0 && '+'}
              {band.gain_db.toFixed(1)}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-xxs text-fg-muted">Q</span>
            <TextField
              type="number"
              size="sm"
              mono
              min="0.1"
              max="10.0"
              step="0.05"
              value={band.q}
              onChange={(e) => onUpdateBand(band.id, { q: parseFloat(e.target.value) || 0.1 })}
              aria-label="Q"
              className="relative z-2 w-20 text-right"
            />
          </div>

          <IconButton
            size="sm"
            label={loc.parametricEq.deleteBand}
            onClick={() => onDeleteBand(band.id)}
            className="relative z-2 ml-auto hover:text-accent-red"
          >
            <Trash2 />
          </IconButton>
        </div>
      )}
    </LeavingList>
  </div>
);
