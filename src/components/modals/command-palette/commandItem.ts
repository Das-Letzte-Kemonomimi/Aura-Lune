import type React from 'react';

export interface CommandItem {
  id: string;
  type: 'track' | 'album' | 'action';
  title: string;
  subtitle: string;
  /** More text the search finds it by; not shown. */
  keywords?: string;
  icon: React.ReactNode;
  badge?: string;
  /** What Enter and a click do. The palette closes afterwards. */
  run: () => void;
  /** What Shift + Enter does, when it is something else. */
  runSecondary?: () => void;
}
