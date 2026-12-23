import React from 'react';
import type { LyricWord } from './lyricReadings';

/** Small kana above kanji. Left out when the line is copied. */
export const furiganaClass = 'text-[0.5em] leading-tight font-medium select-none';

/** A lyrics line, with its readings above the kanji when `words` is given. */
export const LyricText: React.FC<{ text: string; words?: LyricWord[] }> = ({ text, words }) => {
  if (!words) return <>{text}</>;
  return (
    <>
      {words
        .flatMap((word) => word.parts)
        .map((part, i) =>
          part.reading ? (
            <ruby key={i}>
              {part.text}
              <rt className={furiganaClass}>{part.reading}</rt>
            </ruby>
          ) : (
            <React.Fragment key={i}>{part.text}</React.Fragment>
          ),
        )}
    </>
  );
};
