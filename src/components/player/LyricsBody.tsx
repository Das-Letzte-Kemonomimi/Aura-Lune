import React from 'react';
import type { Translations } from '../../i18n';
import { Button, Callout, Spinner } from '../ui';
import { AlertCircle, Music, Wand2 } from '../ui/icons';
import { LyricText } from './LyricLine';
import { plainLines } from './lyricReadings';
import { LyricsLines, type LyricsLinesProps } from './LyricsLines';
import type { SongLyrics } from './useSongLyrics';

interface PlainLyricsProps {
  loc: Translations['lyricsView'];
  song: SongLyrics;
  plain: string;
  isPlacing: boolean;
  onAutoDistribute: () => void;
}

/** Untimed lyrics, with an offer to estimate their times. */
const PlainLyrics: React.FC<PlainLyricsProps> = ({ loc, song, plain, isPlacing, onAutoDistribute }) => (
  <div className="flex w-full max-w-170 min-w-0 flex-col gap-5 py-5">
    <Callout tone="purple" className="flex flex-wrap items-center justify-between gap-2.5">
      <div className="text-left text-ui text-fg-secondary">{loc.staticNotice}</div>
      <Button variant="primary" disabled={isPlacing} onClick={onAutoDistribute}>
        <Wand2 /> {loc.autoSyncAction}
      </Button>
    </Callout>

    <div lang={song.lang} className="text-base leading-loose whitespace-pre-line wrap-anywhere text-fg opacity-90">
      {plainLines(plain).map((line, i) => {
        const romaji = song.romaji.get(line);
        return (
          <React.Fragment key={i}>
            {i > 0 && '\n'}
            {song.mode === 'romaji' && romaji ? (
              romaji
            ) : (
              <LyricText text={line} words={song.readings.get(line)} furigana={song.mode === 'furigana'} />
            )}
            {song.mode === 'dual' && romaji && `\n[${romaji}]`}
          </React.Fragment>
        );
      })}
    </div>
  </div>
);

const messageClass = 'flex h-full flex-col items-center justify-center gap-3 text-fg-muted';

interface LyricsBodyProps extends LyricsLinesProps {
  isPlacing: boolean;
  onAutoDistribute: () => void;
}

/** What is known of the lyrics: the timed or plain text, or why there is none. */
export const LyricsBody: React.FC<LyricsBodyProps> = ({ isPlacing, onAutoDistribute, ...props }) => {
  const { song } = props;
  const loc = props.loc.lyricsView;
  if (song.loading) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3.5 text-fg-secondary">
        <Spinner size="lg" />
        <span className="text-sm">{loc.searching}</span>
      </div>
    );
  }
  if (song.error !== null) {
    return (
      <div className={messageClass}>
        <AlertCircle size={32} className="text-fg-muted" />
        <span className="text-sm">
          {loc.errorPrefix} {song.error}
        </span>
        <Button onClick={song.reload} className="mt-2.5">
          {loc.retry}
        </Button>
      </div>
    );
  }
  if (song.lines.length > 0) return <LyricsLines {...props} />;
  if (song.lyrics?.plain_lyrics) {
    return (
      <PlainLyrics
        loc={loc}
        song={song}
        plain={song.lyrics.plain_lyrics}
        isPlacing={isPlacing}
        onAutoDistribute={onAutoDistribute}
      />
    );
  }
  return (
    <div className={messageClass}>
      <Music size={32} opacity={0.5} />
      <span className="text-sm">{loc.noLyricsFound}</span>
      <div className="max-w-80 text-ui leading-normal">{loc.noLyricsHint}</div>
    </div>
  );
};
