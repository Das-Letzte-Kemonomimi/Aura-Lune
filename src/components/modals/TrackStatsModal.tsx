import React, { useId, useState } from 'react';
import { Flame, Clock, BarChart3, Calendar, CheckCircle2, RefreshCw, RotateCcw, SkipForward } from '../ui/icons';
import type { Language } from '../../i18n';
import { getTranslations } from '../../i18n';
import { formatListenTime, formatTime, formatRelativeTime as formatRelativeTimeBase } from '../../utils/timeFormat';
import { fmt } from '../../utils/fmt';
import { Sparkline } from '../charts';
import { useTrackListeningStats } from '../../hooks/useRecap';
import { intlLocale } from '../../views/stats/statsFormat';
import { Badge, Button, Card, ModalBody, ModalFooter, ModalHeader, ModalShell, StatTile } from '../ui';

export interface TrackStatsData {
  id: number;
  title: string;
  artist: string;
  album?: string | null;
  path: string;
  duration_ms: number;
  format: string;
  sample_rate: number;
  channels: number;
  bit_depth?: number | null;
  play_count?: number | null;
  last_played_at?: number | null;
  source?: string | null;
  source_url?: string | null;
}

interface TrackStatsModalProps {
  track: TrackStatsData | null;
  currentLang: Language;
  onClose: () => void;
  onResetPlays?: (trackId: number) => void;
}

