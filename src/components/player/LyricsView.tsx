import React, { useEffect, useState, useRef, useMemo, useCallback } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import {
  Mic2,
  RefreshCw,
  X,
  Radio,
  FileText,
  Lock,
  Unlock,
  AlertCircle,
  Music,
  Clock,
  Save,
  Check,
  Wand2,
  Languages,
  RotateCcw,
} from '../ui/icons';
import type { Language } from '../../i18n';
import { getTranslations } from '../../i18n';
import { parseBoolean, usePersistedState } from '../../hooks/usePersistedState';
import { useTimedMessage } from '../../hooks/useTimedMessage';
import { toRomaji, hasJapaneseCharacters } from '../../utils/romaji';
import {
  DEFAULT_ROMAJI_MODE,
  nextRomajiMode,
  parseRomajiMode,
  ROMAJI_MODE_STORAGE_KEY,
  type RomajiMode,
} from './lyricsModel';
import { cn } from '../../utils/cn';
import { isRemoteUri } from '../../utils/providerUri';
import { useStableCallback } from '../../hooks/useStableCallback';
import { LyricLineRow } from './LyricLineRow';
import { formatLrcTime, shiftLine, toLrcLine } from './karaokeModel';
import { currentPositionMs, useLivePositionMs } from '../../state/livePlayback';
import { Badge, Button, Callout, Chip, IconButton, Spinner } from '../ui';
import {
  autoDistributeTrackLyrics,
  buildLyricsTrackKey,
  clearTrackPreviousLyrics,
  fetchLyrics,
  fetchSingingTimes,
  loadTrackLyrics,
  revertAutoDistributeTrackLyrics,
  setTrackLyrics,
  setTrackOffsetMs,
  useTrackLyrics,
  type LyricLineDto,
  type LyricsDto,
} from './lyricsStore';
import { useActiveLineIndex } from './useActiveLineIndex';

export type { LyricLineDto, LyricsDto };

interface LyricsViewProps {
  trackTitle: string;
  trackArtist: string;
  trackAlbum?: string | null;
  trackPath?: string | null;
  /** Library id, to find separated vocals when placing untimed lyrics. */
  trackId?: number | null;
  durationSec?: number | null;
  currentPositionMs: number;
  currentLang?: Language;
  /** `cinema` floats on the full player, whose display already names the song. */
  variant?: 'panel' | 'cinema';
  /** Set to false to fade the header and sync tools. */
  chromeVisible?: boolean;
  onSeek: (positionMs: number) => void;
  /** Adds a close button; leave out where the lyrics are a tab. */
  onClose?: () => void;
}

const NO_LINES: LyricLineDto[] = [];

// Format as standard LRC
const formatTimeLrc = (ms: number): string => `[${formatLrcTime(ms)}]`;

/** Stamps the target line with the current time; ticks with the position, so it is a leaf. */
const SyncNowButton: React.FC<{
  label: string;
  fallbackPositionMs: number;
  onStamp: (positionMs: number) => void;
}> = ({ label, fallbackPositionMs, onStamp }) => {
  const positionMs = useLivePositionMs(fallbackPositionMs);
  return (
    <Button variant="primary" onClick={() => onStamp(positionMs)}>
      <Clock /> {label}: {formatTimeLrc(positionMs)}
    </Button>
  );
};

