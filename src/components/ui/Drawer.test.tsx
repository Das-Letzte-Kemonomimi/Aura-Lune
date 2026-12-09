import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Drawer, ModalShell } from './Modal';

describe('Drawer', () => {
  afterEach(cleanup);

  it('is a dialog that Escape closes, and does not claim to be modal without a focus trap', () => {
    const onClose = vi.fn();
    render(
      <Drawer onClose={onClose} labelledBy="drawer-title">
        <h2 id="drawer-title">Queue</h2>
      </Drawer>,
    );

    expect(screen.getByRole('dialog', { name: 'Queue' }).hasAttribute('aria-modal')).toBe(false);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('leaves Escape to a dialog above it, even one that was open first', () => {
    const closeDrawer = vi.fn();
    const closeDialog = vi.fn();
    const dialog = (
      <ModalShell key="dialog" onClose={closeDialog} label="Dialog">
        content
      </ModalShell>
    );
    const { rerender } = render(<>{dialog}</>);
    rerender(
      <>
        {dialog}
        <Drawer key="drawer" onClose={closeDrawer}>
          content
        </Drawer>
      </>,
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(closeDialog).toHaveBeenCalledOnce();
    expect(closeDrawer).not.toHaveBeenCalled();
  });
});
