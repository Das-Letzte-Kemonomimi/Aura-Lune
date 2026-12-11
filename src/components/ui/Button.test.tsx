import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Button, IconButton } from './Button';
import { Chip, OptionCard } from './Chip';

afterEach(cleanup);

describe('Button', () => {
  it('defaults to type="button", so it never submits a form by accident', () => {
    render(<Button>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button.getAttribute('type')).toBe('button');
  });

  it('keeps an explicit submit type', () => {
    render(<Button type="submit">Send</Button>);
    expect(screen.getByRole('button', { name: 'Send' }).getAttribute('type')).toBe('submit');
  });
});

describe('IconButton', () => {
  it('uses the label as the accessible name and the tooltip', () => {
    const onClick = vi.fn();
    render(
      <IconButton label="Close" onClick={onClick}>
        <svg />
      </IconButton>,
    );
    const button = screen.getByRole('button', { name: 'Close' });
    expect(button.getAttribute('title')).toBe('Close');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('keeps a different tooltip when one is given', () => {
    render(
      <IconButton label="Close" title="Close (Esc)" size="sm">
        <svg />
      </IconButton>,
    );
    const button = screen.getByRole('button', { name: 'Close' });
    expect(button.getAttribute('title')).toBe('Close (Esc)');
    expect(button.className).toContain('size-7');
  });
});

describe('Chip', () => {
  it('reflects the pressed state in aria-pressed and styles it per tone', () => {
    const { rerender } = render(
      <Chip pressed={false} tone="green">
        Loudness
      </Chip>,
    );
    const chip = screen.getByRole('button', { name: 'Loudness' });
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    expect(chip.className).toContain('aria-pressed:text-accent-green');
    rerender(
      <Chip pressed tone="green">
        Loudness
      </Chip>,
    );
    expect(chip.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('OptionCard', () => {
  it('is a pressed-state button that calls onClick', () => {
    const onClick = vi.fn();
    render(
      <OptionCard pressed tone="cyan" onClick={onClick}>
        <span>110%</span>
        <span>Comfortable</span>
      </OptionCard>,
    );
    const card = screen.getByRole('button', { name: /110%/ });
    expect(card.getAttribute('aria-pressed')).toBe('true');
    expect(card.getAttribute('type')).toBe('button');
    expect(card.className).toContain('aria-pressed:border-accent-cyan');
    fireEvent.click(card);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
