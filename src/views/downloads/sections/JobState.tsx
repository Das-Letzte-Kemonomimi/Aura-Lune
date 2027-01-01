import { useState } from 'react';
import type { Translations } from '../../../i18n';
import type { DownloadJobState } from '../../../types/downloads';
import { Badge, DoneCheck } from '../../../components/ui';
import { CheckCircle2 } from '../../../components/ui/icons';
import type { ToneOrNeutral } from '../../../components/ui/tones';

const STATES: Record<DownloadJobState, { label: keyof Translations['downloads']; tone: ToneOrNeutral }> = {
  Pending: { label: 'statePending', tone: 'neutral' },
  Downloading: { label: 'stateDownloading', tone: 'neutral' },
  Paused: { label: 'statePaused', tone: 'neutral' },
  Completed: { label: 'stateCompleted', tone: 'green' },
  Failed: { label: 'stateFailed', tone: 'red' },
  Cancelled: { label: 'stateCancelled', tone: 'neutral' },
};

interface JobStateProps {
  loc: Translations;
  state: DownloadJobState;
  /** It ended, but some of its songs are missing. */
  partial?: boolean;
}

/** State of a download job. The check mark draws itself only for a job that finished while it was shown. */
export function JobState({ loc, state, partial = false }: JobStateProps) {
  const isDone = state === 'Completed' && !partial;
  const [wasDone] = useState(isDone);
  const { label, tone } = STATES[state];
  if (!isDone) {
    return (
      <Badge tone={partial ? 'amber' : tone} size="xs">
        {loc.downloads[label]}
      </Badge>
    );
  }
  if (!wasDone) return <DoneCheck done label={loc.downloads.stateCompleted} />;
  return <CheckCircle2 size={18} role="img" aria-label={loc.downloads.stateCompleted} className="shrink-0 text-accent-green" />;
}
