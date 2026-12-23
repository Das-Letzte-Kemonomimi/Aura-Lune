import React from 'react';
import type { Translations } from '../../i18n';
import { cn } from '../../utils/cn';
import { Badge, Button } from '../ui';
import { RotateCcw, Save, Wand2 } from '../ui/icons';

interface LyricsSyncToolbarProps {
  loc: Translations;
  isCinema: boolean;
  className?: string;
  offsetMs: number;
  onOffsetChange: (offsetMs: number) => void;
  canUndo: boolean;
  onUndo: () => void;
  isPlacing: boolean;
  onAutoDistribute: () => void;
  /** Leave out where there is no file to save next to. */
  onSaveLrc?: () => void;
}

const signedMs = (ms: number) => `${ms > 0 ? '+' : ''}${ms}ms`;

/** Offset of the whole song, Auto-Sync and saving. */
export const LyricsSyncToolbar: React.FC<LyricsSyncToolbarProps> = ({
  loc,
  isCinema,
  className,
  offsetMs,
  onOffsetChange,
  canUndo,
  onUndo,
  isPlacing,
  onAutoDistribute,
  onSaveLrc,
}) => {
  const step = (ms: number) => (
    <Button size="sm" onClick={() => onOffsetChange(offsetMs + ms)} className="font-mono">
      {signedMs(ms)}
    </Button>
  );
  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-2 px-4.5 py-2 text-xs',
        isCinema ? 'rounded-xl bg-ink/40' : 'border-b border-line bg-black/20',
        className,
      )}
    >
      <div className="flex items-center gap-1.5">
        <span className="font-semibold text-fg-muted">{loc.lyricsView.compensation}</span>
        {step(-500)}
        {step(-100)}
        <Badge mono tone={offsetMs !== 0 ? 'cyan' : 'neutral'}>
          {signedMs(offsetMs)}
        </Badge>
        {step(100)}
        {step(500)}
        {offsetMs !== 0 && (
          <Button variant="secondary" size="sm" onClick={() => onOffsetChange(0)}>
            {loc.lyricsView.resetOffset}
          </Button>
        )}
      </div>

      <div className="flex items-center gap-2">
        {canUndo && (
          <Button variant="secondary" size="sm" onClick={onUndo}>
            <RotateCcw /> {loc.lyricsView.undoAutoDistribute}
          </Button>
        )}
        <Button variant="secondary" size="sm" disabled={isPlacing} onClick={onAutoDistribute}>
          <Wand2 /> {loc.lyricsView.autoDistribute}
        </Button>
        {onSaveLrc && (
          <Button variant="secondary" size="sm" onClick={onSaveLrc}>
            <Save /> {loc.lyricsView.saveLrc}
          </Button>
        )}
      </div>
    </div>
  );
};
