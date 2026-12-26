import React from 'react';
import type { Translations } from '../../../i18n';
import type { YtDlpJobDto, YtDlpJobItemDto } from '../../../types/downloads';
import { formatDuration } from '../../../utils/timeFormat';
import { CheckCircle2, FolderOpen, ListPlus, Play } from '../../../components/ui/icons';
import { Badge, Button, Card, EmptyState, IconButton, SectionHeader } from '../../../components/ui';

export interface FinishedListProps {
  loc: Translations;
  jobs: YtDlpJobDto[];
  onPlayItem: (item: YtDlpJobItemDto) => void;
  onPlayItemNext: (item: YtDlpJobItemDto) => void;
  onQueueItem: (item: YtDlpJobItemDto) => void;
  onOpenFolder: (path: string) => void;
}

export const FinishedList: React.FC<FinishedListProps> = ({
  loc,
  jobs,
  onPlayItem,
  onPlayItemNext,
  onQueueItem,
  onOpenFolder,
}) => {
  // A retry delivers the songs already on disk again: one row per file, the newest.
  const finishedItems = [
    ...new Map(
      jobs
        .flatMap((job) => job.items.filter((item) => item.state === 'Completed' && item.file_path))
        .map((item) => [item.file_path, item]),
    ).values(),
  ];

  return (
    <Card variant="panel" padding="md" className="flex flex-col gap-4">
      <SectionHeader
        title={loc.downloads.finishedTitle}
        description={loc.downloads.finishedSubtitle}
        icon={<CheckCircle2 size={18} />}
        actions={
          finishedItems.length > 0 ? (
            <Badge size="xs" mono>
              {finishedItems.length}
            </Badge>
          ) : undefined
        }
      />

      {finishedItems.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 size={22} />}
          title={loc.downloads.emptyFinishedTitle}
          description={loc.downloads.emptyFinishedDesc}
          className="py-6"
        />
      ) : (
        <div className="flex flex-col gap-2">
          {finishedItems.map((item) => {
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
                    {[artist, duration ? formatDuration(duration) : null].filter(Boolean).join(' • ') || item.file_path}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <Button size="sm" variant="secondary" onClick={() => onPlayItem(item)}>
                    <Play size={13} fill="currentColor" />
                    {loc.urlImport.playNow}
                  </Button>
                  <Button size="sm" onClick={() => onPlayItemNext(item)}>
                    {loc.downloads.playNext}
                  </Button>
                  <IconButton
                    size="sm"
                    label={loc.urlImport.addToQueue}
                    onClick={() => onQueueItem(item)}
                  >
                    <ListPlus size={14} />
                  </IconButton>
                  {item.file_path && (
                    <IconButton
                      size="sm"
                      label={loc.urlImport.showInFolder}
                      onClick={() => onOpenFolder(item.file_path ?? '')}
                    >
                      <FolderOpen size={14} />
                    </IconButton>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </Card>
  );
};
