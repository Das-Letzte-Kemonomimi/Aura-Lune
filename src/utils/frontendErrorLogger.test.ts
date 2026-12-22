import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reportFrontendError, resetFrontendErrorLoggerState } from './frontendErrorLogger';

const mockLogFrontendError = vi.fn<(payload: unknown) => Promise<void>>(() => Promise.resolve());

vi.mock('../types/diagnostics', () => ({
  logFrontendError: (payload: unknown) => mockLogFrontendError(payload),
}));

describe('frontendErrorLogger', () => {
  beforeEach(() => {
    resetFrontendErrorLoggerState();
    mockLogFrontendError.mockReset();
    mockLogFrontendError.mockResolvedValue(undefined);
  });

  it('forwards errors and deduplicates identical consecutive reports', () => {
    const first = reportFrontendError('ui.test', new Error('boom'));
    const duplicate = reportFrontendError('ui.test', new Error('boom'));
    const different = reportFrontendError('ui.test', new Error('other'));

    expect(first).toBe(true);
    expect(duplicate).toBe(false);
    expect(different).toBe(true);
    expect(mockLogFrontendError).toHaveBeenCalledTimes(2);
  });

  it('rate limits bursts to 20 reports per window', () => {
    let sent = 0;
    for (let i = 0; i < 30; i += 1) {
      if (reportFrontendError('ui.burst', new Error(`err-${i}`))) {
        sent += 1;
      }
    }
    expect(sent).toBe(20);
    expect(mockLogFrontendError).toHaveBeenCalledTimes(20);
  });

  it('never throws when IPC rejects', () => {
    mockLogFrontendError.mockRejectedValueOnce(new Error('ipc down'));
    expect(() => reportFrontendError('ui.test', 'plain message')).not.toThrow();
  });
});
