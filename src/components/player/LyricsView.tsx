import React, { useEffect, useState, useRef, useMemo, useCallback } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { AlertCircle, Check, Clock, Music, Wand2 } from '../ui/icons';
import type { Language } from '../../i18n';
import { getTranslations } from '../../i18n';
import { parseBoolean, usePersistedState } from '../../hooks/usePersistedState';
import { useTimedMessage } from '../../hooks/useTimedMessage';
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
import { plainLines } from './lyricReadings';
import { LyricText } from './LyricLine';
import { LyricsDictionaryOffer } from './LyricsDictionaryOffer';
import { LyricsHeader } from './LyricsHeader';
import { LyricsLines } from './LyricsLines';
import { LyricsSyncToolbar } from './LyricsSyncToolbar';
import { cleanLineEnds, formatLrcTime, shiftLine, toLrcLine } from './karaokeModel';
import { currentPositionMs, useLivePositionMs } from '../../state/livePlayback';
import { Button, Callout, Spinner } from '../ui';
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
import { useFollowScroll } from './useFollowScroll';
import { useSongLyrics } from './useSongLyrics';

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
  const [dictionaryOffered, setDictionaryOffered] = usePersistedState('auralune_lyrics_dictionary_offer', true, {
    parse: parseBoolean,
  });
  const handleCycleRomaji = () => {
    setRomajiMode(nextRomajiMode(romajiMode));
    // Asking for another way to read the lyrics brings a dismissed offer back.
    setDictionaryOffered(true);
  };
  const [autoScroll, setAutoScroll] = usePersistedState('auralune_lyrics_autoscroll', true, { parse: parseBoolean });

  const [isSyncMode, setIsSyncMode] = useState<boolean>(false);
  const [isPlacing, setIsPlacing] = useState(false);
  const [syncTargetIndex, setSyncTargetIndex] = useState<number>(0);
  const [saveSuccessMsg, showSaveSuccessMsg] = useTimedMessage();
  const scrollContainerRef = useRef<HTMLDivElement>(null);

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

  const song = useSongLyrics(lyrics, romajiMode, offsetMs, fallbackPositionMs);
  const { browsing, resume } = useFollowScroll(scrollContainerRef, song.spot, autoScroll);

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
    if (!line) return;
    onSeek(Math.max(0, line.time_ms + offsetMs));
    resume();
  });
  const handleSetLineTimeNow = useStableCallback((idx: number) => handleSetLineTime(idx, currentPositionMs(fallbackPositionMs)));


  // Estimated line times (Auto-Sync), from the separated vocals where the track has them
  const handleAutoDistribute = async () => {
    if (isPlacing) return;
    setIsPlacing(true);
    const singing = await fetchSingingTimes(trackId);
    setIsPlacing(false);
    const placed = autoDistributeTrackLyrics(trackKey, durationSec, singing, song.readings);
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
      const savedLines = cleanLineEnds(lyrics.lines.map((l) => shiftLine(l, offsetMs)));
      const lrcBody = savedLines.map(toLrcLine).join('\n');
      const fullLrc = lrcHeader + lrcBody;

      const savedPath = await invoke<string>('save_lyrics_lrc', {
        trackPath,
        lrcContent: fullLrc,
      });

      setTrackLyrics(trackKey, (prev) =>
        prev
          ? {
              ...prev,
              lines: cleanLineEnds(prev.lines.map((l) => shiftLine(l, offsetMs))),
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
      <LyricsHeader
        loc={loc}
        trackTitle={trackTitle}
        trackArtist={trackArtist}
        lyrics={lyrics}
        loading={loading}
        isCinema={isCinema}
        className={chromeFade}
        isSyncMode={isSyncMode}
        onToggleSyncMode={() => setIsSyncMode(!isSyncMode)}
        autoScroll={autoScroll}
        onToggleAutoScroll={() => setAutoScroll(!autoScroll)}
        romajiMode={song.japanese ? romajiMode : null}
        onCycleRomaji={handleCycleRomaji}
        onRefresh={() => void loadLyrics(true)}
        onClose={onClose}
      />

      {showSyncToolbar && (
        <LyricsSyncToolbar
          loc={loc}
          isCinema={isCinema}
          className={chromeFade}
          offsetMs={offsetMs}
          onOffsetChange={(next) => setTrackOffsetMs(trackKey, next)}
          canUndo={previousLyrics !== null}
          onUndo={handleRevertAutoDistribute}
          isPlacing={isPlacing}
          onAutoDistribute={() => void handleAutoDistribute()}
          // The .lrc file goes next to the audio file, so a stream has nowhere to put it.
          onSaveLrc={trackPath && !isRemoteUri(trackPath) ? () => void handleSaveLrc() : undefined}
        />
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

      {song.needsDictionary && dictionaryOffered && romajiMode !== 'original' && (
        <LyricsDictionaryOffer loc={loc} onDismiss={() => setDictionaryOffered(false)} />
      )}

      {/* Main lyrics display area */}
      <div
        ref={scrollContainerRef}
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col items-center gap-4 overflow-y-auto overflow-x-hidden px-6 py-7.5 text-center wrap-anywhere',
          isCinema ? 'text-2xl' : 'text-xl',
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
        {!loading && song.lines.length > 0 && (
          <LyricsLines
            loc={loc}
            song={song}
            mode={romajiMode}
            browsing={browsing}
            syncTarget={isSyncMode ? syncTargetIndex : null}
            onLineClick={handleLineClick}
            onSetLineTime={handleSetLineTimeNow}
          />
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

            <div lang={song.lang} className="text-base leading-loose whitespace-pre-line wrap-anywhere text-fg opacity-90">
              {plainLines(lyrics.plain_lyrics).map((line, i) => {
                const reading = song.romaji.get(line);
                return (
                  <React.Fragment key={i}>
                    {i > 0 && '\n'}
                    {romajiMode === 'romaji' && reading ? reading : <LyricText text={line} words={song.readings.get(line)} furigana={romajiMode === 'furigana'} />}
                    {romajiMode === 'dual' && reading && `\n[${reading}]`}
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

