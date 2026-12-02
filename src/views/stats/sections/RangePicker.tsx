import React from 'react';
import { SegmentedControl, Select } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { RANGE_PRESETS, yearOptions, type RangePreset, type RangeSelection } from '../rangeModel';
import type { StatsFormat } from '../statsFormat';

export interface RangePickerProps {
  loc: Translations;
  format: StatsFormat;
  selection: RangeSelection;
  onSelectionChange: (selection: RangeSelection) => void;
  /** Years that have listening data, newest first. */
  availableYears: readonly number[];
  className?: string;
}

const PRESET_LABELS: Record<RangePreset, (loc: Translations) => string> = {
  last_7_days: (loc) => loc.stats.range7d,
  last_30_days: (loc) => loc.stats.range30d,
  last_90_days: (loc) => loc.stats.range90d,
  month: (loc) => loc.stats.rangeMonth,
  year: (loc) => loc.stats.rangeYear,
  all_time: (loc) => loc.stats.rangeAll,
};

/** The range selector shared by the Stats tab and the Recap story: presets plus month and year pickers. */
export const RangePicker = React.memo(function RangePicker({
  loc,
  format,
  selection,
  onSelectionChange,
  availableYears,
  className,
}: RangePickerProps) {
  const years = yearOptions(availableYears, selection.year);
  const showMonth = selection.preset === 'month';
  const showYear = selection.preset === 'month' || selection.preset === 'year';

  return (
    <div className={cn('flex flex-wrap items-center gap-3', className)}>
      <SegmentedControl
        size="sm"
        tone="purple"
        label={loc.stats.rangeLabel}
        items={RANGE_PRESETS.map((preset) => ({ value: preset, label: PRESET_LABELS[preset](loc) }))}
        value={selection.preset}
        onChange={(preset) => onSelectionChange({ ...selection, preset })}
      />
      {showMonth && (
        <Select
          size="sm"
          className="w-auto"
          aria-label={loc.stats.pickMonth}
          value={selection.month}
          onChange={(e) => onSelectionChange({ ...selection, month: Number(e.target.value) })}
        >
          {Array.from({ length: 12 }, (_, i) => (
            <option key={i} value={i + 1}>
              {format.monthName(i + 1)}
            </option>
          ))}
        </Select>
      )}
      {showYear && (
        <Select
          size="sm"
          className="w-auto"
          aria-label={loc.stats.pickYear}
          value={selection.year}
          onChange={(e) => onSelectionChange({ ...selection, year: Number(e.target.value) })}
        >
          {years.map((year) => (
            <option key={year} value={year}>
              {year}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
});
