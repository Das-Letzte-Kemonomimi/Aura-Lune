import type React from 'react';
import { Check, Download, RefreshCw } from '../../../components/ui/icons';
import { Button, IconButton, Spinner } from '../../../components/ui';
import { useCollectionDownloadState, useTrackDownloadState } from '../../../hooks/useSearchDownloads';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';

/** What a download button asks to be downloaded. */
export interface DownloadTarget {
  kind: 'track' | 'album' | 'playlist';
  id: string;
  title: string;
}

/** Progress as a ring that fills clockwise from the top. */
function ProgressRing({ percent }: { percent: number }) {
  // A sliver from the start, so a download at 0% does not look like nothing happened.
  const shown = Math.min(100, Math.max(4, percent));
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="size-4 -rotate-90">
      <circle cx="10" cy="10" r="8" fill="none" strokeWidth="2.5" className="stroke-current opacity-25" />
      <circle
        cx="10"
        cy="10"
        r="8"
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        pathLength={100}
        strokeDasharray={`${shown} 100`}
        className="stroke-current"
      />
    </svg>
  );
}

const SLOT = 'flex size-7 items-center justify-center';

interface TrackDownloadButtonProps {
  loc: Translations;
  track: DownloadTarget;
  onDownload: (target: DownloadTarget) => void;
}

/**
 * Download control of a track row. Once queued it turns into the download's progress, then into
 * a check mark, so the same song is not queued twice; a failed download offers another try.
 */
export function TrackDownloadButton({ loc, track, onDownload }: TrackDownloadButtonProps) {
  const state = useTrackDownloadState(track.id);
  const copy = loc.downloads;
  // The row itself plays on click; this control must not.
  const start = (e: React.MouseEvent) => {
    e.stopPropagation();
    onDownload(track);
  };

  if (state.status === 'queued') {
    return (
      <span title={copy.statePending} className={SLOT}>
        <Spinner size="sm" label={`${copy.statePending}: ${track.title}`} />
      </span>
    );
  }
  if (state.status === 'downloading') {
    const label = `${copy.stateDownloading} ${state.percent}%`;
    return (
      <span
        role="progressbar"
        aria-label={`${copy.stateDownloading}: ${track.title}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={state.percent}
        title={label}
        className={cn(SLOT, 'text-accent-purple')}
      >
        <ProgressRing percent={state.percent} />
      </span>
    );
  }
  if (state.status === 'done') {
    return (
      <span role="img" aria-label={`${copy.downloaded}: ${track.title}`} title={copy.downloaded} className={cn(SLOT, 'text-accent-green')}>
        <Check size={16} />
      </span>
    );
  }
  if (state.status === 'failed') {
    return (
      <IconButton
        size="sm"
        label={copy.downloadFailedRetry}
        title={state.error ? `${copy.downloadFailedRetry}: ${state.error}` : undefined}
        onClick={start}
        className="text-accent-red"
      >
        <RefreshCw />
      </IconButton>
    );
  }
  return (
    <IconButton size="sm" label={copy.downloadTrack} onClick={start} className="text-accent-purple">
      <Download />
    </IconButton>
  );
}

interface CollectionDownloadButtonProps {
  loc: Translations;
  collection: DownloadTarget;
  onDownload: (target: DownloadTarget) => void;
}

/** Download button of an album or playlist page; while it downloads it counts the finished tracks. */
export function CollectionDownloadButton({ loc, collection, onDownload }: CollectionDownloadButtonProps) {
  const state = useCollectionDownloadState(collection.id);
  const copy = loc.downloads;

  if (state.status === 'queued') {
    return (
      <Button variant="secondary" disabled>
        <Spinner size="sm" tone="current" />
        {copy.statePending}
      </Button>
    );
  }
  if (state.status === 'downloading') {
    return (
      <Button variant="secondary" disabled>
        <Spinner size="sm" tone="current" />
        {state.total
          ? fmt(copy.downloadingCount, state.completed ?? 0, state.total)
          : `${copy.stateDownloading} ${state.percent}%`}
      </Button>
    );
  }
  if (state.status === 'done') {
    return (
      <Button variant="secondary" disabled>
        <Check />
        {copy.downloaded}
      </Button>
    );
  }
  if (state.status === 'failed') {
    return (
      <Button variant="secondary" title={state.error ?? undefined} onClick={() => onDownload(collection)}>
        <RefreshCw />
        {copy.downloadFailedRetry}
      </Button>
    );
  }
  return (
    <Button variant="secondary" onClick={() => onDownload(collection)}>
      <Download />
      {copy.downloadCollection}
    </Button>
  );
}
