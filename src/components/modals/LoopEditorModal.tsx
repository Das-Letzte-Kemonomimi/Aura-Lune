import React, { useEffect, useId, useState } from 'react';
import { Play, RotateCcw, Clock, Check, AlertCircle, Scissors, Bookmark } from '../ui/icons';
import type { Translations } from '../../i18n';
import { formatTimeMs } from '../../utils/timeFormat';
import { currentPositionMs, useLivePositionMs, useLiveSelector } from '../../state/livePlayback';
import { cn } from '../../utils/cn';
import { Button, Card, ModalBody, ModalFooter, ModalHeader, ModalShell, NudgeButtons, TextField } from '../ui';
import { loopPointInputText, validateLoopInputs } from './loopEditorModel';

export interface LoopEditorModalProps {
  onClose: () => void;
  loopPointA: number | null;
  loopPointB: number | null;
  currentPositionMs: number;
  durationMs: number | null;
  onApplyLoop: (a: number | null, b: number | null) => void;
  onSeek: (positionMs: number) => void;
  onExportLoop: (a: number | null, b: number | null) => void;
  onSaveAsTrackBookmarks: (a: number | null, b: number | null) => void;
  loc: Translations;
}

export const LoopEditorModal: React.FC<LoopEditorModalProps> = ({
  onClose,
  loopPointA,
  loopPointB,
  currentPositionMs: givenPositionMs,
  durationMs,
  onApplyLoop,
  onSeek,
  onExportLoop,
  onSaveAsTrackBookmarks,
  loc,
}) => {
  const [inputA, setInputA] = useState(() => loopPointInputText(loopPointA));
  const [inputB, setInputB] = useState(() => loopPointInputText(loopPointB));
  const titleId = useId();

  // The A and B shortcuts move the points while the editor is open.
  useEffect(() => {
    setInputA(loopPointInputText(loopPointA));
    setInputB(loopPointInputText(loopPointB));
  }, [loopPointA, loopPointB]);

  const { parsedA, parsedB, isAValid, isBValid, isOrderValid, isWithinTrack, loopDurationMs: loopDuration, canApply } =
    validateLoopInputs(inputA, inputB, durationMs);

  const handleApply = () => {
    onApplyLoop(parsedA, parsedB);
    onClose();
  };

  const handleClear = () => {
    onApplyLoop(null, null);
    onClose();
  };

  const hasRange = canApply && (parsedA !== null || parsedB !== null);
  const shared = { givenPositionMs, maxMs: durationMs ?? Number.MAX_SAFE_INTEGER, onSeek, loc };
  const problems = [
    !isOrderValid && loc.player.loopBMustBeGreaterThanA,
    !isWithinTrack && loc.player.loopPointBeyondTrack,
    !(isAValid && isBValid) && loc.player.invalidTimeFormat,
  ].filter((problem) => problem !== false);

  return (
    <ModalShell onClose={onClose} layer="studio" size="md" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.player.editLoopTitle}
        subtitle={loc.player.editLoopDesc}
        icon={<Clock size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody className="flex flex-col gap-4">
        {/* Current track position */}
        <Card variant="inset" padding="none" className="flex items-center justify-between px-3 py-2 text-ui">
          <span className="text-fg-muted">{loc.player.useCurrentPos}:</span>
          <PositionReadout givenMs={givenPositionMs} />
        </Card>

        <LoopPointCard
          label={loc.player.loopPointA}
          jumpLabel={loc.player.jumpToA}
          input={inputA}
          onInput={setInputA}
          parsed={parsedA}
          valid={isAValid}
          {...shared}
        />
        <LoopPointCard
          label={loc.player.loopPointB}
          jumpLabel={loc.player.jumpToB}
          input={inputB}
          onInput={setInputB}
          parsed={parsedB}
          valid={isBValid}
          {...shared}
        />

        {/* Loop summary / validation */}
        <Card variant="inset" padding="xs" className="flex flex-col gap-1.5 text-ui">
          <div className="flex items-center justify-between">
            <span className="text-fg-muted">{loc.player.loopDuration}:</span>
            <span className={cn('font-mono font-extrabold', loopDuration ? 'text-accent-amber' : 'text-fg-muted')}>
              {loopDuration !== null ? `${loopDuration} ms (${(loopDuration / 1000).toFixed(3)} s)` : '--'}
            </span>
          </div>
          {problems.map((problem) => (
            <div key={problem} className="flex items-center gap-1.5 text-fg-secondary">
              <AlertCircle size={14} />
              <span>{problem}</span>
            </div>
          ))}
        </Card>
      </ModalBody>

      <ModalFooter className="flex-col items-stretch gap-3">
        {/* What can be done with the range, above the buttons that close the editor */}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={!hasRange}
            title={loc.loopEditor.exportLoopTitle}
            onClick={() => {
              onExportLoop(parsedA, parsedB);
              onClose();
            }}
          >
            <Scissors /> {loc.loopEditor.exportLoop}
          </Button>
          <Button
            size="sm"
            disabled={!hasRange}
            title={loc.loopEditor.saveBookmarksTitle}
            onClick={() => onSaveAsTrackBookmarks(parsedA, parsedB)}
          >
            <Bookmark /> {loc.loopEditor.saveBookmarks}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={handleClear} className="mr-auto">
            <RotateCcw /> {loc.player.clearLoop}
          </Button>
          <Button onClick={onClose}>{loc.common.cancel}</Button>
          <Button variant="primary" onClick={handleApply} disabled={!canApply}>
            <Check /> {loc.player.applyAndClose}
          </Button>
        </div>
      </ModalFooter>
    </ModalShell>
  );
};

