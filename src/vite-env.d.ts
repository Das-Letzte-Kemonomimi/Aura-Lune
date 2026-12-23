/// <reference types="vite/client" />

declare const __APP_VERSION__: string;
declare const __APP_AUTHOR__: string;

/** Built from `src/data/changelog/` by `scripts/vite-plugin-changelog.mjs`. */
declare module 'virtual:changelog-summaries' {
  type Counts = Record<'added' | 'changed' | 'fixed', number>;
  const summaries: {
    unreleased: Counts;
    releases: { version: string; codename?: string; date: string; author: string; counts: Counts }[];
  };
  export default summaries;
}
