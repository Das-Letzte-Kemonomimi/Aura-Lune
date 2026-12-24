import { useCallback } from 'react';
import {
  useLibraryActions,
  useLibraryState,
  useModalActions,
  useModalState,
  usePlaybackState,
  usePreferencesState,
  useShellActions,
  useShellState,
} from '../../../contexts/appContexts';
import { useSnapshot } from '../../../state/snapshotStore';
import { toastsStore } from '../../../state/volatileStores';
import { Toaster } from '../../ui';
import { BackgroundExportBadge } from '../BackgroundExportBadge';
import { BackgroundScanBadge } from '../BackgroundScanBadge';
import { isDockVisible } from '../dockVisibility';

/** Messages and the progress of work in the background, above dialogs and the big screen. */
export function NotificationsHost() {
  const { loc } = usePreferencesState();
  const { activeTab, isPlayerScrolledDown, isBigScreen } = useShellState();
  const { dismissToast } = useShellActions();
  const toasts = useSnapshot(toastsStore);
  const { status, currentPlayingTrack, filePath, transcode } = usePlaybackState();
  const { libraryRefresh } = useLibraryState();
  const { cancelLibraryJob } = useLibraryActions();
  const { isOnboardingOpen } = useModalState();
  const { setIsExportOpen } = useModalActions();
  const openExport = useCallback(() => setIsExportOpen(true), [setIsExportOpen]);
  const dockVisible = isDockVisible({ activeTab, isPlayerScrolledDown, status, currentPlayingTrack, filePath });

  return (
    <Toaster
      toasts={toasts}
      onDismiss={dismissToast}
      closeLabel={loc.common.close}
      aboveDock={!isBigScreen && dockVisible}
    >
      {/* The first-run setup shows the scan itself. */}
      {!isOnboardingOpen && (
        <BackgroundScanBadge libraryRefresh={libraryRefresh} onCancel={() => void cancelLibraryJob()} loc={loc} />
      )}
      <BackgroundExportBadge
        isTranscoding={transcode.isTranscoding}
        transcodeProgress={transcode.transcodeProgress}
        transcodeElapsedSeconds={transcode.transcodeElapsedSeconds}
        transcodeOutput={transcode.transcodeOutput}
        onOpenExport={openExport}
        loc={loc}
      />
    </Toaster>
  );
}