const NUDGE_STEPS_MS = [-1000, -100, -10, 10, 100, 1000] as const;
const formatNudge = (ms: number) =>
  `${ms > 0 ? '+' : '−'}${Math.abs(ms) >= 1000 ? `${Math.abs(ms) / 1000}s` : `${Math.abs(ms)}ms`}`;

/** The playing position, which only this part follows. */
function PositionReadout({ givenMs }: { givenMs: number }) {
  const positionMs = useLivePositionMs(givenMs);
  return (
    <span className="font-mono font-bold text-fg">
      {formatTimeMs(positionMs)} ({positionMs} ms)
    </span>
  );
}

interface LoopPointCardProps {
  label: string;
  jumpLabel: string;
  input: string;
  onInput: (value: string) => void;
  parsed: number | null;
  valid: boolean;
  /** The position until the live one arrives. */
  givenPositionMs: number;
  maxMs: number;
  onSeek: (positionMs: number) => void;
  loc: Translations;
}

/** Editor for one loop point: time field, "set now", "jump" and fine nudges. */
function LoopPointCard(props: LoopPointCardProps) {
  const { label, jumpLabel, input, onInput, parsed, valid, givenPositionMs, maxMs, onSeek, loc } = props;
  // Nudges start from the point, or from the playhead while there is none.
  const nudgeBase = useLiveSelector((live) => parsed ?? (live.ready ? live.positionMs : givenPositionMs));
  return (
    <Card padding="sm" className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between">
        <span className="text-sm font-extrabold text-fg">{label}</span>
        <div className="flex gap-1.5">
          <Button size="sm" onClick={() => onInput(loopPointInputText(currentPositionMs(givenPositionMs)))}>
            {loc.player.useCurrentPos}
          </Button>
          {parsed !== null && (
            <Button size="sm" onClick={() => onSeek(parsed)} title={jumpLabel}>
              <Play fill="currentColor" /> {jumpLabel}
            </Button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <TextField
          mono
          aria-label={label}
          aria-invalid={!valid}
          value={input}
          onChange={(e) => onInput(e.target.value)}
          placeholder="m:ss.mmm"
          className={cn('flex-1', !valid && 'border-accent-red')}
        />
        <div className="min-w-25 text-right font-mono text-ui">
          {parsed !== null ? (
            <span className="font-bold text-accent-amber">{formatTimeMs(parsed)}</span>
          ) : (
            <span className="text-fg-muted">--:--.---</span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-1 text-xxs text-fg-muted">{loc.loopEditor.nudgeLabel}</span>
        <NudgeButtons
          value={nudgeBase}
          onChange={(ms) => onInput(loopPointInputText(ms))}
          steps={NUDGE_STEPS_MS}
          min={0}
          max={maxMs}
          formatStep={formatNudge}
          className="flex-wrap"
        />
      </div>
    </Card>
  );
}
