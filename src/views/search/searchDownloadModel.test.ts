import { describe, expect, it } from 'vitest';
import { activeDownloadCount, collectionDownloadState, trackDownloadState } from './searchDownloadModel';
import { downloadItem, downloadJob } from '../../test/downloadJobs';

const ALBUM_URL = 'https://music.youtube.com/playlist?list=OLAK5uy_abc';

describe('trackDownloadState', () => {
  it('is idle for a track no job mentions', () => {
    expect(trackDownloadState([downloadJob()], 'other')).toEqual({ status: 'idle' });
  });

  it('follows the job of a single track from queued to done', () => {
    expect(trackDownloadState([downloadJob()], 'vid1')).toEqual({ status: 'queued' });
    expect(trackDownloadState([downloadJob({ state: 'Downloading', percent: 41.6 })], 'vid1')).toEqual({
      status: 'downloading',
      percent: 42,
    });
    expect(trackDownloadState([downloadJob({ state: 'Completed', percent: 100 })], 'vid1')).toEqual({ status: 'done' });
  });

  it('reports a failure with its reason', () => {
    const jobs = [downloadJob({ state: 'Failed', error: 'Video unavailable' })];

    expect(trackDownloadState(jobs, 'vid1')).toEqual({ status: 'failed', error: 'Video unavailable' });
  });

  it('lets the newest job win, so a retry replaces the failure before it', () => {
    const jobs = [
      downloadJob({ id: 'job-1', state: 'Failed', error: 'Timed out' }),
      downloadJob({ id: 'job-2', state: 'Downloading', percent: 10 }),
    ];

    expect(trackDownloadState(jobs, 'vid1')).toEqual({ status: 'downloading', percent: 10 });
  });

  it('offers a cancelled download again', () => {
    expect(trackDownloadState([downloadJob({ state: 'Cancelled' })], 'vid1')).toEqual({ status: 'idle' });
  });

  it('finds a track inside an album download by the id of its item', () => {
    const album = downloadJob({
      url: ALBUM_URL,
      is_playlist: true,
      state: 'Downloading',
      items: [
        downloadItem({ id: 'i1', external_id: 'vidA', state: 'Completed', percent: 100 }),
        downloadItem({ id: 'i2', external_id: 'vidB', state: 'Downloading', percent: 30 }),
        downloadItem({ id: 'i3', external_id: 'vidC', state: 'Failed', error: 'Blocked' }),
      ],
    });

    expect(trackDownloadState([album], 'vidA')).toEqual({ status: 'done' });
    expect(trackDownloadState([album], 'vidB')).toEqual({ status: 'downloading', percent: 30 });
    expect(trackDownloadState([album], 'vidC')).toEqual({ status: 'failed', error: 'Blocked' });
    expect(trackDownloadState([album], 'vidD')).toEqual({ status: 'idle' });
  });

  it('offers a track again when its album download ended before reaching it', () => {
    const album = downloadJob({
      url: ALBUM_URL,
      is_playlist: true,
      state: 'Cancelled',
      items: [downloadItem({ external_id: 'vidB', state: 'Downloading', percent: 30 })],
    });

    expect(trackDownloadState([album], 'vidB')).toEqual({ status: 'idle' });
  });
});

describe('collectionDownloadState', () => {
  it('counts the finished tracks of a playlist, whose id carries a browse prefix', () => {
    const job = downloadJob({
      url: 'https://music.youtube.com/playlist?list=PL123',
      is_playlist: true,
      state: 'Downloading',
      percent: 25,
      completed_items: 3,
      total_items: 12,
    });

    expect(collectionDownloadState([job], 'VLPL123')).toEqual({
      status: 'downloading',
      percent: 25,
      completed: 3,
      total: 12,
    });
  });

  it('matches an album downloaded from its browse page', () => {
    const job = downloadJob({
      url: 'https://music.youtube.com/browse/MPREb_xyz',
      is_playlist: true,
      state: 'Completed',
      completed_items: 1,
    });

    expect(collectionDownloadState([job], 'MPREb_xyz')).toEqual({ status: 'done' });
    expect(collectionDownloadState([job], 'MPREb_other')).toEqual({ status: 'idle' });
  });

  it('offers a retry for an album that finished with songs missing', () => {
    const job = downloadJob({
      url: ALBUM_URL,
      is_playlist: true,
      state: 'Completed',
      completed_items: 2,
      total_items: 3,
      error: '1 of 3 songs could not be downloaded.',
    });

    expect(collectionDownloadState([job], 'OLAK5uy_abc')).toEqual({ status: 'failed', error: job.error });
  });

  it('leaves the retry of a partly downloaded choice of songs to the Downloads page', () => {
    // A retry from Search would download the whole list.
    const partial = { url: ALBUM_URL, is_playlist: true, state: 'Completed' as const, completed_items: 1, total_items: 2 };

    for (const chosen of [{ selected_indices: [1, 2] }, { max_items: 2 }]) {
      expect(collectionDownloadState([downloadJob({ ...partial, ...chosen })], 'OLAK5uy_abc')).toEqual({ status: 'idle' });
    }
    const whole = downloadJob({ id: 'whole', url: ALBUM_URL, is_playlist: true, state: 'Completed', completed_items: 2, total_items: 2 });
    const later = downloadJob({ ...partial, id: 'chosen', selected_indices: [1, 2] });
    expect(collectionDownloadState([whole, later], 'OLAK5uy_abc')).toEqual({ status: 'done' });
  });

  it('does not take the download of one track for its playlist', () => {
    const single = downloadJob({ url: 'https://music.youtube.com/watch?v=vid1&list=PL123' });

    expect(collectionDownloadState([single], 'PL123')).toEqual({ status: 'idle' });
  });
});

describe('activeDownloadCount', () => {
  it('counts the downloads that are waiting, running or paused', () => {
    const jobs = [
      downloadJob({ id: 'a', state: 'Pending' }),
      downloadJob({ id: 'b', state: 'Downloading' }),
      downloadJob({ id: 'c', state: 'Paused' }),
      downloadJob({ id: 'd', state: 'Completed' }),
      downloadJob({ id: 'e', state: 'Failed' }),
      downloadJob({ id: 'f', state: 'Cancelled' }),
    ];

    expect(activeDownloadCount(jobs)).toBe(3);
  });
});
