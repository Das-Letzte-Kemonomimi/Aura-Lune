import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LyricLineRow, type LyricLineRowProps } from './LyricLineRow';

afterEach(cleanup);

const baseProps = (overrides: Partial<LyricLineRowProps> = {}): LyricLineRowProps => ({
  index: 3,
  line: { time_ms: 12_340, text: '夜空' },
  romaji: 'yozora',
  mode: 'dual',
  timing: { offsetMs: 0, fallbackPositionMs: 0 },
  isActive: false,
  distance: 1,
  browsing: false,
  isTarget: false,
  isSyncMode: false,
  timeLabel: '',
  syncActionLabel: 'Sync',
  syncTooltip: 'Set time',
  onLineClick: vi.fn(),
  onSetLineTime: vi.fn(),
  ...overrides,
});

describe('LyricLineRow', () => {
  it('shows the original and the pre-computed romaji in dual mode', () => {
    render(<LyricLineRow {...baseProps()} />);
    expect(screen.getByText('夜空')).toBeTruthy();
    expect(screen.getByText('yozora')).toBeTruthy();
  });

  it('shows only the romaji in romaji mode and only the text in original mode', () => {
    const { rerender } = render(<LyricLineRow {...baseProps({ mode: 'romaji' })} />);
    expect(screen.queryByText('夜空')).toBeNull();
    expect(screen.getByText('yozora')).toBeTruthy();

    rerender(<LyricLineRow {...baseProps({ mode: 'original', romaji: null })} />);
    expect(screen.getByText('夜空')).toBeTruthy();
    expect(screen.queryByText('yozora')).toBeNull();
  });

  it('is a button for the line, marked while it is sung, with the sync action beside it', () => {
    const props = baseProps({ isSyncMode: true, isActive: true, timeLabel: '[00:12.34]' });
    render(<LyricLineRow {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /Sync/ }));
    expect(props.onSetLineTime).toHaveBeenCalledWith(3);
    expect(props.onLineClick).not.toHaveBeenCalled();

    const line = screen.getByRole('button', { name: /夜空/ });
    expect(line.getAttribute('aria-current')).toBe('true');
    fireEvent.click(line);
    expect(props.onLineClick).toHaveBeenCalledWith(3);
  });
});
