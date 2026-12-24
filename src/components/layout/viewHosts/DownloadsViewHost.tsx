import { invoke } from '../../../api/ipc';
import { useLibraryState, usePreferencesState } from '../../../contexts/appContexts';
import { useSnapshot } from '../../../state/snapshotStore';
import { downloadJobsStore } from '../../../state/volatileStores';
import { DownloadsView } from '../../../views/downloads/DownloadsView';

const openDownloadsWindow = () => void invoke('open_downloads_window');

/** The downloads tab; the same view also has a window of its own. */
export function DownloadsViewHost() {
  const { loc } = usePreferencesState();
  const { downloadsManager } = useLibraryState();
  const jobs = useSnapshot(downloadJobsStore);
  return <DownloadsView loc={loc} jobs={jobs} downloads={downloadsManager} onOpenWindow={openDownloadsWindow} />;
}
