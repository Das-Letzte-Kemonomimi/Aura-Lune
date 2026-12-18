import React from 'react';
import type { Translations } from '../../i18n';
import type { DownloadsManager } from '../../hooks/useDownloadsManager';
import { requestOpenSettings } from '../../state/settingsNavigation';
import { AlertCircle, Download, ExternalLink, Wrench } from '../../components/ui/icons';
import { Badge, Button, Callout, Card, PageHeader, ViewPage } from '../../components/ui';
import { NewDownloadForm } from './sections/NewDownloadForm';
import { JobQueue } from './sections/JobQueue';
import { FinishedList } from './sections/FinishedList';

export interface DownloadsViewProps {
  loc: Translations;
  downloads: DownloadsManager;
  onOpenWindow?: () => void;
}

export const DownloadsView: React.FC<DownloadsViewProps> = ({ loc, downloads, onOpenWindow }) => {
  const activeCount = downloads.jobs.filter(
    (j) => j.state === 'Pending' || j.state === 'Downloading',
  ).length;

  return (
    <ViewPage>
      <Card variant="panel" padding="md">
        <PageHeader
          title={loc.downloads.title}
          description={loc.downloads.subtitle}
          icon={<Download size={20} />}
          tone="purple"
          actions={
            <>
              {activeCount > 0 && (
                <Badge tone="cyan" mono>
                  {activeCount}
                </Badge>
              )}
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
            <Button
              variant="tinted"
              tone="cyan"
              size="sm"
              onClick={() => requestOpenSettings('tools')}
            >
              <Wrench />
              {loc.tools.setUp}
            </Button>
          </div>
        </Callout>
      )}

      <NewDownloadForm
        loc={loc}
        defaultDir={downloads.defaultDir}
        onChangeDefaultDir={downloads.setDefaultDir}
        defaultFormat={downloads.defaultFormat}
        onChangeDefaultFormat={downloads.setDefaultFormat}
        defaultBitrate={downloads.defaultBitrate}
        onChangeDefaultBitrate={downloads.setDefaultBitrate}
        defaultFolderStructure={downloads.defaultFolderStructure}
        onChangeDefaultFolderStructure={downloads.setDefaultFolderStructure}
        autoQueue={downloads.autoQueue}
        onChangeAutoQueue={downloads.setAutoQueue}
        autoPlayFirst={downloads.autoPlayFirst}
        onChangeAutoPlayFirst={downloads.setAutoPlayFirst}
        probeResult={downloads.probeResult}
        isProbing={downloads.isProbing}
        probeError={downloads.probeError}
        isEnqueuing={downloads.isEnqueuing}
        enqueueError={downloads.enqueueError}
        onProbe={downloads.probeUrl}
        onClearProbe={downloads.clearProbe}
        onEnqueue={downloads.enqueue}
        onPickFolder={downloads.pickFolder}
        ytdlpMissing={downloads.ytdlpMissing}
      />

      <JobQueue
        loc={loc}
        jobs={downloads.jobs}
        onCancelJob={downloads.cancelJob}
        onRetryJob={downloads.retryJob}
        onClearFinished={downloads.clearFinished}
      />

      <FinishedList
        loc={loc}
        jobs={downloads.jobs}
        onPlayItem={downloads.playItem}
        onPlayItemNext={downloads.playItemNext}
        onQueueItem={downloads.queueItem}
        onOpenFolder={downloads.openContainingFolder}
      />
    </ViewPage>
  );
};
