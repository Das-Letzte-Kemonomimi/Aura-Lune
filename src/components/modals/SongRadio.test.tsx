// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import type { SoundAnalysisStatus } from '../../types/discovery';
import { TestAppContexts } from '../../test/appContexts';
import { invokeMock } from '../../test/ipcMock';
import { requestSongRadio } from '../../state/songActions';
import { modelFocusStore } from '../../state/settingsData';
import { fmt } from '../../utils/fmt';
import { SongActionsHost } from './SongActionsHost';
import { SoundAnalysisCard } from './SoundAnalysisCard';

const loc = getTranslations('en');

function renderHost() {
  const showMessage = vi.fn();
  render(
    <TestAppContexts preferences={{ showMessage }}>
      <SongActionsHost />
    </TestAppContexts>,
  );
  return showMessage;
}

describe('song radio', () => {
  afterEach(cleanup);

  it('starts a radio and says how the songs were matched', async () => {
    invokeMock.mockResolvedValue({ track_count: 25, by_sound: true });
    const showMessage = renderHost();

    act(() => requestSongRadio(7));

    await waitFor(() => expect(showMessage).toHaveBeenCalledWith(fmt(loc.discovery.radioBySound, 25)));
    expect(invokeMock).toHaveBeenCalledWith('start_song_radio', { trackId: 7 });
  });

  it('says so when only the tags could be compared', async () => {
    invokeMock.mockResolvedValue({ track_count: 3, by_sound: false });
    const showMessage = renderHost();

    act(() => requestSongRadio(7));

    await waitFor(() => expect(showMessage).toHaveBeenCalledWith(fmt(loc.discovery.radioByTags, 3)));
  });

  it('offers the sound model when it is not installed', async () => {
    invokeMock.mockResolvedValue({ track_count: 3, by_sound: false, model_missing: true });
    const showMessage = renderHost();

    act(() => requestSongRadio(7));
    await waitFor(() => expect(showMessage).toHaveBeenCalled());
    const [message, isError, action] = showMessage.mock.calls[0];
    action.onClick();

    expect(message).toBe(fmt(loc.discovery.radioNeedsModel, 3));
    expect(isError).toBe(false);
    expect(modelFocusStore.get()).toBe('clap_sound');
  });

  it('reports a radio that could not start', async () => {
    invokeMock.mockRejectedValue({ code: 'not_found', message: 'gone' });
    const showMessage = renderHost();

    act(() => requestSongRadio(7));

    await waitFor(() => expect(showMessage).toHaveBeenCalledWith(fmt(loc.discovery.radioError, 'gone'), true));
  });
});

const status: SoundAnalysisStatus = {
  model_installed: true,
  enabled: true,
  running: true,
  analysed: 40,
  failed: 2,
  total: 100,
  error: null,
};

describe('sound analysis progress', () => {
  afterEach(cleanup);

  it('shows how far it has got and pauses on request', async () => {
    invokeMock.mockImplementation(async (command) => (command === 'get_sound_analysis_status' ? status : undefined));
    render(<SoundAnalysisCard loc={loc} />);

    expect(await screen.findByText(loc.discovery.analysisRunning)).toBeTruthy();
    expect(screen.getByText(new RegExp(fmt(loc.discovery.analysisProgress, 40, 100)))).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: loc.discovery.pause }));
    });
    expect(invokeMock).toHaveBeenCalledWith('set_sound_analysis_enabled', { enabled: false });
  });

  it('shows why the model stopped and offers to try again', async () => {
    invokeMock.mockResolvedValue({ ...status, running: false, error: 'cannot load' });
    render(<SoundAnalysisCard loc={loc} />);

    expect(await screen.findByText(fmt(loc.discovery.analysisError, 'cannot load'))).toBeTruthy();
    expect(screen.getByRole('button', { name: loc.discovery.retry })).toBeTruthy();
  });
});
