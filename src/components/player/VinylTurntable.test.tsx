import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { VinylTurntable } from './VinylTurntable';
import { getTranslations } from '../../i18n';
import { installFakeRaf, type FakeRaf } from '../../test/canvasMock';

const loc = getTranslations('en');
let raf: FakeRaf;

afterEach(() => {
  cleanup();
  raf?.restore();
});

const platter = (container: HTMLElement) =>
  container.querySelector<HTMLDivElement>('[data-testid="vinyl-platter"]');

describe('VinylTurntable', () => {
  it('spins the platter while playing', () => {
    raf = installFakeRaf();
    const { container } = render(<VinylTurntable loc={loc} isPlaying />);
    for (let i = 0; i < 30; i++) raf.step(16);
    expect(platter(container)?.style.transform).toMatch(/^rotate\(/);
    expect(raf.pending()).toBe(1);
  });

  it('does not restart its loop when the speed changes (regression: effect depended on target speed)', () => {
    raf = installFakeRaf();
    const { rerender } = render(<VinylTurntable loc={loc} isPlaying speed={1} />);
    raf.step();
    expect(raf.pending()).toBe(1);
    rerender(<VinylTurntable loc={loc} isPlaying speed={1.4} />);
    expect(raf.pending()).toBe(1);
  });

  it('stops its loop completely once the platter has come to rest', () => {
    raf = installFakeRaf();
    const { rerender } = render(<VinylTurntable loc={loc} isPlaying />);
    for (let i = 0; i < 40; i++) raf.step(16);
    rerender(<VinylTurntable loc={loc} isPlaying={false} />);
    for (let i = 0; i < 600 && raf.pending() > 0; i++) raf.step(16);
    expect(raf.pending()).toBe(0);

    rerender(<VinylTurntable loc={loc} isPlaying />);
    expect(raf.pending()).toBe(1);
  });

  it('shows the effective RPM', () => {
    raf = installFakeRaf();
    const { getByText } = render(<VinylTurntable loc={loc} isPlaying speed={1.5} />);
    expect(getByText('50.0 RPM')).toBeTruthy();
  });

  it('toggles playback from the record, labelled with the track', () => {
    const onTogglePlayPause = vi.fn();
    const { getByRole } = render(
      <VinylTurntable
        loc={loc}
        isPlaying={false}
        trackTitle="Rain and Cappuccino"
        artistName="Yorushika"
        onTogglePlayPause={onTogglePlayPause}
      />,
    );
    fireEvent.click(getByRole('button', { name: 'Play • Yorushika - Rain and Cappuccino' }));
    expect(onTogglePlayPause).toHaveBeenCalledOnce();
  });

  it('switches to 45 RPM without resizing the record', () => {
    const onRpmChange = vi.fn();
    const { getByRole, getByTestId, rerender } = render(<VinylTurntable loc={loc} isPlaying={false} rpm={33} onRpmChange={onRpmChange} />);
    const size33 = getByTestId('vinyl-record').style.width;
    fireEvent.click(getByRole('button', { name: '45' }));
    expect(onRpmChange).toHaveBeenCalledWith(45);

    rerender(<VinylTurntable loc={loc} isPlaying={false} rpm={45} onRpmChange={onRpmChange} />);
    expect(getByRole('button', { name: '45' }).getAttribute('aria-pressed')).toBe('true');
    expect(getByTestId('vinyl-record').style.width).toBe(size33);
  });

  it('puts the BPM and the DSP path in the speed readout tooltip', () => {
    const { getByText } = render(<VinylTurntable loc={loc} isPlaying={false} bpm={120} dspTitle="Direct Bypass" />);
    const title = getByText('33⅓ RPM').getAttribute('title') ?? '';
    expect(title).toContain('120 BPM');
    expect(title).toContain('Direct Bypass');
  });

  it('moves the tonearm in with track progress and parks it when paused', () => {
    const armAngle = (root: HTMLElement) =>
      parseFloat((root.querySelector('[data-testid="vinyl-tonearm"]') as HTMLDivElement).style.transform.replace('rotate(', ''));

    const { container, rerender } = render(<VinylTurntable loc={loc} isPlaying progress={0} />);
    const atStart = armAngle(container);
    rerender(<VinylTurntable loc={loc} isPlaying progress={0.9} />);
    expect(armAngle(container)).toBeGreaterThan(atStart);

    rerender(<VinylTurntable loc={loc} isPlaying={false} progress={0.9} />);
    expect(armAngle(container)).toBe(0);
  });

  it('renders the cover on the record label and can fade its controls', () => {
    const { getByTestId, getByText } = render(
      <VinylTurntable loc={loc} chromeVisible={false} isPlaying={false} coverUrl="cover.jpg" />,
    );
    expect(getByTestId('vinyl-label-cover').getAttribute('src')).toBe('cover.jpg');
    expect(getByText('33⅓').closest('div.transition-opacity')?.className).toContain('opacity-0');
  });
});
