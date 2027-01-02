import { useId, useState } from 'react';
import { AlertTriangle, Flame, Clock, BarChart3, Calendar, CheckCircle2, RefreshCw, RotateCcw, SkipForward } from '../ui/icons';
import { type Language, getTranslations } from '../../i18n';
import type { TrackStatsData } from '../../types/library';
import { formatListenTime, formatTime, formatRelativeTime } from '../../utils/timeFormat';
import { fmt } from '../../utils/fmt';
import { Sparkline } from '../charts/Sparkline';
import { useTrackListeningStats } from '../../hooks/useRecap';
import { intlLocale } from '../../views/stats/statsFormat';
import { Callout, Card, ConfirmButton, ModalBody, ModalFooter, ModalHeader, ModalShell, SectionHeader, StatTile } from '../ui';

interface TrackStatsModalProps {
  track: TrackStatsData;
  currentLang: Language;
  onClose: () => void;
  onResetPlays: (trackId: number) => Promise<void>;
}

export function TrackStatsModal({ track, currentLang, onClose, onResetPlays }: TrackStatsModalProps) {
  const [openedAt] = useState(() => Math.floor(Date.now() / 1000));
  const titleId = useId();
  const { data, error } = useTrackListeningStats(track.id);
  const loc = getTranslations(currentLang);
  const playCount = track.play_count ?? 0;

  const formatDate = (timestamp?: number | null) =>
    timestamp ? new Date(timestamp * 1000).toLocaleString(intlLocale(currentLang)) : loc.player.neverPlayed;
  const sinceLastPlay = formatRelativeTime(
    track.last_played_at,
    {
      never: loc.player.neverPlayed,
      justNow: loc.stats.relativeJustNow,
      minutesAgo: loc.stats.relativeMinutesAgo,
      hoursAgo: loc.stats.relativeHoursAgo,
      daysAgo: loc.stats.relativeDaysAgo,
      oneDayAgo: loc.stats.relativeOneDayAgo,
    },
    openedAt,
  );

  // The recorded listening time is exact; until it loads (or if it fails) estimate from the play count.
  const totalTime = formatListenTime(data?.listened_ms ?? playCount * track.duration_ms, {
    hours: loc.stats.hoursUnit,
    mins: loc.stats.minsUnit,
    secs: loc.stats.secsUnit,
  });
  const percent = (share: number) => `${Math.round(share * 100)}%`;

  return (
    <ModalShell onClose={onClose} layer="studio" size="md" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.player.statsTitle}
        icon={<BarChart3 size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody>
        <SectionHeader title={track.title} description={[track.artist, track.album].filter(Boolean).join(' · ')} />

        {/* Listening metric tiles */}
        <div className="grid grid-cols-3 gap-2.5">
          <StatTile
            icon={<Flame size={16} />}
            label={loc.player.playCount}
            value={playCount}
          />
          <StatTile
            icon={<Clock size={16} />}
            label={loc.trackStatsModal.totalTime}
            value={totalTime}
            hint={fmt(loc.trackStatsModal.trackDuration, formatTime(track.duration_ms))}
          />
          <StatTile
            icon={<RefreshCw size={16} />}
            label={loc.player.lastPlayed}
            value={sinceLastPlay}
            hint={track.last_played_at ? formatDate(track.last_played_at) : undefined}
          />
        </div>

        {data && (
          <>
            <div className="grid grid-cols-3 gap-2.5">
              <StatTile
                icon={<Calendar size={16} />}
                label={loc.trackStatsModal.firstPlayed}
                value={formatDate(data.first_played_at)}
              />
              <StatTile
                icon={<SkipForward size={16} />}
                label={loc.trackStatsModal.skipRate}
                value={percent(data.skip_rate)}
              />
              <StatTile
                icon={<CheckCircle2 size={16} />}
                label={loc.trackStatsModal.completion}
                value={percent(data.completion_rate)}
              />
            </div>
            <Card padding="sm" className="flex flex-col gap-2">
              <h3 className="label-caps">{loc.trackStatsModal.last12Months}</h3>
              <Sparkline
                label={loc.trackStatsModal.last12Months}
                tableHeaders={[loc.trackStatsModal.tableMonth, loc.stats.tablePlays]}
                tone="pink"
                values={data.plays_per_month.map((m) => m.count)}
                categories={data.plays_per_month.map((m) => m.month)}
              />
              {data.best_day && (
                <span className="text-xs text-fg-secondary">
                  {loc.trackStatsModal.bestDay}: {data.best_day.date}
                </span>
              )}
            </Card>
          </>
        )}
        {error !== null && (
          <Callout tone="danger" icon={<AlertTriangle />} title={loc.stats.loadError}>
            {error}
          </Callout>
        )}

        {/* Technical details and file path */}
        <Card padding="sm" className="flex flex-col gap-2 text-ui">
          <div className="flex justify-between border-b border-line pb-1.5">
            <span className="text-fg-muted">{loc.trackStatsModal.formatCodec}</span>
            <span className="font-mono font-bold text-accent-cyan">
              {[
                track.format,
                track.bit_depth && fmt(loc.trackStatsModal.bitDepth, track.bit_depth),
                fmt(loc.trackStatsModal.khz, Math.round(track.sample_rate / 100) / 10),
              ]
                .filter(Boolean)
                .join(' · ')}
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
            {track.source === 'ytdlp' && track.source_url && (
              <span className="font-mono text-xs break-all text-fg-muted">{track.source_url}</span>
            )}
          </div>
        </Card>
      </ModalBody>

      {playCount > 0 && (
        <ModalFooter>
          <ConfirmButton
            question={loc.trackStatsModal.resetConfirm}
            confirmLabel={loc.player.resetStats}
            cancelLabel={loc.common.cancel}
            onConfirm={() => onResetPlays(track.id)}
          >
            <RotateCcw />
            {loc.player.resetStats}
          </ConfirmButton>
        </ModalFooter>
      )}
    </ModalShell>
  );
}
