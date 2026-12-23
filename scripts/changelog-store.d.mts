/** The part of the changelog store that TypeScript code (`vite.config.ts`) uses. */
export const DEFAULT_AUTHOR: string;
export function readReleases(root: string): { version: string; author: string }[];
