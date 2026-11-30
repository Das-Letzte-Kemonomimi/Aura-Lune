import React from 'react';
import { Badge, Button, Card, PageHeader, SegmentedControl, Select } from '../../../components/ui';
import { BarChart3, Sparkles } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import { RANGE_PRESETS, yearOptions, type RangePreset, type RangeSelection } from '../rangeModel';
import type { Persona } from '../recapModel';
import type { StatsFormat } from '../statsFormat';
import { personaTitle, personaValue } from './personaLabels';

export interface HeroSectionProps {
  loc: Translations;
  format: StatsFormat;
  selection: RangeSelection;
  onSelectionChange: (selection: RangeSelection) => void;
  /** Years that have listening data, newest first. */
  availableYears: readonly number[];
  personas: readonly Persona[];
  onOpenRecapModal?: () => void;
}

const PRESET_LABELS: Record<RangePreset, (loc: Translations) => string> = {
  last_7_days: (loc) => loc.stats.range7d,
  last_30_days: (loc) => loc.stats.range30d,
  last_90_days: (loc) => loc.stats.range90d,
  month: (loc) => loc.stats.rangeMonth,
  year: (loc) => loc.stats.rangeYear,
  all_time: (loc) => loc.stats.rangeAll,
};

/** Title banner with the range selector, the Recap button and the listening-style chips. */
export const HeroSection = React.memo(function HeroSection({
  loc,
  format,
  selection,
  onSelectionChange,
  availableYears,
  personas,
  onOpenRecapModal,
}: HeroSectionProps) {
  const years = yearOptions(availableYears, selection.year);
  const showMonth = selection.preset === 'month';
  const showYear = selection.preset === 'month' || selection.preset === 'year';

  return (
    <Card variant="panel" padding="md" className="flex flex-col gap-4 border-line-accent bg-linear-135 from-accent-purple/20 to-accent-pink/15">
      <PageHeader
        icon={<BarChart3 size={20} />}
        title={loc.stats.title}
        description={loc.stats.subtitle}
        actions={
          onOpenRecapModal && (
            <Button variant="tinted" tone="pink" onClick={onOpenRecapModal} title={loc.nav.recapTitle || loc.nav.recap}>
              <Sparkles size={14} /> {loc.nav.recap}
            </Button>
          )
        }
      />
      <div className="flex flex-wrap items-center gap-3">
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
        {personas.map((persona) => {
          const Icon = persona.icon;
          return (
            <Badge key={persona.key} tone={persona.tone} size="sm" title={personaValue(persona, format)}>
              <Icon size={13} aria-hidden="true" />
              {personaTitle(loc, persona.key)} · {personaValue(persona, format)}
            </Badge>
          );
        })}
      </div>
    </Card>
  );
});
