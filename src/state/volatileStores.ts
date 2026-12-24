/**
 * State that changes every second or faster, or for a moment only, and is shown in one or two places.
 * In an app context it would render every host that reads the context, so it lives here and only the
 * hosts showing it subscribe with `useSnapshot`.
 */
import type { Toast } from '../hooks/useToasts';
import type { YtDlpJobDto } from '../types/downloads';
import { createSnapshotStore } from './snapshotStore';

export const toastsStore = createSnapshotStore<Toast[]>([]);
/** Seconds until the sleep timer pauses playback; `null` without a countdown. */
export const sleepCountdownStore = createSnapshotStore<number | null>(null);
/** The download queue with its progress, oldest first. */
export const downloadJobsStore = createSnapshotStore<YtDlpJobDto[]>([]);
