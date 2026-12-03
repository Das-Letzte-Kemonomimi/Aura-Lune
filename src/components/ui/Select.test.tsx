import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { ModalShell } from './Modal';
import { Select } from './Select';

const OPTIONS = [
  { value: 25, label: '25' },
  { value: 50, label: '50' },
  { value: 100, label: '100' },
];

function Harness({ onChange, disabled }: { onChange?: (v: number) => void; disabled?: boolean }) {
  const [value, setValue] = useState(50);
  return (
    <Select
      aria-label="Rows"
      value={value}
      options={OPTIONS}
      disabled={disabled}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

const trigger = () => screen.getByRole('combobox', { name: 'Rows' });
const option = (name: string) => screen.getByRole('option', { name });

afterEach(cleanup);

describe('Select', () => {
  it('opens on its selected option and picks another one', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(trigger());
    expect(option('50').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(option('50'));

    fireEvent.click(option('100'));
    expect(onChange).toHaveBeenCalledWith(100);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger().textContent).toBe('100');
    expect(document.activeElement).toBe(trigger());
  });

  it('closes on a second click of its button', () => {
    render(<Harness />);
    fireEvent.click(trigger());
    fireEvent.pointerDown(trigger());
    fireEvent.click(trigger());
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('moves with arrows and typed letters without reaching the window hotkeys', () => {
    const hotkeys = vi.fn();
    window.addEventListener('keydown', hotkeys);
    render(<Harness />);
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });
    fireEvent.keyDown(option('50'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(option('100'));
    fireEvent.keyDown(option('100'), { key: '2' });
    expect(document.activeElement).toBe(option('25'));
    fireEvent.keyDown(option('25'), { key: ' ' });
    expect(hotkeys).not.toHaveBeenCalled();
    window.removeEventListener('keydown', hotkeys);
  });

  it('closes only its list on Escape inside a dialog', () => {
    const onClose = vi.fn();
    render(
      <ModalShell label="Settings" onClose={onClose}>
        <Harness />
      </ModalShell>,
    );
    fireEvent.click(trigger());
    fireEvent.keyDown(option('50'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('stays shut while disabled', () => {
    render(<Harness disabled />);
    fireEvent.click(trigger());
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
