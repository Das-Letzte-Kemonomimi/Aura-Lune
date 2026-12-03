import React, { useMemo } from 'react';
import { CamelotWheel, ColumnChart, Donut } from '../../../components/charts';
import { SegmentedControl } from '../../../components/ui';
import { Waves } from '../../../components/ui/icons';
import { usePersistedState } from '../../../hooks/usePersistedState';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import {
  ERA_GRANULARITY_STORAGE_KEY,
  buildEraBuckets,
  parseEraGranularity,
  type EraGranularity,
} from '../eraModel';
import { PanelHint, SectionFrame } from './SectionFrame';
import type { SectionProps } from './sectionProps';

const ChartTitle = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <h4 className={cn('mb-2 text-xs font-bold tracking-wide text-fg-muted uppercase', className)}>{children}</h4>
);

export const SoundDnaSection = React.memo(function SoundDnaSection({ recap, loc, format }: SectionProps) {
  const { sound, tops } = recap;
  const [eraStep, setEraStep] = usePersistedState<EraGranularity>(ERA_GRANULARITY_STORAGE_KEY, '10y', {
    parse: parseEraGranularity,
  });

  const hasTempo = sound.bpm_histogram.length > 0;
  const hasKeys = sound.keys.length > 0;
  const eraBuckets = useMemo(
    () => buildEraBuckets(sound, eraStep, loc.stats.decadeName),
    [eraStep, loc.stats.decadeName, sound],
  );
  const hasEras = eraBuckets.length > 0;
  const hasGenres = tops.genres.length > 0;

  return (
    <SectionFrame icon={<Waves size={16} />} tone="cyan" title={loc.stats.soundTitle}>
      {!hasTempo && !hasKeys && !hasEras && <PanelHint>{loc.stats.noSoundData}</PanelHint>}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2" data-testid="sound-dna-grid">
        {/* Row 1: Keys you play & Genres */}
        {hasKeys && (
          <div data-testid="sound-dna-card">
            <ChartTitle>{loc.stats.keysLabel}</ChartTitle>
            <CamelotWheel
              label={loc.stats.keysLabel}
              tableHeaders={[loc.stats.tableCategory, loc.stats.tablePlays]}
              keys={sound.keys}
              tone="amber"
              formatValue={format.number}
              legend={{
                less: loc.stats.legendLess,
                more: loc.stats.legendMore,
                rings: loc.stats.keysRingsHint,
                top: loc.stats.keysTop,
              }}
              className="mx-auto max-w-72"
            />
          </div>
        )}
        <div data-testid="sound-dna-card">
          <ChartTitle>{loc.stats.genresLabel}</ChartTitle>
          {hasGenres ? (
            <Donut
              label={loc.stats.genresLabel}
              tableHeaders={[loc.stats.tableCategory, loc.stats.tableListening]}
              data={tops.genres.map((g) => ({ label: g.name, value: g.listened_ms }))}
              formatValue={format.time}
              otherLabel={loc.stats.otherLabel}
              otherValue={tops.genres_other_ms}
              sliceLabels
            />
          ) : (
            <PanelHint>{loc.stats.genresHint}</PanelHint>
          )}
        </div>

        {/* Row 2: Tempo distribution & Music by era (10y / 5y / 1y) */}
        {hasTempo && (
          <div data-testid="sound-dna-card" className="flex flex-col">
            <div className="mb-2 flex min-h-7 items-center">
              <ChartTitle className="mb-0">{loc.stats.bpmLabel}</ChartTitle>
            </div>
            <ColumnChart
              label={loc.stats.bpmLabel}
              tableHeaders={[loc.stats.tableBpm, loc.stats.tablePlays]}
              tone="cyan"
              data={sound.bpm_histogram.map((b) => ({ label: String(b.start), value: b.plays }))}
              formatValue={format.number}
              labelEvery={Math.ceil(sound.bpm_histogram.length / 10)}
              formatBarLabel={format.compact}
              className="mt-auto"
              caption={
                sound.avg_bpm !== null ? (
                  <>
                    <span>{loc.stats.barsPlaysHint}</span>
                    <span>{fmt(loc.stats.avgBpm, Math.round(sound.avg_bpm))}</span>
                  </>
                ) : (
                  loc.stats.barsPlaysHint
                )
              }
            />
          </div>
        )}
        {hasEras && (
          <div data-testid="sound-dna-card" className="flex flex-col">
            <div className="mb-2 flex min-h-7 flex-wrap items-center justify-between gap-2">
              <ChartTitle className="mb-0">{loc.stats.eraLabel}</ChartTitle>
              <SegmentedControl
                size="sm"
                tone="pink"
                label={loc.stats.eraGranularityLabel}
                value={eraStep}
                onChange={setEraStep}
                items={[
                  { value: '10y', label: loc.stats.eraStep10y },
                  { value: '5y', label: loc.stats.eraStep5y },
                  { value: '1y', label: loc.stats.eraStep1y },
                ]}
              />
            </div>
            <ColumnChart
              label={loc.stats.eraLabel}
              tableHeaders={[loc.stats.tableCategory, loc.stats.tablePlays]}
              tone="pink"
              data={eraBuckets.map((d) => ({ label: d.label, value: d.plays }))}
              formatValue={format.number}
              labelEvery={eraBuckets.length > 8 ? Math.ceil(eraBuckets.length / 8) : 1}
              formatBarLabel={format.compact}
              className="mt-auto"
              caption={loc.stats.barsPlaysHint}
            />
          </div>
        )}
      </div>
    </SectionFrame>
  );
});
