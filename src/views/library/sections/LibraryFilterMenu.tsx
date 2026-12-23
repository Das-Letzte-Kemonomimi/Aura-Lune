import React, { useMemo, useState } from 'react';
import { Button, Checkbox, Chip, Popover } from '../../../components/ui';
import { ListFilter } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';
import type { LibraryViewProps } from '../LibraryView';
import { albumDecades, CAMELOT_KEYS, decadeLabel, RATING_FLOORS, type TempoRange } from './libraryFilterModel';
import { tempoLabel } from './libraryLabels';

const FORMATS = ['flac', 'mp3', 'opus', 'wav', 'lossless'] as const;
const TEMPOS: readonly TempoRange[] = ['slow', 'medium', 'fast'];

/** Filter button with the number of active filters, opening a panel of its choices. */
export function FilterMenu({ loc, activeCount, children }: { loc: Translations; activeCount: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      role="dialog"
      label={loc.library.filter}
      align="end"
      className="max-h-[65vh] w-88 max-w-[90vw] gap-3 overflow-y-auto p-4"
      trigger={
        <Button
          variant={activeCount > 0 ? 'tinted' : 'secondary'}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          <ListFilter /> {activeCount > 0 ? fmt(loc.library.filterCount, String(activeCount)) : loc.library.filter}
        </Button>
      }
    >
      {children}
    </Popover>
  );
}

/** One row of choices; the active one is cleared by clicking it again. */
export function FilterChoices<V extends string | number>({ label, options, value, onChange }: {
  label: string;
  options: readonly { value: V; label: React.ReactNode }[];
  value: V | null;
  onChange: (value: V | null) => void;
}) {
  return (
    <div role="group" aria-label={label}>
      <div className="mb-1.5 text-xs font-semibold text-fg-muted">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <Chip key={option.value} pressed={option.value === value} onClick={() => onChange(option.value === value ? null : option.value)}>
            {option.label}
          </Chip>
        ))}
      </div>
    </div>
  );
}

export type TrackFilterFieldsProps = Pick<
  LibraryViewProps,
  | 'loc'
  | 'albums'
  | 'libraryFormatFilter'
  | 'setLibraryFormatFilter'
  | 'trackFilters'
  | 'updateTrackFilters'
  | 'hideDuplicates'
  | 'setHideDuplicates'
>;

/** Track filters: format, rating, tempo, decade, key and duplicates. */
export function TrackFilterFields({
  loc,
  albums,
  libraryFormatFilter,
  setLibraryFormatFilter,
  trackFilters,
  updateTrackFilters,
  hideDuplicates,
  setHideDuplicates,
}: TrackFilterFieldsProps) {
  const decades = useMemo(() => albumDecades(albums), [albums]);
  return (
    <>
      <FilterChoices
        label={loc.library.format}
        options={FORMATS.map((value) => ({ value, label: value === 'lossless' ? loc.library.lossless : value.toUpperCase() }))}
        value={FORMATS.find((format) => format === libraryFormatFilter) ?? null}
        onChange={(format) => setLibraryFormatFilter(format ?? 'all')}
      />
      <FilterChoices
        label={loc.library.rating}
        options={RATING_FLOORS.map((value) => ({ value, label: value === 5 ? fmt(loc.library.ratingStars, '5') : fmt(loc.library.ratingAtLeast, String(value)) }))}
        value={RATING_FLOORS.find((stars) => stars === trackFilters.minRating) ?? null}
        onChange={(minRating) => updateTrackFilters({ minRating })}
      />
      <FilterChoices
        label={loc.library.tempo}
        options={TEMPOS.map((value) => ({ value, label: tempoLabel(loc, value) }))}
        value={trackFilters.tempo}
        onChange={(tempo) => updateTrackFilters({ tempo })}
      />
      {decades.length > 0 && (
        <FilterChoices
          label={loc.library.decade}
          options={decades.map((value) => ({ value, label: decadeLabel(value) }))}
          value={trackFilters.decade}
          onChange={(decade) => updateTrackFilters({ decade })}
        />
      )}
      <FilterChoices
        label={loc.library.colKey}
        options={CAMELOT_KEYS.map((value) => ({ value, label: value }))}
        value={trackFilters.key}
        onChange={(key) => updateTrackFilters({ key })}
      />
      <Checkbox label={loc.library.hideDuplicatesTooltip} checked={hideDuplicates} onChange={() => setHideDuplicates(!hideDuplicates)} />
    </>
  );
}
