import React from 'react';
import type { Translations } from '../../../i18n';
import type { ProcessingStage } from '../../../types/playback';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { SINK_ICONS } from '../../../views/settings/audio/sinkIcons';
import { Button } from '../../ui';
import { FileAudio, Info, Music, Sliders, Speaker } from '../../ui/icons';
import type { PathPoint, PathStage, StageTarget } from './audioPathModel';

function PointIcon({ id, sinkKind }: PathPoint) {
  if (id === 'file') return <FileAudio />;
  if (id === 'output') return <Music />;
  const SinkIcon = sinkKind ? SINK_ICONS[sinkKind] : Speaker;
  return <SinkIcon />;
}

export interface AudioPathNodeProps {
  node: PathPoint | PathStage;
  /** The line runs on to the next node. */
  isLast: boolean;
  loc: Translations;
  /** The stage is being switched off right now. */
  busy?: boolean;
  onTurnOff?: (stage: ProcessingStage) => void;
  onOpen?: (target: StageTarget) => void;
}

/** One step of the signal path: a marker on the line, what it is, and what can be done about it. */
export const AudioPathNode: React.FC<AudioPathNodeProps> = ({ node, isLast, loc, busy, onTurnOff, onOpen }) => {
  const t = loc.audioPath;
  const isStage = node.kind === 'stage';
  const target = isStage ? node.target : undefined;

  return (
    <li className="relative flex gap-3.5 pb-4 last:pb-0" data-stage={isStage ? node.id : undefined}>
      {!isLast && <span aria-hidden="true" className="absolute top-9 bottom-0 left-4.5 w-0.5 -translate-x-1/2 bg-line" />}
      <span className="flex size-9 shrink-0 items-center justify-center">
        <span
          aria-hidden="true"
          className={cn(
            'flex items-center justify-center [&>svg]:size-4.5',
            isStage
              ? 'size-7 rounded-lg bg-accent-cyan/15 text-accent-cyan [&>svg]:size-4'
              : 'size-9 rounded-full bg-tint text-fg',
          )}
        >
          {isStage ? <Sliders /> : <PointIcon {...node} />}
        </span>
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="min-w-0 flex-1 basis-40">
          <p className={cn('text-ui', isStage ? 'font-semibold text-fg' : 'text-fg-muted')}>{node.label}</p>
          {node.value && (
            <p className={cn('wrap-break-word', isStage ? 'text-xs text-fg-secondary' : 'text-sm font-semibold text-fg')}>
              {node.value}
            </p>
          )}
          {node.note && (
            <p className="mt-0.5 flex items-start gap-1.5 text-xs text-fg-secondary">
              {!isStage && <Info size={14} className="mt-px shrink-0" />}
              {node.note}
            </p>
          )}
        </div>
        {isStage && (
          <div className="flex shrink-0 items-center gap-1.5">
            {node.canTurnOff && onTurnOff && (
              <Button
                size="sm"
                disabled={busy}
                aria-label={fmt(t.turnOffStage, node.label)}
                onClick={() => onTurnOff(node.id)}
              >
                {t.turnOff}
              </Button>
            )}
            {target && onOpen && (
              <Button size="sm" variant="ghost" aria-label={fmt(t.openStage, node.label)} onClick={() => onOpen(target)}>
                {t.open}
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  );
};
