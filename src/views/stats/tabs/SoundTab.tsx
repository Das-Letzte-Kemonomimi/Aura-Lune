import React, { useMemo } from 'react';
import { BarList } from '../../../components/charts/BarList';
import { CamelotWheel } from '../../../components/charts/CamelotWheel';
import { ColumnChart } from '../../../components/charts/ColumnChart';
import { ProgressBar, SegmentedControl } from '../../../components/ui';
import { Headphones, Music, Waves } from '../../../components/ui/icons';
import { parseOneOf, usePersistedState } from '../../../hooks/usePersistedState';
import type { LabelMs } from '../../../types/recap';
import { fmt } from '../../../utils/fmt';
import { ERA_GRANULARITIES, ERA_GRANULARITY_STORAGE_KEY, buildEraBuckets, type EraGranularity } from '../eraModel';
import { ChartTitle, PanelHint, SectionFrame } from '../sections/SectionFrame';
import type { SectionProps } from '../sections/sectionProps';
import { TempoAnalysisProgress } from '../sections/TempoAnalysisProgress';

const COLUMNS = 'grid grid-cols-[repeat(auto-fit,minmax(--spacing(80),1fr))] gap-x-10 gap-y-8';

export interface SoundTabProps extends SectionProps {
  /** The background analysis found new tempos and keys. */
  onAnalysisFinished: () => void;
}

/** What the music is: genres and release years. */
function GenresAndEras({ recap, loc, format }: SectionProps) {
  const { sound, tops } = recap;
  const [eraStep, setEraStep] = usePersistedState<EraGranularity>(ERA_GRANULARITY_STORAGE_KEY, '10y', {
    parse: parseOneOf(ERA_GRANULARITIES),
  });
  const eras = useMemo(
    () => buildEraBuckets(sound, eraStep, loc.stats.decadeName),
    [eraStep, loc.stats.decadeName, sound],
  );

  return (
    <SectionFrame icon={<Music size={16} />} title={loc.stats.musicTitle}>
      <div className={COLUMNS}>
        <div>
          <div className="mb-3 flex min-h-9 items-center">
            <ChartTitle className="mb-0">{loc.stats.genresLabel}</ChartTitle>
          </div>
          {tops.genres.length > 0 ? (
            <BarList
              label={loc.stats.genresLabel}
              tone="pink"
              items={tops.genres.map((genre) => ({
                key: genre.name,
                label: genre.name,
                value: genre.listened_ms,
                display: `${format.time(genre.listened_ms)} · ${format.percent(genre.share)}`,
              }))}
            />
          ) : (
            <PanelHint>{loc.stats.genresHint}</PanelHint>
          )}
        </div>
        {eras.length > 0 && (
          <div>
            <div className="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-2">
              <ChartTitle className="mb-0">{loc.stats.eraLabel}</ChartTitle>
              <SegmentedControl
                size="sm"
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
              data={eras.map((era) => ({ label: era.label, value: era.plays }))}
              formatValue={format.number}
              formatBarLabel={format.compact}
              caption={loc.stats.barsPlaysHint}
            />
          </div>
        )}
      </div>
    </SectionFrame>
  );
}

/** Tempo and keys, which only analysed tracks have: each chart says how much of the listening it covers. */
function TempoAndKeys({ recap, loc, format, onAnalysisFinished }: SoundTabProps) {
  const { sound } = recap;
  const hasTempo = sound.bpm_histogram.length > 0;
  const hasKeys = sound.keys.length > 0;
  const coverage = (share: number) => fmt(loc.stats.analysedShare, share > 0 && share < 0.01 ? '<1' : Math.round(share * 100));

  return (
    <SectionFrame icon={<Waves size={16} />} title={loc.stats.tempoKeysTitle}>
      <TempoAnalysisProgress loc={loc} onFinished={onAnalysisFinished} />
      {!hasTempo && !hasKeys && <PanelHint>{loc.stats.noSoundData}</PanelHint>}
      <div className={COLUMNS}>
        {hasTempo && (
          <div>
            <ChartTitle className="mb-0">{loc.stats.bpmLabel}</ChartTitle>
            <p className="mb-3 text-xs text-fg-muted">{coverage(sound.bpm_coverage)}</p>
            <ColumnChart
              label={loc.stats.bpmLabel}
              tableHeaders={[loc.stats.tableBpm, loc.stats.tablePlays]}
              tone="pink"
              data={sound.bpm_histogram.map((b) => ({ label: String(b.start), value: b.plays }))}
              formatValue={format.number}
              formatBarLabel={format.compact}
              caption={
                <>
                  <span>{loc.stats.barsPlaysHint}</span>
                  {sound.median_bpm !== null && <span>{fmt(loc.stats.typicalBpm, Math.round(sound.median_bpm))}</span>}
                </>
              }
            />
          </div>
        )}
        {hasKeys && (
          <div>
            <ChartTitle className="mb-0">{loc.stats.keysLabel}</ChartTitle>
            <p className="mb-3 text-xs text-fg-muted">{coverage(sound.key_coverage)}</p>
            <CamelotWheel
              label={loc.stats.keysLabel}
              tableHeaders={[loc.stats.tableCategory, loc.stats.tablePlays]}
              keys={sound.keys}
              tone="pink"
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
      </div>
    </SectionFrame>
  );
}

function AudioQuality({ recap, loc, format }: SectionProps) {
  const { audiophile } = recap;
  const { dsp } = audiophile;
  const effects = [
    { label: loc.stats.dspTempo, ms: dsp.tempo_ms },
    { label: loc.stats.dspPitch, ms: dsp.pitch_ms },
    { label: loc.stats.dspEq, ms: dsp.eq_ms },
    { label: loc.stats.dspStems, ms: dsp.stems_ms },
  ]
    .filter((effect) => effect.ms > 0)
    .sort((a, b) => b.ms - a.ms);
  const list = (title: string, items: readonly LabelMs[], name = (label: string) => label) =>
    items.length > 0 && (
      <div>
        <ChartTitle className="mb-4">{title}</ChartTitle>
        <BarList
          label={title}
          tone="cyan"
          items={items.map((item) => ({
            key: item.label,
            label: name(item.label),
            value: item.ms,
            display: format.time(item.ms),
          }))}
        />
      </div>
    );

  return (
    <SectionFrame icon={<Headphones size={16} />} title={loc.stats.audioTitle}>
      <div className="mb-7">
        <div className="mb-1.5 flex justify-between gap-2 text-ui">
          <span className="font-semibold text-fg">{loc.stats.hiresShare}</span>
          <span className="font-bold text-fg tabular-nums">{format.percent(audiophile.hires_share)}</span>
        </div>
        <ProgressBar value={audiophile.hires_share * 100} tone="cyan" label={loc.stats.hiresShare} />
        <p className="mt-1 text-xs text-fg-muted">{loc.stats.hiresDesc}</p>
      </div>
      <div className={COLUMNS}>
        {list(loc.stats.formatsLabel, audiophile.by_format)}
        {list(loc.stats.sampleRatesLabel, audiophile.sample_rates, (rate) =>
          fmt(loc.stats.khzUnit, format.number(Number(rate) / 1000)),
        )}
        {list(loc.stats.dspTitle, effects)}
      </div>
    </SectionFrame>
  );
}

/** What was played: genres and eras first, then tempo and keys, then audio quality. */
export const SoundTab = React.memo(function SoundTab(props: SoundTabProps) {
  return (
    <>
      <GenresAndEras {...props} />
      <TempoAndKeys {...props} />
      <AudioQuality {...props} />
    </>
  );
});
