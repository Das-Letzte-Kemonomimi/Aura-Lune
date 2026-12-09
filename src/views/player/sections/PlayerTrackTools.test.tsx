// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PlayerTrackTools, type PlayerTrackToolsProps } from './PlayerTrackTools';
import { getTranslations } from '../../../i18n';

afterEach(cleanup);

const loc = getTranslations('en');

function makeProps(overrides: Partial<PlayerTrackToolsProps> = {}): PlayerTrackToolsProps {
  return {
    loc,
    setIsKeyBpmModalOpen: vi.fn(),
    setIsAnalysisModalOpen: vi.fn(),
    setIsHarmonicSuggesterOpen: vi.fn(),
    showLyrics: false,
    setShowLyrics: vi.fn(),
    showDesktopLyrics: false,
    onToggleDesktopLyrics: vi.fn(),
    ...overrides,
  };
}

describe('PlayerTrackTools', () => {
  it('opens the Key & BPM, Analysis and Harmonic DJ dialogs', () => {
    const props = makeProps();
    render(<PlayerTrackTools {...props} />);

    fireEvent.click(screen.getByRole('button', { name: loc.nav.keyBpmBtn }));
    expect(props.setIsKeyBpmModalOpen).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByRole('button', { name: loc.nav.analysisBtn }));
    expect(props.setIsAnalysisModalOpen).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByRole('button', { name: loc.nav.harmonicDj }));
    expect(props.setIsHarmonicSuggesterOpen).toHaveBeenCalledWith(true);
  });

  it('toggles the lyrics panel and reflects its state', () => {
    const props = makeProps();
    const { rerender } = render(<PlayerTrackTools {...props} />);
    const toggle = screen.getByRole('button', { name: loc.nav.lyrics });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(toggle);
    expect(props.setShowLyrics).toHaveBeenCalledWith(true);

    rerender(<PlayerTrackTools {...props} showLyrics />);
    const open = screen.getByRole('button', { name: loc.nav.lyrics });
    expect(open.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(open);
    expect(props.setShowLyrics).toHaveBeenLastCalledWith(false);
  });

  it('toggles the desktop lyrics overlay and reflects its state', () => {
    const props = makeProps();
    const { rerender } = render(<PlayerTrackTools {...props} />);
    const toggle = screen.getByRole('button', { name: loc.nav.desktopLrc });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(toggle);
    expect(props.onToggleDesktopLyrics).toHaveBeenCalledTimes(1);

    rerender(<PlayerTrackTools {...props} showDesktopLyrics />);
    expect(screen.getByRole('button', { name: loc.nav.desktopLrc }).getAttribute('aria-pressed')).toBe('true');
  });
});
