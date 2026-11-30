import React from 'react';
import { CamelotWheel, ColumnChart, Donut } from '../../../components/charts';
import { Waves } from '../../../components/ui/icons';
import { fmt } from '../../../utils/fmt';
import { PanelHint, SectionFrame } from './SectionFrame';
import type { SectionProps } from './sectionProps';

const ChartTitle = ({ children }: { children: React.ReactNode }) => (
  <h4 className="mb-2 text-xs font-bold tracking-wide text-fg-muted uppercase">{children}</h4>
);

export const SoundDnaSection = React.memo(function SoundDnaSection({ recap, loc, format }: SectionProps) {
  const { sound, tops } = recap;
  const hasTempo = sound.bpm_histogram.length > 0;
  const hasKeys = sound.keys.length > 0;
  const hasDecades = sound.decades.length > 0;
  const hasGenres = tops.genres.length > 0;

  return (
    <SectionFrame icon={<Waves size={16} />} tone="cyan" title={loc.stats.soundTitle}>
      {!hasTempo && !hasKeys && !hasDecades && <PanelHint>{loc.stats.noSoundData}</PanelHint>}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(64),1fr))] gap-6">
        {hasTempo && (
          <div>
            <ChartTitle>{loc.stats.bpmLabel}</ChartTitle>
            <ColumnChart
              label={loc.stats.bpmLabel}
              tableHeaders={[loc.stats.tableBpm, loc.stats.tablePlays]}
              tone="cyan"
              data={sound.bpm_histogram.map((b) => ({ label: String(b.start), value: b.plays }))}
              formatValue={format.number}
              labelEvery={Math.ceil(sound.bpm_histogram.length / 10)}
              formatBarLabel={format.compact}
              caption={loc.stats.barsPlaysHint}
            />
            {sound.avg_bpm !== null && (
              <p className="mt-2 text-xs text-fg-secondary">{fmt(loc.stats.avgBpm, Math.round(sound.avg_bpm))}</p>
            )}
          </div>
        )}
        {hasKeys && (
          <div>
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
        {hasDecades && (
          <div>
            <ChartTitle>{loc.stats.decadesLabel}</ChartTitle>
            <ColumnChart
              label={loc.stats.decadesLabel}
              tableHeaders={[loc.stats.tableCategory, loc.stats.tablePlays]}
              tone="pink"
              data={sound.decades.map((d) => ({ label: fmt(loc.stats.decadeName, d.decade), value: d.plays }))}
              formatValue={format.number}
              formatBarLabel={format.compact}
              caption={loc.stats.barsPlaysHint}
            />
          </div>
        )}
        <div>
          <ChartTitle>{loc.stats.genresLabel}</ChartTitle>
          {hasGenres ? (
            <Donut
              label={loc.stats.genresLabel}
              tableHeaders={[loc.stats.tableCategory, loc.stats.tableListening]}
              data={tops.genres.map((g) => ({ label: g.name, value: g.listened_ms }))}
              formatValue={format.time}
              otherLabel={loc.stats.otherLabel}
            />
          ) : (
            <PanelHint>{loc.stats.genresHint}</PanelHint>
          )}
        </div>
      </div>
    </SectionFrame>
  );
});
