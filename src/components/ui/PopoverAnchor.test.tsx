import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MenuItem, Popover } from './Popover';

const anchor = { top: 100, bottom: 100, left: 200, right: 200 };

describe('Popover with an anchor', () => {
  afterEach(cleanup);

  it('stays open for its own outside trigger and closes for any other outside press', () => {
    const onClose = vi.fn();
    render(
      <>
        <button type="button">row toggle</button>
        <button type="button">elsewhere</button>
        <Popover
          open
          fixed
          anchor={anchor}
          trigger={null}
          onClose={onClose}
          isOwnTrigger={(el) => el.textContent === 'row toggle'}
        >
          <MenuItem>Remove</MenuItem>
        </Popover>
      </>,
    );

    fireEvent.pointerDown(screen.getByText('row toggle'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByText('elsewhere'));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('hands focus back to where it was when Escape closes it', () => {
    const menu = (open: boolean) => (
      <>
        <button type="button">opener</button>
        <Popover open={open} fixed anchor={anchor} trigger={null} onClose={vi.fn()}>
          <MenuItem>Remove</MenuItem>
        </Popover>
      </>
    );
    const { rerender } = render(menu(false));
    screen.getByText('opener').focus();

    rerender(menu(true));
    expect(document.activeElement?.textContent).toBe('Remove');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement?.textContent).toBe('opener');
  });
});
