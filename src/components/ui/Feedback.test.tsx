import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ProgressBar, Spinner } from './Feedback';

afterEach(cleanup);

describe('Spinner', () => {

  it('is hidden from assistive tech without a label', () => {
    const { container } = render(<Spinner />);
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('ProgressBar', () => {
  it('clamps the value and exposes it', () => {
    render(<ProgressBar value={140} label="Scan" />);
    const bar = screen.getByRole('progressbar', { name: 'Scan' });
    expect(bar.getAttribute('aria-valuenow')).toBe('100');
    expect((bar.firstChild as HTMLElement).style.width).toBe('100%');
  });
});
