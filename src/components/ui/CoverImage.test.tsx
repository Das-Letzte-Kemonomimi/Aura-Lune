import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CoverImage } from './CoverImage';

afterEach(cleanup);

describe('CoverImage', () => {
  const cover = (src: string | null) => <CoverImage src={src} fallback={<span>no cover</span>} data-testid="cover" />;

  it('shows the fallback without an address', () => {
    render(cover(null));
    expect(screen.getByText('no cover')).toBeTruthy();
    expect(screen.queryByTestId('cover')).toBeNull();
  });

  it('replaces an image that cannot load, and tries again with another address', () => {
    const { rerender } = render(cover('/missing.jpg'));
    expect(screen.queryByText('no cover')).toBeNull();
    fireEvent.error(screen.getByTestId('cover'));
    expect(screen.getByText('no cover')).toBeTruthy();
    expect(screen.queryByTestId('cover')).toBeNull();

    rerender(cover('/other.jpg'));
    expect(screen.getByTestId('cover').getAttribute('src')).toBe('/other.jpg');
    expect(screen.queryByText('no cover')).toBeNull();
  });
});
