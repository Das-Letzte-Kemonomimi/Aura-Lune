import React, { useEffect, useState, useRef } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { AlertCircle, Check, Clock } from '../ui/icons';
import type { Language, Translations } from '../../i18n';
import { getTranslations } from '../../i18n';
import { parseBoolean, usePersistedState } from '../../hooks/usePersistedState';
import { useTimedMessage } from '../../hooks/useTimedMessage';
import { useLyricsAutoScroll } from './useLyricsAutoScroll';
import { cn } from '../../utils/cn';
import { isRemoteUri } from '../../utils/providerUri';
import { useStableCallback } from '../../hooks/useStableCallback';
import { LyricsBody } from './LyricsBody';
import { LyricsDictionaryOffer } from './LyricsDictionaryOffer';
import { LyricsHeader } from './LyricsHeader';
import { LyricsSyncToolbar } from './LyricsSyncToolbar';
import { formatLrcTime, toLrcLine } from './karaokeModel';
import { currentPositionMs, useLivePositionMs } from '../../state/livePlayback';
import { Button, Callout } from '../ui';
import {
  autoDistributeTrackLyrics,
  fetchSingingTimes,
  linesToSave,
  markLyricsSaved,
  revertAutoDistributeTrackLyrics,
  setLineTime,
  setTrackOffsetMs,
  type LyricLineDto,
  type LyricsDto,
} from './lyricsStore';
import { useFollowScroll } from './useFollowScroll';
import { useSongLyrics } from './useSongLyrics';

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

/** The .lrc file goes next to the audio file, so a stream has nowhere to put it. */
const localPath = (path: string | null | undefined) => (path && !isRemoteUri(path) ? path : null);

const LOOKS = {
  panel: {
    frame: 'transform-gpu rounded-2xl border border-line bg-surface shadow-panel will-change-transform',
    text: 'text-xl',
  },
  cinema: {
    frame: 'bg-transparent',
    text: 'text-2xl mask-[linear-gradient(to_bottom,transparent_0%,black_8%,black_92%,transparent_100%)]',
  },
};

/** Stamps the target line with the current time; ticks with the position, so it is a leaf. */
const SyncNowButton: React.FC<{
  label: string;
  fallbackPositionMs: number;
  onStamp: (positionMs: number) => void;
}> = ({ label, fallbackPositionMs, onStamp }) => {
  const positionMs = useLivePositionMs(fallbackPositionMs);
  return (
    <Button variant="primary" onClick={() => onStamp(positionMs)} className="tabular-nums">
      <Clock /> {label} [{formatLrcTime(positionMs)}]
    </Button>
  );
};

/** The line manual sync sets next. */
const SyncTargetPanel: React.FC<{
  loc: Translations['lyricsView'];
  lines: LyricLineDto[];
  target: number;
  children: React.ReactNode;
}> = ({ loc, lines, target, children }) => (
  <div className="flex items-center justify-between gap-3 border-b border-line bg-tint px-4.5 py-2.5">
    <div className="flex-1 overflow-hidden">
      <span className="label-caps">
        {loc.syncTargetLabel.replace('{current}', String(target + 1)).replace('{total}', String(lines.length))}
      </span>
      <div className="truncate text-sm font-semibold text-fg">{lines[target].text || loc.endOfLyrics}</div>
    </div>
    {children}
  </div>
);

