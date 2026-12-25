import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import { downloadJobsStore } from '../../../state/volatileStores';
import { downloadItem, downloadJob } from '../../../test/downloadJobs';
import { CollectionDownloadButton, TrackDownloadButton, type DownloadTarget } from './DownloadButton';

const loc = getTranslations('en');
const copy = loc.downloads;
const TRACK: DownloadTarget = { kind: 'track', id: 'vid1', title: 'KIRA' };
const ALBUM: DownloadTarget = { kind: 'album', id: 'MPREb_xyz', title: 'Kyougen' };
const ALBUM_JOB = { url: 'https://music.youtube.com/browse/MPREb_xyz', is_playlist: true };

describe('TrackDownloadButton', () => {
  afterEach(() => {
    cleanup();
    downloadJobsStore.set([]);
  });

  it('asks for the download and leaves the click to itself', () => {
    const onDownload = vi.fn();
    const onRowClick = vi.fn();
    render(
      <div onClick={onRowClick}>
        <TrackDownloadButton loc={loc} track={TRACK} onDownload={onDownload} />
      </div>,
    );

    fireEvent.click(screen.getByRole('button', { name: copy.downloadTrack }));

    expect(onDownload).toHaveBeenCalledWith(TRACK);
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('follows the download: queued, progress, then done, with nothing left to click', () => {
    render(<TrackDownloadButton loc={loc} track={TRACK} onDownload={vi.fn()} />);

    act(() => downloadJobsStore.set([downloadJob()]));
    expect(screen.getByRole('status', { name: `${copy.statePending}: KIRA` })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();

    act(() => downloadJobsStore.set([downloadJob({ state: 'Downloading', percent: 40 })]));
    expect(screen.getByRole('progressbar', { name: `${copy.stateDownloading}: KIRA` }).getAttribute('aria-valuenow')).toBe('40');

    act(() => downloadJobsStore.set([downloadJob({ state: 'Completed', percent: 100 })]));
    expect(screen.getByRole('img', { name: `${copy.downloaded}: KIRA` })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers another try after a failure', () => {
    const onDownload = vi.fn();
    downloadJobsStore.set([downloadJob({ state: 'Failed', error: 'Video unavailable' })]);
    render(<TrackDownloadButton loc={loc} track={TRACK} onDownload={onDownload} />);

    fireEvent.click(screen.getByRole('button', { name: copy.downloadFailedRetry }));

    expect(onDownload).toHaveBeenCalledWith(TRACK);
  });

  it('shows a track as done when its album download has finished it', () => {
    downloadJobsStore.set([
      downloadJob({
        ...ALBUM_JOB,
        state: 'Downloading',
        items: [downloadItem({ external_id: 'vid1', state: 'Completed', percent: 100 })],
      }),
    ]);
    render(<TrackDownloadButton loc={loc} track={TRACK} onDownload={vi.fn()} />);

    expect(screen.getByRole('img', { name: `${copy.downloaded}: KIRA` })).toBeTruthy();
  });
});

describe('CollectionDownloadButton', () => {
  afterEach(() => {
    cleanup();
    downloadJobsStore.set([]);
  });

  it('asks for the album', () => {
    const onDownload = vi.fn();
    render(<CollectionDownloadButton loc={loc} collection={ALBUM} onDownload={onDownload} />);

    fireEvent.click(screen.getByRole('button', { name: copy.downloadCollection }));

    expect(onDownload).toHaveBeenCalledWith(ALBUM);
  });

  it('counts the finished tracks while it downloads and cannot be started twice', () => {
    downloadJobsStore.set([downloadJob({ ...ALBUM_JOB, state: 'Downloading', completed_items: 3, total_items: 12 })]);
    render(<CollectionDownloadButton loc={loc} collection={ALBUM} onDownload={vi.fn()} />);

    const button = screen.getByRole('button', { name: 'Downloading 3 of 12' });
    expect(button.hasAttribute('disabled')).toBe(true);
  });

  it('says when the album is downloaded', () => {
    downloadJobsStore.set([downloadJob({ ...ALBUM_JOB, state: 'Completed', completed_items: 1 })]);
    render(<CollectionDownloadButton loc={loc} collection={ALBUM} onDownload={vi.fn()} />);

    expect(screen.getByRole('button', { name: copy.downloaded }).hasAttribute('disabled')).toBe(true);
  });
});
