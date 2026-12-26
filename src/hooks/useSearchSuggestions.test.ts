import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { invokeMock } from '../test/ipcMock';
import { useSearchSuggestions } from './useSearchSuggestions';

type Props = Parameters<typeof useSearchSuggestions>[0];

function renderSuggestions(props: Partial<Props> = {}) {
  const initialProps: Props = { providerId: 'youtube', query: '', enabled: true, ...props };
  const hook = renderHook((next: Props) => useSearchSuggestions(next), { initialProps });
  const update = (next: Partial<Props>) => hook.rerender(Object.assign(initialProps, next));
  return { result: hook.result, update };
}

/** Every request waits until the test answers it, as a real source answers in its own time. */
function holdRequests() {
  const held = new Map<string, { resolve: (texts: string[]) => void; reject: (e: unknown) => void }>();
  invokeMock.mockImplementation(
    (_cmd: string, args: { query: string }) =>
      new Promise((resolve, reject) => {
        held.set(args.query, { resolve, reject });
      }),
  );
  return {
    answer: (query: string, texts: string[]) => act(async () => held.get(query)!.resolve(texts)),
    fail: (query: string) => act(async () => held.get(query)!.reject({ code: 'network', message: 'offline' })),
  };
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const asked = () => invokeMock.mock.calls.map(([, args]) => args.query);

describe('useSearchSuggestions', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('asks once the typing pauses, not for every key', async () => {
    const { update } = renderSuggestions({ query: 'da' });
    await wait(100);
    update({ query: 'daf' });
    await wait(100);
    update({ query: 'daft ' });
    await wait(250);

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith('search_suggest', { providerId: 'youtube', query: 'daft' });
  });

  it('keeps the last list until the next one arrives and drops a late answer', async () => {
    const requests = holdRequests();
    const { result, update } = renderSuggestions({ query: 'da' });
    await wait(250);
    await requests.answer('da', ['dawid']);
    expect(result.current).toEqual(['dawid']);

    update({ query: 'daf' });
    await wait(250);
    update({ query: 'daft' });
    expect(result.current).toEqual(['dawid']);
    await wait(250);
    await requests.answer('daft', ['daft punk']);
    // The answer for the shorter text comes in last.
    await requests.answer('daf', ['dafne']);

    expect(result.current).toEqual(['daft punk']);
  });

  it('asks for one letter only outside the Latin script', async () => {
    const { update } = renderSuggestions({ query: 'd' });
    await wait(250);
    update({ query: 'ż' });
    await wait(250);
    update({ query: '7' });
    await wait(250);
    expect(invokeMock).not.toHaveBeenCalled();

    update({ query: '宇' });
    await wait(250);
    update({ query: 'あ' });
    await wait(250);
    update({ query: '𠮷' });
    await wait(250);
    expect(asked()).toEqual(['宇', 'あ', '𠮷']);
  });

  it('sends nothing while it is switched off, and forgets the list', async () => {
    invokeMock.mockResolvedValue(['daft punk']);
    const { result, update } = renderSuggestions({ query: 'daft', enabled: false });
    await wait(1000);
    expect(invokeMock).not.toHaveBeenCalled();

    update({ enabled: true });
    await wait(250);
    expect(result.current).toEqual(['daft punk']);

    update({ enabled: false });
    expect(result.current).toEqual([]);
  });

  it('does not show one source the list of another, or a list for a text since erased', async () => {
    const requests = holdRequests();
    const { result, update } = renderSuggestions({ query: 'daft' });
    await wait(250);
    await requests.answer('daft', ['daft punk']);

    update({ providerId: 'navidrome' });
    expect(result.current).toEqual([]);
    update({ providerId: 'youtube', query: 'd' });
    expect(result.current).toEqual([]);
    update({ query: 'daft' });
    // Nothing is left over from before the text was erased.
    expect(result.current).toEqual([]);
  });

  it('shows nothing, and no message, when the source fails', async () => {
    const requests = holdRequests();
    const { result, update } = renderSuggestions({ query: 'da' });
    await wait(250);
    await requests.answer('da', ['dawid']);

    update({ query: 'daf' });
    await wait(250);
    await requests.fail('daf');

    expect(result.current).toEqual([]);
  });
});
