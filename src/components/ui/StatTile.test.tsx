import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatTile } from './StatTile';

const base = { tone: 'cyan' as const, icon: <span data-testid="icon" />, label: 'Plays', value: '120' };

describe('StatTile', () => {
  it('shows the label, value and hint', () => {
    render(<StatTile {...base} hint="per day" />);
    expect(screen.getByText('Plays')).toBeTruthy();
    expect(screen.getByText('120')).toBeTruthy();
    expect(screen.getByText('per day')).toBeTruthy();
    expect(screen.getByTestId('icon')).toBeTruthy();
  });

  it('marks a rise and a fall with a chip that screen readers can read', () => {
    const { rerender } = render(<StatTile {...base} delta={{ percent: 25, label: '25% more than before' }} />);
    expect(screen.getByLabelText('25% more than before').textContent).toBe('25%');
    rerender(<StatTile {...base} delta={{ percent: -10, label: '10% less than before' }} />);
    expect(screen.getByLabelText('10% less than before').textContent).toBe('10%');
    rerender(<StatTile {...base} delta={{ percent: 0, label: 'Same' }} />);
    expect(screen.getByLabelText('Same').textContent).toBe('=');
  });

  it('shows no chip without a comparison', () => {
    const { container } = render(<StatTile {...base} delta={{ percent: null, label: 'n/a' }} />);
    expect(container.querySelector('[aria-label="n/a"]')).toBeNull();
  });
});
