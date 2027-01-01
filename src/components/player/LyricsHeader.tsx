import React from 'react';
import type { Translations } from '../../i18n';
import { cn } from '../../utils/cn';
import { Badge, Chip, IconButton, SectionHeader } from '../ui';
import { Clock, FileText, Lock, Mic2, Radio, RefreshCw, Unlock, X } from '../ui/icons';
import type { LyricsDto } from './lyricsStore';
import { RomajiChip } from './RomajiChip';
import type { SongLyrics } from './useSongLyrics';

interface LyricsHeaderProps {
  loc: Translations;
  trackTitle: string;
  trackArtist: string;
  song: SongLyrics;
  /** Without the title: the full player shows it already. */
  isCinema: boolean;
  className?: string;
  isSyncMode: boolean;
  onToggleSyncMode: () => void;
  autoScroll: boolean;
  onToggleAutoScroll: () => void;
  onCycleRomaji: () => void;
  onRefresh: () => void;
  onClose?: () => void;
}

const SourceBadge: React.FC<{ loc: Translations['lyricsView']; lyrics: LyricsDto }> = ({ loc, lyrics }) => {
  const names = {
    local_lrc: loc.localLrcBadge,
    embedded: loc.embeddedBadge,
    auto_distributed: loc.autoSyncBadge,
    lrclib: lyrics.is_synced ? loc.lrcLibBadge : loc.lrcLibPlainBadge,
  };
  return (
    <Badge>
      {lyrics.is_synced ? <Radio size={12} /> : <FileText size={12} />}
      {names[lyrics.source]}
    </Badge>
  );
};

/** Title, source and display options of the lyrics. */
export const LyricsHeader: React.FC<LyricsHeaderProps> = ({
  loc,
  trackTitle,
  trackArtist,
  song,
  isCinema,
  className,
  isSyncMode,
  onToggleSyncMode,
  autoScroll,
  onToggleAutoScroll,
  onCycleRomaji,
  onRefresh,
  onClose,
}) => {
  const { lyrics } = song;
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-y-2',
        isCinema ? 'justify-end pb-2' : 'justify-between border-b border-line bg-black/35 px-5 py-3.5',
        className,
      )}
    >
      {!isCinema && (
        <SectionHeader
          icon={<Mic2 />}
          title={trackTitle || loc.lyricsView.title}
          description={trackArtist}
          className="min-w-0 grow basis-45"
        />
      )}

      <div className={cn('flex min-w-0 flex-wrap items-center gap-1.5', isCinema && 'justify-end')}>
        {lyrics && <SourceBadge loc={loc.lyricsView} lyrics={lyrics} />}

        {/* Edit/sync mode button */}
        <Chip pressed={isSyncMode} onClick={onToggleSyncMode} title={loc.lyricsView.syncModeTitle}>
          <Clock />
          {isSyncMode ? loc.lyricsView.syncToggleClose : loc.lyricsView.syncToggleOpen}
        </Chip>

        {lyrics?.is_synced && (
          <Chip pressed={autoScroll} onClick={onToggleAutoScroll}>
            {autoScroll ? <Lock /> : <Unlock />}
            {loc.lyricsView.autoScroll}
          </Chip>
        )}

        {song.japanese && <RomajiChip loc={loc} onCycle={onCycleRomaji} />}

        <IconButton variant="secondary" size="sm" label={loc.lyricsView.refreshTooltip} busy={song.loading} onClick={onRefresh}>
          <RefreshCw />
        </IconButton>
        {onClose && (
          <IconButton label={loc.lyricsView.closeTooltip} onClick={onClose}>
            <X />
          </IconButton>
        )}
      </div>
    </div>
  );
};
