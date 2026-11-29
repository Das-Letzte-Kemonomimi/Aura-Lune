import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { TapeDeckWidget } from './TapeDeckWidget';
import { installFakeRaf, type FakeRaf } from '../../test/canvasMock';

let raf: FakeRaf;

afterEach(() => {
  cleanup();
  raf?.restore();
});

/** Rotating overlays: CSS `rotate(…deg)` with the rotation centre given in viewBox space as `transform-origin`. */
const rotatingParts = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>('div.will-change-transform')].map((el) => ({
    origin: el.style.transformOrigin,
    transform: el.style.transform,
  }));

describe('TapeDeckWidget', () => {
  it('spins reels counter-clockwise and rollers clockwise while playing', () => {
    raf = installFakeRaf();
    const { container } = render(<TapeDeckWidget isPlaying positionMs={30_000} durationMs={180_000} />);
    for (let i = 0; i < 6; i++) raf.step(16);
    const parts = rotatingParts(container);
    expect(parts).toHaveLength(4);
    // Left reel (65, 60), right reel (175, 60), guide roller (84, 122) and pinch roller (156, 122) in the 240×145 viewBox
    const centres = [
      [65, 60],
      [175, 60],
      [84, 122],
      [156, 122],
    ];
    parts.forEach((part, i) => {
      const [x, y] = part.origin.split(' ').map(parseFloat);
      expect(x).toBeCloseTo((centres[i][0] / 240) * 100, 2);
      expect(y).toBeCloseTo((centres[i][1] / 145) * 100, 2);
      expect(part.transform).toMatch(/^rotate\(-?\d+(\.\d+)?deg\)$/);
    });
    const angleOf = (transform: string) => parseFloat(transform.replace('rotate(', '').replace('deg)', ''));
    // Reels rotate counter-clockwise (decreasing from 360), rollers rotate clockwise (increasing from 0)
    expect(angleOf(parts[0].transform)).toBeGreaterThan(180);
    expect(angleOf(parts[1].transform)).toBeGreaterThan(180);
    expect(angleOf(parts[2].transform)).toBeGreaterThan(0);
    expect(angleOf(parts[2].transform)).toBeLessThan(180);
    expect(angleOf(parts[3].transform)).toBeGreaterThan(0);
    expect(angleOf(parts[3].transform)).toBeLessThan(180);
  });

  it('keeps a single loop per reel while the position (reel radii) advances (regression: loop restarted on every tick)', () => {
    raf = installFakeRaf();
    const { rerender } = render(<TapeDeckWidget isPlaying positionMs={10_000} durationMs={180_000} />);
    raf.step();
    const pending = raf.pending();
    for (let s = 11; s < 20; s++) {
      rerender(<TapeDeckWidget isPlaying positionMs={s * 1000} durationMs={180_000} />);
      expect(raf.pending()).toBe(pending);
      raf.step();
    }
  });

  it('goes idle after playback stops', () => {
    raf = installFakeRaf();
    const { rerender } = render(<TapeDeckWidget isPlaying positionMs={0} durationMs={60_000} />);
    for (let i = 0; i < 40; i++) raf.step(16);
    rerender(<TapeDeckWidget isPlaying={false} positionMs={0} durationMs={60_000} />);
    for (let i = 0; i < 600 && raf.pending() > 0; i++) raf.step(16);
    expect(raf.pending()).toBe(0);
  });

  it('uses unique SVG gradient ids per instance (no clashes between two decks)', () => {
    raf = installFakeRaf();
    const { container } = render(
      <>
        <TapeDeckWidget isPlaying={false} />
        <TapeDeckWidget isPlaying={false} tapeType="METAL" />
      </>
    );
    const ids = [...container.querySelectorAll('radialGradient, linearGradient')].map((n) => n.id).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(4);
  });

  it('defaults to CR-II and lazy-loads cassette artwork only when a cassette theme is selected', async () => {
    raf = installFakeRaf();
    const { getByRole, container } = render(<TapeDeckWidget isPlaying={false} />);
    expect(getByRole('button', { name: 'CR-II' }).getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('clipPath')).toBeNull();

    fireEvent.click(getByRole('button', { name: 'Sakura Pink (1)' }));
    expect(getByRole('button', { name: 'Sakura Pink (1)' }).getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => {
      expect(container.querySelector('clipPath')).not.toBeNull();
    });
  });
});
