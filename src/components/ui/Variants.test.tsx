import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { MenuDivider, MenuItem, Popover } from './Popover';

afterEach(cleanup);

describe('menus', () => {
  function Menu({ onRemove = vi.fn() }: { onRemove?: () => void }) {
    const [open, setOpen] = useState(false);
    return (
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        label="Actions"
        trigger={
          <button type="button" onClick={() => setOpen(true)}>
            More
          </button>
        }
      >
        <MenuItem>Rename</MenuItem>
        <MenuItem>Duplicate</MenuItem>
        <MenuDivider />
        <MenuItem danger onClick={onRemove}>
          Remove
        </MenuItem>
      </Popover>
    );
  }

  it('focuses the first item and moves with the arrow keys, wrapping around', () => {
    render(<Menu />);
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    const menu = screen.getByRole('menu', { name: 'Actions' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Rename' }));
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Duplicate' }));
    fireEvent.keyDown(menu, { key: 'End' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Remove' }));
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Rename' }));
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Remove' }));
  });

  it('returns focus to the trigger on Escape', () => {
    render(<Menu />);
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More' }));
  });
});
