import React, { useEffect, useState } from 'react';
import type { Translations } from '../../i18n';
import { DESCRIBE_PLAYLIST_EVENT } from '../../state/describePlaylist';

const DescribePlaylistModal = React.lazy(() =>
  import('./DescribePlaylistModal').then((m) => ({ default: m.DescribePlaylistModal })),
);

export interface DescribePlaylistHostProps {
  loc: Translations;
  showMessage: (message: string, isError?: boolean) => void;
}

/** Opens "Describe a playlist" when asked through `state/describePlaylist`. */
export const DescribePlaylistHost: React.FC<DescribePlaylistHostProps> = ({ loc, showMessage }) => {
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
};
