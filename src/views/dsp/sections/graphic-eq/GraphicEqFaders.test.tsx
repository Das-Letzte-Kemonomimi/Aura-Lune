import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GraphicEqFaders } from './GraphicEqFaders';

afterEach(cleanup);

describe('GraphicEqFaders', () => {
  it('renders ten vertical sliders named by frequency and range -24..+12 dB', () => {
    render(<GraphicEqFaders bands={Array(10).fill(0)} onBandChange={vi.fn()} />);
    const sliders = screen.getAllByRole('slider');
    expect(sliders).toHaveLength(10);
    expect(screen.getByRole('slider', { name: '31 Hz (Sub-bass)' })).toBeTruthy();
    expect(screen.getByRole('slider', { name: '16 kHz (Air)' })).toBeTruthy();
    for (const slider of sliders) {
      expect(slider.getAttribute('aria-valuemin')).toBe('-24');
      expect(slider.getAttribute('aria-valuemax')).toBe('12');
      expect(slider.getAttribute('aria-orientation')).toBe('vertical');
    }
  });

  it('reports the band index and new gain on change', () => {
    const onBandChange = vi.fn();
    render(<GraphicEqFaders bands={Array(10).fill(0)} onBandChange={onBandChange} />);
    fireEvent.keyDown(screen.getByRole('slider', { name: '1 kHz (Upper Mids)' }), { key: 'ArrowDown' });
    expect(onBandChange).toHaveBeenCalledWith(5, -0.5);
  });

  it('shows signed gain readouts and treats missing bands as 0', () => {
    render(<GraphicEqFaders bands={[6, -3.5]} onBandChange={vi.fn()} />);
    expect(screen.getByText('+6.0')).toBeTruthy();
    expect(screen.getByText('-3.5')).toBeTruthy();
    expect(screen.getAllByText('0.0')).toHaveLength(8);
  });
});
