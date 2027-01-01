import React from 'react';
import { AlertTriangle, Info } from '../../../components/ui/icons';
import { Callout, Card, IconTile, Skeleton } from '../../../components/ui';
import { fmt } from '../../../utils/fmt';
import type { Translations } from '../../../i18n';
import type { AudioOutputs } from '../../../types/audioDevices';
import { bitDepthLabel, currentSink, findSink, isChoiceMissing, routedThrough, sampleRateLabel } from './outputModel';
import { SINK_ICONS } from './sinkIcons';

export interface PlayingThroughCardProps {
  loc: Translations;
  /** Output devices; `null` until first read. */
  outputs: AudioOutputs | null;
}

/** The answer to "what am I hearing this on?": the device in use, its mode and format. */
export const PlayingThroughCard: React.FC<PlayingThroughCardProps> = ({ loc, outputs }) => {
  const text = loc.settings.output;
  if (!outputs) return <Skeleton className="h-22 rounded-xl" />;

  const sink = currentSink(outputs);
  if (!sink) return <Callout tone="amber" icon={<AlertTriangle />}>{text.noDevices}</Callout>;

  const Icon = SINK_ICONS[sink.kind];
  const effects = routedThrough(outputs);
  const missing = isChoiceMissing(outputs);
  const facts = [
    text.kind[sink.kind],
    sink.detail,
    sampleRateLabel(sink.sample_rate_hz),
    bitDepthLabel(sink.sample_format),
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-2">
      <Card highlight="green" padding="sm" className="flex items-center gap-4" data-testid="playing-through">
        <IconTile size="lg" tone="green" outlined className="[&_svg]:size-6">
          <Icon />
        </IconTile>
        <div className="min-w-0">
          <p className="label-caps text-fg-muted">{text.playingThrough}</p>
          <p className="truncate text-lg font-bold text-fg">{sink.label}</p>
          <p className="text-xs text-fg-secondary">{facts.join(' · ')}</p>
        </div>
      </Card>
      {effects && (
        <Callout tone="cyan" icon={<Info />}>
          {fmt(text.routedThrough, effects.label)}
        </Callout>
      )}
      {missing && (
        <Callout tone="amber" icon={<AlertTriangle />}>
          {fmt(text.missingHint, findSink(outputs, outputs.system_default)?.label ?? text.systemDefault)}
        </Callout>
      )}
    </div>
  );
};
