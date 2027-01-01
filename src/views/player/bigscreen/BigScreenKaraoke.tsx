import React from 'react';
import type { Translations } from '../../../i18n';
import { InterludeDots } from '../../../components/player/InterludeDots';
import { LyricLine, LyricText } from '../../../components/player/LyricLine';
import { plainLines } from '../../../components/player/lyricReadings';
import type { VocalsState } from '../../../hooks/useKaraokeVocals';
import { useSongLyrics } from '../../../components/player/useSongLyrics';
import { cn } from '../../../utils/cn';
import { Badge, Button, Callout, Spinner } from '../../../components/ui';
import { Layers, Mic2 } from '../../../components/ui/icons';

interface BigScreenKaraokeProps {
  trackTitle: string;
  trackArtist: string;
  trackAlbum: string | null;
  trackPath: string | null;
  durationSec: number | null;
  /** Initial / fallback playback position; live updates subscribe internally via `livePlayback`. */
  positionMs: number;
  vocals: VocalsState;
  onCreateStemProject: () => void;
  loc: Translations;
}

/** Big Screen karaoke: the line being sung in large type, filled as it is sung. */
export const BigScreenKaraoke: React.FC<BigScreenKaraokeProps> = ({
  trackTitle,
  trackArtist,
  trackAlbum,
  trackPath,
  durationSec,
  positionMs: fallbackPositionMs,
  vocals,
  onCreateStemProject,
  loc,
}) => {
  const song = useSongLyrics({ trackPath, trackTitle, trackArtist, trackAlbum, durationSec }, fallbackPositionMs);
  const { mode, lines, spot, interludes, timing } = song;
  // One line already sung, the current one, and the two coming up.
  const current = Math.ceil(spot);
  const first = Math.max(0, current - 1);
  const visible = lines.slice(first, Math.max(current, 0) + 3);

  return (
    <div className="flex size-full min-h-0 flex-col items-center gap-4 text-center">
      {vocals === 'muting' && (
        <Badge size="md" tone="neutral" role="status" className="gap-2">
          <Spinner size="sm" /> {loc.karaoke.muting}
        </Badge>
      )}
      {vocals === 'muted' && (
        <Badge size="md" tone="green" role="status" className="gap-1.5">
          <Mic2 size={14} /> {loc.karaoke.vocalsMuted}
        </Badge>
      )}
      {vocals === 'unavailable' && (
        <Callout tone="amber" role="status" className="flex flex-wrap items-center justify-center gap-3">
          <span>{loc.karaoke.noStems}</span>
          <Button variant="tinted" tone="amber" size="sm" onClick={onCreateStemProject}>
            <Layers /> {loc.bigScreen.createStemProject}
          </Button>
        </Callout>
      )}
      {vocals === 'failed' && <Callout tone="danger">{loc.karaoke.muteFailed}</Callout>}

      {lines.length > 0 ? (
        <div
          lang={song.lang}
          className="flex min-h-0 flex-1 flex-col items-center justify-center gap-[clamp(0.75rem,3vh,2rem)] text-[clamp(1.5rem,min(4vw,7vh),3.5rem)] leading-tight font-extrabold"
        >
          {visible.map((line, i) => {
            const index = first + i;
            const isActive = index === spot;
            const interlude = interludes.get(index);
            const inInterlude = spot === index - 0.5;
            return (
              <React.Fragment key={`${line.time_ms}-${index}`}>
                {interlude && index >= spot && <InterludeDots interlude={interlude} active={inInterlude} timing={timing} />}
                <div
                  aria-current={isActive || undefined}
                  className={cn(
                    'flex max-w-full justify-center motion-safe:transition-opacity motion-safe:duration-300',
                    isActive ? 'opacity-100' : index < spot ? 'opacity-35' : index - spot <= 1 ? 'opacity-60' : 'opacity-45',
                  )}
                >
                  <LyricLine
                    line={line}
                    mode={mode}
                    words={song.readings.get(line.text)}
                    romaji={song.romaji.get(line.text) ?? null}
                    timed={isActive ? song.timed[index] : undefined}
                    timing={timing}
                  />
                </div>
              </React.Fragment>
            );
          })}
        </div>
      ) : song.loading ? (
        <div className="flex flex-1 items-center">
          <Spinner size="lg" label={loc.lyricsView.searching} />
        </div>
      ) : song.lyrics?.plain_lyrics ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <p className="text-ui text-fg-muted">{loc.karaoke.noTiming}</p>
          <div
            lang={song.lang}
            className="min-h-0 flex-1 overflow-y-auto text-xl leading-loose whitespace-pre-line wrap-anywhere"
          >
            {plainLines(song.lyrics.plain_lyrics).map((line, i) => (
              <React.Fragment key={i}>
                {i > 0 && '\n'}
                <LyricText text={line} words={song.readings.get(line)} furigana={mode === 'furigana'} />
              </React.Fragment>
            ))}
          </div>
        </div>
      ) : (
        <p className="flex flex-1 items-center text-lg text-fg-muted">{loc.lyricsView.noLyricsFound}</p>
      )}
    </div>
  );
};
