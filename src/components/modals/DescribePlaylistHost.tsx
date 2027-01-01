import React, { useEffect, useState } from 'react';
import { usePreferencesActions, usePreferencesState } from '../../contexts/appContexts';
import { DESCRIBE_PLAYLIST_EVENT } from '../../state/describePlaylist';

const DescribePlaylistModal = React.lazy(() =>
  import('./DescribePlaylistModal').then((m) => ({ default: m.DescribePlaylistModal })),
);

/** Opens "Describe a playlist" when asked through `state/describePlaylist`: always listening. */
export function DescribePlaylistHost() {
  const { loc } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(DESCRIBE_PLAYLIST_EVENT, show);
    return () => window.removeEventListener(DESCRIBE_PLAYLIST_EVENT, show);
  }, []);

  if (!open) return null;

  return (
    <React.Suspense fallback={null}>
      <DescribePlaylistModal loc={loc} showMessage={showMessage} onClose={() => setOpen(false)} />
    </React.Suspense>
  );
}
