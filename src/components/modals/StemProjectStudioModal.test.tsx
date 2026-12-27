import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { StemProjectStudioModal } from './StemProjectStudioModal';
import { getTranslations, loadLocale } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { fmt } from '../../utils/fmt';

describe('StemProjectStudioModal seek slider', () => {
  afterEach(() => {
    cleanup();
  });

  const defaultProps = {
    isOpen: true,
    onClose: vi.fn(),
    projectId: null,
    currentLang: 'en' as const,
    currentTimeMs: 65_000,
    durationMs: 200_000,
  };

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

describe('StemProjectStudioModal with a long song', () => {
  afterEach(cleanup);

  it('says where the stems of the project stop', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_stem_project') return { id: 4, track_id: 9, title: 'Long', status: 'ready', channels: [] };
      if (command === 'get_stem_project_mixes') return [];
      return command === 'get_stem_limit' ? 360_000 : undefined;
    });
    render(<StemProjectStudioModal isOpen onClose={() => {}} projectId={4} />);

    expect(await screen.findByText(fmt(getTranslations('en').stems.limitNotice, '6'))).toBeTruthy();
    expect(invokeMock).toHaveBeenCalledWith('get_stem_limit', { trackId: 9, projectId: 4 });
  });
});
