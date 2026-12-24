import { afterEach, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { currentWindowActivity, setHostActivity } from '../state/windowActivity';
import { invokeMock } from '../test/ipcMock';
import { useWindowActivitySync } from './useWindowActivitySync';

const { listeners } = vi.hoisted(() => ({ listeners: new Map<string, (event: { payload: unknown }) => void>() }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((name: string, handler: (event: { payload: unknown }) => void) => {
    listeners.set(name, handler);
    return Promise.resolve(() => undefined);
  }),
}));

const report = (activity: string) => act(() => listeners.get('auralune://window-activity')?.({ payload: activity }));

afterEach(() => vi.restoreAllMocks());

it('starts with what the backend knows and follows its events', async () => {
  invokeMock.mockResolvedValue('background');
  renderHook(() => useWindowActivitySync());
  await act(async () => {});
  expect(invokeMock).toHaveBeenCalledWith('get_window_activity');
  expect(currentWindowActivity()).toBe('background');
  report('hidden');
  expect(currentWindowActivity()).toBe('hidden');
  expect(document.documentElement.dataset.activity).toBe('hidden');
});

it('prefers an event to an older answer', async () => {
  let answer: (activity: string) => void = () => {};
  invokeMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  renderHook(() => useWindowActivitySync());
  report('hidden');
  await act(async () => answer('active'));
  expect(currentWindowActivity()).toBe('hidden');
});

it('counts as hidden when only the page knows it', () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  setHostActivity('active');
  expect(currentWindowActivity()).toBe('hidden');
});
