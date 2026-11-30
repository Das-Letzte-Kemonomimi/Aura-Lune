import React from 'react';
import { Badge, Button, Card, PageHeader } from '../../../components/ui';
import { BarChart3, Sparkles } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import type { RangeSelection } from '../rangeModel';
import type { Persona } from '../recapModel';
import type { StatsFormat } from '../statsFormat';
import { personaTitle, personaValue } from './personaLabels';
import { RangePicker } from './RangePicker';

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
        <RangePicker
          loc={loc}
          format={format}
          selection={selection}
          onSelectionChange={onSelectionChange}
          availableYears={availableYears}
          className="contents"
        />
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
