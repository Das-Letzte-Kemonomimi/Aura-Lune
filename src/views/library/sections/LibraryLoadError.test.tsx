import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import { LibraryLoadError } from './LibraryLoadError';

afterEach(cleanup);

it('says why the songs could not be read and tries again once per click', async () => {
  const loc = getTranslations('en');
  let finish = () => {};
  const onRetry = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  render(<LibraryLoadError loc={loc} message="database is locked" onRetry={onRetry} />);
  expect(screen.getByRole('alert').textContent).toContain('database is locked');

  const button = screen.getByRole('button', { name: loc.library.retryLoad });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(button.getAttribute('aria-busy')).toBe('true');
  finish();
  await waitFor(() => expect(button.getAttribute('aria-busy')).toBeNull());
  expect(onRetry).toHaveBeenCalledTimes(1);
});
