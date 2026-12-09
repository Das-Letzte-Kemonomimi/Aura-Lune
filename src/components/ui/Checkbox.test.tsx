import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Checkbox } from './Checkbox';

afterEach(cleanup);

describe('Checkbox', () => {
  it('is named by its row label and toggles from a click on the text', () => {
    const onChange = vi.fn();
    render(<Checkbox label="Artist" checked={false} onChange={onChange} />);
    expect(screen.getByRole('checkbox', { name: 'Artist' })).toBeTruthy();
    fireEvent.click(screen.getByText('Artist'));
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('works bare with an accessible name of its own', () => {
    render(<Checkbox aria-label="Band 1" defaultChecked />);
    expect((screen.getByRole('checkbox', { name: 'Band 1' }) as HTMLInputElement).checked).toBe(true);
  });
});
