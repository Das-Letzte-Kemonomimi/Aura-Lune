import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DownloadsManager } from '../../hooks/useDownloadsManager';
import { getTranslations } from '../../i18n';
import type { YtDlpJobDto, YtDlpJobItemDto, YtDlpProbeResultDto } from '../../types/downloads';
import { DownloadsView } from './DownloadsView';

const loc = getTranslations('en');

function makeItem(overrides: Partial<YtDlpJobItemDto> = {}): YtDlpJobItemDto {
  return {
    id: 'item-1',
    external_id: null,
    title: 'Finished Track',
    state: 'Completed',
    percent: 100,
    downloaded_bytes: 1000,
    total_bytes: 1000,
    speed_bytes_per_sec: null,
    eta_seconds: 0,
    file_path: '/music/Finished Track.opus',
    format: 'OPUS',
    track: null,
    error: null,
    ...overrides,
  };
}

function makeJob(overrides: Partial<YtDlpJobDto> = {}): YtDlpJobDto {
  return {
    id: 'ytdlp-1',
    url: 'https://music.youtube.com/watch?v=1',
    title: 'Finished Track',
    dest_dir: '/music',
    format: 'best',
    bitrate: '0',
    folder_structure: 'playlist',
    is_playlist: false,
    max_items: null,
    selected_indices: [],
    state: 'Completed',
    percent: 100,
    speed_bytes_per_sec: null,
    eta_seconds: 0,
    completed_items: 1,
    total_items: 1,
    items: [makeItem()],
    error: null,
    created_at_ms: 1000,
    completed_at_ms: 2000,
    ...overrides,
  };
}

function createMockManager(overrides: Partial<DownloadsManager> = {}): DownloadsManager {
  return {
    ytdlpMissing: false,
    defaultDir: '/music',
    setDefaultDir: vi.fn(),
    defaultFormat: 'original',
    setDefaultFormat: vi.fn(),
    defaultBitrate: '0',
    setDefaultBitrate: vi.fn(),
    defaultFolderStructure: 'playlist',
    setDefaultFolderStructure: vi.fn(),
    autoQueue: false,
    setAutoQueue: vi.fn(),
    autoPlayFirst: false,
    setAutoPlayFirst: vi.fn(),
    maxConcurrency: 1,
    setMaxConcurrency: vi.fn(),
    probeResult: null,
    isProbing: false,
    probeError: null,
    isEnqueuing: false,
    enqueueError: null,
    setEnqueueError: vi.fn(),
    probeUrl: vi.fn(async () => null),
    clearProbe: vi.fn(),
    enqueue: vi.fn(async () => makeJob({ state: 'Pending', percent: 0, items: [] })),
    cancelJob: vi.fn(async () => {}),
    retryJob: vi.fn(async () => {}),
    clearFinished: vi.fn(async () => {}),
    pickFolder: vi.fn(async () => null),
    openContainingFolder: vi.fn(),
    playItem: vi.fn(),
    playItemNext: vi.fn(),
    queueItem: vi.fn(async () => {}),
    ...overrides,
  };
}

afterEach(cleanup);

