import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { StemProjectStudioModal } from './StemProjectStudioModal';
import { getTranslations, loadLocale } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { fmt } from '../../utils/fmt';

const project = { id: 4, track_id: 9, title: 'Long', artist: 'Artist', album: 'Album', status: 'ready', channels: [] };
const defaultProps = {
  onClose: vi.fn(),
  projectId: 4,
  playingTrackId: null,
  playingProjectId: null,
  isPlaying: false,
  onPlayPause: vi.fn(),
  onSeek: vi.fn(),
  currentLang: 'en' as const,
  currentTimeMs: 65_000,
  durationMs: 200_000,
};

beforeEach(() => {
  invokeMock.mockImplementation(async (command: string) => {
    if (command === 'get_stem_project') return project;
    if (command === 'get_stem_project_mixes') return [];
    return command === 'get_stem_limit' ? 360_000 : undefined;
  });
});
afterEach(cleanup);

describe('StemProjectStudioModal transport', () => {
  it('starts the stems without asking the player to play too, which would pause them again', async () => {
    const onPlayPause = vi.fn();
    render(<StemProjectStudioModal {...defaultProps} onPlayPause={onPlayPause} />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('apply_stem_project_mix', expect.anything()));

    fireEvent.click(screen.getByRole('button', { name: getTranslations('en').player.play }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('load_stem_project', expect.objectContaining({ startPlaying: true })),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onPlayPause).not.toHaveBeenCalled();
  });

  it('asks the player when the stems cannot be loaded', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'load_stem_project') throw new Error('no tracks yet');
      if (command === 'get_stem_project') return { ...project, status: 'separating', progress: 0 };
      return command === 'get_stem_project_mixes' ? [] : null;
    });
    const onPlayPause = vi.fn();
    render(<StemProjectStudioModal {...defaultProps} onPlayPause={onPlayPause} />);
    fireEvent.click(screen.getByRole('button', { name: getTranslations('en').player.play }));
    await waitFor(() => expect(onPlayPause).toHaveBeenCalledTimes(1));
  });

  it('is reachable by role and name and announces the time as text', () => {
    render(<StemProjectStudioModal {...defaultProps} />);

    const slider = screen.getByRole('slider', { name: 'Project position' });
    expect(slider.getAttribute('aria-valuetext')).toBe('1:05 / 3:20');
  });

  it('seeks to the chosen position', () => {
    const onSeek = vi.fn();
    render(<StemProjectStudioModal {...defaultProps} onSeek={onSeek} />);

    fireEvent.change(screen.getByRole('slider', { name: 'Project position' }), {
      target: { value: '90000' },
    });

    expect(onSeek).toHaveBeenCalledWith(90000);
  });

  it('uses the label of the selected language', async () => {
    await loadLocale('pl');
    render(<StemProjectStudioModal {...defaultProps} currentLang="pl" />);

    expect(screen.getByRole('slider', { name: 'Pozycja projektu' })).toBeTruthy();
  });
});

describe('StemProjectStudioModal: saving a mix', () => {
  const { saveMix, saveMixTitle } = getTranslations('en').stems;

  it('keeps the panel open with the reason until the mix is saved', async () => {
    const fail = { current: true };
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_stem_project') return project;
      if (command === 'save_stem_project_mix' && fail.current) throw new Error('disk full');
      return command === 'get_stem_project_mixes' ? [] : null;
    });
    render(<StemProjectStudioModal {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: saveMix }));
    const panel = within(screen.getByRole('dialog', { name: saveMixTitle }));
    fireEvent.change(panel.getByRole('textbox'), { target: { value: 'Live' } });

    fireEvent.click(panel.getByRole('button', { name: saveMix }));
    expect((await panel.findByRole('alert')).textContent).toContain('disk full');

    fail.current = false;
    fireEvent.click(panel.getByRole('button', { name: saveMix }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: saveMixTitle })).toBeNull());
    expect(invokeMock).toHaveBeenCalledWith('save_stem_project_mix', { mix: expect.objectContaining({ name: 'Live' }) });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: saveMix }));
  });

  it('closes the panel with Escape, not the studio', () => {
    const onClose = vi.fn();
    render(<StemProjectStudioModal {...defaultProps} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: saveMix }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: saveMixTitle })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('StemProjectStudioModal with a long song', () => {
  it('says where the stems of the project stop', async () => {
    render(<StemProjectStudioModal {...defaultProps} />);

    expect(await screen.findByText(fmt(getTranslations('en').stems.limitNotice, '6'))).toBeTruthy();
    expect(invokeMock).toHaveBeenCalledWith('get_stem_limit', { trackId: 9, projectId: 4 });
  });
});
