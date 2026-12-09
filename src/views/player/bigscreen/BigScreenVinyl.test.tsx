import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import { BigScreenVinyl } from './BigScreenVinyl';
import { installFakeRaf, type FakeRaf } from '../../../test/canvasMock';

let raf: FakeRaf | undefined;

afterEach(() => {
  cleanup();
  raf?.restore();
  raf = undefined;
});

const armAngle = () => parseFloat(screen.getByTestId('vinyl-tonearm').style.transform.replace('rotate(', ''));

describe('BigScreenVinyl', () => {
  it('turns the record through the inertial loop and stops it when paused', () => {
    raf = installFakeRaf();
    const { rerender } = render(<BigScreenVinyl isPlaying tempoRatio={1} progress={10} showLyrics={false} />);
    for (let i = 0; i < 30; i++) raf.step(16);
    expect(screen.getByTestId('vinyl-platter').style.transform).toMatch(/^rotate\(/);

    // A tempo change keeps the same loop running (no restart, no jump).
    rerender(<BigScreenVinyl isPlaying tempoRatio={1.25} progress={10} showLyrics={false} />);
    expect(raf.pending()).toBe(1);

    rerender(<BigScreenVinyl isPlaying={false} tempoRatio={1.25} progress={10} showLyrics={false} />);
    for (let i = 0; i < 600 && raf.pending() > 0; i++) raf.step(16);
    expect(raf.pending()).toBe(0);
  });

  it('moves the tonearm in with the track progress (percent) and parks it when paused', () => {
    const { rerender } = render(<BigScreenVinyl isPlaying tempoRatio={1} progress={0} showLyrics={false} />);
    const atStart = armAngle();
    rerender(<BigScreenVinyl isPlaying tempoRatio={1} progress={90} showLyrics={false} />);
    expect(armAngle()).toBeGreaterThan(atStart);

    rerender(<BigScreenVinyl isPlaying={false} tempoRatio={1} progress={90} showLyrics={false} />);
    expect(armAngle()).toBe(0);
  });

  it('shows the cover on the sleeve and the record label', () => {
    render(<BigScreenVinyl isPlaying={false} tempoRatio={1} progress={0} showLyrics coverUrl="cover.jpg" />);
    expect(screen.getByTestId('vinyl-sleeve-cover').getAttribute('src')).toBe('cover.jpg');
    expect(screen.getByTestId('vinyl-label-cover').getAttribute('src')).toBe('cover.jpg');
  });
});
