import React from 'react';
import type { Translations } from '../../i18n';
import { InterludeDots } from './InterludeDots';
import { formatLrcTime } from './karaokeModel';
import { LyricLineRow, MAX_DISTANCE } from './LyricLineRow';
import type { RomajiMode } from './lyricsModel';
import type { SongLyrics } from './useSongLyrics';

interface LyricsLinesProps {
  loc: Translations;
  song: SongLyrics;
  mode: RomajiMode;
  browsing: boolean;
  /** The line manual sync sets next, or `null` outside sync mode. */
  syncTarget: number | null;
  onLineClick: (index: number) => void;
  onSetLineTime: (index: number) => void;
}

/** The synced lines with the long pauses between them. */
export const LyricsLines: React.FC<LyricsLinesProps> = ({
  loc,
  song,
  mode,
  browsing,
  syncTarget,
  onLineClick,
  onSetLineTime,
}) => {
  const { lines, timed, interludes, spot, readings, romaji, lang, timing } = song;
  const isSyncMode = syncTarget !== null;
  return (
    <div lang={lang} className="flex w-full max-w-205 min-w-0 flex-col gap-2 pt-[15vh] pb-[25vh]">
      {lines.map((line, idx) => {
        const isActive = idx === spot;
        const interlude = interludes.get(idx);
        const inInterlude = spot === idx - 0.5;
        return (
          <React.Fragment key={`${line.time_ms}-${idx}`}>
            {interlude && (
              <div data-follow={inInterlude || undefined} className="flex justify-center py-1.5">
                <InterludeDots interlude={interlude} active={inInterlude} timing={timing} />
              </div>
            )}
            <LyricLineRow
              index={idx}
              line={line}
              mode={mode}
              words={readings.get(line.text)}
              romaji={romaji.get(line.text) ?? null}
              timed={isActive ? timed[idx] : undefined}
              timing={timing}
              isActive={isActive}
              distance={Math.min(MAX_DISTANCE, Math.floor(Math.abs(idx - spot)))}
              browsing={browsing || isSyncMode}
              isTarget={idx === syncTarget}
              isSyncMode={isSyncMode}
              timeLabel={isSyncMode ? `[${formatLrcTime(Math.max(0, line.time_ms + timing.offsetMs))}]` : ''}
              syncActionLabel={loc.lyricsView.syncLineAction}
              syncTooltip={loc.lyricsView.syncLineTooltip}
              onLineClick={onLineClick}
              onSetLineTime={onSetLineTime}
            />
          </React.Fragment>
        );
      })}
    </div>
  );
};