describe('DownloadsView', () => {
  it('validates URLs and submits enqueue requests', async () => {
    const enqueue = vi.fn(async () => makeJob());
    const manager = createMockManager({ enqueue });

    render(<DownloadsView loc={loc} jobs={[]} downloads={manager} />);

    const urlInput = screen.getByLabelText(loc.urlImport.urlLabel);
    fireEvent.change(urlInput, { target: { value: 'not-a-url' } });
    fireEvent.submit(urlInput.closest('form')!);
    expect(screen.getByRole('alert').textContent).toContain(loc.urlImport.errorInvalidUrl);
    expect(enqueue).not.toHaveBeenCalled();

    fireEvent.change(urlInput, { target: { value: 'https://music.youtube.com/watch?v=abc' } });
    fireEvent.submit(urlInput.closest('form')!);

    await waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://music.youtube.com/watch?v=abc',
        format: 'original',
        target_dir: '/music',
      }),
    );
  });

  it('shows probed playlist entries and submits only deselected/selected indices', async () => {
    const probeResult: YtDlpProbeResultDto = {
      url: 'https://music.youtube.com/playlist?list=PL1',
      title: 'Anime OST',
      uploader: 'Composer',
      is_playlist: true,
      entries: [
        { index: 1, id: 't1', title: 'Opening', uploader: null, duration_sec: 90, url: null, thumbnail: null },
        { index: 2, id: 't2', title: 'Ending', uploader: null, duration_sec: 120, url: null, thumbnail: null },
      ],
    };
    const enqueue = vi.fn(async () => makeJob());
    const manager = createMockManager({ probeResult, enqueue });

    render(<DownloadsView loc={loc} jobs={[]} downloads={manager} />);
    const urlInput = screen.getByLabelText(loc.urlImport.urlLabel);
    fireEvent.change(urlInput, { target: { value: probeResult.url } });

    const checkboxes = screen.getAllByRole('checkbox');
    // Uncheck the second playlist entry (checkboxes[1], while checkboxes[0] is ToggleCard)
    const secondTrackBox = screen.getByText('Ending').closest('label')?.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(checkboxes.length).toBeGreaterThan(2);
    fireEvent.click(secondTrackBox);

    fireEvent.submit(urlInput.closest('form')!);
    await waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        download_playlist: true,
        selected_indices: [1],
      }),
    );
  });

  describe('with a preview of another link', () => {
    const oldLink = 'https://music.youtube.com/playlist?list=OLD';
    const newLink = 'https://music.youtube.com/watch?v=new';
    const probeResult: YtDlpProbeResultDto = {
      url: oldLink,
      title: 'Old Playlist',
      uploader: null,
      is_playlist: true,
      entries: [
        { index: 1, id: 't1', title: 'Opening', uploader: null, duration_sec: 90, url: null, thumbnail: null },
        { index: 2, id: 't2', title: 'Ending', uploader: null, duration_sec: 120, url: null, thumbnail: null },
      ],
    };
    const untouchedJob = { url: newLink, title: null, download_playlist: false, selected_indices: null };

    afterEach(() => vi.unstubAllGlobals());

    it('starts afresh when a new link is pasted', async () => {
      vi.stubGlobal('navigator', { ...navigator, clipboard: { readText: async () => newLink } });
      const manager = createMockManager({ probeResult });
      render(<DownloadsView loc={loc} jobs={[]} downloads={manager} />);
      const urlInput = screen.getByLabelText<HTMLInputElement>(loc.urlImport.urlLabel);
      fireEvent.change(urlInput, { target: { value: oldLink } });
      fireEvent.click(screen.getByRole('checkbox', { name: /Ending/ }));
      vi.mocked(manager.clearProbe).mockClear();

      fireEvent.click(screen.getByRole('button', { name: loc.urlImport.paste }));
      await waitFor(() => expect(urlInput.value).toBe(newLink));
      expect(manager.clearProbe).toHaveBeenCalled();
      expect(screen.queryByText('Old Playlist')).toBeNull();

      fireEvent.submit(urlInput.closest('form')!);
      await waitFor(() => expect(manager.enqueue).toHaveBeenCalledWith(expect.objectContaining(untouchedJob)));
    });

    it('does not use a preview left over from before the form was opened', async () => {
      const manager = createMockManager({ probeResult });
      render(<DownloadsView loc={loc} jobs={[]} downloads={manager} />);
      expect(screen.queryByText('Old Playlist')).toBeNull();

      const urlInput = screen.getByLabelText(loc.urlImport.urlLabel);
      fireEvent.change(urlInput, { target: { value: newLink } });
      fireEvent.submit(urlInput.closest('form')!);
      await waitFor(() => expect(manager.enqueue).toHaveBeenCalledWith(expect.objectContaining(untouchedJob)));
    });

    it('gives up a running check when the link is edited', () => {
      const manager = createMockManager({ isProbing: true });
      render(<DownloadsView loc={loc} jobs={[]} downloads={manager} />);
      fireEvent.change(screen.getByLabelText(loc.urlImport.urlLabel), { target: { value: newLink } });
      expect(manager.clearProbe).toHaveBeenCalled();
    });
  });

  it('triggers cancel, retry, clear, and finished-track play/queue actions', () => {
    const activeJob = makeJob({
      id: 'ytdlp-active',
      title: 'Active Download',
      state: 'Downloading',
      percent: 40,
      items: [],
    });
    const failedJob = makeJob({
      id: 'ytdlp-failed',
      title: 'Failed Download',
      state: 'Failed',
      percent: 20,
      error: 'ffmpeg missing',
      items: [],
    });
    const finishedJob = makeJob({
      id: 'ytdlp-done',
      title: 'Finished Track',
      state: 'Completed',
    });

    const manager = createMockManager();

    render(<DownloadsView loc={loc} jobs={[activeJob, failedJob, finishedJob]} downloads={manager} />);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel Active Download' }));
    expect(manager.cancelJob).toHaveBeenCalledWith('ytdlp-active');

    fireEvent.click(screen.getByRole('button', { name: loc.downloads.retryBtn }));
    expect(manager.retryJob).toHaveBeenCalledWith(failedJob);

    fireEvent.click(screen.getByRole('button', { name: loc.downloads.clearFinished }));
    expect(manager.clearFinished).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: loc.urlImport.playNow }));
    expect(manager.playItem).toHaveBeenCalledWith(finishedJob.items[0]);

    fireEvent.click(screen.getByRole('button', { name: loc.downloads.playNext }));
    expect(manager.playItemNext).toHaveBeenCalledWith(finishedJob.items[0]);

    fireEvent.click(screen.getByRole('button', { name: loc.urlImport.addToQueue }));
    expect(manager.queueItem).toHaveBeenCalledWith(finishedJob.items[0]);
  });

  it('labels the failed songs of a finished list and offers to try it again', () => {
    const partial = makeJob({
      title: 'Album',
      is_playlist: true,
      completed_items: 1,
      total_items: 2,
      error: '1 of 2 songs could not be downloaded.',
      items: [
        makeItem({ id: 'a', title: 'Good Song' }),
        makeItem({ id: 'b', title: 'Gone Song', state: 'Failed', percent: 0 }),
      ],
    });
    const manager = createMockManager();

    render(<DownloadsView loc={loc} jobs={[partial]} downloads={manager} />);

    const failedRow = screen.getByText('Gone Song').parentElement as HTMLElement;
    expect(within(failedRow).getByText(loc.downloads.stateFailed)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: loc.downloads.retryBtn }));
    expect(manager.retryJob).toHaveBeenCalledWith(partial);
  });

  it('does not show a partly finished list as done', () => {
    const job = makeJob({ title: 'Album', is_playlist: true, completed_items: 1, total_items: 4, percent: 100 });
    render(<DownloadsView loc={loc} jobs={[job]} downloads={createMockManager()} />);

    expect(screen.getByRole('progressbar', { name: 'Album' }).getAttribute('aria-valuenow')).toBe('25');
    expect(screen.getByText('25%')).toBeTruthy();
    expect(screen.queryByText('100%')).toBeNull();
  });

  it('lists a song that a retry delivered again only once', () => {
    const jobs = [
      makeJob({ id: 'first', items: [makeItem({ id: 'a' })] }),
      makeJob({ id: 'retry', items: [makeItem({ id: 'b' })] }),
    ];
    render(<DownloadsView loc={loc} jobs={jobs} downloads={createMockManager()} />);

    expect(screen.getAllByRole('button', { name: loc.urlImport.playNow })).toHaveLength(1);
  });

  it('shows the yt-dlp missing callout when yt-dlp is unavailable', () => {
    const manager = createMockManager({ ytdlpMissing: true });
    render(<DownloadsView loc={loc} jobs={[]} downloads={manager} />);

    expect(screen.getByText(loc.tools.urlImportNeedsYtdlp)).toBeTruthy();
    expect(screen.getByRole('button', { name: loc.tools.setUp })).toBeTruthy();
  });
});
