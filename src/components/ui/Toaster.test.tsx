import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Toaster } from './Toaster';

afterEach(cleanup);

const toasts = [
  { id: 1, level: 'info' as const, text: 'Saved' },
  { id: 2, level: 'error' as const, text: 'Playback failed' },
];

describe('Toaster', () => {
  it('announces errors as alerts and info as status', () => {
    render(<Toaster toasts={toasts} onDismiss={vi.fn()} onHold={vi.fn()} closeLabel="Close" />);
    expect(screen.getByRole('status').textContent).toContain('Saved');
    expect(screen.getByRole('alert').textContent).toContain('Playback failed');
  });

  it('dismisses one toast per click on its close button', () => {
    const onDismiss = vi.fn();
    render(<Toaster toasts={toasts} onDismiss={onDismiss} onHold={vi.fn()} closeLabel="Close" />);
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
        onHold={vi.fn()}
        closeLabel="Close"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open External tools' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledExactlyOnceWith(3);
  });

  it('holds the messages while the pointer or the keyboard is on the pile', () => {
    const onHold = vi.fn();
    render(<Toaster toasts={toasts} onDismiss={vi.fn()} onHold={onHold} closeLabel="Close" />);
    const close = screen.getAllByRole('button', { name: 'Close' })[0];
    act(() => close.focus());
    expect(onHold).toHaveBeenLastCalledWith(true);
    act(() => close.blur());
    expect(onHold).toHaveBeenLastCalledWith(false);
  });

  it('stays open under the pointer when the focused message is dismissed', () => {
    const onHold = vi.fn();
    const pile = (list: typeof toasts) => <Toaster toasts={list} onDismiss={vi.fn()} onHold={onHold} closeLabel="Close" />;
    const { rerender } = render(pile(toasts));
    fireEvent.pointerEnter(screen.getByRole('alert'));
    const close = screen.getAllByRole('button', { name: 'Close' })[1];
    act(() => close.focus());
    act(() => close.blur());
    rerender(pile(toasts.slice(0, 1)));
    expect(onHold).toHaveBeenLastCalledWith(true);
  });

  it('lets go when the last message is gone, so the next one runs out again', () => {
    const onHold = vi.fn();
    const pile = (list: typeof toasts) => <Toaster toasts={list} onDismiss={vi.fn()} onHold={onHold} closeLabel="Close" />;
    const { rerender } = render(pile(toasts));
    act(() => screen.getAllByRole('button', { name: 'Close' })[0].focus());
    rerender(pile([]));
    expect(onHold).toHaveBeenLastCalledWith(false);
    rerender(pile(toasts));
    expect(onHold).toHaveBeenLastCalledWith(false);
  });
});
