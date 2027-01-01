import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmButton } from './ConfirmButton';

afterEach(cleanup);

const button = (onConfirm: () => unknown, disabled = false) => (
  <ConfirmButton disabled={disabled} question="This cannot be undone." confirmLabel="Delete all" cancelLabel="Cancel" onConfirm={onConfirm}>
    Delete…
  </ConfirmButton>
);

describe('ConfirmButton', () => {
  it('asks first, starts on the safe answer and gives the focus back after Cancel', () => {
    const onConfirm = vi.fn();
    render(button(onConfirm));
    fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete…' }));
  });

  it('runs the action once and stays busy until it is done', async () => {
    let finish = () => {};
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    render(button(onConfirm));
    fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));
    const confirm = screen.getByRole('button', { name: 'Delete all' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(confirm.getAttribute('aria-busy')).toBe('true');

    await act(async () => finish());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('cannot be confirmed while something else blocks it', () => {
    const onConfirm = vi.fn();
    const { rerender } = render(button(onConfirm));
    fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));
    rerender(button(onConfirm, true));
    fireEvent.click(screen.getByRole('button', { name: 'Delete all' }));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('gives the focus back once its button is enabled again, unless the listener moved on', async () => {
    const field = <input aria-label="Other" />;
    const { rerender } = render(<>{button(vi.fn())}{field}</>);
    const leaveWhileBlocked = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));
      // The parent blocks the button with the busy state of the action.
      rerender(<>{button(vi.fn(), true)}{field}</>);
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })));
      expect(document.activeElement).toBe(document.body);
    };
    await leaveWhileBlocked();
    rerender(<>{button(vi.fn())}{field}</>);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete…' }));

    await leaveWhileBlocked();
    screen.getByRole('textbox', { name: 'Other' }).focus();
    rerender(<>{button(vi.fn())}{field}</>);
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Other' }));
  });
});
