import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { silenceVolumeOsdFor, resetVolumeOsdSilence, VOLUME_OSD_SILENCE_MS } from '../../state/volumeOsdSilence';
import { positionToGain } from '../../utils/volumeCurve';
import { VolumeOsd, VOLUME_OSD_HIDE_MS, DEFAULT_VOLUME_OSD_POSITION, type VolumeOsdPosition } from './VolumeOsd';

/** Lets the `queueMicrotask` show/hide run. */
async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

function renderOsd(volume: number, position: VolumeOsdPosition = DEFAULT_VOLUME_OSD_POSITION, unit: 'percent' | 'db' = 'percent') {
  return render(<VolumeOsd volume={volume} position={position} unit={unit} />);
}

describe('VolumeOsd', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    resetVolumeOsdSilence();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('stays hidden on the first render', async () => {
    renderOsd(0.5);
    await flush();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows on a volume change and hides after 1200 ms', async () => {
    const { rerender } = renderOsd(1);
    rerender(<VolumeOsd volume={0.125} position="bottom-right" />);
    await flush();
    // Cubic curve: gain 0.125 is half way along the slider.
    expect(screen.getByRole('status').textContent).toContain('50%');

    act(() => {
      vi.advanceTimersByTime(VOLUME_OSD_HIDE_MS - 1);
    });
    expect(screen.queryByRole('status')).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('restarts the hide timer on every change', async () => {
    const { rerender } = renderOsd(1);
    rerender(<VolumeOsd volume={0.5} position="bottom-right" />);
    await flush();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    rerender(<VolumeOsd volume={0.4} position="bottom-right" />);
    await flush();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByRole('status')).not.toBeNull();
  });

  it('shows the real gain in dB with the slider position alongside', async () => {
    const { rerender } = renderOsd(1, 'bottom-right', 'db');
    rerender(<VolumeOsd volume={0.125} position="bottom-right" unit="db" />);
    await flush();
    const text = screen.getByRole('status').textContent;
    expect(text).toContain('-18.1 dB');
    expect(text).toContain('(50%)');
  });

  it('is centred above the dock by default', async () => {
    const { rerender } = renderOsd(1);
    rerender(<VolumeOsd volume={0.5} position={DEFAULT_VOLUME_OSD_POSITION} />);
    await flush();
    expect(screen.getByRole('status').className).toContain('bottom-[calc(var(--dock-height)+--spacing(11))] left-1/2 -translate-x-1/2');
  });

  it('can sit in the bottom-right corner', async () => {
    const { rerender } = renderOsd(1, 'bottom-right');
    rerender(<VolumeOsd volume={0.5} position="bottom-right" />);
    await flush();
    expect(screen.getByRole('status').className).toContain('bottom-[calc(var(--dock-height)+--spacing(11))] right-8');
  });

  it('never shows when switched off', async () => {
    const { rerender } = renderOsd(1, 'off');
    rerender(<VolumeOsd volume={0.5} position="off" />);
    await flush();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('stays hidden for a programmatic volume step such as the sleep-timer fade', async () => {
    const { rerender } = renderOsd(0.8);
    silenceVolumeOsdFor(0.4);
    rerender(<VolumeOsd volume={0.4} position="bottom-right" />);
    await flush();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('still shows a user change to a different gain during the silence window', async () => {
    const { rerender } = renderOsd(0.8);
    silenceVolumeOsdFor(0.4);
    rerender(<VolumeOsd volume={0.6} position="bottom-right" />);
    await flush();
    expect(screen.queryByRole('status')).not.toBeNull();
  });

  it('shows again once the silence window has passed', async () => {
    const { rerender } = renderOsd(0.8);
    silenceVolumeOsdFor(0.4);
    vi.advanceTimersByTime(VOLUME_OSD_SILENCE_MS + 1);
    rerender(<VolumeOsd volume={0.4} position="bottom-right" />);
    await flush();
    expect(screen.queryByRole('status')).not.toBeNull();
  });

  it('shows the 1-bar speaker on lowest non-zero volumes and the muted icon at 0%', async () => {
    const { rerender } = renderOsd(0.5);
    rerender(<VolumeOsd volume={positionToGain(0.05, 'cubic')} position="bottom-right" />);
    await flush();
    let svg = screen.getByRole('status').querySelector('svg');
    expect(svg?.getAttribute('data-volume-level')).toBe('low');
    expect(svg?.classList.contains('tabler-icon-volume-2')).toBe(true);

    rerender(<VolumeOsd volume={0} position="bottom-right" />);
    await flush();
    svg = screen.getByRole('status').querySelector('svg');
    expect(svg?.getAttribute('data-volume-level')).toBe('mute');
    expect(svg?.classList.contains('tabler-icon-volume-off')).toBe(true);
  });
});
