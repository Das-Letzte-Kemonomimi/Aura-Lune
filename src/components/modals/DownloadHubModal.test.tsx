import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import type { DownloadJob } from '../../types/downloads';
import { fmt } from '../../utils/fmt';
import { DownloadHubModal } from './DownloadHubModal';

const loc = getTranslations('en');

const job: DownloadJob = {
  id: 'job-1',
  destination_path: '/music/track.flac',
  state: 'Downloading',
  downloaded_bytes: 512,
  total_bytes: 1024,
  expected_sha256: null,
  actual_sha256: null,
  error: null,
};

function renderModal(answers: Record<string, () => Promise<unknown>>) {
  invokeMock.mockImplementation((cmd) => answers[cmd]?.() ?? Promise.resolve(undefined));
  render(<DownloadHubModal onClose={vi.fn()} onRefreshLibrary={vi.fn()} onPlayPath={vi.fn()} currentLang="en" />);
}

describe('DownloadHubModal', () => {
  afterEach(cleanup);

  it('says why a download could not be cancelled', async () => {
    renderModal({
      list_download_jobs: () => Promise.resolve([job]),
      cancel_download_job: () => Promise.reject(new Error('job is locked')),
    });
    fireEvent.click(await screen.findByRole('button', { name: loc.common.cancel }));
    expect((await screen.findByRole('alert')).textContent).toBe(fmt(loc.downloadHub.errorCancel, 'job is locked'));
  });

  it('marks an address that is not complete and starts nothing', async () => {
    renderModal({ list_download_jobs: () => Promise.resolve([]) });
    await screen.findByText(loc.downloadHub.emptyQueue);
    const url = screen.getByLabelText(loc.downloadHub.directUrl);
    fireEvent.change(url, { target: { value: 'track.flac' } });
    fireEvent.click(screen.getByRole('button', { name: loc.downloadHub.startDownload }));
    expect(url.getAttribute('aria-invalid')).toBe('true');
    expect(invokeMock).not.toHaveBeenCalledWith('add_download_job', expect.anything());
  });
});
