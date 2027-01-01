import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { MenuItem, Popover } from './Popover';

function Harness({ onPick }: { onPick?: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('flat');
  return (
    <div>
      <span>outside</span>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        label="Presets"
        trigger={
          <button type='button' aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            Preset
          </button>
        }
      >
        {['flat', 'bass'].map((v) => (
          <MenuItem
            key={v}
            selected={v === value}
            onClick={() => {
              setValue(v);
              onPick?.(v);
              setOpen(false);
            }}
          >
            {v}
          </MenuItem>
        ))}
      </Popover>
    </div>
  );
}

afterEach(cleanup);

describe('Popover', () => {
  it('toggles from its trigger without the outside handler fighting it', () => {
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Preset' });
    fireEvent.pointerDown(trigger);
    fireEvent.click(trigger);
    expect(screen.getByRole('menu', { name: 'Presets' })).toBeTruthy();
    fireEvent.pointerDown(trigger);
    fireEvent.click(trigger);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on an outside pointer down and on Escape', () => {
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Preset' });
    fireEvent.click(trigger);
    fireEvent.pointerDown(screen.getByText('outside'));
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('renders radio menu items with aria-checked', () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    fireEvent.click(screen.getByRole('button', { name: 'Preset' }));
    expect(screen.getByRole('menuitemradio', { name: 'flat' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('menuitemradio', { name: 'bass' }).getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'bass' }));
    expect(onPick).toHaveBeenCalledWith('bass');
  });

  it('renders plain menu items without aria-checked', () => {
    render(<MenuItem>Rename</MenuItem>);
    expect(screen.getByRole('menuitem', { name: 'Rename' }).hasAttribute('aria-checked')).toBe(false);
  });

  describe('fixed', () => {
    const renderFixed = (rect: Partial<DOMRect>, onClose = vi.fn()) => {
      const original = HTMLElement.prototype.getBoundingClientRect;
      HTMLElement.prototype.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}), ...rect });
      render(
        <Popover open onClose={onClose} fixed align="end" label="More" trigger={<button type="button">More</button>}>
          <MenuItem>Rename</MenuItem>
        </Popover>,
      );
      HTMLElement.prototype.getBoundingClientRect = original;
      return { panel: screen.getByRole('menu', { name: 'More' }), onClose };
    };

    it('opens below the trigger, aligned to its end, against the viewport', () => {
      const { panel } = renderFixed({ top: 100, bottom: 120, right: 300 });
      expect(panel.className).toContain('fixed');
      expect(panel.style.top).toBe('128px');
      expect(panel.style.right).toBe(`${window.innerWidth - 300}px`);
      expect(panel.style.transformOrigin).toBe('right top');
    });

    it('flips above the trigger near the bottom edge', () => {
      const top = window.innerHeight - 40;
      const { panel } = renderFixed({ top, bottom: top + 20, right: 300 });
      expect(panel.style.top).toBe('');
      expect(panel.style.bottom).toBe(`${window.innerHeight - top + 8}px`);
      expect(panel.style.transformOrigin).toBe('right bottom');
    });

    it('keeps a panel above its trigger inside the view, clear of the top bar', () => {
      const original = HTMLElement.prototype.getBoundingClientRect;
      HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
        const top = this.matches('main') ? 80 : window.innerHeight - 40;
        return { top, bottom: top + 20, left: 0, right: 300 } as DOMRect;
      };
      render(
        <main>
          <Popover open onClose={vi.fn()} fixed maxHeightPx={5000} trigger={<button type="button">More</button>}>
            <MenuItem>Rename</MenuItem>
          </Popover>
        </main>,
      );
      HTMLElement.prototype.getBoundingClientRect = original;
      const { bottom, maxHeight } = screen.getByRole('menu').style;
      const panelTop = window.innerHeight - parseFloat(bottom) - parseFloat(maxHeight);
      expect(panelTop).toBeGreaterThan(80);
    });

    it('stays at its trigger when the interface is scaled up', () => {
      document.documentElement.style.zoom = '1.25';
      try {
        const { panel } = renderFixed({ top: 100, bottom: 125, right: 250 });
        expect(panel.style.top).toBe('108px');
        expect(panel.style.right).toBe(`${(window.innerWidth - 250) / 1.25}px`);
      } finally {
        document.documentElement.style.zoom = '';
      }
    });

    it('closes when the page scrolls', () => {
      const { onClose } = renderFixed({ top: 100, bottom: 120, right: 300 });
      fireEvent.scroll(window);
      expect(onClose).toHaveBeenCalled();
    });

    it('stays open while its own list scrolls and keeps the wheel out of the view behind it', () => {
      const { panel, onClose } = renderFixed({ top: 100, bottom: 120, right: 300 });
      fireEvent.scroll(panel);
      expect(onClose).not.toHaveBeenCalled();
      expect(panel.className).toContain('overscroll-contain');
    });
  });
});

describe('a Popover without a role of its own', () => {
  it('leaves focus with its trigger and still closes on Escape', () => {
    const onClose = vi.fn();
    render(
      <Popover role="none" open onClose={onClose} trigger={<input aria-label="Query" autoFocus />}>
        <MenuItem option>row</MenuItem>
      </Popover>,
    );
    const field = screen.getByRole('textbox', { name: 'Query' });
    expect(document.activeElement).toBe(field);

    fireEvent.keyDown(field, { key: 'Escape', isComposing: true });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
