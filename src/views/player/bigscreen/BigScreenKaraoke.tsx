import React, { useEffect, useMemo } from 'react';
import type { Translations } from '../../../i18n';
import {
  buildLyricsTrackKey,
  fetchLyrics,
  loadTrackLyrics,
  useTrackLyrics,
} from '../../../components/player/lyricsStore';
import { activeLineIndex } from '../../../components/player/karaokeModel';
import { plainLines, useJapaneseLyrics } from '../../../components/player/lyricReadings';
import { furiganaClass, LyricText } from '../../../components/player/LyricText';
import { rubyGroups, timeLyrics, unitProgress, type RubyGroup } from '../../../components/player/lyricsTiming';
import {
  DEFAULT_ROMAJI_MODE,
  parseRomajiMode,
  ROMAJI_MODE_STORAGE_KEY,
  type RomajiMode,
} from '../../../components/player/lyricsModel';
import type { VocalsState } from '../../../hooks/useKaraokeVocals';
import { usePersistedState } from '../../../hooks/usePersistedState';
import { useLivePositionMs } from '../../../state/livePlayback';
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
  /** Initial / fallback playback position; live updates subscribe internally via `livePlayback`. */
  positionMs?: number;
  vocals: VocalsState;
  onCreateStemProject?: () => void;
  t: Translations;
}

/** The sung part of a word is accent-coloured; the fill moves across it left to right. */
const wordClass =
  'bg-[linear-gradient(90deg,var(--accent-pink)_var(--sung),var(--text-primary)_var(--sung))] bg-clip-text text-transparent';

const SungText: React.FC<{ groups: readonly RubyGroup[]; lyricMs: number }> = ({ groups, lyricMs }) => (
  <>
    {groups.map((group, g) => {
      const units = group.units.map((unit, i) => {
        const progress = unitProgress(unit, lyricMs);
        return (
          <span
            key={i}
            data-sung={Math.round(progress * 100)}
            className={wordClass}
            style={cssVars({ '--sung': `${progress * 100}%` })}
          >
            {unit.text}
          </span>
        );
      });
      if (!group.reading) return <React.Fragment key={g}>{units}</React.Fragment>;
      return (
        <ruby key={g}>
          {units}
          <rt className={cn(furiganaClass, 'text-fg-secondary')}>{group.reading}</rt>
        </ruby>
      );
    })}
  </>
);

/** Big Screen karaoke: the line being sung in large type, filled as it is sung. */
export const BigScreenKaraoke: React.FC<BigScreenKaraokeProps> = ({
  trackTitle,
  trackArtist,
  trackAlbum,
  trackPath,
  durationSec,
  positionMs: fallbackPositionMs = 0,
  vocals,
  onCreateStemProject,
  t,
}) => {
  const positionMs = useLivePositionMs(fallbackPositionMs);
  const [romajiMode] = usePersistedState<RomajiMode>(ROMAJI_MODE_STORAGE_KEY, DEFAULT_ROMAJI_MODE, {
    parse: parseRomajiMode,
  });

  const trackKey = useMemo(
    () => buildLyricsTrackKey({ trackPath, trackTitle, trackArtist, trackAlbum }),
    [trackPath, trackTitle, trackArtist, trackAlbum],
  );
  const { lyrics, offsetMs, loading } = useTrackLyrics(trackKey);

  useEffect(() => {
    void loadTrackLyrics(trackKey, () =>
      fetchLyrics({ trackPath, trackTitle, trackArtist, trackAlbum, durationSec }),
    );
  }, [trackKey, trackPath, trackTitle, trackArtist, trackAlbum, durationSec]);

  const lines = useMemo(() => (lyrics?.is_synced ? lyrics.lines : []), [lyrics]);
  const { japanese, lang, readings, romaji: romajiLines } = useJapaneseLyrics(lyrics, romajiMode);
  const furigana = japanese && romajiMode === 'furigana' ? readings : null;
  const timedLines = useMemo(() => timeLyrics(lines, japanese, readings), [lines, japanese, readings]);

  const lyricMs = positionMs - offsetMs;
  const active = activeLineIndex(lines, lyricMs);
  // One line already sung, the current one, and the two coming up.
  const first = Math.max(0, active - 1);
  const visible = lines.slice(first, Math.max(active, 0) + 3);

  return (
    <div className="flex size-full min-h-0 flex-col items-center gap-4 text-center">
      {vocals === 'muting' && (
        <Badge size="md" tone="neutral" role="status" className="gap-2">
          <Spinner size="sm" /> {t.karaoke.muting}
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
        <div lang={lang} className="flex min-h-0 flex-1 flex-col items-center justify-center gap-[clamp(0.75rem,3vh,2rem)] wrap-anywhere">
          {visible.map((line, i) => {
            const index = first + i;
            const isActive = index === active;
            const romaji = romajiLines.get(line.text) ?? null;
            const showRomajiOnly = romajiMode === 'romaji' && Boolean(romaji);

            return (
              <div key={`${line.time_ms}-${index}`} className="flex max-w-full flex-col items-center gap-1">
                <p
                  aria-current={isActive || undefined}
                  className={cn(
                    'max-w-full whitespace-pre-wrap leading-tight',
                    isActive
                      ? 'text-[clamp(2rem,5vw,4.5rem)] font-extrabold'
                      : 'text-[clamp(1.125rem,2.2vw,2rem)] font-semibold text-fg-muted',
                    isActive && showRomajiOnly && 'text-accent-pink',
                    index < active && 'opacity-50',
                  )}
                >
                  {showRomajiOnly ? (
                    romaji
                  ) : isActive ? (
                    <SungText groups={rubyGroups(timedLines[index].units, furigana?.get(line.text))} lyricMs={lyricMs} />
                  ) : (
                    <LyricText text={line.text} words={furigana?.get(line.text)} />
                  )}
                </p>
                {romajiMode === 'dual' && romaji && (
                  <p
                    className={cn(
                      'max-w-full text-accent-cyan/85',
                      isActive ? 'text-lg font-medium' : 'text-sm text-fg-muted',
                      index < active && 'opacity-50',
                    )}
                  >
                    {romaji}
                  </p>
                )}
                {isActive && line.translation && (
                  <p className="max-w-full text-lg font-medium whitespace-pre-line text-fg-secondary">{line.translation}</p>
                )}
              </div>
            );
          })}
        </div>
      ) : loading ? (
        <div className="flex flex-1 items-center">
          <Spinner size="lg" label={t.lyricsView.searching} />
        </div>
      ) : lyrics?.plain_lyrics ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <p className="text-ui text-fg-muted">{t.karaoke.noTiming}</p>
          <div
            lang={lang}
            className="min-h-0 flex-1 overflow-y-auto text-xl leading-loose whitespace-pre-line wrap-anywhere"
          >
            {plainLines(lyrics.plain_lyrics).map((line, i) => (
              <React.Fragment key={i}>
                {i > 0 && '\n'}
                <LyricText text={line} words={furigana?.get(line)} />
              </React.Fragment>
            ))}
          </div>
        </div>
      ) : (
        <p className="flex flex-1 items-center text-lg text-fg-muted">{t.lyricsView.noLyricsFound}</p>
      )}
    </div>
  );
};
