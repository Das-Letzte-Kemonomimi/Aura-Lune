import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FieldLabel, TextField } from './Field';

afterEach(cleanup);

describe('TextField', () => {
  it('is a text input labelled by its FieldLabel', () => {
    const onChange = vi.fn();
    render(
      <>
        <FieldLabel htmlFor="name">Name</FieldLabel>
        <TextField id="name" value="" onChange={onChange} />
      </>,
    );
    const input = screen.getByRole('textbox', { name: 'Name' });
    expect(input.getAttribute('type')).toBe('text');
    fireEvent.change(input, { target: { value: 'Lune' } });
    expect(onChange).toHaveBeenCalled();
  });

  it('marks a refused value and says why', () => {
    render(<TextField aria-label="Address" error="Enter a web address" defaultValue="x" />);
    const input = screen.getByRole('textbox', { name: 'Address' });
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Enter a web address');
  });
});
