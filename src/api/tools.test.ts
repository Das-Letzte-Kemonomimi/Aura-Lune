import { describe, expect, it } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import { getToolsStatus } from './tools';

describe('getToolsStatus', () => {
  it('shares one probe between callers that ask at the same time', async () => {
    const status = { yt_dlp: { available: true } };
    invokeMock.mockResolvedValue(status);

    const [first, second] = await Promise.all([getToolsStatus(), getToolsStatus()]);

    expect(first).toBe(status);
    expect(second).toBe(status);
    expect(invokeMock).toHaveBeenCalledTimes(1);

    await getToolsStatus();
    expect(invokeMock).toHaveBeenCalledTimes(2);
  });

  it('asks again after a failure', async () => {
    invokeMock.mockRejectedValueOnce(new Error('no tools'));
    await expect(getToolsStatus()).rejects.toThrow('no tools');

    invokeMock.mockResolvedValueOnce({ yt_dlp: { available: false } });
    await expect(getToolsStatus()).resolves.toEqual({ yt_dlp: { available: false } });
  });
});
