import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import type { ReleaseCoverSummary } from '../../../types/library';
import { ReleaseCoversSummary } from './ReleaseCoversSummary';

const NOTHING: ReleaseCoverSummary = { checked: 0, updated: 0, unchanged: 0, not_found: 0, failed: 0, unanswered: 0, cancelled: false };

function show(summary: Partial<ReleaseCoverSummary>) {
  const onDismiss = vi.fn();
  render(<ReleaseCoversSummary summary={{ ...NOTHING, ...summary }} onDismiss={onDismiss} loc={getTranslations('en')} />);
  return { onDismiss, text: screen.getByRole('status').textContent ?? '' };
}

describe('ReleaseCoversSummary', () => {
  afterEach(cleanup);

  it('lists only the counts that are not zero and can be dismissed', () => {
    const { onDismiss, text } = show({ checked: 7, updated: 5, not_found: 2 });
    expect(text).toBe('Covers updated: 5No match found: 2');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('does not call silent stores a missing match', () => {
    const { text } = show({ unanswered: 8 });
    expect(text).toContain('did not answer: 8');
    expect(text).not.toContain('No match');
  });
});
