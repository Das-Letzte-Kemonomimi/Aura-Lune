import { lazy } from 'react';

/** The player, loaded apart so the downloads window does not read it. */
export const LazyApp = lazy(() => import('./App'));