export const LyricsView: React.FC<LyricsViewProps> = ({
  trackTitle,
  trackArtist,
  trackAlbum,
  trackPath,
  trackId,
  durationSec,
  currentPositionMs: fallbackPositionMs,
  currentLang = 'en',
  variant = 'panel',
  chromeVisible = true,
  onSeek,
  onClose,
}) => {
  const loc = getTranslations(currentLang);
  const trackKey = useMemo(
    () => buildLyricsTrackKey({ trackPath, trackTitle, trackArtist, trackAlbum }),
    [trackPath, trackTitle, trackArtist, trackAlbum],
  );
  const { lyrics, previousLyrics, offsetMs, loading, error } = useTrackLyrics(trackKey);
  // Both are shared with every other lyrics view on screen (player, BigScreen, desktop overlay).
  const [romajiMode, setRomajiMode] = usePersistedState<RomajiMode>(ROMAJI_MODE_STORAGE_KEY, DEFAULT_ROMAJI_MODE, {
    parse: parseRomajiMode,
  });
  const [autoScroll, setAutoScroll] = usePersistedState('auralune_lyrics_autoscroll', true, { parse: parseBoolean });

  const handleToggleAutoScroll = () => setAutoScroll(!autoScroll);
  const [isSyncMode, setIsSyncMode] = useState<boolean>(false);
  const [isPlacing, setIsPlacing] = useState(false);
  const [syncTargetIndex, setSyncTargetIndex] = useState<number>(0);
  const [saveSuccessMsg, showSaveSuccessMsg] = useTimedMessage();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const activeLineRef = useRef<HTMLDivElement>(null);

  // Fetch the song lyrics (skips network/disk if already cached in the shared store for this track)
  const loadLyrics = useCallback(
    async (force = false) => {
      if (!trackKey) return;
      if (force) {
        showSaveSuccessMsg(null);
      }
      await loadTrackLyrics(
        trackKey,
        () => fetchLyrics({ trackPath, trackTitle, trackArtist, trackAlbum, durationSec }),
        force,
      );
    },
    [trackKey, trackPath, trackTitle, trackArtist, trackAlbum, durationSec, showSaveSuccessMsg],
  );

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        void loadLyrics(false);
      }
    });
    return () => {
      active = false;
    };
  }, [loadLyrics]);

  const shownTrackKeyRef = useRef(trackKey);
  useEffect(() => {
    shownTrackKeyRef.current = trackKey;
    setSyncTargetIndex(0);
    showSaveSuccessMsg(null);
  }, [trackKey, showSaveSuccessMsg]);

  const syncedLines = lyrics?.is_synced && lyrics.lines ? lyrics.lines : NO_LINES;
  const activeIndex = useActiveLineIndex(syncedLines, offsetMs, fallbackPositionMs);

  // Autoscroll to the active line
  useEffect(() => {
    const container = scrollContainerRef.current;
    const line = activeLineRef.current;
    if (autoScroll && container && line) {
      // Scroll only the lyrics container (scrollIntoView would also shift
      // overflow:hidden ancestors, e.g. the fullscreen player root).
      const cRect = container.getBoundingClientRect();
      const lRect = line.getBoundingClientRect();
      const delta = lRect.top - cRect.top - (cRect.height - lRect.height) / 2;
      container.scrollTo({ top: container.scrollTop + delta, behavior: 'smooth' });
    }
  }, [activeIndex, autoScroll]);

  // Manual sync: set the time for a specific line
  const handleSetLineTime = (index: number, timeMs: number) => {
    if (!lyrics) return;
    const newLines = [...lyrics.lines];
    newLines[index] = shiftLine(newLines[index], Math.max(0, timeMs - offsetMs) - newLines[index].time_ms);
    setTrackLyrics(trackKey, (prev) =>
      prev
        ? {
            ...prev,
            lines: newLines,
            is_synced: true,
          }
        : prev,
    );
    setSyncTargetIndex(Math.min(newLines.length - 1, index + 1));
  };

  // Stable handlers for the memoised line rows (they read the latest state when called).
  const handleLineClick = useStableCallback((idx: number) => {
    if (isSyncMode) {
      setSyncTargetIndex(idx);
      return;
    }
    const line = lyrics?.lines[idx];
    if (line) onSeek(Math.max(0, line.time_ms + offsetMs));
  });
  const handleSetLineTimeNow = useStableCallback((idx: number) => handleSetLineTime(idx, currentPositionMs(fallbackPositionMs)));

  // Transliteration per line, computed once per lyrics/mode change instead of on every position tick.
  const romajiLines = useMemo(() => {
    if (romajiMode === 'original' || !lyrics?.lines) return null;
    return lyrics.lines.map((line) =>
      romajiMode === 'romaji' || hasJapaneseCharacters(line.text) ? toRomaji(line.text) : null,
    );
  }, [lyrics, romajiMode]);

  const plainText = useMemo(() => {
    const plain = lyrics?.plain_lyrics;
    if (!plain || romajiMode === 'original') return plain;
    if (romajiMode === 'romaji') return toRomaji(plain);
    return plain
      .split('\n')
      .map((line) => (hasJapaneseCharacters(line) ? `${line}\n[${toRomaji(line)}]` : line))
      .join('\n');
  }, [lyrics, romajiMode]);

  // Estimated line times (Auto-Sync), from the separated vocals where the track has them
  const handleAutoDistribute = async () => {
    if (isPlacing) return;
    setIsPlacing(true);
    const singing = await fetchSingingTimes(trackId);
    setIsPlacing(false);
    const placed = autoDistributeTrackLyrics(trackKey, durationSec, singing);
    // The song may have changed in the meantime; the message belongs to the old one.
    if (placed && shownTrackKeyRef.current === trackKey) {
      showSaveSuccessMsg(loc.lyricsView.autoDistributedSuccess, 4000);
    }
  };

  // Revert back to the lyrics state before Auto-Distribute was clicked
  const handleRevertAutoDistribute = () => {
    if (!revertAutoDistributeTrackLyrics(trackKey)) return;
    showSaveSuccessMsg(null);
  };

  // Save to a local .lrc file
  const handleSaveLrc = async () => {
    if (!trackPath || !lyrics || !lyrics.lines || lyrics.lines.length === 0) {
      alert(loc.lyricsView.noLyricsFound);
      return;
    }

    try {
      const lrcHeader = `[ti:${trackTitle}]\n[ar:${trackArtist}]\n[al:${trackAlbum || ''}]\n[by:Auralune - Das Letzte Kemonomimi]\n\n`;
      const lrcBody = lyrics.lines.map((l) => toLrcLine(shiftLine(l, offsetMs))).join('\n');
      const fullLrc = lrcHeader + lrcBody;

      const savedPath = await invoke<string>('save_lyrics_lrc', {
        trackPath,
        lrcContent: fullLrc,
      });

      setTrackLyrics(trackKey, (prev) =>
        prev
          ? {
              ...prev,
              lines: prev.lines.map((l) => shiftLine(l, offsetMs)),
              source: 'local_lrc',
            }
          : prev,
      );
      clearTrackPreviousLyrics(trackKey);
      setTrackOffsetMs(trackKey, 0);
      showSaveSuccessMsg(`${loc.lyricsView.lrcSavedSuccess}: ${savedPath}`, 5000);
    } catch (err: unknown) {
      alert(`${loc.lyricsView.errorPrefix}: ${errorMessage(err)}`);
    }
  };

  const isCinema = variant === 'cinema';
  const chromeFade = cn('transition-opacity duration-300', !chromeVisible && 'pointer-events-none opacity-0');
  const showSyncToolbar = !isCinema || isSyncMode || offsetMs !== 0 || previousLyrics !== null;

  return (
    <div
      className={cn(
        'relative flex size-full min-h-0 min-w-0 max-w-full flex-col overflow-hidden',
        isCinema
          ? 'bg-transparent'
          : 'transform-gpu rounded-2xl border border-line bg-surface shadow-panel will-change-transform',
      )}
    >
      {/* Lyrics window header */}
      <div
        className={cn(
          'flex flex-wrap items-center gap-y-2',
          isCinema ? 'justify-end pb-2' : 'justify-between border-b border-line bg-black/35 px-5 py-3.5',
          chromeFade,
        )}
      >
        {!isCinema && (
          <div className="flex min-w-0 grow basis-45 items-center gap-2.5">
            <div
              className="flex size-8 items-center justify-center rounded-lg bg-linear-135 from-accent-purple to-accent-pink text-on-accent"
            >
              <Mic2 size={18} />
            </div>
            <div className="min-w-0">
              <div className="truncate text-md font-bold text-fg">
                {trackTitle || loc.lyricsView.title}
              </div>
              <div className="truncate text-ui text-fg-secondary">
                {trackArtist}
              </div>
            </div>
          </div>
        )}

        <div className={cn('flex min-w-0 flex-wrap items-center gap-1.5', isCinema && 'justify-end')}>
          {lyrics && (
            <Badge tone={lyrics.is_synced ? 'cyan' : 'neutral'}>
              {lyrics.is_synced ? <Radio size={12} /> : <FileText size={12} />}
              {lyrics.source === 'local_lrc'
                ? loc.lyricsView.localLrcBadge
                : lyrics.source === 'embedded'
                ? loc.lyricsView.embeddedBadge
                : lyrics.source === 'auto_distributed'
                ? loc.lyricsView.autoSyncBadge
                : lyrics.is_synced
                ? loc.lyricsView.lrcLibBadge
                : loc.lyricsView.lrcLibPlainBadge}
            </Badge>
          )}

          {/* Edit/sync mode button */}
          <Chip pressed={isSyncMode} onClick={() => setIsSyncMode(!isSyncMode)} title={loc.lyricsView.syncModeTitle}>
            <Clock />
            {isSyncMode ? loc.lyricsView.syncToggleClose : loc.lyricsView.syncToggleOpen}
          </Chip>

          {lyrics?.is_synced && (
            <Chip
              pressed={autoScroll}
              onClick={handleToggleAutoScroll}
              title={autoScroll ? loc.lyricsView.autoScrollOn : loc.lyricsView.autoScrollOff}
            >
              {autoScroll ? <Lock /> : <Unlock />}
              {loc.lyricsView.autoScroll}
            </Chip>
          )}

          {/* Romaji transliteration toggle (Kana / Romaji / two-line karaoke) */}
          <Chip
            pressed={romajiMode !== 'original'}
            onClick={() => setRomajiMode(nextRomajiMode(romajiMode))}
            title={`${loc.lyricsView.romajiModeTooltip}: ${
              romajiMode === 'original'
                ? loc.lyricsView.romajiModeKana
                : romajiMode === 'romaji'
                ? loc.lyricsView.romajiModeRomaji
                : loc.lyricsView.romajiModeDual
            }`}
          >
            <Languages />
            {romajiMode === 'original' ? `あ ${loc.lyricsView.romajiShortKana}` : romajiMode === 'romaji' ? `A ${loc.lyricsView.romajiShortRomaji}` : `あ/A ${loc.lyricsView.romajiShortDual}`}
          </Chip>

          <IconButton variant="secondary" size="sm" label={loc.lyricsView.refreshTooltip} onClick={() => void loadLyrics(true)}>
            <RefreshCw className={cn(loading && 'motion-safe:animate-spin')} />
          </IconButton>
          {onClose && (
            <IconButton label={loc.lyricsView.closeTooltip} onClick={onClose}>
              <X />
            </IconButton>
          )}
        </div>
      </div>

      {/* SYNC TOOLBAR (offset & Auto-Sync & save) */}
      {showSyncToolbar && (
        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-2 px-4.5 py-2 text-xs',
            isCinema
              ? 'rounded-xl bg-ink/40'
              : 'border-b border-line bg-black/20',
            chromeFade,
          )}
        >
        {/* Offset correction */}
        <div className="flex items-center gap-1.5">
          <span className="font-semibold text-fg-muted">{loc.lyricsView.compensation}</span>
          <Button size="sm" onClick={() => setTrackOffsetMs(trackKey, (prev) => prev - 500)} className="font-mono">
            -500ms
          </Button>
          <Button size="sm" onClick={() => setTrackOffsetMs(trackKey, (prev) => prev - 100)} className="font-mono">
            -100ms
          </Button>
          <Badge mono tone={offsetMs !== 0 ? 'cyan' : 'neutral'}>
            {offsetMs > 0 ? `+${offsetMs}ms` : `${offsetMs}ms`}
          </Badge>
          <Button size="sm" onClick={() => setTrackOffsetMs(trackKey, (prev) => prev + 100)} className="font-mono">
            +100ms
          </Button>
          <Button size="sm" onClick={() => setTrackOffsetMs(trackKey, (prev) => prev + 500)} className="font-mono">
            +500ms
          </Button>
          {offsetMs !== 0 && (
            <Button variant="secondary" size="sm" onClick={() => setTrackOffsetMs(trackKey, 0)}>
              {loc.lyricsView.resetOffset}
            </Button>
          )}
        </div>

        {/* Auto-Sync and save file actions */}
        <div className="flex items-center gap-2">
          {previousLyrics && (
            <Button variant="secondary" size="sm" onClick={handleRevertAutoDistribute}>
              <RotateCcw /> {loc.lyricsView.undoAutoDistribute}
            </Button>
          )}
          <Button variant="secondary" size="sm" disabled={isPlacing} onClick={() => void handleAutoDistribute()}>
            <Wand2 /> {loc.lyricsView.autoDistribute}
          </Button>

          {/* The .lrc file goes next to the audio file, so a stream has nowhere to put it. */}
          {trackPath && !isRemoteUri(trackPath) && (
            <Button variant="secondary" size="sm" onClick={handleSaveLrc}>
              <Save /> {loc.lyricsView.saveLrc}
            </Button>
          )}
        </div>
      </div>
      )}

      {/* Save success message */}
      {saveSuccessMsg && (
        <div
          className="flex items-center gap-1.5 border-b border-accent-green/35 bg-accent-green/20 px-4 py-1.5 text-ui text-accent-green"
        >
          <Check size={14} /> {saveSuccessMsg}
        </div>
      )}

      {/* ACTIVE MANUAL SYNC PANEL */}
      {isSyncMode && lyrics && lyrics.lines && lyrics.lines.length > 0 && (
        <div
          className="flex items-center justify-between gap-3 border-b border-line bg-tint px-4.5 py-2.5"
        >
          <div className="flex-1 overflow-hidden">
            <span className="label-caps">
              {loc.lyricsView.syncTargetLabel.replace('{i}', String(syncTargetIndex + 1)).replace('{n}', String(lyrics.lines.length))}:
            </span>
            <div className="truncate text-sm font-semibold text-fg">
              {lyrics.lines[syncTargetIndex]?.text || loc.lyricsView.endOfLyrics}
            </div>
          </div>

          <SyncNowButton
            label={loc.lyricsView.clickAtTime}
            fallbackPositionMs={fallbackPositionMs}
            onStamp={(positionMs) => handleSetLineTime(syncTargetIndex, positionMs)}
          />
        </div>
      )}

      {/* Main lyrics display area */}
      <div
        ref={scrollContainerRef}
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col items-center gap-4 overflow-y-auto overflow-x-hidden px-6 py-7.5 text-center wrap-anywhere',
          isCinema && 'mask-[linear-gradient(to_bottom,transparent_0%,black_8%,black_92%,transparent_100%)]',
        )}
      >
        {loading && (
          <div className="flex h-full flex-col items-center justify-center gap-3.5 text-fg-secondary">
            <Spinner size="lg" />
            <span className="text-sm">{loc.lyricsView.searching}</span>
          </div>
        )}

        {!loading && error && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-fg-muted">
            <AlertCircle size={32} className="text-fg-muted" />
            <span className="text-sm">{loc.lyricsView.errorPrefix}: {error}</span>
            <Button onClick={() => void loadLyrics(true)} className="mt-2.5">
              {loc.lyricsView.retry}
            </Button>
          </div>
        )}

        {!loading && !error && !lyrics && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-fg-muted">
            <Music size={32} opacity={0.5} />
            <span className="text-sm">{loc.lyricsView.noLyricsFound}</span>
            <div className="max-w-80 text-ui leading-normal">
              {loc.lyricsView.noLyricsHint.replace('{file}', trackTitle ? `${trackTitle}.lrc` : 'track.lrc')}
            </div>
          </div>
        )}

        {/* Synced lyrics */}
        {!loading && lyrics?.is_synced && lyrics.lines && lyrics.lines.length > 0 && (
          <div className="flex w-full max-w-205 min-w-0 flex-col gap-3.5 pt-[15vh] pb-[25vh]">
            {lyrics.lines.map((line, idx) => {
              const isActive = idx === activeIndex;
              return (
                <LyricLineRow
                  key={`${line.time_ms}-${idx}`}
                  index={idx}
                  text={line.text}
                  romaji={romajiLines?.[idx] ?? null}
                  romajiMode={romajiMode}
                  translation={line.translation}
                  isActive={isActive}
                  isPast={idx < activeIndex}
                  isTarget={isSyncMode && idx === syncTargetIndex}
                  isSyncMode={isSyncMode}
                  timeLabel={isSyncMode ? formatTimeLrc(Math.max(0, line.time_ms + offsetMs)) : ''}
                  syncActionLabel={loc.lyricsView.syncLineAction}
                  syncTooltip={loc.lyricsView.syncLineTooltip}
                  lineRef={isActive ? activeLineRef : undefined}
                  onLineClick={handleLineClick}
                  onSetLineTime={handleSetLineTimeNow}
                />
              );
            })}
          </div>
        )}

        {/* Static (plain) lyrics with an option to convert them to synced lyrics */}
        {!loading && !lyrics?.is_synced && lyrics?.plain_lyrics && (
          <div className="flex w-full max-w-170 min-w-0 flex-col gap-5 py-5">
            <Callout
              tone="purple"
              className="flex flex-wrap items-center justify-between gap-2.5"
            >
              <div className="text-left text-ui text-fg-secondary">
                {loc.lyricsView.staticNotice}
              </div>
              <Button variant="primary" disabled={isPlacing} onClick={() => void handleAutoDistribute()}>
                <Wand2 /> {loc.lyricsView.autoSyncAction}
              </Button>
            </Callout>

            <div className="text-base leading-loose whitespace-pre-line wrap-anywhere text-fg opacity-90">
              {plainText}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