/** How saving the .lrc file or placing the lines went. */
const LyricsNotices: React.FC<{ success: string | null; error: string | null }> = ({ success, error }) => (
  <>
    {success && (
      <Callout tone="green" role="status" icon={<Check />} className="mx-4 mt-3 wrap-anywhere">
        {success}
      </Callout>
    )}
    {error && (
      <Callout tone="danger" icon={<AlertCircle />} className="mx-4 mt-3 wrap-anywhere">
        {error}
      </Callout>
    )}
  </>
);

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
  const song = useSongLyrics({ trackPath, trackTitle, trackArtist, trackAlbum, durationSec }, fallbackPositionMs);
  const { trackKey, lyrics, previousLyrics, offsetMs } = song;
  const [dictionaryOffered, setDictionaryOffered] = usePersistedState('auralune_lyrics_dictionary_offer', true, {
    parse: parseBoolean,
  });
  const [autoScroll, setAutoScroll] = useLyricsAutoScroll();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const { browsing, resume } = useFollowScroll(scrollContainerRef, song.spot, autoScroll);

  const [isSyncMode, setIsSyncMode] = useState(false);
  const [isPlacing, setIsPlacing] = useState(false);
  const [nextToSync, setNextToSync] = useState(0);
  const [successMessage, showSuccess] = useTimedMessage();
  const [saveError, setSaveError] = useState<string | null>(null);
  const editableLines = lyrics?.lines ?? [];
  // The last line stays the target, also when a refresh brings fewer lines.
  const syncTarget = Math.min(nextToSync, editableLines.length - 1);

  const shownTrackKeyRef = useRef(trackKey);
  useEffect(() => {
    shownTrackKeyRef.current = trackKey;
    setNextToSync(0);
    showSuccess(null);
    setSaveError(null);
  }, [trackKey, showSuccess]);

  const stampLine = (index: number, positionMs: number) => {
    setLineTime(trackKey, index, Math.max(0, positionMs - offsetMs));
    setNextToSync(index + 1);
  };

  // Stable handlers for the memoised line rows (they read the latest state when called).
  const handleLineClick = useStableCallback((index: number) => {
    if (isSyncMode) {
      setNextToSync(index);
      return;
    }
    onSeek(Math.max(0, song.lines[index].time_ms + offsetMs));
    resume();
  });
  const handleSetLineTime = useStableCallback((index: number) =>
    stampLine(index, currentPositionMs(fallbackPositionMs)),
  );

  // Estimated line times (Auto-Sync), from the separated vocals where the track has them
  const placeLinesInSong = async () => {
    if (isPlacing) return;
    setIsPlacing(true);
    const singing = await fetchSingingTimes(trackId);
    setIsPlacing(false);
    const placed = autoDistributeTrackLyrics(trackKey, durationSec, singing, song.readings);
    // The song may have changed in the meantime; the message belongs to the old one.
    if (placed && shownTrackKeyRef.current === trackKey) showSuccess(loc.lyricsView.autoDistributedSuccess, 4000);
  };
  const handleAutoDistribute = () => void placeLinesInSong();

  const saveLrc = async (audioPath: string, saved: LyricsDto) => {
    setSaveError(null);
    try {
      const header = `[ti:${trackTitle}]\n[ar:${trackArtist}]\n[al:${trackAlbum || ''}]\n[by:Auralune - Das Letzte Kemonomimi]\n\n`;
      const savedPath = await invoke<string>('save_lyrics_lrc', {
        trackPath: audioPath,
        lrcContent: header + linesToSave(saved, offsetMs).map(toLrcLine).join('\n'),
      });
      markLyricsSaved(trackKey, offsetMs);
      showSuccess(`${loc.lyricsView.lrcSavedSuccess} ${savedPath}`, 5000);
    } catch (e: unknown) {
      setSaveError(errorMessage(e));
    }
  };

  const savePath = localPath(trackPath);
  const isCinema = variant === 'cinema';
  const chromeFade = cn('transition-opacity duration-slow', !chromeVisible && 'pointer-events-none opacity-0');
  const showSyncToolbar = !isCinema || isSyncMode || offsetMs !== 0 || previousLyrics !== null;

  return (
    <div
      className={cn(
        'relative flex size-full min-h-0 min-w-0 max-w-full flex-col overflow-hidden',
        LOOKS[variant].frame,
      )}
    >
      <LyricsHeader
        loc={loc}
        trackTitle={trackTitle}
        trackArtist={trackArtist}
        song={song}
        isCinema={isCinema}
        className={chromeFade}
        isSyncMode={isSyncMode}
        onToggleSyncMode={() => setIsSyncMode(!isSyncMode)}
        autoScroll={autoScroll}
        onToggleAutoScroll={() => setAutoScroll(!autoScroll)}
        // Asking for another way to read the lyrics brings a dismissed offer back.
        onCycleRomaji={() => setDictionaryOffered(true)}
        onRefresh={() => {
          showSuccess(null);
          setSaveError(null);
          song.reload();
        }}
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
          onUndo={() => {
            revertAutoDistributeTrackLyrics(trackKey);
            showSuccess(null);
            setSaveError(null);
          }}
          isPlacing={isPlacing}
          onAutoDistribute={handleAutoDistribute}
          onSaveLrc={savePath && lyrics?.lines.length ? () => void saveLrc(savePath, lyrics) : undefined}
        />
      )}

      <LyricsNotices success={successMessage} error={saveError} />

      {isSyncMode && editableLines.length > 0 && (
        <SyncTargetPanel loc={loc.lyricsView} lines={editableLines} target={syncTarget}>
          <SyncNowButton
            label={loc.lyricsView.clickAtTime}
            fallbackPositionMs={fallbackPositionMs}
            onStamp={(positionMs) => stampLine(syncTarget, positionMs)}
          />
        </SyncTargetPanel>
      )}

      {song.needsDictionary && dictionaryOffered && song.mode !== 'original' && (
        <LyricsDictionaryOffer loc={loc} onDismiss={() => setDictionaryOffered(false)} />
      )}

      <div
        ref={scrollContainerRef}
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col items-center gap-4 overflow-y-auto overflow-x-hidden px-6 py-7.5 text-center wrap-anywhere',
          LOOKS[variant].text,
        )}
      >
        <LyricsBody
          loc={loc}
          song={song}
          browsing={browsing}
          syncTarget={isSyncMode ? syncTarget : null}
          onLineClick={handleLineClick}
          onSetLineTime={handleSetLineTime}
          isPlacing={isPlacing}
          onAutoDistribute={handleAutoDistribute}
        />
      </div>
    </div>
  );
};
