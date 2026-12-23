import { lazy } from 'react';

export const LazyDownloadsWindow = lazy(() =>
  import('./DownloadsWindow').then((m) => ({ default: m.DownloadsWindow })),
);
