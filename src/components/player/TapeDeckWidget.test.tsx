import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { TapeDeckWidget } from './TapeDeckWidget';
import { installFakeRaf, type FakeRaf } from '../../test/canvasMock';

let raf: FakeRaf;

afterEach(() => {
  cleanup();
  raf?.restore();
});

describe('TapeDeckWidget', () => {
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

  it('supports fluid cinema sizing without a fixed pixel lock and renders cinema track nameplate', async () => {
    raf = installFakeRaf();
    const { container } = render(
      <TapeDeckWidget
        variant="cinema"
        chromeVisible={false}
        isPlaying={false}
        tapeType="SAKURA_PINK"
        trackTitle="Midnight City"
        artistName="M83"
      />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.style.width).toBe('');
    expect(root.style.height).toBe('');
    await waitFor(() => {
      expect(container.textContent).toContain('M83 — Midnight City');
    });
  });
});
