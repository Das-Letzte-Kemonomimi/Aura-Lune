import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { VinylStage } from './VinylStage';
import { installFakeRaf, type FakeRaf } from '../../../test/canvasMock';

let raf: FakeRaf | undefined;

afterEach(() => {
  cleanup();
  raf?.restore();
  raf = undefined;
});

describe('VinylStage', () => {
  it('turns the record while playing and lets it come to rest when paused', () => {
    raf = installFakeRaf();
    const { container, rerender } = render(<VinylStage isPlaying />);
    for (let i = 0; i < 30; i++) raf.step(16);
    const platter = container.querySelector<HTMLElement>('[data-testid="vinyl-platter"]');
    expect(platter?.style.transform).toMatch(/^rotate\(/);

    rerender(<VinylStage isPlaying={false} />);
    for (let i = 0; i < 600 && raf.pending() > 0; i++) raf.step(16);
    expect(raf.pending()).toBe(0);
  });

  it('keeps the record still with reduced motion, while the tonearm still shows playback', () => {
    raf = installFakeRaf();
    const matchMedia = vi.fn((query: string) => ({ matches: query.includes('reduce'), media: query }));
    vi.stubGlobal('matchMedia', matchMedia);
    try {
      const { container, getByTestId } = render(<VinylStage isPlaying progress={0.5} />);
      for (let i = 0; i < 30; i++) raf.step(16);
      expect(container.querySelector<HTMLElement>('[data-testid="vinyl-platter"]')?.style.transform).toBe('');
      expect(parseFloat(getByTestId('vinyl-tonearm').style.transform.replace('rotate(', ''))).toBeGreaterThan(5);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows the cover on the sleeve and on the record label', () => {
    const { getByTestId } = render(<VinylStage isPlaying={false} coverUrl="cover.jpg" />);
    expect(getByTestId('vinyl-sleeve-cover').getAttribute('src')).toBe('cover.jpg');
    expect(getByTestId('vinyl-label-cover').getAttribute('src')).toBe('cover.jpg');
  });

  it('falls back to a plain die-cut sleeve without a cover', () => {
    const { getByTestId } = render(<VinylStage isPlaying={false} />);
    expect(getByTestId('vinyl-sleeve-plain')).toBeTruthy();
  });

  it('is a labelled play/pause button when given a handler', () => {
    const onToggle = vi.fn();
    const { getByRole } = render(<VinylStage isPlaying={false} onTogglePlayPause={onToggle} label="Play • Artist - Title" />);
    fireEvent.click(getByRole('button', { name: 'Play • Artist - Title' }));
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it('parks the tonearm when paused and swings it onto the record while playing', () => {
    const armAngle = () => parseFloat(getByTestId('vinyl-tonearm').style.transform.replace('rotate(', ''));
    const { getByTestId, rerender } = render(<VinylStage isPlaying={false} progress={0.5} />);
    expect(armAngle()).toBe(0);
    rerender(<VinylStage isPlaying progress={0.5} />);
    expect(armAngle()).toBeGreaterThan(5);
  });

  it('plays a 7″ single at 45 RPM', () => {
    const { container } = render(<VinylStage isPlaying rpm={45} />);
    expect(container.querySelector('[data-format="single"]')).toBeTruthy();
  });
});
