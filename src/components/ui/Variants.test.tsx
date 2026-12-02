import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { IconButton } from './Button';
import { Badge } from './Badge';
import { OptionCard } from './Chip';
import { EqBars } from './EqBars';
import { Spinner } from './Feedback';
import { TextField } from './Field';
import { IconTile } from './IconTile';
import { MenuDivider, MenuItem, Popover } from './Popover';

afterEach(cleanup);

describe('IconButton variants', () => {
  it('draws a round gradient play button whose glow grows with the size', () => {
    render(
      <>
        <IconButton label="Play small" variant="primary" size="sm" />
        <IconButton label="Play big" variant="primary" size="xl" />
      </>,
    );
    const small = screen.getByRole('button', { name: 'Play small' }).className;
    const big = screen.getByRole('button', { name: 'Play big' }).className;
    expect(small).toContain('rounded-full');
    expect(small).toContain('bg-accent-gradient');
    expect(small).toContain('shadow-halo-sm');
    expect(big).toContain('size-14');
    expect(big).toContain('shadow-halo-xl');
  });

  it('keeps a round variant round at the toolbar size', () => {
    render(<IconButton label="Play" variant="primary" size="toolbar" />);
    const cls = screen.getByRole('button', { name: 'Play' }).className;
    expect(cls).toContain('size-8');
    expect(cls).toContain('rounded-full');
    expect(cls).not.toContain('rounded-xl');
  });

  it('squares a ghost button off at the toolbar size and tints a danger one red', () => {
    render(
      <>
        <IconButton label="Search" size="toolbar" />
        <IconButton label="Close" variant="danger" size="lg" />
      </>,
    );
    expect(screen.getByRole('button', { name: 'Search' }).className).toContain('rounded-xl');
    const close = screen.getByRole('button', { name: 'Close' }).className;
    expect(close).toContain('size-10');
    expect(close).toContain('text-accent-red');
  });
});

describe('Badge sizes and shapes', () => {
  it('has a medium size and a pill shape', () => {
    render(<Badge size="md" shape="pill">12 tracks</Badge>);
    const cls = screen.getByText('12 tracks').className;
    expect(cls).toContain('text-xs');
    expect(cls).toContain('rounded-full');
  });
});

describe('Spinner', () => {
  it('inherits the text colour with the current tone', () => {
    render(<Spinner tone="current" label="Saving" />);
    expect(screen.getByRole('status', { name: 'Saving' }).getAttribute('class')).not.toContain('text-accent');
  });
});

describe('OptionCard', () => {
  it('lays out as a row when asked', () => {
    render(<OptionCard pressed orientation="row">Warm</OptionCard>);
    const cls = screen.getByRole('button', { name: 'Warm' }).className;
    expect(cls).toContain('flex-row');
    expect(cls).not.toContain('flex-col');
  });
});

describe('TextField endAction', () => {
  it('renders the action inside the field and pads the text away from it', () => {
    render(<TextField aria-label="Search" endAction={<button type="button">Clear</button>} />);
    expect(screen.getByRole('textbox', { name: 'Search' }).className).toContain('pr-8');
    expect(screen.getByRole('button', { name: 'Clear' })).toBeTruthy();
  });
});

describe('IconTile and EqBars', () => {
  it('are decorative', () => {
    const { container } = render(
      <>
        <IconTile tone="cyan" size="lg" outlined>
          i
        </IconTile>
        <EqBars />
      </>,
    );
    const [tile, bars] = Array.from(container.querySelectorAll('[aria-hidden="true"]'));
    expect(tile.className).toContain('size-11');
    expect(tile.className).toContain('text-accent-cyan');
    expect(tile.className).toContain('border-current/25');
    expect(bars.children).toHaveLength(3);
  });
});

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

  it('separates groups and marks a destructive item red', () => {
    render(<Menu />);
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getByRole('separator')).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Remove' }).className).toContain('text-accent-red');
  });
});
