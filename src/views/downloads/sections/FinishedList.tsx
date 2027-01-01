import React from 'react';
import type { DownloadsManager } from '../../../hooks/useDownloadsManager';
import type { Translations } from '../../../i18n';
import type { YtDlpJobDto, YtDlpJobItemDto } from '../../../types/downloads';
import { formatDuration } from '../../../utils/timeFormat';
import { CheckCircle2, FolderOpen, ListPlus, Play } from '../../../components/ui/icons';
import { Badge, Button, Card, EmptyState, IconButton, SectionHeader } from '../../../components/ui';

export interface FinishedListProps {
  loc: Translations;
  jobs: YtDlpJobDto[];
  downloads: Pick<DownloadsManager, 'playItem' | 'playItemNext' | 'queueItem' | 'openContainingFolder'>;
}

export const FinishedList: React.FC<FinishedListProps> = ({ loc, jobs, downloads }) => {
  // A retry delivers the songs already on disk again: one row per file, the newest.
  const finishedItems = new Map<string, YtDlpJobItemDto>();
  for (const item of jobs.flatMap((job) => job.items)) {
    if (item.state === 'Completed' && item.file_path) finishedItems.set(item.file_path, item);
  }

  return (
    <Card variant="panel" padding="md" className="flex flex-col gap-4">
      <SectionHeader
        title={loc.downloads.finishedTitle}
        description={loc.downloads.finishedSubtitle}
        icon={<CheckCircle2 size={18} />}
        actions={
          finishedItems.size > 0 && (
            <Badge size="xs" mono>
              {finishedItems.size}
            </Badge>
          )
        }
      />

      {finishedItems.size === 0 ? (
        <EmptyState
          icon={<CheckCircle2 size={22} />}
          title={loc.downloads.emptyFinishedTitle}
          description={loc.downloads.emptyFinishedDesc}
          className="py-6"
        />
      ) : (
        <div className="flex flex-col gap-2">
          {[...finishedItems].map(([filePath, item]) => {
            const artist = item.track?.artist;
            const duration = item.track?.duration_ms;
            return (
              <Card key={item.id} variant="card" padding="xs" className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium text-fg">{item.title}</span>
                    {item.format && (
                      <Badge size="xs" mono>
                        {item.format}
                      </Badge>
                    )}
                  </div>
                  <div className="truncate text-xs text-fg-muted">
                    {[artist, duration ? formatDuration(duration) : null].filter(Boolean).join(' • ') || filePath}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <Button size="sm" variant="secondary" onClick={() => downloads.playItem(item)}>
                    <Play size={13} fill="currentColor" />
                    {loc.urlImport.playNow}
                  </Button>
                  <Button size="sm" onClick={() => downloads.playItemNext(item)}>
                    {loc.downloads.playNext}
                  </Button>
                  <IconButton
                    size="sm"
                    label={loc.urlImport.addToQueue}
                    onClick={() => void downloads.queueItem(item)}
                  >
                    <ListPlus size={14} />
                  </IconButton>
                  <IconButton
                    size="sm"
                    label={loc.urlImport.showInFolder}
                    onClick={() => downloads.openContainingFolder(filePath)}
                  >
                    <FolderOpen size={14} />
                  </IconButton>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </Card>
  );
};
