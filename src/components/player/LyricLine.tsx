import React, { useMemo, useRef } from 'react';
import { cn } from '../../utils/cn';
import type { LyricWord } from './lyricReadings';
import type { RomajiMode } from './lyricsModel';
import type { LyricLineDto } from './lyricsStore';
import { linePieces, romajiPieces, type LyricPiece, type TimedLine } from './lyricsTiming';
import { useSungFill, type FillTiming } from './useSungFill';

/** Text in pieces; `sung` makes each one fill by its `--sung`. */
const Pieces: React.FC<{ pieces: readonly LyricPiece[]; sung?: boolean }> = ({ pieces, sung = false }) => (
  <>
    {pieces.map((piece, i) => {
      const fill = sung ? 'text-sung' : undefined;
      const text = piece.reading ? (
        // The kanji and its reading fill together.
        <ruby data-piece={sung || undefined}>
          <span className={fill}>{piece.text}</span>
          <rt className="text-[0.5em] leading-tight font-medium select-none">
            <span className={fill}>{piece.reading}</span>
          </rt>
        </ruby>
      ) : sung ? (
        <span data-piece className={fill}>
          {piece.text}
        </span>
      ) : (
        piece.text
      );
      return (
        <React.Fragment key={i}>
          {piece.breakBefore && <wbr />}
          {text}
        </React.Fragment>
      );
    })}
  </>
);

/** A piece of text without times, with furigana when asked for. */
export const LyricText: React.FC<{ text: string; words?: LyricWord[]; furigana?: boolean }> = ({
  text,
  words,
  furigana = false,
}) => {
  const pieces = useMemo(() => linePieces([{ text, startMs: 0, endMs: 0 }], words, furigana), [text, words, furigana]);
  return <Pieces pieces={pieces} />;
};

const SungText: React.FC<{ pieces: readonly LyricPiece[]; timing: FillTiming }> = ({ pieces, timing }) => {
  const rootRef = useRef<HTMLSpanElement>(null);
  useSungFill(rootRef, pieces, timing);
  return (
    <span ref={rootRef}>
      <Pieces pieces={pieces} sung />
    </span>
  );
};

export interface LyricLineProps {
  line: LyricLineDto;
  mode: RomajiMode;
  words?: LyricWord[];
  romaji: string | null;
  /** Only for the line being sung: fills it. */
  timed?: TimedLine;
  timing: FillTiming;
}

/**
 * A synced line as all lyrics views show it: the text, with furigana or as romaji, and quieter rows
 * for romaji and translation. It takes the font size around it and looks the same width whether
 * sung or not, so nothing moves when the song reaches it.
 */
export const LyricLine: React.FC<LyricLineProps> = ({ line, mode, words, romaji, timed, timing }) => {
  const asRomaji = mode === 'romaji' && romaji !== null;
  const furigana = mode === 'furigana';
  const pieces = useMemo(() => {
    if (!timed) return null;
    return asRomaji ? romajiPieces(timed, words, romaji) : linePieces(timed.units, words, furigana);
  }, [timed, words, romaji, asRomaji, furigana]);
  // Japanese has no spaces to break at; with the words known, only phrases are kept together.
  const wrapping = cn('max-w-full text-balance wrap-anywhere [line-break:strict]', words && !asRomaji && 'break-keep');

  return (
    <span className="flex max-w-full min-w-0 flex-col items-center gap-0.5">
      <span lang={asRomaji ? 'ja-Latn' : undefined} className={wrapping}>
        {pieces ? (
          <SungText pieces={pieces} timing={timing} />
        ) : asRomaji ? (
          romaji
        ) : (
          <LyricText text={line.text} words={words} furigana={furigana} />
        )}
      </span>
      {mode === 'dual' && romaji !== null && (
        <span lang="ja-Latn" className="max-w-full text-[0.65em] font-medium text-balance text-fg-secondary">
          {romaji}
        </span>
      )}
      {line.translation && (
        <span lang="" className="max-w-full text-[0.65em] font-medium whitespace-pre-line text-fg-secondary">
          {line.translation}
        </span>
      )}
    </span>
  );
};
