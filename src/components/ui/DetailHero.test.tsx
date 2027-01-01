import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DetailHero } from './DetailHero';

describe('DetailHero', () => {
  afterEach(cleanup);

  it('shows the title as a heading and goes back from the back button', () => {
    const onBack = vi.fn();
    render(<DetailHero onBack={onBack} backLabel="Back" title="Night Garden" fallbackIcon={<span>icon</span>} />);

    expect(screen.getByRole('heading', { level: 2, name: 'Night Garden' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('shows the artwork when there is one and the fallback icon otherwise', () => {
    const props = { onBack: vi.fn(), backLabel: 'Back', title: 'Night Garden', fallbackIcon: <span>no cover</span> };
    const { container, rerender } = render(<DetailHero {...props} />);
    expect(screen.getByText('no cover')).toBeTruthy();

    rerender(<DetailHero {...props} coverUrl="https://example.test/a.png" />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('https://example.test/a.png');
    expect(screen.queryByText('no cover')).toBeNull();
  });

  it('joins the facts it has and leaves the missing ones out', () => {
    render(<DetailHero title="Night Garden" meta={['12 tracks', false, null, '48m 2s']} />);
    expect(screen.getByText('12 tracks').parentElement?.textContent).toBe('12 tracks·48m 2s');
  });
});
