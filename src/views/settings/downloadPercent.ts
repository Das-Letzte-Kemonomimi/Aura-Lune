import type { UpdateProgress } from '../../types/updates';

/** Whole percent of a download; 0 while its size is not known. */
export function downloadPercent(progress: UpdateProgress | null): number {
  if (!progress?.total || progress.total <= 0) return 0;
  return Math.min(100, Math.floor((progress.downloaded / progress.total) * 100));
}
