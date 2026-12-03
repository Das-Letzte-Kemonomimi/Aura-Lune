import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { invokeMock } from '../test/ipcMock';
import { useLanguage } from './useLanguage';

describe('useLanguage', () => {
  afterEach(cleanup);

  it('saves the picked language and shows it once its dictionary has loaded', async () => {
    const { result } = renderHook(() => useLanguage());

    act(() => result.current.changeLanguage('de'));

    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', { key: 'app_language', value: 'de' });
    await waitFor(() => expect(result.current.language).toBe('de'));
    expect(document.documentElement.lang).toBe('de');
  });

  it('keeps the last pick when two languages are chosen in a row', async () => {
    const { result } = renderHook(() => useLanguage());

    act(() => {
      result.current.changeLanguage('fi');
      result.current.changeLanguage('en');
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    expect(result.current.language).toBe('en');
  });
});
