import { expect, it, vi } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import { saveAlbumPlaybackMode } from './albumPlaybackModeSetting';

const savedModes = () => invokeMock.mock.calls.map(([, args]) => (args as { value: string }).value);

it('saves a newer choice only after the older save has ended, even when that one failed', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  let failFirst: (e: Error) => void = () => {};
  invokeMock.mockImplementationOnce(() => new Promise((_resolve, reject) => { failFirst = reject; }));

  saveAlbumPlaybackMode('replace');
  saveAlbumPlaybackMode('append');
  await vi.waitFor(() => expect(savedModes()).toEqual(['replace']));

  failFirst(new Error('database is locked'));
  await vi.waitFor(() => expect(savedModes()).toEqual(['replace', 'append']));
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mockRestore();
});
