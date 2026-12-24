import React, { useMemo, useState } from 'react';
import { Button, Callout, Card, EmptyState, PageHeader, SegmentedControl, ViewPage } from '../../components/ui';
import { AlertTriangle, BarChart3, Sparkles } from '../../components/ui/icons';
import { useLibraryComposition } from '../../hooks/useLibraryComposition';
import { useRecap } from '../../hooks/useRecap';
import { useTracksById } from '../../hooks/useTracksById';
import { usePersistedState } from '../../hooks/usePersistedState';
import type { Language } from '../../i18n';
import { getTranslations } from '../../i18n';
import type { TrackRecord } from '../../types/library';
import { derivePersonas } from './recapModel';
import { RANGE_STORAGE_KEY, defaultSelection, parseSelection, toRecapRange, type RangeSelection } from './rangeModel';
import { createStatsFormat } from './statsFormat';
import { RangePicker } from './sections/RangePicker';
import { StatsLoading } from './sections/StatsLoading';
import { LibraryTab } from './tabs/LibraryTab';
import { OverviewTab } from './tabs/OverviewTab';
import { RhythmTab } from './tabs/RhythmTab';
import { SoundTab } from './tabs/SoundTab';

export interface StatsDashboardViewProps {
  currentLang: Language;
  onPlayTrack: (track: TrackRecord) => void;
  onOpenStatsModal: (track: TrackRecord) => void;
  onOpenArtist: (name: string) => void;
  onOpenAlbum: (albumId: number) => void;
  onOpenRecapModal?: () => void;
}

const STATS_TABS = ['overview', 'rhythm', 'sound', 'library'] as const;
type StatsTab = (typeof STATS_TABS)[number];

const TAB_STORAGE_KEY = 'auralune_stats_tab';

const parseTab = (raw: string | null): StatsTab => STATS_TABS.find((tab) => tab === raw) ?? 'overview';
const serializeSelection = (selection: RangeSelection) => JSON.stringify(selection);

/** Listening statistics: one range over the Overview, Rhythm and Sound tabs, plus the Library tab, which has no range. */
export const StatsDashboardView: React.FC<StatsDashboardViewProps> = ({
  currentLang,
  onPlayTrack,
  onOpenStatsModal,
  onOpenArtist,
  onOpenAlbum,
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
  const [tab, setTab] = usePersistedState<StatsTab>(TAB_STORAGE_KEY, 'overview', { parse: parseTab });
  const { data: recap, loading, error, reload } = useRecap(toRecapRange(selection));

  const composition = useLibraryComposition(tab === 'library');
  const topTrackIds = useMemo(() => (recap?.tops.tracks ?? []).flatMap((item) => item.id ?? []), [recap]);
  const tracksById = useTracksById(topTrackIds);
  const personas = useMemo(() => (recap ? derivePersonas(recap) : []), [recap]);

  const tabLabels: Record<StatsTab, string> = {
    overview: loc.stats.viewOverview,
    rhythm: loc.stats.viewRhythm,
    sound: loc.stats.viewSound,
    library: loc.stats.viewLibrary,
  };

  const content = () => {
    if (!recap) return null;
    const section = { recap, loc, format };
    if (tab === 'library') return <LibraryTab {...section} composition={composition} onPlayTrack={onPlayTrack} />;
    if (recap.totals.plays === 0 && recap.totals.listened_ms === 0) {
      return (
        <Card variant="panel" padding="none">
          <EmptyState
            icon={<BarChart3 size={22} />}
            title={loc.stats.rangeEmpty}
            description={loc.recapModal.noHistoryDesc}
          />
        </Card>
      );
    }
    if (tab === 'rhythm') return <RhythmTab {...section} utcOffsetMin={utcOffsetMin} nowSecs={nowSecs} />;
    if (tab === 'sound') return <SoundTab {...section} onAnalysisFinished={reload} />;
    return (
      <OverviewTab
        {...section}
        utcOffsetMin={utcOffsetMin}
        personas={personas}
        tracksById={tracksById}
        onPlayTrack={onPlayTrack}
        onOpenStatsModal={onOpenStatsModal}
        onOpenArtist={onOpenArtist}
        onOpenAlbum={onOpenAlbum}
      />
    );
  };

  return (
    <ViewPage>
      <div className="flex flex-col gap-4">
        <PageHeader
          icon={<BarChart3 />}
          title={loc.stats.title}
          actions={
            onOpenRecapModal && (
              <Button variant="secondary" onClick={onOpenRecapModal} title={loc.nav.recapTitle || loc.nav.recap}>
                <Sparkles /> {loc.nav.recap}
              </Button>
            )
          }
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedControl
            label={loc.stats.title}
            items={STATS_TABS.map((value) => ({ value, label: tabLabels[value] }))}
            value={tab}
            onChange={setTab}
          />
          {tab !== 'library' && (
            <RangePicker
              loc={loc}
              format={format}
              selection={selection}
              onSelectionChange={setSelection}
              availableYears={recap?.available_years ?? []}
              className="flex flex-wrap items-center gap-2"
            />
          )}
        </div>
      </div>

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

      {recap && (
        <div role="tabpanel" aria-label={tabLabels[tab]} className="flex flex-col gap-5">
          {content()}
        </div>
      )}
    </ViewPage>
  );
};
