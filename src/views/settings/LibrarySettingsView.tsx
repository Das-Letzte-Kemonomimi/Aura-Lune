import React from 'react';
import { Image as ImageIcon, Music } from '../../components/ui/icons';
import { Button, SettingsGroup } from '../../components/ui';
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
          <div className="flex items-center justify-end gap-3">
            {coverSyncProgress?.running && coverSyncProgress.total > 0 && (
              <span className="text-xs text-fg-muted tabular-nums">
                {coverSyncProgress.processed} / {coverSyncProgress.total}
              </span>
            )}
            <Button size="sm" busy={coverSyncProgress?.running} onClick={onTriggerBackgroundCoverFetch}>
              <ImageIcon />
              {loc.settings.autoFetchCoversNow}
            </Button>
          </div>
        )}
      </ToggleRow>
    </SettingsGroup>

    <DownloadDefaultsGroup loc={loc} downloads={downloads} />
    <TempoAnalysisGroup loc={loc} />
  </SettingsPage>
);
