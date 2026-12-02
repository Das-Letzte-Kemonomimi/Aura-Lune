import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from './Modal';

function renderModal(onClose = vi.fn(), closeOnBackdrop?: boolean) {
  render(
    <ModalShell onClose={onClose} labelledBy="t" closeOnBackdrop={closeOnBackdrop}>
      <h3 id="t">Sleep Timer</h3>
      <button type="button" onClick={onClose}>
        Close dialog
      </button>
      <button type="button">Inside</button>
    </ModalShell>,
  );
  return onClose;
}

describe('ModalShell', () => {
  afterEach(cleanup);

  it('exposes a labelled modal dialog', () => {
    renderModal();
    expect(screen.getByRole('dialog', { name: 'Sleep Timer' }).getAttribute('aria-modal')).toBe('true');
  });

  it('names a dialog without a visible title through label', () => {
    render(
      <ModalShell onClose={vi.fn()} label="Command palette">
        <input aria-label="Search" />
      </ModalShell>,
    );
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeTruthy();
  });

  it('closes on Escape', () => {
    const onClose = renderModal();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on a backdrop click but not on clicks inside the panel', () => {
    const onClose = renderModal();
    fireEvent.click(screen.getByText('Inside'));
    expect(onClose).not.toHaveBeenCalled();
    const backdrop = screen.getByRole('dialog').parentElement as HTMLElement;
    fireEvent.pointerDown(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stays open when a press starts inside the panel and is released on the backdrop', () => {
    const onClose = renderModal();
    const backdrop = screen.getByRole('dialog').parentElement as HTMLElement;
    // A drag (e.g. a slider) that begins in the panel makes the browser fire `click` on the backdrop.
    fireEvent.pointerDown(screen.getByText('Inside'));
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();
    // The stale press does not leak into a later genuine backdrop click.
    fireEvent.pointerDown(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the backdrop inert when closeOnBackdrop is false', () => {
    const onClose = renderModal(vi.fn(), false);
    const backdrop = screen.getByRole('dialog').parentElement as HTMLElement;
    fireEvent.pointerDown(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('lets content close it through its own button', () => {
    const onClose = renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stops listening for Escape after unmount', () => {
    const onClose = vi.fn();
    const { unmount } = render(
      <ModalShell onClose={onClose}>
        <p>Body</p>
      </ModalShell>,
    );
    unmount();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes only the topmost of two open dialogs on Escape', () => {
    const closeOuter = vi.fn();
    const closeInner = vi.fn();
    const { rerender } = render(
      <ModalShell onClose={closeOuter}>
        <p>Outer</p>
      </ModalShell>,
    );
    rerender(
      <>
        <ModalShell onClose={closeOuter}>
          <p>Outer</p>
        </ModalShell>
        <ModalShell onClose={closeInner} layer="nested">
          <p>Inner</p>
        </ModalShell>
      </>,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(closeInner).toHaveBeenCalledTimes(1);
    expect(closeOuter).not.toHaveBeenCalled();

    rerender(
      <ModalShell onClose={closeOuter}>
        <p>Outer</p>
      </ModalShell>,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(closeOuter).toHaveBeenCalledTimes(1);
  });

  it('lifts a dialog opened over a higher layer above it', () => {
    const backdropOf = (text: string) => screen.getByText(text).closest('[role="dialog"]')!.parentElement!;
    const studio = <ModalShell key="studio" onClose={vi.fn()} layer="studio"><p>Studio</p></ModalShell>;
    const { rerender } = render(studio);
    rerender(
      <>
        {studio}
        <ModalShell key="settings" onClose={vi.fn()}>
          <p>Settings</p>
        </ModalShell>
      </>,
    );
    expect(backdropOf('Studio').style.zIndex).toBe('');
    expect(backdropOf('Settings').style.zIndex).toBe('91');
  });

  it('keeps its own layer when nothing higher is open', () => {
    render(
      <ModalShell onClose={vi.fn()} layer="tool">
        <p>Tool</p>
      </ModalShell>,
    );
    expect(screen.getByText('Tool').closest('[role="dialog"]')!.parentElement!.style.zIndex).toBe('');
  });

  it('calls the latest onClose without re-subscribing', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(
      <ModalShell onClose={first}>
        <p>Body</p>
      </ModalShell>,
    );
    rerender(
      <ModalShell onClose={second}>
        <p>Body</p>
      </ModalShell>,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });
});

describe('ModalHeader, ModalBody and ModalFooter', () => {
  afterEach(cleanup);

  it('names the dialog through the header title and closes from its button', () => {
    const onClose = vi.fn();
    render(
      <ModalShell onClose={onClose} labelledBy="hdr" size="full">
        <ModalHeader titleId="hdr" title="Tag Editor" subtitle="3 tracks" onClose={onClose} closeLabel="Close" />
        <ModalBody>body</ModalBody>
        <ModalFooter>
          <button type="button">Save</button>
        </ModalFooter>
      </ModalShell>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Tag Editor' });
    expect(dialog.className).toContain('max-w-[96vw]');
    expect(screen.getByText('3 tracks')).toBeTruthy();
    expect(screen.getByText('body').className).toContain('overflow-y-auto');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders no close button without onClose', () => {
    render(<ModalHeader title="Info" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
