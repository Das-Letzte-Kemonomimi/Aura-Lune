import React, { useMemo, useState } from 'react';
import { Button, Callout, Card, EmptyState } from '../../components/ui';
import { AlertTriangle, BarChart3 } from '../../components/ui/icons';
import { useRecap } from '../../hooks/useRecap';
import { usePersistedState } from '../../hooks/usePersistedState';
import type { Language } from '../../i18n';
import { getTranslations } from '../../i18n';
import type { AlbumRecord, TrackRecord } from '../../types/library';
import { derivePersonas } from './recapModel';
import { RANGE_STORAGE_KEY, defaultSelection, parseSelection, toRecapRange, type RangeSelection } from './rangeModel';
import { createStatsFormat } from './statsFormat';
import { computeLibraryComposition } from './statsModel';
import { AudiophileSection } from './sections/AudiophileSection';
import { HabitsSection } from './sections/HabitsSection';
import { HeroSection } from './sections/HeroSection';
import { KpiRow } from './sections/KpiRow';
import { LibrarySection } from './sections/LibrarySection';
import { RhythmSection } from './sections/RhythmSection';
import { SoundDnaSection } from './sections/SoundDnaSection';
import { StatsLoading } from './sections/StatsLoading';
import { TopChartsSection } from './sections/TopChartsSection';

export interface StatsDashboardViewProps {
  tracks: TrackRecord[];
  albums: AlbumRecord[];
  currentLang: Language;
  onPlayTrack: (track: TrackRecord) => void;
  onOpenStatsModal: (track: TrackRecord) => void;
  onOpenRecapModal?: () => void;
}

const serializeSelection = (selection: RangeSelection) => JSON.stringify(selection);

/** The explorable Stats tab: a range selector over eight sections, all fed by one `useRecap` call. */
export const StatsDashboardView: React.FC<StatsDashboardViewProps> = ({
  tracks,
  currentLang,
  onPlayTrack,
  onOpenStatsModal,
  onOpenRecapModal,
}) => {
  const loc = getTranslations(currentLang);
  const [utcOffsetMin] = useState(() => -new Date().getTimezoneOffset());
  const [nowSecs] = useState(() => Math.floor(Date.now() / 1000));
  const format = useMemo(() => createStatsFormat(loc, currentLang), [loc, currentLang]);
  const [initialSelection] = useState(() => defaultSelection());
  const [selection, setSelection] = usePersistedState<RangeSelection>(RANGE_STORAGE_KEY, initialSelection, {
    parse: parseSelection,
    serialize: serializeSelection,
  });
  const { data: recap, loading, error, reload } = useRecap(toRecapRange(selection));

  const composition = useMemo(() => computeLibraryComposition(tracks), [tracks]);
  const tracksById = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);
  const personas = useMemo(() => (recap ? derivePersonas(recap) : []), [recap]);
  const hasListening = recap !== null && (recap.totals.plays > 0 || recap.totals.listened_ms > 0);

  return (
    <div className="flex flex-col gap-5">
      <HeroSection
        loc={loc}
        format={format}
        selection={selection}
        onSelectionChange={setSelection}
        availableYears={recap?.available_years ?? []}
        personas={personas}
        onOpenRecapModal={onOpenRecapModal}
      />

      {loading && <StatsLoading label={loc.stats.loading} />}

      {error !== null && (
        <Callout tone="danger" icon={<AlertTriangle size={16} />}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              <strong>{loc.stats.loadError}</strong> {error}
            </span>
            <Button size="sm" onClick={reload}>
              {loc.stats.retry}
            </Button>
          </div>
        </Callout>
      )}

      {recap && !hasListening && (
        <>
          <Card variant="panel" padding="none" data-testid="stats-range-empty-card">
            <EmptyState
              icon={<BarChart3 size={22} />}
              title={loc.stats.rangeEmpty}
              description={loc.recapModal.noHistoryDesc}
            />
          </Card>
          <LibrarySection recap={recap} loc={loc} format={format} composition={composition} onPlayTrack={onPlayTrack} />
        </>
      )}

      {recap && hasListening && (
        <>
          <KpiRow recap={recap} loc={loc} format={format} />
          {/* Two cards side by side where there is room (a full-HD window), one under the other where not. */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(104),1fr))] items-stretch gap-5">
            <TopChartsSection
              recap={recap}
              loc={loc}
              format={format}
              tracksById={tracksById}
              onPlayTrack={onPlayTrack}
              onOpenStatsModal={onOpenStatsModal}
            />
            <HabitsSection recap={recap} loc={loc} format={format} />
          </div>
          <RhythmSection recap={recap} loc={loc} format={format} utcOffsetMin={utcOffsetMin} nowSecs={nowSecs} />
          <SoundDnaSection recap={recap} loc={loc} format={format} />
          <AudiophileSection recap={recap} loc={loc} format={format} />
          <LibrarySection recap={recap} loc={loc} format={format} composition={composition} onPlayTrack={onPlayTrack} />
        </>
      )}
    </div>
  );
};
