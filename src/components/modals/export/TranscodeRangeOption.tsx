import { useId } from 'react';
import { Scissors, Repeat, Bookmark, AlertTriangle } from '../../ui/icons';
import { currentPositionMs } from '../../../state/livePlayback';
import { Badge, Button, Card, TextField, ToggleCard, type Tone } from '../../ui';
import { textTones } from '../../ui/tones';
import { findBookmarkRange } from '../../../utils/bookmarkRange';
import { formatTimeMs, parseTimeToMs } from '../../../utils/timeFormat';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import type { ExportFormProps } from './ExportForm';

interface RangePointFieldProps {
  letter: 'A' | 'B';
  label: string;
  /** Resolved time shown next to the label. */
  resolved: string;
  tone: Tone;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  /** The player's loop point for this end, offered as a one-click fill. */
  loopPoint: number | null;
  loopTitle: string;
  form: Pick<ExportFormProps, 'loc' | 'status'>;
}

/** One end of the export range: a time field, "set current position" and the player's loop point. */
function RangePointField({
  letter,
  label,
  resolved,
  tone,
  value,
  placeholder,
  onChange,
  loopPoint,
  loopTitle,
  form: { loc, status },
}: RangePointFieldProps) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className={cn('text-ui font-semibold', textTones[tone])}>
          {label}
        </label>
        <span className="font-mono text-xs text-fg-muted">{resolved}</span>
      </div>
      <div className="flex gap-1.5">
        <TextField id={id} mono placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
        <Button
          size="sm"
          onClick={() => onChange(formatTimeMs(currentPositionMs(status.position_ms)))}
          title={loc.settings.transcodeSetCurrentPos}
        >
          {loc.settings.transcodeSetCurrentTime}
        </Button>
        {loopPoint !== null && (
          <Button
            variant="tinted"
            tone={tone}
            size="sm"
            onClick={() => onChange(formatTimeMs(loopPoint))}
            title={loopTitle}
          >
            {letter}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Trims the export to the A and B points. */
export function TranscodeRangeOption(props: ExportFormProps) {
  const { loc, transcode, loopPointA, loopPointB, currentTrackBookmarks, onShowMessage } = props;
  const { transcodeApplyRange, transcodeRangeA, transcodeRangeB, setTranscodeRangeA, setTranscodeRangeB } = transcode;
  const startMs = parseTimeToMs(transcodeRangeA) ?? 0;
  const endMs = parseTimeToMs(transcodeRangeB);

  const applyLoop = () => {
    const start = formatTimeMs(loopPointA ?? 0);
    const end = loopPointB !== null ? formatTimeMs(loopPointB) : '';
    setTranscodeRangeA(start);
    setTranscodeRangeB(end);
    onShowMessage(fmt(loc.settings.transcodeAppliedLoopMsg, start, end || loc.player.timerEnd));
  };

  const applyBookmarks = () => {
    const range = findBookmarkRange(currentTrackBookmarks);
    if (!range) return;
    const [from, to] = range;
    const start = formatTimeMs(from.position_ms);
    const end = formatTimeMs(to.position_ms);
    setTranscodeRangeA(start);
    setTranscodeRangeB(end);
    onShowMessage(fmt(loc.settings.transcodeAppliedBookmarksMsg, from.name, start, to.name, end));
  };

  const hasLoop = loopPointA !== null || loopPointB !== null;
  return (
    <ToggleCard
      icon={<Scissors size={20} />}
      title={loc.settings.transcodeApplyRange}
      checked={transcodeApplyRange}
      onChange={transcode.setTranscodeApplyRange}
    >
      {hasLoop && !transcodeApplyRange && (
        <Badge tone="cyan">
          {loc.settings.transcodeLoopAB} {formatTimeMs(loopPointA ?? 0)} → {formatTimeMs(loopPointB)}
        </Badge>
      )}

      {transcodeApplyRange && (
        <div className="flex flex-col gap-3">
          {/* Fill the range from the player's A-B loop or the saved markers */}
          {(hasLoop || currentTrackBookmarks.length >= 2) && (
            <div className="flex flex-wrap items-center gap-2">
              {hasLoop && (
                <Button variant="secondary" size="sm" onClick={applyLoop}>
                  <Repeat />
                  {loc.settings.transcodeFromPlayer} (A: {loopPointA !== null ? formatTimeMs(loopPointA) : '0ms'} → B:{' '}
                  {loopPointB !== null ? formatTimeMs(loopPointB) : '—'})
                </Button>
              )}
              {currentTrackBookmarks.length >= 2 && (
                <Button variant="secondary" size="sm" onClick={applyBookmarks}>
                  <Bookmark />
                  {fmt(loc.settings.transcodeApplySavedBookmarks, currentTrackBookmarks.length)}
                </Button>
              )}
            </div>
          )}

          {currentTrackBookmarks.length > 0 && (
            <Card variant="inset" padding="none" className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5">
              <span className="text-xs text-fg-muted">{loc.settings.transcodeSavedMarkers}</span>
              {currentTrackBookmarks.map((bm) => (
                <span key={bm.id} className="flex items-center gap-1 rounded-md bg-white/5 px-1.5 py-0.5 text-xxs">
                  <span className="font-semibold text-fg">{bm.name}</span>
                  <span className="font-mono text-accent-amber">({formatTimeMs(bm.position_ms)})</span>
                  <Button
                    size="sm"
                    className="px-1.5 py-0 text-xxs"
                    onClick={() => setTranscodeRangeA(formatTimeMs(bm.position_ms))}
                    title={`Set "${bm.name}" as point A`}
                  >
                    A
                  </Button>
                  <Button
                    size="sm"
                    className="px-1.5 py-0 text-xxs"
                    onClick={() => setTranscodeRangeB(formatTimeMs(bm.position_ms))}
                    title={`Set "${bm.name}" as point B`}
                  >
                    B
                  </Button>
                </span>
              ))}
            </Card>
          )}

          <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(55),1fr))] gap-2.5">
            <RangePointField
              letter="A"
              label={loc.settings.transcodePointA}
              resolved={formatTimeMs(startMs)}
              tone="cyan"
              value={transcodeRangeA}
              placeholder={loc.settings.transcodeStartPlaceholder}
              onChange={setTranscodeRangeA}
              loopPoint={loopPointA}
              loopTitle={loc.settings.transcodeGetLoopA}
              form={props}
            />
            <RangePointField
              letter="B"
              label={loc.settings.transcodePointB}
              resolved={endMs !== null ? formatTimeMs(endMs) : loc.settings.transcodeEndOfTrack}
              tone="pink"
              value={transcodeRangeB}
              placeholder={loc.settings.transcodeTimePlaceholder}
              onChange={setTranscodeRangeB}
              loopPoint={loopPointB}
              loopTitle={loc.settings.transcodeGetLoopB}
              form={props}
            />
          </div>

          {/* Range summary and validation */}
          {endMs !== null && endMs <= startMs ? (
            <div role="alert" className="flex items-center gap-1.5 text-xs font-semibold text-accent-red">
              <AlertTriangle size={14} />
              <span>{loc.settings.transcodeEndMustBeGreater}</span>
            </div>
          ) : (
            <div
              className={cn('flex items-center gap-1.5 font-mono text-xs', endMs !== null ? 'text-accent-cyan' : 'text-fg-muted')}
            >
              <Scissors size={14} />
              <span>
                {endMs !== null
                  ? fmt(
                      loc.settings.transcodeRangeDuration,
                      `${((endMs - startMs) / 1000).toFixed(3)}s (${formatTimeMs(endMs - startMs)})`,
                    )
                  : fmt(loc.settings.transcodeExportRangeText, formatTimeMs(startMs))}
              </span>
            </div>
          )}
        </div>
      )}
    </ToggleCard>
  );
}
