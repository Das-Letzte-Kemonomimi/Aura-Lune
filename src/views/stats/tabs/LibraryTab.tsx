import React from 'react';
import { BarList } from '../../../components/charts/BarList';
import { Sparkline } from '../../../components/charts/Sparkline';
import { Card, CardOpenButton, ProgressBar } from '../../../components/ui';
import { Clock, Music, Play } from '../../../components/ui/icons';
import type { LibraryComposition, TrackRecord } from '../../../types/library';
import { fmt } from '../../../utils/fmt';
import { ChartTitle, Figure, PanelHint, SectionFrame } from '../sections/SectionFrame';
import type { SectionProps } from '../sections/sectionProps';

export interface LibraryTabProps extends SectionProps {
  /** `null` until it has loaded. */
  composition: LibraryComposition | null;
  onPlayTrack: (track: TrackRecord) => void;
}

/** The collection itself. Nothing here depends on the selected range. */
export const LibraryTab = React.memo(function LibraryTab({ recap, loc, format, composition, onPlayTrack }: LibraryTabProps) {
  const { library } = recap;
  const explored = library.total_tracks > 0 ? 1 - library.never_played / library.total_tracks : 0;

  return (
    <>
      <SectionFrame icon={<Music />} title={loc.stats.libraryTitle}>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(32),1fr))] gap-4">
          <Figure label={loc.stats.libraryTracks} value={format.number(library.total_tracks)} />
          <Figure label={loc.stats.neverPlayed} value={format.number(library.never_played)} />
          <Figure label={loc.stats.favorites} value={format.number(library.favorites)} />
          <Figure label={loc.stats.rated} value={format.number(library.rated)} />
        </div>
        {library.total_tracks > 0 && (
          <div className="mt-5">
            <ProgressBar value={explored * 100} tone="purple" label={loc.stats.exploredLabel} />
            <p className="mt-1.5 text-ui text-fg-secondary">
              {fmt(loc.stats.unexplored, Math.round((1 - explored) * 100))}
            </p>
          </div>
        )}
      </SectionFrame>

      <Card
        variant="panel"
        padding="lg"
        className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(80),1fr))] gap-x-10 gap-y-8"
      >
        {library.growth.length > 1 && (
          <div>
            <ChartTitle className="mb-4">{loc.stats.growthLabel}</ChartTitle>
            <Sparkline
              label={loc.stats.growthLabel}
              tableHeaders={[loc.stats.tableCategory, loc.stats.libraryTracks]}
              tone="purple"
              values={library.growth.map((g) => g.count)}
              categories={library.growth.map((g) => format.monthYear(g.month))}
              formatValue={format.number}
              showEnds
            />
          </div>
        )}
        <div>
          <ChartTitle className="mb-4">{loc.stats.formatsInLibrary}</ChartTitle>
          <BarList
            label={loc.stats.formatsInLibrary}
            tone="cyan"
            items={(composition?.formats ?? []).map((f) => ({
              key: f.format,
              label: f.format,
              value: f.count,
              display: `${format.number(f.count)} (${Math.round((f.count / (composition?.total_tracks || 1)) * 100)}%)`,
            }))}
          />
        </div>
      </Card>

      <SectionFrame icon={<Clock />} title={loc.stats.forgottenGems}>
        {library.forgotten_gems.length === 0 ? (
          <PanelHint>{loc.stats.forgottenEmpty}</PanelHint>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(80),1fr))] gap-x-8 gap-y-1">
            {library.forgotten_gems.map((track) => (
              <li key={track.id} className="relative -mx-2 flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-white/5">
                <CardOpenButton label={loc.stats.playTrackTooltip} onClick={() => onPlayTrack(track)} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-ui font-semibold text-fg">{track.title}</div>
                  <div className="truncate text-xs text-fg-muted">{track.artist}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-xs font-semibold text-fg tabular-nums">
                    {format.number(track.play_count ?? 0)} {loc.stats.playsUnit}
                  </div>
                  {track.last_played_at != null && (
                    <div className="text-xxs text-fg-muted">
                      {fmt(loc.stats.forgottenLast, format.dateFromSecs(track.last_played_at))}
                    </div>
                  )}
                </div>
                <Play size={16} fill="currentColor" aria-hidden="true" className="shrink-0 text-fg-muted" />
              </li>
            ))}
          </ul>
        )}
      </SectionFrame>
    </>
  );
});
