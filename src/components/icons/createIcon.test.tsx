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

/** Where the long horizontal and vertical lines of a path lie: `[axis, position]`. */
function straightLines(d: string): string[] {
  const lines: string[] = [];
  let x = 0;
  let y = 0;
  for (const [, command, args] of d.matchAll(/([A-Z])([^A-Z]*)/g)) {
    const n = (args?.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number);
    const [fromX, fromY] = [x, y];
    if (command === 'H') x = n[0] ?? x;
    else if (command === 'V') y = n[0] ?? y;
    else if (command !== 'Z') [x = x, y = y] = n.slice(-2);
    if (command === 'H' && Math.abs(x - fromX) >= 3) lines.push(`y ${y}`);
    if (command === 'V' && Math.abs(y - fromY) >= 3) lines.push(`x ${x}`);
  }
  return lines;
}

it.each(Object.entries(icons))('%s keeps its straight lines on whole pixels at 16 px', (_name, Glyph) => {
  const { container } = render(<Glyph />);
  const line = container.querySelector('path:not([stroke="none"])')?.getAttribute('d') ?? '';
  expect(straightLines(line).filter((at) => Number(at.slice(2)) % 1.5 !== 0)).toEqual([]);
});
