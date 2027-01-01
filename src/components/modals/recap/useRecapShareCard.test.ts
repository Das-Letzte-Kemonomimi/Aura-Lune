import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { invokeMock } from '../../../test/ipcMock';
import type { ShareCard } from './shareCard';
import type * as ShareCardModule from './shareCard';
import { useRecapShareCard } from './useRecapShareCard';

vi.mock('./shareCard', async (importOriginal) => ({
  ...(await importOriginal<typeof ShareCardModule>()),
  renderShareCardPng: vi.fn(async () => 'data:image/png;base64,iVBORw0KGgo='),
}));

const card = { title: 'Your 2024' } as ShareCard;

afterEach(() => vi.clearAllMocks());

describe('useRecapShareCard', () => {
  it('asks for a destination, draws the card and saves it there', async () => {
    invokeMock.mockResolvedValueOnce('/home/me/recap.png').mockResolvedValueOnce(undefined);
    const { result } = renderHook(() => useRecapShareCard());
    await act(() => result.current.save(card));
    expect(invokeMock).toHaveBeenNthCalledWith(1, 'pick_save_destination', {
      defaultName: 'auralune-recap-your-2024.png',
      extension: 'png',
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, 'save_recap_image', {
      path: '/home/me/recap.png',
      dataBase64: 'data:image/png;base64,iVBORw0KGgo=',
    });
    expect(result.current.state).toEqual({ kind: 'saved', path: '/home/me/recap.png' });
  });

  it('does nothing when the dialog is cancelled', async () => {
    invokeMock.mockResolvedValueOnce(null);
    const { result } = renderHook(() => useRecapShareCard());
    await act(() => result.current.save(card));
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(result.current.state).toEqual({ kind: 'idle' });
  });

  it('reports a failed write', async () => {
    invokeMock.mockResolvedValueOnce('/etc/recap.png').mockRejectedValueOnce(new Error('not allowed'));
    const { result } = renderHook(() => useRecapShareCard());
    await act(() => result.current.save(card));
    expect(result.current.state).toEqual({ kind: 'error', message: 'not allowed' });
  });
});
