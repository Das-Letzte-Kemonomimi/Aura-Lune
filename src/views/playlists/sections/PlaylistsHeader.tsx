import type React from 'react';
import { ListMusic, Plus, Sparkles, Upload } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';
import { formatAlbumDuration } from '../../../utils/timeFormat';
import { Button, Card, PageHeader } from '../../../components/ui';
import { requestDescribePlaylist } from '../../../state/describePlaylist';
import type { CollectionSummary } from '../playlistModel';

export interface PlaylistsHeaderProps {
  loc: Translations;
  summary: CollectionSummary;
  onOpenCreate: () => void;
  onImportM3u8: () => void;
}

/** Top header panel for the Playlists hub with collection summary totals and starter actions. */
export const PlaylistsHeader: React.FC<PlaylistsHeaderProps> = ({
  loc,
  summary,
  onOpenCreate,
  onImportM3u8,
}) => {
  const durationText = formatAlbumDuration(summary.totalDurationMs) || '0m 0s';
  const summaryText =
    summary.playlistCount > 0
      ? fmt(
          loc.playlists.collectionSummary,
          String(summary.playlistCount),
          String(summary.totalTracks),
          durationText,
        )
      : loc.playlists.subtitle;

  return (
    <Card variant="panel" padding="md">
      <PageHeader
        icon={<ListMusic />}
        title={
          summary.playlistCount > 0
            ? `${loc.playlists.title} (${summary.playlistCount})`
            : loc.playlists.title
        }
        description={summaryText}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={onOpenCreate}>
              <Plus /> {loc.playlists.newPlaylist}
            </Button>
            <Button variant="tinted" tone="purple" onClick={requestDescribePlaylist}>
              <Sparkles /> {loc.playlists.describeWithAi}
            </Button>
            <Button onClick={onImportM3u8}>
              <Upload className="text-accent-cyan" /> {loc.playlists.importM3u8}
            </Button>
          </div>
        }
      />
    </Card>
  );
};
