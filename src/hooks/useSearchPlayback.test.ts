import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import type { CatalogItem } from '../types/integrations';
import { useSearchPlayback } from './useSearchPlayback';

const song = (id: string) => ({ id, kind: 'track', provider_id: 'youtube', title: id }) as CatalogItem;

it('keeps marking the song clicked last while an earlier one ends its start', async () => {
  const answers = new Map<string, (value: null) => void>();
  invokeMock.mockImplementation((_command: string, { items }: { items: CatalogItem[] }) =>
    new Promise<null>((resolve) => answers.set(items[0].id, resolve)),
  );
  const { result } = renderHook(() => useSearchPlayback({}));

  act(() => void result.current.playItems([song('a')]));
  act(() => void result.current.playItems([song('b')]));
  await act(async () => answers.get('a')?.(null));
  expect(result.current.startingItemId).toBe('b');

  await act(async () => answers.get('b')?.(null));
  expect(result.current.startingItemId).toBeNull();
});
