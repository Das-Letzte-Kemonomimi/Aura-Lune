import React from 'react';
import { BarList, Sparkline } from '../../../components/charts';
import { IconButton } from '../../../components/ui';
import { Music, Play } from '../../../components/ui/icons';
import type { TrackRecord } from '../../../types/library';
import { fmt } from '../../../utils/fmt';
import type { LibraryComposition } from '../statsModel';
import { Figure, PanelHint, SectionFrame } from './SectionFrame';
import type { SectionProps } from './sectionProps';

export interface LibrarySectionProps extends SectionProps {
  composition: LibraryComposition;
  onPlayTrack: (track: TrackRecord) => void;
}

const ChartTitle = ({ children }: { children: React.ReactNode }) => (
  <h4 className="mb-2 text-xs font-bold tracking-wide text-fg-muted uppercase">{children}</h4>
);

export const LibrarySection = React.memo(function LibrarySection({
  recap,
  loc,
  format,
  composition,
  onPlayTrack,
}: LibrarySectionProps) {
  const { library } = recap;
  const unexploredShare = library.total_tracks > 0 ? library.never_played / library.total_tracks : 0;

  return (
    <SectionFrame icon={<Music size={16} />} tone="green" title={loc.stats.libraryTitle}>
      <div className="mb-5 grid grid-cols-[repeat(auto-fit,minmax(--spacing(32),1fr))] gap-3">
        <Figure label={loc.stats.libraryTracks} value={format.number(library.total_tracks)} />
        <Figure label={loc.stats.neverPlayed} value={format.number(library.never_played)} />
        <Figure label={loc.stats.favorites} value={format.number(library.favorites)} />
        <Figure label={loc.stats.rated} value={format.number(library.rated)} />
      </div>
      {library.total_tracks > 0 && (
        <p className="mb-5 text-ui text-fg-secondary">{fmt(loc.stats.unexplored, Math.round(unexploredShare * 100))}</p>
      )}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(64),1fr))] gap-6">
        {library.growth.length > 1 && (
          <div>
            <ChartTitle>{loc.stats.growthLabel}</ChartTitle>
            <Sparkline
              label={loc.stats.growthLabel}
              tableHeaders={[loc.stats.tableCategory, loc.stats.libraryTracks]}
              tone="green"
              values={library.growth.map((g) => g.count)}
              categories={library.growth.map((g) => format.monthYear(g.month))}
              formatValue={format.number}
              showEnds
            />
          </div>
        )}
        <div>
          <ChartTitle>{loc.stats.formatsInLibrary}</ChartTitle>
          <BarList
            label={loc.stats.formatsInLibrary}
            tone="cyan"
            items={composition.formatBreakdown.map((f) => ({
              key: f.format,
              label: f.format,
              value: f.count,
              display: `${format.number(f.count)} (${f.percent}%)`,
            }))}
          />
        </div>
        <div>
          <ChartTitle>{loc.stats.forgottenGems}</ChartTitle>
          {library.forgotten_gems.length === 0 ? (
            <PanelHint>{loc.stats.forgottenEmpty}</PanelHint>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {library.forgotten_gems.map((track) => (
                <li key={track.id} className="flex items-center justify-between gap-2 rounded-lg bg-white/2 px-2.5 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-ui font-semibold text-fg">{track.title}</div>
                    <div className="truncate text-xs text-fg-muted">{track.artist}</div>
                  </div>
                  <div className="ml-auto shrink-0 text-right">
                    <div className="text-xs font-semibold text-fg tabular-nums">
                      {format.number(track.play_count ?? 0)} {loc.stats.playsUnit}
                    </div>
                    {track.last_played_at != null && (
                      <div className="text-xxs text-fg-muted">
                        {fmt(loc.stats.forgottenLast, format.dateFromSecs(track.last_played_at))}
                      </div>
                    )}
                  </div>
                  <IconButton
                    size="sm"
                    label={loc.stats.playTrackTooltip}
                    onClick={() => onPlayTrack(track)}
                    className="text-accent-pink hover:text-accent-pink"
                  >
                    <Play size={13} />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </SectionFrame>
  );
});
