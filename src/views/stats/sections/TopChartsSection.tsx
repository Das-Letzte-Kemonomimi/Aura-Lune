import React, { useState } from 'react';
import { BarList, type BarListItem, type RankChipLabels } from '../../../components/charts';
import { IconButton, SegmentedControl } from '../../../components/ui';
import { BarChart3, Medal, Play } from '../../../components/ui/icons';
import type { TrackRecord } from '../../../types/library';
import type { TopItem } from '../../../types/recap';
import { fmt } from '../../../utils/fmt';
import { rankMovement } from '../recapModel';
import { PanelHint, SectionFrame } from './SectionFrame';
import type { SectionProps } from './sectionProps';

type Tab = 'tracks' | 'artists' | 'albums' | 'genres';

export interface TopChartsSectionProps extends SectionProps {
  /** Library tracks by id, to play or inspect a ranked track. */
  tracksById: ReadonlyMap<number, TrackRecord>;
  onPlayTrack: (track: TrackRecord) => void;
  onOpenStatsModal: (track: TrackRecord) => void;
}

export const TopChartsSection = React.memo(function TopChartsSection({
  recap,
  loc,
  format,
  tracksById,
  onPlayTrack,
  onOpenStatsModal,
}: TopChartsSectionProps) {
  const [tab, setTab] = useState<Tab>('tracks');
  const comparable = recap.totals.prev !== null;
  const chipLabels: RankChipLabels = {
    new: loc.stats.rankNew,
    up: (by) => fmt(loc.stats.rankUp, by),
    down: (by) => fmt(loc.stats.rankDown, by),
    same: loc.stats.rankSame,
  };

  const toItem = (item: TopItem, index: number): BarListItem => {
    const track = tab === 'tracks' && item.id !== null ? tracksById.get(item.id) : undefined;
    const parts = [item.plays > 0 ? `${format.number(item.plays)} ${loc.stats.playsUnit}` : null, format.time(item.listened_ms)];
    return {
      key: `${tab}-${item.id ?? item.name}`,
      label: item.name,
      sublabel: item.subtitle,
      value: item.plays,
      display: parts.filter(Boolean).join(' · '),
      coverUrl: item.cover_path,
      movement: rankMovement(index + 1, item.prev_rank, comparable),
      actions: track && (
        <>
          <IconButton size="sm" label={loc.stats.viewTrackStatsTooltip} onClick={() => onOpenStatsModal(track)}>
            <BarChart3 size={13} />
          </IconButton>
          <IconButton
            size="sm"
            label={loc.stats.playTrackTooltip}
            onClick={() => onPlayTrack(track)}
            className="rounded-full bg-accent-gradient text-on-accent hover:text-on-accent"
          >
            <Play size={12} fill="currentColor" />
          </IconButton>
        </>
      ),
    };
  };

  const items = recap.tops[tab];
  return (
    <SectionFrame
      icon={<Medal size={16} />}
      tone="amber"
      title={loc.stats.topCharts}
      aside={
        <SegmentedControl
          size="sm"
          tone="amber"
          label={loc.stats.topCharts}
          items={[
            { value: 'tracks', label: loc.stats.tabTracks },
            { value: 'artists', label: loc.stats.tabArtists },
            { value: 'albums', label: loc.stats.tabAlbums },
            { value: 'genres', label: loc.stats.tabGenres },
          ]}
          value={tab}
          onChange={setTab}
        />
      }
    >
      {items.length === 0 ? (
        <PanelHint>{tab === 'genres' ? loc.stats.genresHint : loc.stats.topEmpty}</PanelHint>
      ) : (
        <BarList label={loc.stats.topCharts} items={items.map(toItem)} tone="amber" rankChipLabels={chipLabels} />
      )}
    </SectionFrame>
  );
});
