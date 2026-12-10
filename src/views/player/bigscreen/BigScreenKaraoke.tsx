import React, { useEffect, useMemo } from 'react';
import { invoke } from '../../../api/ipc';
import type { Translations } from '../../../i18n';
import {
  buildLyricsTrackKey,
  loadTrackLyrics,
  useTrackLyrics,
  type LyricLineDto,
  type LyricsDto,
} from '../../../components/player/lyricsStore';
import { activeLineIndex, wordProgress } from '../../../components/player/karaokeModel';
import type { VocalsState } from '../../../hooks/useKaraokeVocals';
import { cn } from '../../../utils/cn';
import { cssVars } from '../../../utils/cssVars';
import { Badge, Button, Callout, Spinner } from '../../../components/ui';
import { Layers, Mic2 } from '../../../components/ui/icons';

export interface BigScreenKaraokeProps {
  trackTitle: string;
  trackArtist: string;
  trackAlbum?: string | null;
  trackPath?: string | null;
  durationSec: number | null;
  /** Live playback position. */
  positionMs: number;
  vocals: VocalsState;
  onCreateStemProject?: () => void;
  t: Translations;
}

/** The sung part of a word is accent-coloured; the fill moves across it left to right. */
const wordClass =
  'bg-[linear-gradient(90deg,var(--accent-pink)_var(--sung),var(--text-primary)_var(--sung))] bg-clip-text text-transparent';

const Words: React.FC<{ line: LyricLineDto; lyricMs: number; nextLineMs: number | null }> = ({
  line,
  lyricMs,
  nextLineMs,
}) => (
  <>
    {line.words?.map((word, i) => {
      const progress = wordProgress(line, i, lyricMs, nextLineMs);
      return (
        <span
          key={`${word.time_ms}-${i}`}
          data-sung={Math.round(progress * 100)}
          className={wordClass}
          style={cssVars({ '--sung': `${progress * 100}%` })}
        >
          {word.text}
        </span>
      );
    })}
  </>
);

/** Big Screen karaoke: the line being sung in large type, filled word by word when the lyrics allow. */
export const BigScreenKaraoke: React.FC<BigScreenKaraokeProps> = ({
  trackTitle,
  trackArtist,
  trackAlbum,
  trackPath,
  durationSec,
  positionMs,
  vocals,
  onCreateStemProject,
  t,
}) => {
  const trackKey = useMemo(
    () => buildLyricsTrackKey({ trackPath, trackTitle, trackArtist, trackAlbum }),
    [trackPath, trackTitle, trackArtist, trackAlbum],
  );
  const { lyrics, offsetMs, loading } = useTrackLyrics(trackKey);

  useEffect(() => {
    void loadTrackLyrics(trackKey, () =>
      invoke<LyricsDto | null>('get_lyrics', {
        trackPath: trackPath || null,
        title: trackTitle || 'Unknown',
        artist: trackArtist || 'Unknown',
        album: trackAlbum || null,
        durationSec,
      }),
    );
  }, [trackKey, trackPath, trackTitle, trackArtist, trackAlbum, durationSec]);

  const lines = lyrics?.is_synced ? lyrics.lines : [];
  const lyricMs = positionMs - offsetMs;
  const active = activeLineIndex(lines, lyricMs);
  // One line already sung, the current one, and the two coming up.
  const first = Math.max(0, active - 1);
  const visible = lines.slice(first, Math.max(active, 0) + 3);

  return (
    <div className="flex size-full min-h-0 flex-col items-center gap-4 text-center">
      {vocals === 'muting' && (
        <Badge size="md" tone="neutral" role="status" className="gap-2">
          <Spinner size="sm" tone="current" /> {t.karaoke.muting}
        </Badge>
      )}
      {vocals === 'muted' && (
        <Badge size="md" tone="green" role="status" className="gap-1.5">
          <Mic2 size={14} /> {t.karaoke.vocalsMuted}
        </Badge>
      )}
      {vocals === 'unavailable' && (
        <Callout tone="amber" role="status" className="flex flex-wrap items-center justify-center gap-3">
          <span>{t.karaoke.noStems}</span>
          {onCreateStemProject && (
            <Button variant="tinted" tone="amber" size="sm" onClick={onCreateStemProject}>
              <Layers /> {t.bigScreen.createStemProject}
            </Button>
          )}
        </Callout>
      )}
      {vocals === 'failed' && <Callout tone="danger">{t.karaoke.muteFailed}</Callout>}

      {lines.length > 0 ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-[clamp(0.75rem,3vh,2rem)] wrap-anywhere">
          {visible.map((line, i) => {
            const index = first + i;
            const isActive = index === active;
            return (
              <p
                key={`${line.time_ms}-${index}`}
                aria-current={isActive || undefined}
                className={cn(
                  'max-w-full whitespace-pre-wrap leading-tight',
                  isActive
                    ? 'text-[clamp(2rem,5vw,4.5rem)] font-extrabold'
                    : 'text-[clamp(1.125rem,2.2vw,2rem)] font-semibold text-fg-muted',
                  isActive && !line.words?.length && 'text-accent-pink',
                  index < active && 'opacity-50',
                )}
              >
                {isActive && line.words?.length ? (
                  <Words line={line} lyricMs={lyricMs} nextLineMs={lines[index + 1]?.time_ms ?? null} />
                ) : (
                  line.text || '♪'
                )}
              </p>
            );
          })}
        </div>
      ) : loading ? (
        <div className="flex flex-1 items-center">
          <Spinner size="lg" tone="purple" label={t.lyricsView.searching} />
        </div>
      ) : lyrics?.plain_lyrics ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <p className="text-ui text-fg-muted">{t.karaoke.noTiming}</p>
          <div className="min-h-0 flex-1 overflow-y-auto text-xl leading-loose whitespace-pre-line wrap-anywhere">
            {lyrics.plain_lyrics}
          </div>
        </div>
      ) : (
        <p className="flex flex-1 items-center text-lg text-fg-muted">{t.lyricsView.noLyricsFound}</p>
      )}
    </div>
  );
};
