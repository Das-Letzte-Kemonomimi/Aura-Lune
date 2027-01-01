import { Card, ProgressBar, SectionHeader, Spinner } from '../../ui';
import { formatTime } from '../../../utils/timeFormat';
import type { ExportFormProps } from './ExportForm';

/** How far the export that runs has got. */
export function ExportProgress({ loc, transcode }: Pick<ExportFormProps, 'loc' | 'transcode'>) {
  const percent = Math.round(transcode.transcodeProgress?.percent ?? 0);
  return (
    <Card padding="sm" className="flex flex-col gap-3">
      <SectionHeader
        icon={<Spinner />}
        title={loc.settings.transcodeRendering}
        description={loc.settings.transcodeGstreamerBgDesc}
        actions={
          <>
            <span className="font-mono text-ui text-fg-muted">{formatTime(transcode.transcodeElapsedSeconds * 1000)}</span>
            <span className="font-mono text-md font-extrabold text-fg">{percent}%</span>
          </>
        }
      />
      <ProgressBar value={percent || null} label={loc.settings.transcodeRendering} />
    </Card>
  );
}
