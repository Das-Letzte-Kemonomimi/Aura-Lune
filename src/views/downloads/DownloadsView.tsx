import React from 'react';
import type { Translations } from '../../i18n';
import type { DownloadsManager } from '../../hooks/useDownloadsManager';
import type { YtDlpJobDto } from '../../types/downloads';
import { requestOpenSettings } from '../../state/settingsNavigation';
import { AlertCircle, Download, ExternalLink, Wrench } from '../../components/ui/icons';
import { Badge, Button, Callout, Card, PageHeader, ViewPage } from '../../components/ui';
import { NewDownloadForm } from './sections/NewDownloadForm';
import { JobQueue } from './sections/JobQueue';
import { FinishedList } from './sections/FinishedList';

export interface DownloadsViewProps {
  loc: Translations;
  jobs: YtDlpJobDto[];
  downloads: DownloadsManager;
  onOpenWindow?: () => void;
}

export const DownloadsView: React.FC<DownloadsViewProps> = ({ loc, jobs, downloads, onOpenWindow }) => {
  const activeCount = jobs.filter((job) => job.state === 'Pending' || job.state === 'Downloading').length;

  return (
    <ViewPage>
      <Card variant="panel" padding="md">
        <PageHeader
          title={loc.downloads.title}
          description={loc.downloads.subtitle}
          icon={<Download size={20} />}
          actions={
            <>
              {activeCount > 0 && <Badge mono>{activeCount}</Badge>}
              {onOpenWindow && (
                <Button size="sm" onClick={onOpenWindow}>
                  <ExternalLink />
                  {loc.downloads.openWindow}
                </Button>
              )}
            </>
          }
        />
      </Card>

      {downloads.ytdlpMissing && (
        <Callout tone="amber" icon={<AlertCircle size={16} />}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 flex-1">{loc.tools.urlImportNeedsYtdlp}</span>
            <Button variant="secondary" size="sm" onClick={() => requestOpenSettings('tools')}>
              <Wrench />
              {loc.tools.setUp}
            </Button>
          </div>
        </Callout>
      )}

      <NewDownloadForm loc={loc} downloads={downloads} />
      <JobQueue loc={loc} jobs={jobs} downloads={downloads} />
      <FinishedList loc={loc} jobs={jobs} downloads={downloads} />
    </ViewPage>
  );
};