export const TrackStatsModal: React.FC<TrackStatsModalProps> = ({
  track,
  currentLang,
  onClose,
  onResetPlays,
}) => {
  const [currentTimestamp] = useState(() => Math.floor(Date.now() / 1000));
  const titleId = useId();
  const stats = useTrackListeningStats(track?.id ?? null);

  if (!track) return null;

  const loc = getTranslations(currentLang);

  const units = { hours: loc.stats.hoursUnit, mins: loc.stats.minsUnit, secs: loc.stats.secsUnit };
  const formatTotalTime = (totalMs: number) => formatListenTime(totalMs, units);

  const formatDate = (timestamp?: number | null) => {
    if (!timestamp) return loc.player.neverPlayed;
    const date = new Date(timestamp * 1000);
    return date.toLocaleString(intlLocale(currentLang));
  };

  const formatRelativeTime = (timestamp?: number | null) =>
    formatRelativeTimeBase(
      timestamp,
      {
        never: loc.player.neverPlayed,
        justNow: loc.stats.relativeJustNow,
        minutesAgo: loc.stats.relativeMinutesAgo,
        hoursAgo: loc.stats.relativeHoursAgo,
        daysAgo: loc.stats.relativeDaysAgo,
        oneDayAgo: loc.stats.relativeOneDayAgo,
      },
      currentTimestamp,
    );

  // The recorded listening time is exact; until it loads (or if it fails) estimate from the play count.
  const totalListenedMs = stats.data?.listened_ms ?? (track.play_count || 0) * track.duration_ms;
  const percent = (share: number) => `${Math.round(share * 100)}%`;
  const months = stats.data?.plays_per_month ?? [];

  return (
    <ModalShell onClose={onClose} layer="studio" size="md" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.player.statsTitle}
        subtitle={`${loc.player.trackStats} • ${fmt(loc.trackStatsModal.idLabel, track.id)}`}
        icon={<BarChart3 size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody className="flex flex-col gap-4">
        {/* Title and artist */}
        <div>
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <h3 className="text-xl font-bold text-fg">{track.title}</h3>
            {track.source === 'ytdlp' && (
              <Badge tone="purple" size="xs" mono>
                yt-dlp
              </Badge>
            )}
          </div>
          <p className="text-sm font-semibold text-accent-pink">
            {track.artist} {track.album ? `• ${track.album}` : ''}
          </p>
          {track.source === 'ytdlp' && track.source_url && (
            <p className="mt-1 truncate font-mono text-xs text-fg-muted" title={track.source_url}>
              {track.source_url}
            </p>
          )}
        </div>

        {/* Listening metric tiles */}
        <div className="grid grid-cols-3 gap-2.5">
          <StatTile
            size="sm"
            tone="amber"
            icon={<Flame size={14} />}
            label={loc.player.playCount}
            value={<span className="text-2xl">{track.play_count || 0}</span>}
            hint={track.play_count === 1 ? loc.trackStatsModal.singlePlay : `${track.play_count || 0} ${loc.player.plays}`}
          />
          <StatTile
            size="sm"
            tone="purple"
            icon={<Clock size={14} />}
            label={loc.trackStatsModal.totalTime}
            value={formatTotalTime(totalListenedMs)}
            hint={loc.trackStatsModal.trackDuration.replace('{t}', formatTime(track.duration_ms))}
          />
          <StatTile
            size="sm"
            tone="cyan"
            icon={<RefreshCw size={14} />}
            label={loc.player.lastPlayed}
            value={formatRelativeTime(track.last_played_at)}
            hint={formatDate(track.last_played_at)}
          />
        </div>

        {stats.data && (
          <>
            <div className="grid grid-cols-3 gap-2.5">
              <StatTile
                size="sm"
                tone="green"
                icon={<Calendar size={14} />}
                label={loc.trackStatsModal.firstPlayed}
                value={formatDate(stats.data.first_played_at)}
              />
              <StatTile
                size="sm"
                tone="red"
                icon={<SkipForward size={14} />}
                label={loc.trackStatsModal.skipRate}
                value={percent(stats.data.skip_rate)}
              />
              <StatTile
                size="sm"
                tone="cyan"
                icon={<CheckCircle2 size={14} />}
                label={loc.trackStatsModal.completion}
                value={percent(stats.data.completion_rate)}
              />
            </div>
            <Card padding="sm" className="flex flex-col gap-2">
              <span className="label-caps">{loc.trackStatsModal.last12Months}</span>
              <Sparkline
                label={loc.trackStatsModal.last12Months}
                tableHeaders={[loc.trackStatsModal.tableMonth, loc.stats.tablePlays]}
                tone="amber"
                values={months.map((m) => m.count)}
                categories={months.map((m) => m.month)}
              />
              {stats.data.best_day && (
                <span className="text-xs text-fg-secondary">
                  {loc.trackStatsModal.bestDay}: {stats.data.best_day.date}
                </span>
              )}
            </Card>
          </>
        )}
        {stats.error !== null && <p className="text-xs text-fg-muted">{loc.stats.loadError}</p>}

        {/* Technical details and file path */}
        <Card padding="sm" className="flex flex-col gap-2 text-ui">
          <div className="flex justify-between border-b border-line pb-1.5">
            <span className="text-fg-muted">{loc.trackStatsModal.formatCodec}</span>
            <span className="font-mono font-bold text-accent-cyan">
              {track.format} {track.bit_depth ? `• ${fmt(loc.trackStatsModal.bitDepth, track.bit_depth)}` : ''} • {fmt(loc.trackStatsModal.khz, Math.round(track.sample_rate / 1000))}
            </span>
          </div>
          <div className="flex justify-between border-b border-line pb-1.5">
            <span className="text-fg-muted">{loc.trackStatsModal.audioChannels}</span>
            <span className="font-semibold text-fg">
              {track.channels === 2 ? loc.trackStatsModal.stereoChannels : fmt(loc.trackStatsModal.channels, track.channels)}
            </span>
          </div>
          <div className="flex flex-col gap-1 pt-1">
            <span className="text-fg-muted">{loc.trackStatsModal.filePath}</span>
            <span className="font-mono text-xs break-all text-fg-secondary">{track.path}</span>
          </div>
        </Card>
      </ModalBody>

      <ModalFooter className="justify-between">
        {onResetPlays && (track.play_count || 0) > 0 ? (
          <Button
            variant="danger"
            size="sm"
            onClick={() => onResetPlays(track.id)}
            title={loc.trackStatsModal.resetPlaysTooltip}
          >
            <RotateCcw />
            {loc.player.resetStats}
          </Button>
        ) : (
          <div />
        )}
        <Button onClick={onClose}>
          {loc.common.close}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
};
