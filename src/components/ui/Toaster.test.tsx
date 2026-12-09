import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Toaster } from './Toaster';

afterEach(cleanup);

const toasts = [
  { id: 1, level: 'info' as const, text: 'Saved' },
  { id: 2, level: 'error' as const, text: 'Playback failed' },
];

describe('Toaster', () => {
  it('announces errors as alerts and info as status', () => {
    render(<Toaster toasts={toasts} onDismiss={vi.fn()} closeLabel="Close" />);
    expect(screen.getByRole('status').textContent).toContain('Saved');
    expect(screen.getByRole('alert').textContent).toContain('Playback failed');
  });

  it('dismisses one toast per click on its close button', () => {
    const onDismiss = vi.fn();
    render(<Toaster toasts={toasts} onDismiss={onDismiss} closeLabel="Close" />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[1]);
    expect(onDismiss).toHaveBeenCalledExactlyOnceWith(2);
  });

  it('runs a toast action and dismisses the toast', () => {
    const onClick = vi.fn();
    const onDismiss = vi.fn();
    render(
      <Toaster
        toasts={[{ id: 3, level: 'error', text: 'yt-dlp is missing', action: { label: 'Open External tools', onClick } }]}
        onDismiss={onDismiss}
        closeLabel="Close"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open External tools' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledExactlyOnceWith(3);
  });

  it('keeps other notices in the same stack', () => {
    render(
      <Toaster toasts={[]} onDismiss={vi.fn()} closeLabel="Close">
        <div>Exporting</div>
      </Toaster>,
    );
    expect(screen.getByText('Exporting')).toBeTruthy();
  });
});
