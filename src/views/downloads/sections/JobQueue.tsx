import React from 'react';
import type { Translations } from '../../../i18n';
import type { DownloadJobState, YtDlpJobDto } from '../../../types/downloads';
import { cn } from '../../../utils/cn';
import { hasMissingSongs } from '../../../utils/downloadJobs';
import { formatBytes } from '../../../utils/fileSizeFormat';
import { fmt } from '../../../utils/fmt';
import { formatDuration } from '../../../utils/timeFormat';
import { ListMusic, RefreshCw, Trash2, X } from '../../../components/ui/icons';
import { Badge, Button, Card, EmptyState, IconButton, ProgressBar, SectionHeader } from '../../../components/ui';
import type { ToneOrNeutral } from '../../../components/ui/tones';

export interface JobQueueProps {
  loc: Translations;
  jobs: YtDlpJobDto[];
  onCancelJob: (jobId: string) => void;
  onRetryJob: (job: YtDlpJobDto) => void;
  onClearFinished: () => void;
}

function stateBadgeTone(state: DownloadJobState): ToneOrNeutral {
  switch (state) {
    case 'Downloading':
      return 'cyan';
    case 'Completed':
      return 'green';
    case 'Failed':
      return 'red';
    case 'Cancelled':
      return 'amber';
    default:
      return 'neutral';
  }
}

function stateLabel(state: DownloadJobState, loc: Translations): string {
  switch (state) {
    case 'Pending':
      return loc.downloads.statePending;
    case 'Downloading':
      return loc.downloads.stateDownloading;
    case 'Paused':
      return loc.downloads.statePaused;
    case 'Completed':
      return loc.downloads.stateCompleted;
    case 'Failed':
      return loc.downloads.stateFailed;
    case 'Cancelled':
      return loc.downloads.stateCancelled;
  }
}

export const JobQueue: React.FC<JobQueueProps> = ({
  loc,
  jobs,
  onCancelJob,
  onRetryJob,
  onClearFinished,
}) => {
  const hasFinished = jobs.some(
    (j) => j.state === 'Completed' || j.state === 'Failed' || j.state === 'Cancelled',
  );

  return (
    <Card variant="panel" padding="md" className="flex flex-col gap-4">
      <SectionHeader
        title={loc.downloads.queueTitle}
        description={loc.downloads.queueSubtitle}
        icon={<ListMusic size={18} />}
        actions={
          hasFinished ? (
            <Button size="sm" onClick={onClearFinished}>
              <Trash2 />
              {loc.downloads.clearFinished}
            </Button>
          ) : undefined
        }
      />

      {jobs.length === 0 ? (
        <EmptyState
          icon={<ListMusic size={22} />}
          title={loc.downloads.emptyQueueTitle}
          description={loc.downloads.emptyQueueDesc}
          className="py-6"
        />
      ) : (
        <div className="flex flex-col gap-2.5">
          {jobs.map((job) => {
            const isActive = job.state === 'Pending' || job.state === 'Downloading';
            const partial = hasMissingSongs(job);
            const canRetry = job.state === 'Failed' || job.state === 'Cancelled' || partial;
            // A list with songs missing is not done: show the share that arrived.
            const percent = partial ? (job.completed_items / job.total_items) * 100 : job.percent;
            const tone = partial ? 'amber' : stateBadgeTone(job.state);
            const speedLabel =
              job.speed_bytes_per_sec && job.speed_bytes_per_sec > 0
                ? `${formatBytes(job.speed_bytes_per_sec)}/s`
                : null;
            const etaLabel =
              job.eta_seconds !== null && job.eta_seconds > 0
                ? fmt(loc.downloads.etaLabel, formatDuration(job.eta_seconds * 1000))
                : null;

            return (
              <Card key={job.id} variant="card" padding="sm" className="flex flex-col gap-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-fg">{job.title}</span>
                      <Badge tone={tone} size="xs">
                        {stateLabel(job.state, loc)}
                      </Badge>
                      <Badge tone="neutral" size="xs" mono>
                        {job.format === 'best' ? loc.urlImport.formatOriginal : job.format.toUpperCase()}
                      </Badge>
                      {job.is_playlist && job.total_items > 0 && (
                        <Badge size="xs" mono>
                          {job.completed_items}/{job.total_items}
                        </Badge>
                      )}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-xxs text-fg-muted">{job.url}</div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {isActive && (
                      <IconButton
                        size="sm"
                        title={loc.common.cancel}
                        label={fmt(loc.downloads.cancelJobAria, job.title)}
                        onClick={() => onCancelJob(job.id)}
                      >
                        <X />
                      </IconButton>
                    )}
                    {canRetry && (
                      <Button size="sm" onClick={() => onRetryJob(job)}>
                        <RefreshCw />
                        {loc.downloads.retryBtn}
                      </Button>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <ProgressBar
                    value={percent}
                    tone={partial ? 'amber' : job.state === 'Failed' ? 'red' : job.state === 'Completed' ? 'green' : undefined}
                    size="sm"
                    label={job.title}
                    className="flex-1"
                  />
                  <span className="w-12 text-right font-mono text-xs text-fg-secondary">
                    {Math.round(percent)}%
                  </span>
                </div>

                {(speedLabel || etaLabel) && isActive && (
                  <div className="flex flex-wrap items-center gap-3 font-mono text-xxs text-fg-muted">
                    {speedLabel && <span>{speedLabel}</span>}
                    {etaLabel && <span>{etaLabel}</span>}
                  </div>
                )}

                {job.error && (
                  <p className="text-xs text-accent-red">{job.error}</p>
                )}

                {job.items.length > 1 && (
                  <div className="mt-1 space-y-1 border-t border-line pt-2">
                    {job.items.map((item) => (
                      <div key={item.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="min-w-0 flex-1 truncate text-fg-secondary">{item.title}</span>
                        <span
                          className={cn(
                            'shrink-0 font-mono text-xxs text-fg-muted',
                            item.state === 'Failed' && 'text-accent-red',
                          )}
                        >
                          {item.state === 'Completed' || item.state === 'Failed'
                            ? stateLabel(item.state, loc)
                            : `${Math.round(item.percent)}%`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </Card>
  );
};
