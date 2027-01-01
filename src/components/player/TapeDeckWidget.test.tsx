import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, render, cleanup, fireEvent } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { vinylSimulator } from '../../utils/vinylSimulator';
import { TapeDeckWidget } from './TapeDeckWidget';
import { installFakeRaf, type FakeRaf } from '../../test/canvasMock';

const loc = getTranslations('en');
let raf: FakeRaf | undefined;

afterEach(() => {
  cleanup();
  raf?.restore();
  raf = undefined;
});

describe('TapeDeckWidget', () => {
  it('keeps a single loop per reel while the position (reel radii) advances (regression: loop restarted on every tick)', () => {
    raf = installFakeRaf();
    const { rerender } = render(<TapeDeckWidget loc={loc} isPlaying positionMs={10_000} durationMs={180_000} />);
    raf.step();
    const pending = raf.pending();
    for (let s = 11; s < 20; s++) {
      rerender(<TapeDeckWidget loc={loc} isPlaying positionMs={s * 1000} durationMs={180_000} />);
      expect(raf.pending()).toBe(pending);
      raf.step();
    }
  });

  it('goes idle after playback stops', () => {
    raf = installFakeRaf();
    const { rerender } = render(<TapeDeckWidget loc={loc} isPlaying positionMs={0} durationMs={60_000} />);
    for (let i = 0; i < 40; i++) raf.step(16);
    rerender(<TapeDeckWidget loc={loc} isPlaying={false} positionMs={0} durationMs={60_000} />);
    for (let i = 0; i < 600 && raf.pending() > 0; i++) raf.step(16);
    expect(raf.pending()).toBe(0);
  });

  it('uses unique SVG gradient ids per instance (no clashes between two decks)', () => {
    raf = installFakeRaf();
    const { container } = render(
      <>
        <TapeDeckWidget loc={loc} isPlaying={false} />
        <TapeDeckWidget loc={loc} isPlaying={false} tapeType="METAL" />
      </>
    );
    const ids = [...container.querySelectorAll('radialGradient, linearGradient')].map((n) => n.id).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(4);
  });

  it('shows the chosen tape and asks for another one', () => {
    const onTapeTypeChange = vi.fn();
    const { getByRole } = render(<TapeDeckWidget loc={loc} isPlaying={false} onTapeTypeChange={onTapeTypeChange} />);
    expect(getByRole('button', { name: 'CR-II' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(getByRole('button', { name: 'Sakura Pink (1)' }));
    expect(onTapeTypeChange).toHaveBeenCalledWith('SAKURA_PINK');
  });

  it('writes the song on the cassette label', () => {
    const { container } = render(
      <TapeDeckWidget
        loc={loc}
        showsTrack
        isPlaying={false}
        tapeType="SAKURA_PINK"
        trackTitle="Midnight City"
        artistName="M83"
      />,
    );
    expect(container.textContent).toContain('M83 — Midnight City');
  });

  it('shows the Lo-Fi noise as soon as it is turned on or changed elsewhere', () => {
    const { getByText } = render(<TapeDeckWidget loc={loc} isPlaying={false} />);
    act(() => vinylSimulator.setIntensity(0.3));
    act(() => vinylSimulator.setEnabled(true));
    expect(getByText('30%')).toBeTruthy();
    act(() => vinylSimulator.setIntensity(0.5));
    expect(getByText('50%')).toBeTruthy();
    act(() => vinylSimulator.setEnabled(false));
    expect(getByText('FX')).toBeTruthy();
  });
});
