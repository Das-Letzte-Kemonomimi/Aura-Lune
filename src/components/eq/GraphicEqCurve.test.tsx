import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { GraphicEqCurve } from './GraphicEqCurve';

afterEach(cleanup);

const FLAT = Array(10).fill(0);

describe('GraphicEqCurve', () => {
  it('exposes an accessible name and one marker per engine band', () => {
    render(<GraphicEqCurve bands={FLAT} enabled label="Equalizer frequency response" />);
    expect(screen.getByRole('img', { name: 'Equalizer frequency response' })).toBeTruthy();
    expect(screen.getAllByTestId('graphic-eq-marker')).toHaveLength(10);
  });

  it('draws a curve path that follows the band gains', () => {
    const { container, rerender } = render(<GraphicEqCurve bands={FLAT} enabled label="curve" />);
    const flatPath = container.querySelector('svg path[stroke]')?.getAttribute('d');

    rerender(<GraphicEqCurve bands={[6, 5, 4, 2, 0, 0, 0, 0, 0, 0]} enabled label="curve" />);
    const boostedPath = container.querySelector('svg path[stroke]')?.getAttribute('d');

    expect(flatPath).toBeTruthy();
    expect(boostedPath).toBeTruthy();
    expect(boostedPath).not.toBe(flatPath);
  });

  it('marks the chart as disabled when the equalizer is off', () => {
    render(<GraphicEqCurve bands={FLAT} enabled={false} label="curve" />);
    expect(screen.getByTestId('graphic-eq-curve').getAttribute('data-enabled')).toBe('false');
  });

  it('draws a dashed reference line only when a target curve is given', () => {
    const target = [
      { freq: 20, db: 0 },
      { freq: 1000, db: 4 },
      { freq: 20000, db: 0 },
    ];
    const { rerender } = render(<GraphicEqCurve bands={FLAT} enabled label="curve" />);
    expect(screen.queryByTestId('graphic-eq-target-line')).toBeNull();

    rerender(<GraphicEqCurve bands={FLAT} enabled label="curve" targetCurve={target} />);
    const line = screen.getByTestId('graphic-eq-target-line');
    expect(line.getAttribute('stroke-dasharray')).toBeTruthy();
    expect(line.getAttribute('d')).toMatch(/^M0\.0,/);
  });
});
