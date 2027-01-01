import React, { useState } from 'react';
import type { DownloadsManager } from '../../../hooks/useDownloadsManager';
import type { Translations } from '../../../i18n';
import type { DownloadJobState, YtDlpJobDto } from '../../../types/downloads';
import { cn } from '../../../utils/cn';
import { hasMissingSongs } from '../../../utils/downloadJobs';
import { formatBytes } from '../../../utils/fileSizeFormat';
import { fmt } from '../../../utils/fmt';
import { formatDuration } from '../../../utils/timeFormat';
import { ListMusic, RefreshCw, Trash2, X } from '../../../components/ui/icons';
import { Badge, Button, Card, EmptyState, IconButton, LeavingList, ProgressBar, SectionHeader } from '../../../components/ui';
import type { Tone } from '../../../components/ui/tones';
import { JobState } from './JobState';

type DownloadActions = Pick<DownloadsManager, 'cancelJob' | 'retryJob' | 'clearFinished'>;

export interface JobQueueProps {
  loc: Translations;
  jobs: YtDlpJobDto[];
  downloads: DownloadActions;
}

const BAR_TONES: Partial<Record<DownloadJobState, Tone>> = { Completed: 'green', Failed: 'red' };

interface JobCardProps {
  loc: Translations;
  job: YtDlpJobDto;
  downloads: DownloadActions;
}

function JobCard({ loc, job, downloads }: JobCardProps) {
  const [busy, setBusy] = useState(false);
  const run = async (action: Promise<void>) => {
    setBusy(true);
    await action;
    setBusy(false);
  };
  const isActive = job.state === 'Pending' || job.state === 'Downloading';
  const partial = hasMissingSongs(job);
  const canRetry = job.state === 'Failed' || job.state === 'Cancelled' || partial;
  // A list with songs missing is not done: show the share that arrived.
  const percent = partial ? (job.completed_items / job.total_items) * 100 : job.percent;
  const pace = [
    job.speed_bytes_per_sec && `${formatBytes(job.speed_bytes_per_sec)}/s`,
    job.eta_seconds && fmt(loc.downloads.etaLabel, formatDuration(job.eta_seconds * 1000)),
  ].filter(Boolean);

  return (
    <Card variant="card" padding="sm" className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-semibold text-fg">{job.title}</span>
            <JobState loc={loc} state={job.state} partial={partial} />
            <Badge size="xs" mono>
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
              busy={busy}
              onClick={() => void run(downloads.cancelJob(job.id))}
            >
              <X />
            </IconButton>
          )}
          {canRetry && (
            <Button size="sm" busy={busy} onClick={() => void run(downloads.retryJob(job))}>
              <RefreshCw />
              {loc.downloads.retryBtn}
            </Button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-3">
        <ProgressBar
          value={percent}
          tone={partial ? 'amber' : BAR_TONES[job.state]}
          size="sm"
          label={job.title}
          className="flex-1"
        />
        <span className="w-12 text-right font-mono text-xs text-fg-secondary">
          {Math.round(percent)}%
        </span>
      </div>

      {isActive && pace.length > 0 && (
        <div className="font-mono text-xxs text-fg-muted">{pace.join(' · ')}</div>
      )}

      {job.error && <p className="text-xs text-accent-red">{job.error}</p>}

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
                {item.state === 'Completed'
                  ? loc.downloads.stateCompleted
                  : item.state === 'Failed'
                    ? loc.downloads.stateFailed
                    : `${Math.round(item.percent)}%`}
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export const JobQueue: React.FC<JobQueueProps> = ({ loc, jobs, downloads }) => {
  const hasFinished = jobs.some((job) => ['Completed', 'Failed', 'Cancelled'].includes(job.state));

  return (
    <Card variant="panel" padding="md" className="flex flex-col gap-4">
      <SectionHeader
        title={loc.downloads.queueTitle}
        count={jobs.length || undefined}
        description={loc.downloads.queueSubtitle}
        icon={<ListMusic />}
        actions={
          hasFinished && (
            <Button size="sm" onClick={() => void downloads.clearFinished()}>
              <Trash2 />
              {loc.downloads.clearFinished}
            </Button>
          )
        }
      />

      <div>
        <LeavingList items={jobs} keyOf={(job) => job.id}>
          {(job) => <JobCard loc={loc} job={job} downloads={downloads} />}
        </LeavingList>
        {jobs.length === 0 && (
          <EmptyState
            icon={<ListMusic />}
            title={loc.downloads.emptyQueueTitle}
            description={loc.downloads.emptyQueueDesc}
            className="py-6"
          />
        )}
      </div>
    </Card>
  );
};
