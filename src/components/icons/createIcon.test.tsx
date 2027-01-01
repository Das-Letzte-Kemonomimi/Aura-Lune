import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import * as icons from '../ui/icons';
import { createIcon } from './createIcon';

const Sample = createIcon('Sample', { line: 'M4 4H20', solid: 'M8 8H16V16Z' });

describe('createIcon', () => {
  it('is hidden from screen readers until it has a label', () => {
    const { container, rerender } = render(<Sample />);
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');

    rerender(<Sample role="img" aria-label="Pinned" />);
    expect(screen.getByRole('img', { name: 'Pinned' })).toBeTruthy();
  });

  it('fills the outline on request and keeps the solid parts solid', () => {
    const { container } = render(<Sample fill="currentColor" size={16} stroke={2} />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('fill')).toBe('currentColor');
    expect(svg?.getAttribute('width')).toBe('16');
    expect(svg?.getAttribute('stroke-width')).toBe('2');
    expect(container.querySelectorAll('path')[1]?.getAttribute('stroke')).toBe('none');
  });
});

it.each(Object.entries(icons))('%s is exported under its own name and draws something', (name, Glyph) => {
  const { container } = render(<Glyph />);
  expect(container.querySelector('svg')?.getAttribute('data-icon')).toBe(name);
  expect(container.querySelectorAll('path').length).toBeGreaterThan(0);
});
