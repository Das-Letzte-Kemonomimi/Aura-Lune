import React from 'react';
import { Image as ImageIcon, Music } from '../../components/ui/icons';
import { Badge, Button, SettingsGroup, Spinner } from '../../components/ui';
import type { Translations } from '../../i18n';
import type { CoverSyncProgress } from '../../types/library';
import { SettingsPage } from './SettingsPage';
import { MusicFoldersGroup, type MusicFoldersGroupProps } from './MusicFoldersGroup';
import { ToggleRow } from './ToggleRow';
import { DownloadDefaultsGroup, type DownloadDefaults } from './DownloadDefaultsGroup';
import { TempoAnalysisGroup } from './TempoAnalysisGroup';

export interface LibrarySettingsViewProps extends MusicFoldersGroupProps {
  loc: Translations;
  autoFetchCoversBg: boolean;
  onToggleAutoFetchCoversBg: (enabled: boolean) => void;
  onTriggerBackgroundCoverFetch: () => void;
  coverSyncProgress?: CoverSyncProgress;
  /** The download choices of the app's one downloads manager. */
  downloads: DownloadDefaults;
}

/** Library: music folders, cover art fetching, download defaults and tempo analysis. */
export const LibrarySettingsView: React.FC<LibrarySettingsViewProps> = ({
  loc,
  autoFetchCoversBg,
  onToggleAutoFetchCoversBg,
  onTriggerBackgroundCoverFetch,
  coverSyncProgress,
  downloads,
  ...folderProps
}) => (
  <SettingsPage title={loc.settings.nav.library} icon={<Music />}>
    <MusicFoldersGroup loc={loc} {...folderProps} />

    <SettingsGroup label={loc.settings.group.coverArt}>
      {/* Automatic background high-confidence cover art fetching */}
      <ToggleRow
        title={loc.settings.autoFetchCoversTitle}
        description={loc.settings.autoFetchCoversDesc}
        checked={autoFetchCoversBg}
        onChange={onToggleAutoFetchCoversBg}
      >
        {autoFetchCoversBg && (
          <div className="flex justify-end">
            <Button
              variant="secondary"
              size="sm"
              disabled={coverSyncProgress?.running}
              aria-busy={coverSyncProgress?.running}
              onClick={onTriggerBackgroundCoverFetch}
            >
              {coverSyncProgress?.running ? (
                <>
                  <Spinner />
                  {loc.library.syncingMissingCovers}
                  {coverSyncProgress.total > 0 && (
                    <Badge tone="cyan" size="xs" mono>
                      {coverSyncProgress.processed}/{coverSyncProgress.total}
                    </Badge>
                  )}
                </>
              ) : (
                <>
                  <ImageIcon />
                  {loc.settings.autoFetchCoversNow}
                </>
              )}
            </Button>
          </div>
        )}
      </ToggleRow>
    </SettingsGroup>

    <DownloadDefaultsGroup loc={loc} downloads={downloads} />
    <TempoAnalysisGroup loc={loc} />
  </SettingsPage>
);
