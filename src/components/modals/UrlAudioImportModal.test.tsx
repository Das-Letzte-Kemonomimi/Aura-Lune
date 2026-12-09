import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../i18n';
import { OPEN_SETTINGS_EVENT } from '../../state/settingsNavigation';
import { invokeMock } from '../../test/ipcMock';
import { toolsStatus } from '../../test/toolsFixtures';
import type { ExternalToolsStatus } from '../../types/tools';
import { UrlAudioImportModal } from './UrlAudioImportModal';

const loc = getTranslations('en');

function mockBackend(status: ExternalToolsStatus) {
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === 'tools_get_status') return status;
    if (cmd === 'get_default_music_dir') return '/home/user/Music';
    return undefined;
  });
}

describe('UrlAudioImportModal', () => {
  afterEach(cleanup);

  it('explains a missing yt-dlp up front and sends the user to External tools', async () => {
    mockBackend(toolsStatus('missing', 'managed'));
    const onClose = vi.fn();
    const opened = vi.fn();
    const listener = (event: Event) => opened((event as CustomEvent<string>).detail);
    window.addEventListener(OPEN_SETTINGS_EVENT, listener);

    render(<UrlAudioImportModal isOpen currentLang="en" onClose={onClose} />);
    expect(await screen.findByText(loc.tools.urlImportNeedsYtdlp)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: loc.tools.setUp }));

    window.removeEventListener(OPEN_SETTINGS_EVENT, listener);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(opened).toHaveBeenCalledWith('tools');
  });

  it('shows the plain form when yt-dlp is available', async () => {
    mockBackend(toolsStatus('managed', 'managed'));
    render(<UrlAudioImportModal isOpen currentLang="en" onClose={vi.fn()} />);

    await screen.findByDisplayValue('/home/user/Music');
    expect(screen.queryByText(loc.tools.urlImportNeedsYtdlp)).toBeNull();
  });

  it('imports in the original format by default, without re-encoding', async () => {
    mockBackend(toolsStatus('managed', 'managed'));
    render(<UrlAudioImportModal isOpen currentLang="en" onClose={vi.fn()} />);
    await screen.findByDisplayValue('/home/user/Music');

    expect(screen.getByText(loc.urlImport.originalNotice)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(loc.urlImport.urlLabel), {
      target: { value: 'https://music.youtube.com/watch?v=abc' },
    });
    fireEvent.click(screen.getByRole('button', { name: loc.urlImport.btnDownloadTrack }));

    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith(
        'import_audio_from_url',
        expect.objectContaining({ format: 'original', bitrate: '0' }),
      ),
    );
  });
});
