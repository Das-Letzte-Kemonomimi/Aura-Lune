import { vi } from 'vitest';
import type { DownloadsManager } from '../hooks/useDownloadsManager';

/** A downloads manager that does nothing, with the values a test needs. */
export function mockDownloadsManager(overrides: Partial<DownloadsManager> = {}): DownloadsManager {
  return {
    ytdlpMissing: false,
    defaultDir: '/music',
    setDefaultDir: vi.fn(),
    defaultFormat: 'original',
    setDefaultFormat: vi.fn(),
    defaultBitrate: '0',
    setDefaultBitrate: vi.fn(),
    defaultFolderStructure: 'playlist',
    setDefaultFolderStructure: vi.fn(),
    autoQueue: false,
    setAutoQueue: vi.fn(),
    autoPlayFirst: false,
    setAutoPlayFirst: vi.fn(),
    maxConcurrency: 1,
    setMaxConcurrency: vi.fn(),
    probeResult: null,
    isProbing: false,
    probeError: null,
    isEnqueuing: false,
    enqueueError: null,
    setEnqueueError: vi.fn(),
    probeUrl: vi.fn(async () => null),
    clearProbe: vi.fn(),
    enqueue: vi.fn(async () => null),
    cancelJob: vi.fn(async () => {}),
    retryJob: vi.fn(async () => {}),
    clearFinished: vi.fn(async () => {}),
    pickFolder: vi.fn(async () => null),
    openContainingFolder: vi.fn(),
    playItem: vi.fn(),
    playItemNext: vi.fn(),
    queueItem: vi.fn(async () => {}),
    ...overrides,
  };
}
