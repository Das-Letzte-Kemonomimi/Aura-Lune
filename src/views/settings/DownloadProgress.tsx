import { ProgressBar } from '../../components/ui';
import type { UpdateProgress } from '../../types/updates';

interface DownloadProgressProps {
  progress: UpdateProgress | null;
  /** The line above the bar, for a whole percent (0 while the size is not known). */
  describe: (percent: number) => string;
}

/** Progress of an app download: a line of text over a bar. */
export function DownloadProgress({ progress, describe }: DownloadProgressProps) {
  const percent = progress?.total ? Math.min(100, Math.floor((progress.downloaded / progress.total) * 100)) : 0;
  return (
    <div>
      <div className="mb-1 text-ui tabular-nums">{describe(percent)}</div>
      <ProgressBar value={percent} label={describe(percent)} />
    </div>
  );
}
