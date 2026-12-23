import React from 'react';

/** Lit segments of each digit, named as on a real display (a = top, clockwise, g = middle). */
const DIGITS = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg'] as const;

const SEGMENTS = [
  ['a', 'M4 2h10l-2 3H6z'],
  ['b', 'M15 3v11l-3-2V6z'],
  ['c', 'M15 16v11l-3-3v-6z'],
  ['d', 'M4 28h10l-2-3H6z'],
  ['e', 'M3 16v11l3-3v-6z'],
  ['f', 'M3 3v11l3-2V6z'],
  ['g', 'M5 15l2-1.6h4l2 1.6-2 1.6H7z'],
] as const;

export interface SevenSegmentProps {
  /** Digits and colons, e.g. `03:27`. */
  text: string;
}

/** Seven-segment readout. Unlit segments stay faintly visible. */
export const SevenSegment: React.FC<SevenSegmentProps> = React.memo(({ text }) => (
  <span role="img" aria-label={text} className="seven-segment">
    {[...text].map((char, index) =>
      char === ':' ? (
        <svg key={index} viewBox="0 0 6 30" aria-hidden="true">
          <circle cx="3" cy="10" r="1.9" />
          <circle cx="3" cy="20" r="1.9" />
        </svg>
      ) : (
        <svg key={index} viewBox="0 0 18 30" aria-hidden="true">
          {SEGMENTS.map(([name, path]) => (
            <path key={name} d={path} data-lit={DIGITS[Number(char)]?.includes(name) ?? false} />
          ))}
        </svg>
      ),
    )}
  </span>
));

SevenSegment.displayName = 'SevenSegment';
