import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ViewPage } from './ViewPage';

describe('ViewPage', () => {
  afterEach(cleanup);

  it('renders its panels and keeps extra classes and attributes', () => {
    render(
      <ViewPage className="w-full" data-testid="page">
        <p>panel</p>
      </ViewPage>,
    );
    const page = screen.getByTestId('page');
    expect(page.textContent).toBe('panel');
    expect(page.className).toContain('w-full');
  });
});
