// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PlayerCounter } from './PlayerCounter';
import { getTranslations } from '../../../i18n';
import { formatTime } from '../../../utils/timeFormat';

const loc = getTranslations('en');
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const shown = () => screen.getByRole('img').getAttribute('aria-label');

describe('PlayerCounter', () => {
  it('switches between time played and time left, and remembers the choice', () => {
    const props = { loc, formatTime, fallbackPositionMs: 75_000, durationMs: 240_000 };
    const { unmount } = render(<PlayerCounter {...props} />);
    expect(shown()).toBe('01:15');
    fireEvent.click(screen.getByTitle(loc.player.showRemaining));
    expect(shown()).toBe('02:45');

    unmount();
    render(<PlayerCounter {...props} />);
    expect(shown()).toBe('02:45');
  });

  it('counts up for a stream, which has no end', () => {
    localStorage.setItem('auralune_counter_remaining', 'true');
    render(<PlayerCounter loc={loc} formatTime={formatTime} fallbackPositionMs={75_000} durationMs={null} />);
    expect(shown()).toBe('01:15');
  });
});
